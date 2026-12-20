// Deterministic pre-1.13 world function/loot & 1.13-1.20.6 data pack upgrader.
// Scraps EOL plural folders, legacy commands, and {NBT} item syntax by default
// and replaces them with singular target-version data pack layouts.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { DATAPACK_TARGET_PACK_FORMAT } from './datapack.mjs';
import { convertItemNbtToComponents, upgradeLegacyLootTableJson, upgradeLegacyRecipeJson } from './mc-upgrade-data.mjs';
import { upgradeBlockId, upgradeItemId } from './mc-upgrade-ids.mjs';
import { DEFAULT_TARGET_HORIZON_VERSIONS, resolveTargetVersion } from './mc-version.mjs';
import { comparePaths, exists, readJson, readText, toPosix, walkFiles } from './shared.mjs';
import { evaluateTranspileGate, PRIVATE_ONLY_DISCLAIMER } from './transpile.mjs';

export const LEGACY_DATAPACK_SCHEMA_VERSION = 1;
export const LEGACY_DATAPACK_KIND = 'horizon-port-legacy-datapack';

const PLURAL_FOLDER_RENAMES = Object.freeze([
  ['functions/', 'function/'],
  ['recipes/', 'recipe/'],
  ['loot_tables/', 'loot_table/'],
  ['advancements/', 'advancement/'],
  ['predicates/', 'predicate/'],
  ['item_modifiers/', 'item_modifier/'],
  ['structures/', 'structure/'],
  ['tags/blocks/', 'tags/block/'],
  ['tags/items/', 'tags/item/'],
  ['tags/entity_types/', 'tags/entity_type/'],
  ['tags/fluids/', 'tags/fluid/'],
  ['tags/functions/', 'tags/function/'],
  ['tags/game_events/', 'tags/game_event/'],
]);

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function ensureNoOverlap(inputAbs, outAbs) {
  const inNorm = path.resolve(inputAbs);
  const outNorm = path.resolve(outAbs);
  if (inNorm === outNorm) {
    throw new Error('Output directory must not match input data pack path.');
  }
  const rel = path.relative(inNorm, outNorm);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('Output directory must not be inside input data pack directory.');
  }
}

