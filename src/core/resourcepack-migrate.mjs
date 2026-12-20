// Deterministic 1.21-26.2 -> 26.3 resource pack JSON and layout migrator.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { materialize } from './archive.mjs';
import {
  RESOURCEPACK_LIMITS,
  checkResourcePackPath,
  classifyResourcePack,
  inspectResourcePack,
  readOggVorbisInfo,
} from './resourcepack.mjs';
import { evaluateTranspileGate, PRIVATE_ONLY_DISCLAIMER } from './transpile.mjs';
import { comparePaths, exists, readText, toPosix, walkFiles } from './shared.mjs';

export const RESOURCEPACK_MIGRATION_SCHEMA_VERSION = 1;
export const RESOURCEPACK_MIGRATION_KIND = 'horizon-port-resourcepack-migration';
export const DEFAULT_TARGET_PACK_FORMAT = 75;

const RANGE_PREDICATES = new Map([
  ['custom_model_data', { property: 'minecraft:custom_model_data', field: 'index' }],
  ['damage', { property: 'minecraft:damage', normalize: true }],
  ['pull', { property: 'minecraft:use_duration', scale: 0.05 }],
]);

const CONDITION_PREDICATES = new Map([
  ['damaged', 'minecraft:damaged'],
  ['pulling', 'minecraft:using_item'],
  ['blocking', 'minecraft:using_item'],
  ['broken', 'minecraft:broken'],
  ['cast', 'minecraft:fishing_rod/cast'],
  ['charged', 'minecraft:using_item'],
  ['firework', 'minecraft:using_item'],
  ['throwing', 'minecraft:using_item'],
]);

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function ensureNoOverlap(inputAbs, outAbs) {
  const inNorm = path.resolve(inputAbs);
  const outNorm = path.resolve(outAbs);
  if (inNorm === outNorm) {
    throw new Error('Output directory must not match input resource pack path.');
  }
  const rel = path.relative(inNorm, outNorm);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('Output directory must not be inside input resource pack directory.');
  }
}

function findPackRoot(rootDir) {
  if (exists(path.join(rootDir, 'pack.mcmeta'))) return rootDir;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return rootDir;
  }
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  if (dirs.length === 1) {
    const nested = path.join(rootDir, dirs[0].name);
    if (exists(path.join(nested, 'pack.mcmeta'))) return nested;
  }
  return rootDir;
}

function convertOverridesToItemDefinition(baseModelId, overrides) {
  const unresolved = [];
  const rangeGroups = new Map();
  const conditionBranches = [];

  for (const override of overrides) {
    if (!override || typeof override !== 'object' || typeof override.model !== 'string' || !override.predicate || typeof override.predicate !== 'object') {
      unresolved.push('Malformed override entry skipped.');
      continue;
    }
    const keys = Object.keys(override.predicate).sort(comparePaths);
    if (keys.length === 0) {
      unresolved.push(`Override targeting ${override.model} has empty predicate.`);
      continue;
    }
    if (keys.length > 1) {
      unresolved.push(`Compound override predicate (${keys.join(', ')}) for ${override.model} kept as unresolved note.`);
      continue;
    }
    const key = keys[0];
    const value = override.predicate[key];
    if (RANGE_PREDICATES.has(key) && typeof value === 'number') {
      if (!rangeGroups.has(key)) rangeGroups.set(key, []);
      rangeGroups.get(key).push({ threshold: value, model: { type: 'minecraft:model', model: override.model } });
    } else if (CONDITION_PREDICATES.has(key)) {
      conditionBranches.push({
        property: CONDITION_PREDICATES.get(key),
        expected: Boolean(value),
        model: { type: 'minecraft:model', model: override.model },
        sourceKey: key,
      });
    } else {
      unresolved.push(`Unsupported override predicate "${key}" for ${override.model}.`);
    }
  }

  let current = { type: 'minecraft:model', model: baseModelId };

  // Wrap range_dispatch predicates in sorted order for determinism.
  for (const key of [...rangeGroups.keys()].sort(comparePaths)) {
    const spec = RANGE_PREDICATES.get(key);
    const entries = rangeGroups.get(key).sort((a, b) => a.threshold - b.threshold);
    const node = {
      type: 'minecraft:range_dispatch',
      property: spec.property,
      entries,
      fallback: current,
    };
    if (spec.normalize !== undefined) node.normalize = spec.normalize;
    if (spec.scale !== undefined) node.scale = spec.scale;
    current = node;
  }

  // Wrap condition predicates in reverse sorted order so earliest condition is outermost.
  conditionBranches.sort((a, b) => comparePaths(a.sourceKey, b.sourceKey));
  for (let i = conditionBranches.length - 1; i >= 0; i -= 1) {
    const branch = conditionBranches[i];
    current = {
      type: 'minecraft:condition',
      property: branch.property,
      on_true: branch.expected ? branch.model : current,
      on_false: branch.expected ? current : branch.model,
    };
  }

  return {
    definition: { model: current },
    unresolved,
    migratedCount: overrides.length - unresolved.length,
  };
}

function writeOut(outDir, rel, data, writtenFiles) {
  const issues = checkResourcePackPath(rel);
  if (issues.length) {
    throw new Error(`Refusing to write unsafe resource pack path ${rel}: ${issues.join('; ')}`);
  }
  const full = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
  fs.writeFileSync(full, buf);
  writtenFiles.set(rel, { bytes: buf.length, sha256: sha256Buffer(buf) });
}

function diagnosePreservedFile(rel, text) {
  const notes = [];
  const lower = rel.toLowerCase();
  if (/\/optifine\/ctm\/.*\.properties$/.test(lower) && /^name\s*=/m.test(text)) {
    notes.push('CTM name= rule may fall back in Horizon.');
  }
  if (/\/(?:optifine|emf)\/cem\/(chest|double_chest|sign|hanging_sign|bed)\b/i.test(lower)) {
    notes.push('CEM chest/sign/bed entity model is partly supported in Horizon and may fall back.');
  }
  if (/\/polytone\/fluid_modifiers\/.*\.json$/.test(lower)) {
    notes.push('Polytone fluid_modifiers expressions preserved verbatim; verify custom math in Horizon.');
  }
  return notes;
}

export function migrateResourcePack(input, outDir, options = {}) {
  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  ensureNoOverlap(inputAbs, outAbs);

  const inspection = inspectResourcePack(input, { limits: options.limits });
  const gate = evaluateTranspileGate(inspection.license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: false,
  });

  if (!gate.allowed) {
    return {
      schemaVersion: RESOURCEPACK_MIGRATION_SCHEMA_VERSION,
      kind: RESOURCEPACK_MIGRATION_KIND,
      status: 'blocked',
      privateOnly: false,
      gate,
      targetFormat: null,
      targetFormatUnverified: true,
      summary: {
        migratedItemDefinitions: 0,
        migratedArmorMaterials: 0,
        streamedSoundsUpdated: 0,
        preservedCount: 0,
        unresolvedCount: 0,
        outputFileCount: 0,
      },
      migratedItems: [],
      migratedArmor: [],
      streamedSounds: [],
      diagnostics: [],
      unresolved: [],
      manifest: [],
    };
  }

  if (exists(outAbs) && !options.force) {
    throw new Error(`Output directory already exists (pass force: true to replace): ${outAbs}`);
  }
  if (exists(outAbs) && options.force) {
    fs.rmSync(outAbs, { recursive: true, force: true });
  }
  fs.mkdirSync(outAbs, { recursive: true });

  const targetFormat = Number.isInteger(options.targetFormat) && options.targetFormat > 0
    ? options.targetFormat
    : DEFAULT_TARGET_PACK_FORMAT;
  const targetFormatUnverified = !Number.isInteger(options.targetFormat);
  const autoStreamSounds = Boolean(options.autoStreamSounds);
  const privateOnly = Boolean(gate.privateOnlyMarker);

  const mat = materialize(input, options.limits);
  try {
    const packRoot = findPackRoot(mat.root);
    const allFiles = [];
    walkFiles(packRoot, (full) => {
      allFiles.push(toPosix(path.relative(packRoot, full)));
    });
    allFiles.sort(comparePaths);

    const writtenFiles = new Map();
    const migratedItems = [];
    const migratedArmor = [];
    const armorByMat = new Map(); // key: `${ns}:${mat}` -> { ns, mat, humanoid, leggings }
    const streamedSounds = [];
    const diagnostics = [];
    const unresolved = [];
    let preservedCount = 0;

    // Pre-scan oversized Ogg files if autoStreamSounds is requested
    const oversizedOggs = new Set();
    if (autoStreamSounds) {
      for (const rel of allFiles) {
        if (!rel.toLowerCase().endsWith('.ogg')) continue;
        const buf = fs.readFileSync(path.join(packRoot, rel));
        const info = readOggVorbisInfo(buf);
        const exceedsEffect = buf.length > RESOURCEPACK_LIMITS.soundEffectMaxBytes
          || (typeof info.durationSeconds === 'number' && info.durationSeconds > RESOURCEPACK_LIMITS.soundEffectMaxSeconds);
        const fitsStream = buf.length <= RESOURCEPACK_LIMITS.soundStreamMaxBytes
          && (typeof info.durationSeconds !== 'number' || info.durationSeconds <= RESOURCEPACK_LIMITS.soundStreamMaxSeconds);
        if (exceedsEffect && fitsStream) {
          oversizedOggs.add(rel);
        }
      }
    }

    for (const rel of allFiles) {
      const srcAbs = path.join(packRoot, rel);

      // 1. Upgrade pack.mcmeta
      if (rel === 'pack.mcmeta') {
        const raw = readText(srcAbs) ?? '{}';
        let doc;
        try {
          doc = JSON.parse(raw);
        } catch {
          unresolved.push('pack.mcmeta is malformed JSON and was copied verbatim.');
          writeOut(outAbs, rel, raw, writtenFiles);
          continue;
        }
        if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
          if (!doc.pack || typeof doc.pack !== 'object') doc.pack = {};
          doc.pack.pack_format = targetFormat;
          doc.pack.min_format = targetFormat;
          doc.pack.max_format = targetFormat;
          writeOut(outAbs, rel, stableJson(doc), writtenFiles);
          continue;
        }
      }

      // 2. Migrate models/item/*.json overrides -> items/*.json
      const itemModelMatch = rel.match(/^assets\/([^/]+)\/models\/item\/(.+)\.json$/);
      if (itemModelMatch) {
        const [, ns, itemPath] = itemModelMatch;
        const raw = readText(srcAbs) ?? '{}';
        let doc;
        try {
          doc = JSON.parse(raw);
        } catch {
          writeOut(outAbs, rel, raw, writtenFiles);
          unresolved.push(`${rel}: malformed JSON copied verbatim.`);
          continue;
        }
        if (doc && Array.isArray(doc.overrides) && doc.overrides.length > 0) {
          const baseModelId = `${ns}:item/${itemPath}`;
          const converted = convertOverridesToItemDefinition(baseModelId, doc.overrides);
          for (const note of converted.unresolved) {
            unresolved.push(`${rel}: ${note}`);
          }
          const itemDefRel = `assets/${ns}/items/${itemPath}.json`;
          writeOut(outAbs, itemDefRel, stableJson(converted.definition), writtenFiles);
          const cleaned = { ...doc };
          delete cleaned.overrides;
          writeOut(outAbs, rel, stableJson(cleaned), writtenFiles);
          migratedItems.push({ from: rel, to: itemDefRel, overrideCount: doc.overrides.length, migratedCount: converted.migratedCount });
          continue;
        }
      }

      // 3. Migrate vanilla textures/models/armor/*_layer_{1,2}.png -> equipment/
      // Note: optifine/cit/ armor layer names are intentionally preserved verbatim.
      const armorMatch = rel.match(/^assets\/([^/]+)\/textures\/models\/armor\/([^/]+)_layer_([12])\.png$/i);
      if (armorMatch) {
        const [, ns, matName, layer] = armorMatch;
        const key = `${ns}:${matName}`;
        if (!armorByMat.has(key)) {
          armorByMat.set(key, { ns, mat: matName, humanoid: false, leggings: false });
        }
        const entry = armorByMat.get(key);
        const destRel = layer === '1'
          ? `assets/${ns}/textures/entity/equipment/humanoid/${matName}.png`
          : `assets/${ns}/textures/entity/equipment/humanoid_leggings/${matName}.png`;
        if (layer === '1') entry.humanoid = true;
        else entry.leggings = true;
        writeOut(outAbs, destRel, fs.readFileSync(srcAbs), writtenFiles);
        continue;
      }

      // 4. Optional auto-stream rewrite in sounds.json
      const soundsMatch = rel.match(/^assets\/([^/]+)\/sounds\.json$/);
      if (soundsMatch && autoStreamSounds && oversizedOggs.size > 0) {
        const ns = soundsMatch[1];
        const raw = readText(srcAbs) ?? '{}';
        let doc;
        try {
          doc = JSON.parse(raw);
        } catch {
          writeOut(outAbs, rel, raw, writtenFiles);
          continue;
        }
        let changed = false;
        for (const entry of Object.values(doc)) {
          if (!entry || typeof entry !== 'object' || !Array.isArray(entry.sounds)) continue;
          for (let i = 0; i < entry.sounds.length; i += 1) {
            const item = entry.sounds[i];
            const soundObj = typeof item === 'string' ? { name: item } : item;
            if (!soundObj || typeof soundObj !== 'object' || typeof soundObj.name !== 'string') continue;
            const colon = soundObj.name.indexOf(':');
            const sNs = colon >= 0 ? soundObj.name.slice(0, colon) : ns;
            const sPath = colon >= 0 ? soundObj.name.slice(colon + 1) : soundObj.name;
            const oggRel = `assets/${sNs}/sounds/${sPath}.ogg`;
            if (oversizedOggs.has(oggRel) && soundObj.stream !== true) {
              entry.sounds[i] = { ...soundObj, stream: true };
              streamedSounds.push(oggRel);
              changed = true;
            }
          }
        }
        if (changed) {
          writeOut(outAbs, rel, stableJson(doc), writtenFiles);
          continue;
        }
      }

      // 5. Preserve Polytone, OptiFine/CIT/CEM/CTM/ETF/lightmap and all other files verbatim
      const buf = fs.readFileSync(srcAbs);
      if (/\.(json|jem|jpm|properties|mcmeta|txt)$/i.test(rel)) {
        const notes = diagnosePreservedFile(rel, buf.toString('utf8'));
        for (const note of notes) {
          diagnostics.push({ path: rel, message: note });
        }
      }
      if (/\/(?:polytone|optifine|emf|etf)\//i.test(rel)) {
        preservedCount += 1;
      }
      writeOut(outAbs, rel, buf, writtenFiles);
    }

    // Emit equipment/<mat>.json definitions for migrated vanilla armor materials
    for (const key of [...armorByMat.keys()].sort(comparePaths)) {
      const entry = armorByMat.get(key);
      const layers = {};
      if (entry.humanoid) layers.humanoid = [{ texture: `${entry.ns}:${entry.mat}` }];
      if (entry.leggings) layers.humanoid_leggings = [{ texture: `${entry.ns}:${entry.mat}` }];
      const eqRel = `assets/${entry.ns}/equipment/${entry.mat}.json`;
      writeOut(outAbs, eqRel, stableJson({ layers }), writtenFiles);
      migratedArmor.push({
        material: key,
        equipmentJson: eqRel,
        humanoid: entry.humanoid,
        humanoidLeggings: entry.leggings,
      });
    }

    const result = {
      schemaVersion: RESOURCEPACK_MIGRATION_SCHEMA_VERSION,
      kind: RESOURCEPACK_MIGRATION_KIND,
      status: unresolved.length > 0 ? 'partial' : 'migrated',
      privateOnly,
      gate,
      targetFormat,
      targetFormatUnverified,
      summary: {
        migratedItemDefinitions: migratedItems.length,
        migratedArmorMaterials: migratedArmor.length,
        streamedSoundsUpdated: [...new Set(streamedSounds)].length,
        preservedCount,
        unresolvedCount: unresolved.length,
        outputFileCount: writtenFiles.size + 1,
      },
      migratedItems: migratedItems.sort((a, b) => comparePaths(a.to, b.to)),
      migratedArmor,
      streamedSounds: [...new Set(streamedSounds)].sort(comparePaths),
      diagnostics: diagnostics.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.message, b.message)),
      unresolved: [...new Set(unresolved)].sort(comparePaths),
      manifest: [...writtenFiles.entries()]
        .sort(([a], [b]) => comparePaths(a, b))
        .map(([file, meta]) => ({ path: file, bytes: meta.bytes, sha256: meta.sha256 })),
    };

    const reportMd = resourcepackMigrationToText(result);
    writeOut(outAbs, 'RESOURCEPACK_PORTING.md', reportMd, writtenFiles);
    result.manifest = [...writtenFiles.entries()]
      .sort(([a], [b]) => comparePaths(a, b))
      .map(([file, meta]) => ({ path: file, bytes: meta.bytes, sha256: meta.sha256 }));
    result.summary.outputFileCount = result.manifest.length;

    return result;
  } finally {
    mat.cleanup();
  }
}