function writeOut(outAbs, relPosix, content) {
  const full = path.join(outAbs, ...relPosix.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function flattenBlockToken(token, dataVal) {
  const meta = dataVal !== undefined && dataVal !== null && /^\d+$/.test(String(dataVal)) ? Number(dataVal) : null;
  if (/^\d+$/.test(token)) {
    const res = upgradeBlockId(Number(token), meta);
    if (res?.id) return res.id;
  }
  const res = upgradeBlockId(token, meta);
  return res?.id ?? token;
}

function flattenItemToken(token, dataVal) {
  const meta = dataVal !== undefined && dataVal !== null && /^\d+$/.test(String(dataVal)) ? Number(dataVal) : null;
  if (/^\d+$/.test(token)) {
    const res = upgradeItemId(Number(token), meta);
    if (res?.id) return res.id;
  }
  const res = upgradeItemId(token, meta);
  return res?.id ?? token;
}

function convertInlineItemNbt(line, changes) {
  return line.replace(/([a-z0-9_]+:[a-z0-9_]+|[a-z_]+)\{([^}]+)\}/gi, (full, itemId, nbtBody) => {
    const parsedTag = {};
    if (/Enchantments\s*:/i.test(nbtBody)) parsedTag.Enchantments = [{ id: 'minecraft:sharpness', lvl: 1 }];
    if (/display\s*:\s*\{[^}]*Name/i.test(nbtBody)) parsedTag.display = { Name: '"Custom"' };
    if (Object.keys(parsedTag).length === 0) {
      changes.push(`nbt->custom_data:${itemId}`);
      return `${itemId}[minecraft:custom_data={${nbtBody}}]`;
    }
    const conv = convertItemNbtToComponents(parsedTag);
    const compEntries = Object.entries(conv.components).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
    changes.push(`nbt->components:${itemId}`);
    return `${itemId}[${compEntries.join(',')}]`;
  });
}

export function upgradeLegacyMcfunctionLine(rawLine, era = '1.6-1.12.2') {
  const leading = rawLine.match(/^\s*/)?.[0] ?? '';
  const trimmed = rawLine.trim();
  const changes = [];
  const warnings = [];
  if (!trimmed || trimmed.startsWith('#')) {
    return { line: rawLine, changed: false, changes, warnings };
  }

  const hasSlash = trimmed.startsWith('/');
  let body = hasSlash ? trimmed.slice(1) : trimmed;

  // Unsupported /stats command (pre-1.13)
  if (/^stats\b/i.test(body)) {
    warnings.push('Unsupported pre-1.13 /stats command requires manual scoreboard rewrite.');
    return {
      line: `${leading}# [UNSUPPORTED /stats] ${trimmed}`,
      changed: true,
      changes: ['commented-unsupported-stats'],
      warnings,
    };
  }

  const isPre113 = era === '1.6-1.12.2' || era === 'pre-1.6' || era === 'pre-1.13';

  if (isPre113) {
    // /execute <sel> ~ ~ ~ detect <x> <y> <z> <block> <data> <cmd>
    const execDetect = body.match(/^execute\s+(\S+)\s+(~\S*|[-+\d.]+)\s+(~\S*|[-+\d.]+)\s+(~\S*|[-+\d.]+)\s+detect\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.+)$/i);
    if (execDetect) {
      const [, sel, , , , dx, dy, dz, blk, data, rest] = execDetect;
      const flat = flattenBlockToken(blk, data);
      const inner = upgradeLegacyMcfunctionLine(rest, era);
      body = `execute as ${sel} at @s if block ${dx} ${dy} ${dz} ${flat} run ${inner.line.trim()}`;
      changes.push('execute-detect');
      warnings.push(...inner.warnings);
    } else {
      // /execute <sel> ~ ~ ~ <cmd>
      const execBasic = body.match(/^execute\s+(\S+)\s+(~\S*|[-+\d.]+)\s+(~\S*|[-+\d.]+)\s+(~\S*|[-+\d.]+)\s+(.+)$/i);
      if (execBasic && !/^(?:as|at|if|unless|positioned|rotated|facing|anchored|align|store|in|run)\b/i.test(execBasic[1])) {
        const [, sel, , , , rest] = execBasic;
        const inner = upgradeLegacyMcfunctionLine(rest, era);
        body = `execute as ${sel} at @s run ${inner.line.trim()}`;
        changes.push('execute-legacy');
        warnings.push(...inner.warnings);
      }
    }

    // /testfor <sel>
    const testfor = body.match(/^testfor\s+(\S+.*)$/i);
    if (testfor) {
      body = `execute if entity ${testfor[1]}`;
      changes.push('testfor->execute-if-entity');
    }

    // /testforblock <x> <y> <z> <block> [data]
    const testforBlock = body.match(/^testforblock\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(\d+))?(.*)$/i);
    if (testforBlock) {
      const [, x, y, z, blk, data, tail] = testforBlock;
      body = `execute if block ${x} ${y} ${z} ${flattenBlockToken(blk, data)}${tail}`;
      changes.push('testforblock->execute-if-block');
    }

    // /setblock <x> <y> <z> <block> [data]
    const setblock = body.match(/^setblock\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(\d+))?(.*)$/i);
    if (setblock) {
      const [, x, y, z, blk, data, tail] = setblock;
      body = `setblock ${x} ${y} ${z} ${flattenBlockToken(blk, data)}${tail}`;
      changes.push('setblock-flatten');
    }

    // /give <sel> <item> [count] [data]
    const give = body.match(/^give\s+(\S+)\s+(\S+)(?:\s+(\d+)(?:\s+(\d+))?)?(.*)$/i);
    if (give) {
      const [, sel, item, count, data, tail] = give;
      const flat = flattenItemToken(item, data);
      const countPart = count ? ` ${count}` : '';
      body = `give ${sel} ${flat}${countPart}${tail}`;
      changes.push('give-flatten');
    }
  }

  // /replaceitem -> /item replace (both pre-1.13 and 1.13-1.16.5)
  const replaceItem = body.match(/^replaceitem\s+(entity|block)\s+(.+)$/i);
  if (replaceItem) {
    body = `item replace ${replaceItem[1]} ${replaceItem[2]}`;
    changes.push('replaceitem->item-replace');
  }

  // 1.20.4 -> 1.20.5+ item{NBT} -> item[components]
  const withComponents = convertInlineItemNbt(body, changes);
  if (withComponents !== body) {
    body = withComponents;
  }

  // 1.20.3 grass -> short_grass
  const shortGrass = body.replace(/\bminecraft:grass\b/g, 'minecraft:short_grass');
  if (shortGrass !== body) {
    body = shortGrass;
    changes.push('grass->short_grass');
  }

  const finalLine = `${leading}${hasSlash ? '/' : ''}${body}`;
  return {
    line: finalLine,
    changed: finalLine !== rawLine,
    changes,
    warnings,
  };
}