export function resourcepackMigrationToText(result) {
  const lines = [
    '# Resource Pack Migration Report',
    '',
    `Status: \`${result.status}\``,
    `Target pack format: \`${result.targetFormat ?? 'none'}\`${result.targetFormatUnverified ? ' *(unverified default; pass --target-format to override)*' : ''}`,
    `Output files: ${result.summary.outputFileCount}`,
    `Migrated item definitions: ${result.summary.migratedItemDefinitions}`,
    `Migrated armor materials: ${result.summary.migratedArmorMaterials}`,
    `Sounds updated to stream=true: ${result.summary.streamedSoundsUpdated}`,
    `Preserved Polytone/OptiFine files: ${result.summary.preservedCount}`,
    `Unresolved items: ${result.summary.unresolvedCount}`,
  ];
  if (result.privateOnly) {
    lines.push('', `> **PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE**`, `> ${PRIVATE_ONLY_DISCLAIMER}`);
  }
  if (result.migratedItems.length) {
    lines.push('', '## Migrated Item Definitions', '');
    for (const item of result.migratedItems) {
      lines.push(`- \`${item.from}\` -> \`${item.to}\` (${item.migratedCount}/${item.overrideCount} overrides)`);
    }
  }
  if (result.migratedArmor.length) {
    lines.push('', '## Migrated Armor Equipment', '');
    for (const armor of result.migratedArmor) {
      lines.push(`- \`${armor.material}\` -> \`${armor.equipmentJson}\``);
    }
  }
  if (result.streamedSounds.length) {
    lines.push('', '## Streamed Sounds Updated', '');
    for (const sound of result.streamedSounds) {
      lines.push(`- \`${sound}\` (\`"stream": true\`)`);
    }
  }
  if (result.diagnostics.length) {
    lines.push('', '## Preserved File Diagnostics', '');
    for (const diag of result.diagnostics) {
      lines.push(`- \`${diag.path}\`: ${diag.message}`);
    }
  }
  if (result.unresolved.length) {
    lines.push('', '## Unresolved Items', '');
    for (const item of result.unresolved) {
      lines.push(`- ${item}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function createResourcePackParityPlan(inspection, budgetResult = null, migrationResult = null) {
  const ins = inspection ?? {
    name: null,
    mcmeta: { present: false, valid: false, packFormat: null },
    license: { tier: 'unknown', file: null },
    detectedFeatures: [],
    shaders: { unsupportedCoreTargets: [] },
  };
  const cls = classifyResourcePack(ins);
  const rows = [];

  const isRestrictive = ins.license?.tier === 'unknown'
    || ins.license?.tier === 'all-rights-reserved'
    || ins.license?.tier === 'no-derivatives'
    || ins.license?.tier === 'non-commercial';
  rows.push({
    id: 'RP-LIC-001',
    category: 'licence',
    mappingStatus: isRestrictive ? 'partial' : 'supported',
    requirement: `Respect source resource pack licence tier (${ins.license?.tier ?? 'unknown'}).`,
    horizonTarget: 'RESOURCEPACK_PORTING.md licence gate',
    verification: 'Verify evaluateTranspileGate() decision and PRIVATE-USE-ONLY banner when restrictive.',
    originalEvidence: [ins.license?.file ? `licence file: ${ins.license.file}` : 'licence file: none'],
  });

  const mcmetaOk = Boolean(ins.mcmeta?.present && ins.mcmeta?.valid);
  rows.push({
    id: 'RP-META-001',
    category: 'metadata',
    mappingStatus: mcmetaOk ? 'supported' : 'unsupported',
    requirement: 'Validate pack.mcmeta format fields, overlays and filters for Horizon 26.3.',
    horizonTarget: 'pack.mcmeta',
    verification: 'Run `horizon-port resourcepack inspect <path> --json` and confirm mcmeta.valid: true.',
    originalEvidence: [`packFormat: ${ins.mcmeta?.packFormat ?? 'none'}`],
  });

  const budgetOk = budgetResult ? Boolean(budgetResult.valid && budgetResult.errors.length === 0) : null;
  rows.push({
    id: 'RP-BUDGET-001',
    category: 'budgets',
    mappingStatus: budgetOk === true ? 'supported' : budgetOk === false ? 'unsupported' : 'partial',
    requirement: 'Pass Horizon path safety, PNG (<=1024x512 armor/CEM), Ogg (<=4 MiB/90s effect or 24 MiB/20m stream) and 96-emissive caps.',
    horizonTarget: 'validateResourcePackBudgets()',
    verification: 'Run `horizon-port resourcepack validate <path> --json` and confirm valid: true with zero errors.',
    originalEvidence: [budgetResult ? `errors: ${budgetResult.errors.length}, warnings: ${budgetResult.warnings.length}` : 'budget check not supplied'],
  });

  const migOk = migrationResult ? migrationResult.status === 'migrated' : null;
  rows.push({
    id: 'RP-MIG-001',
    category: 'migration',
    mappingStatus: migOk === true ? 'supported' : 'partial',
    requirement: 'Migrate legacy 1.21 overrides and armor layers to 26.3 items/ and equipment/ layouts deterministically.',
    horizonTarget: 'migrateResourcePack()',
    verification: 'Run `horizon-port resourcepack migrate <path> --out <dir> --json` and verify RESOURCEPACK_PORTING.md.',
    originalEvidence: [migrationResult ? `status: ${migrationResult.status}` : 'migration result not supplied'],
  });

  if (cls.counts.no > 0 || (ins.shaders?.unsupportedCoreTargets?.length ?? 0) > 0) {
    rows.push({
      id: 'RP-GAP-001',
      category: 'compatibility',
      mappingStatus: 'unsupported',
      requirement: 'Acknowledge Horizon engine gaps (villager.hat metadata or unsupported shaders/core targets).',
      horizonTarget: 'Horizon 26.3 resource pack compatibility notes',
      verification: 'Inspect classifyResourcePack().gaps and confirm gaps are documented without claiming support.',
      originalEvidence: cls.gaps.length ? cls.gaps : ['unsupported feature detected'],
    });
  }

  rows.push({
    id: 'RP-RUNTIME-001',
    category: 'runtime',
    mappingStatus: 'partial',
    requirement: 'Verify visual and audio behaviour inside a Horizon 26.3 client run.',
    horizonTarget: 'horizon-launcher / Horizon client',
    verification: 'Load migrated pack in Horizon 26.3 and record observed visual/audio evidence.',
    originalEvidence: ['Horizon 26.3 runtime verification'],
  });

  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) byMappingStatus[row.mappingStatus] += 1;

  return {
    schemaVersion: 1,
    kind: 'horizon-port-parity-plan',
    mod: {
      id: ins.name ?? null,
      name: ins.name ?? null,
      version: ins.mcmeta?.packFormat !== null && ins.mcmeta?.packFormat !== undefined ? `pack_format-${ins.mcmeta.packFormat}` : null,
      loader: 'resourcepack',
      license: ins.license?.tier ?? null,
      manifest: mcmetaOk ? 'pack.mcmeta' : null,
    },
    classification: cls.verdict,
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
}