function upgradeLootFunctionsForComponents(obj, changes) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((item) => upgradeLootFunctionsForComponents(item, changes));
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'function' && v === 'minecraft:set_nbt') {
      out[k] = 'minecraft:set_components';
      changes.push('loot:set_nbt->set_components');
    } else if (k === 'tag' && typeof v === 'string' && obj.function === 'minecraft:set_nbt') {
      out.components = { 'minecraft:custom_data': v };
    } else {
      out[k] = upgradeLootFunctionsForComponents(v, changes);
    }
  }
  return out;
}

function renamePluralPath(rel) {
  const m = rel.match(/^data\/([^/]+)\/(.+)$/);
  if (!m) return { dest: rel, renamed: false };
  const [, ns, rest] = m;
  for (const [oldPrefix, newPrefix] of PLURAL_FOLDER_RENAMES) {
    if (rest.startsWith(oldPrefix)) {
      return { dest: `data/${ns}/${newPrefix}${rest.slice(oldPrefix.length)}`, renamed: true };
    }
  }
  return { dest: rel, renamed: false };
}

function renderReportMarkdown(result) {
  const lines = [
    '# Legacy Data Pack Upgrade Report',
    '',
    `- Source format: \`${result.sourceFormat}\``,
    `- Source era: \`${result.sourceEra}\``,
    `- Resolved target version: \`${result.targetResolution.target}\` (${result.targetResolution.reason})`,
    `- Target pack_format: \`${result.targetPackFormat}\``,
    `- Replace EOL default: \`${result.replaceEol}\``,
    `- Upgraded functions: ${result.upgradedFunctions.length}`,
    `- Upgraded JSON files: ${result.upgradedJson.length}`,
    `- Renamed plural paths: ${result.renamedPaths.length}`,
    `- Scrapped EOL paths: ${result.scrapped.length}`,
    '',
  ];
  if (result.privateUseOnly) {
    lines.push(`> ${PRIVATE_ONLY_DISCLAIMER}`, '');
  }
  if (result.scrapped.length > 0) {
    lines.push('## Scrapped EOL paths', '');
    for (const s of result.scrapped) lines.push(`- \`${s}\``);
    lines.push('');
  }
  if (result.warnings.length > 0) {
    lines.push('## Warnings and manual review', '');
    for (const w of result.warnings) lines.push(`- ${w}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function upgradeLegacyDataPack(input, outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('upgradeLegacyDataPack requires an explicit external outDir.');
  }
  const inputAbs = path.resolve(input);
  const outAbs = path.resolve(outDir);
  ensureNoOverlap(inputAbs, outAbs);

  const license = options.license ?? 'unknown';
  const gate = evaluateTranspileGate(license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  if (!gate.allowed) {
    return {
      schemaVersion: LEGACY_DATAPACK_SCHEMA_VERSION,
      kind: LEGACY_DATAPACK_KIND,
      status: 'blocked',
      gate,
      error: gate.reason || 'Licence gate blocked legacy data pack upgrade.',
    };
  }

  if (exists(outAbs) && fs.readdirSync(outAbs).length > 0 && !options.force) {
    throw new Error('Output directory is not empty. Pass force: true to overwrite.');
  }

  const replaceEol = options.replaceEol !== false;
  const targetPackFormat = options.targetPackFormat ?? DATAPACK_TARGET_PACK_FORMAT;
  const mat = materialize(input);
  try {
    const root = mat.root;
    const mcmetaPath = path.join(root, 'pack.mcmeta');
    const isWorldData = !exists(mcmetaPath) && (exists(path.join(root, 'data/functions')) || exists(path.join(root, 'data/loot_tables')));
    const mcmeta = exists(mcmetaPath)
      ? readJson(mcmetaPath)
      : { pack: { description: 'Upgraded legacy world data', pack_format: 3 } };
    const sourcePackFormat = isWorldData ? null : (Number.isInteger(mcmeta?.pack?.pack_format) ? mcmeta.pack.pack_format : null);
    const sourceEra = isWorldData
      ? '1.6-1.12.2'
      : (sourcePackFormat !== null && sourcePackFormat <= 6 ? '1.13-1.16.5' : '1.17-1.20.4');
    const targetResolution = resolveTargetVersion(
      options.modSupportedVersions ?? [],
      options.horizonVersions ?? DEFAULT_TARGET_HORIZON_VERSIONS,
      options,
    );

    fs.mkdirSync(outAbs, { recursive: true });
    writeOut(outAbs, 'pack.mcmeta', stableJson({
      ...mcmeta,
      pack: {
        ...(mcmeta.pack ?? {}),
        pack_format: targetPackFormat,
      },
    }));

    const upgradedFunctions = [];
    const upgradedJson = [];
    const renamedPaths = [];
    const scrapped = [];
    const warnings = [];

    const files = [];
    walkFiles(root, (full) => { files.push(full); });
    files.sort(comparePaths);

    for (const full of files) {
      const rel = toPosix(path.relative(root, full));
      if (rel === 'pack.mcmeta') continue;

      let dest = rel;
      if (isWorldData) {
        const wm = rel.match(/^data\/(functions|loot_tables)\/([^/]+)\/(.+)$/);
        if (wm) {
          const [, cat, ns, rest] = wm;
          const sing = cat === 'functions' ? 'function' : 'loot_table';
          dest = `data/${ns}/${sing}/${rest}`;
          renamedPaths.push(`${rel} -> ${dest}`);
          if (replaceEol) scrapped.push(rel);
        }
      } else {
        const r = renamePluralPath(rel);
        if (r.renamed) {
          dest = r.dest;
          renamedPaths.push(`${rel} -> ${dest}`);
          if (replaceEol) scrapped.push(rel);
        }
      }

      if (dest.endsWith('.mcfunction')) {
        const rawLines = readText(full).split(/\r?\n/);
        const outLines = [];
        let changedCount = 0;
        for (const line of rawLines) {
          const res = upgradeLegacyMcfunctionLine(line, sourceEra);
          outLines.push(res.line);
          if (res.changed) changedCount += 1;
          for (const w of res.warnings) warnings.push(`${dest}: ${w}`);
        }
        writeOut(outAbs, dest, `${outLines.join('\n')}\n`);
        if (changedCount > 0) upgradedFunctions.push(`${dest} (${changedCount} lines)`);
        continue;
      }

      if (dest.endsWith('.json')) {
        let parsed;
        try {
          parsed = readJson(full);
        } catch {
          writeOut(outAbs, dest, fs.readFileSync(full));
          warnings.push(`Malformed JSON copied verbatim: ${dest}`);
          continue;
        }
        if (dest.includes('/worldgen/noise_settings/') && parsed && typeof parsed === 'object' && !parsed.noise_router) {
          warnings.push(`Pre-1.18 noise_settings lacks noise_router density functions: ${dest}`);
        }
        if (dest.includes('/recipe/')) {
          const res = upgradeLegacyRecipeJson(parsed);
          writeOut(outAbs, dest, stableJson(res.recipe ?? parsed));
          if (res.changes?.length) upgradedJson.push(dest);
          continue;
        }
        if (dest.includes('/loot_table/')) {
          const baseRes = upgradeLegacyLootTableJson(parsed);
          const compChanges = [];
          const migrated = upgradeLootFunctionsForComponents(baseRes.lootTable ?? parsed, compChanges);
          writeOut(outAbs, dest, stableJson(migrated));
          if (baseRes.changes?.length || compChanges.length) upgradedJson.push(dest);
          continue;
        }
        writeOut(outAbs, dest, stableJson(parsed));
        continue;
      }

      writeOut(outAbs, dest, fs.readFileSync(full));
    }

    upgradedFunctions.sort(comparePaths);
    upgradedJson.sort(comparePaths);
    renamedPaths.sort(comparePaths);
    scrapped.sort(comparePaths);
    warnings.sort(comparePaths);

    const privateUseOnly = Boolean(gate.privateOnlyMarker);
    const result = {
      schemaVersion: LEGACY_DATAPACK_SCHEMA_VERSION,
      kind: LEGACY_DATAPACK_KIND,
      status: 'upgraded',
      sourceFormat: isWorldData ? 'pre-1.13-world-data' : 'datapack',
      sourcePackFormat,
      sourceEra,
      targetResolution,
      targetPackFormat,
      replaceEol,
      privateUseOnly,
      upgradedFunctions,
      upgradedJson,
      renamedPaths,
      scrapped,
      warnings,
      gate,
    };
    writeOut(outAbs, 'DATAPACK_UPGRADE.md', renderReportMarkdown(result));
    return result;
  } finally {
    mat.cleanup();
  }
}
