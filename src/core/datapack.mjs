// Standalone Minecraft data pack inspection, classification, and optional
// horizon-port-pack-cli upgrade wrapper.
// References: [HORIZON-DATAPACK-UPGRADE], [HORIZON-MODPACKS-DOC], [HORIZON-CONTENT].
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize, resolveArchiveLimits } from './archive.mjs';
import { classifyLicense } from './inspect.mjs';
import { DATA_MIGRATION_RULES } from './data-migration.mjs';
import { comparePaths, exists, readText, relative, resolveToolExecutable, walkFiles } from './shared.mjs';

export const DATAPACK_SCHEMA_VERSION = 1;
export const DATAPACK_INSPECTION_KIND = 'horizon-port-datapack-inspection';
export const DATAPACK_CLASSIFICATION_KIND = 'horizon-port-datapack-classification';
export const DATAPACK_CLI_KIND = 'horizon-port-datapack-cli';

export const DATAPACK_TARGET_PACK_FORMAT = 121;

export const DATAPACK_WORLDGEN_CATEGORIES = Object.freeze([
  'biome',
  'carver',
  'configured_carver',
  'configured_feature',
  'density_function',
  'dimension',
  'dimension_type',
  'feature',
  'noise',
  'noise_settings',
  'placed_feature',
  'processor_list',
  'structure',
  'structure_set',
  'template_pool',
  'world_preset',
]);

export const DATAPACK_GAMEPLAY_CATEGORIES = Object.freeze([
  'advancement',
  'damage_type',
  'enchantment',
  'function',
  'item_modifier',
  'loot_table',
  'predicate',
  'recipe',
  'tags',
]);

export const DATAPACK_PLURAL_RENAMES = Object.freeze({
  ...DATA_MIGRATION_RULES.pluralToSingular,
  functions: 'function',
});

export const DATAPACK_TAG_PLURAL_RENAMES = Object.freeze({
  ...DATA_MIGRATION_RULES.tagPluralToSingular,
});

const WORLDGEN_SET = new Set(DATAPACK_WORLDGEN_CATEGORIES);
const MOD_MANIFEST_PATHS = [
  'fabric.mod.json',
  'quilt.mod.json',
  'META-INF/mods.toml',
  'META-INF/neoforge.mods.toml',
  'horizon-mod.toml',
];
const LICENSE_CANDIDATES = [
  'LICENSE',
  'LICENSE.md',
  'LICENSE.txt',
  'COPYING',
  'COPYING.txt',
  'README',
  'README.md',
  'README.txt',
];
const MAX_CLI_OUTPUT_BYTES = 16 * 1024;

function parsePackMcmeta(root) {
  const file = path.join(root, 'pack.mcmeta');
  if (!exists(file)) {
    return {
      present: false,
      valid: false,
      error: 'missing pack.mcmeta',
      packFormat: null,
      minFormat: null,
      maxFormat: null,
      supportedFormats: null,
      description: null,
      overlays: [],
      filter: null,
    };
  }
  let raw;
  try {
    raw = JSON.parse(readText(file));
  } catch (err) {
    return {
      present: true,
      valid: false,
      error: `invalid pack.mcmeta JSON: ${err.message}`,
      packFormat: null,
      minFormat: null,
      maxFormat: null,
      supportedFormats: null,
      description: null,
      overlays: [],
      filter: null,
    };
  }
  const pack = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw.pack : null;
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
    return {
      present: true,
      valid: false,
      error: 'pack.mcmeta missing "pack" object',
      packFormat: null,
      minFormat: null,
      maxFormat: null,
      supportedFormats: null,
      description: null,
      overlays: [],
      filter: null,
    };
  }
  const packFormat = typeof pack.pack_format === 'number' ? pack.pack_format : null;
  const minFormat = Array.isArray(pack.min_format) || typeof pack.min_format === 'number' ? pack.min_format : null;
  const maxFormat = Array.isArray(pack.max_format) || typeof pack.max_format === 'number' ? pack.max_format : null;
  const supportedFormats = pack.supported_formats ?? null;
  const description = typeof pack.description === 'string'
    ? pack.description
    : (pack.description && typeof pack.description === 'object' ? JSON.stringify(pack.description) : null);
  const overlays = Array.isArray(raw.overlays?.entries)
    ? raw.overlays.entries
      .filter((entry) => entry && typeof entry === 'object' && typeof entry.directory === 'string')
      .map((entry) => ({
        directory: entry.directory,
        formats: entry.formats ?? null,
        minFormat: entry.min_format ?? null,
        maxFormat: entry.max_format ?? null,
      }))
      .sort((a, b) => comparePaths(a.directory, b.directory))
    : [];
  const filter = raw.filter && typeof raw.filter === 'object' && Array.isArray(raw.filter.block)
    ? { blockCount: raw.filter.block.length }
    : null;
  return {
    present: true,
    valid: true,
    error: null,
    packFormat,
    minFormat,
    maxFormat,
    supportedFormats,
    description,
    overlays,
    filter,
  };
}

function detectDataPackLicense(root) {
  let detectedSource = null;
  let detectedText = '';
  for (const name of LICENSE_CANDIDATES) {
    const file = path.join(root, name);
    if (!exists(file)) continue;
    try {
      const text = readText(file).slice(0, 8192);
      const isLicenseFile = /^(LICENSE|COPYING)/i.test(name);
      const hint = extractLicenseHint(text);
      if (hint) {
        return { ...classifyLicense(hint), source: name, raw: hint };
      }
      if (isLicenseFile && !detectedSource) {
        detectedSource = name;
        detectedText = text;
      }
    } catch {
      // ignore unreadable candidate
    }
  }
  if (detectedSource && detectedText.trim()) {
    const classified = classifyLicense('unknown');
    return { ...classified, source: detectedSource, raw: null };
  }
  return { ...classifyLicense(null), source: null, raw: null };
}

function extractLicenseHint(text) {
  if (!text) return null;
  const patterns = [
    [/\bAll\s+Rights\s+Reserved\b/i, 'All Rights Reserved'],
    [/\bCreative\s+Commons[^\n]{0,40}\bNC\b|\bCC[-\s]BY[-\s]NC\b/i, 'CC-BY-NC'],
    [/\bCreative\s+Commons[^\n]{0,40}\bND\b|\bCC[-\s]BY[-\s]ND\b/i, 'CC-BY-ND'],
    [/\bGNU\s+Lesser\s+General\s+Public\s+License\s+version\s+3\b|\bLGPL-3\.0\b/i, 'LGPL-3.0'],
    [/\bGNU\s+General\s+Public\s+License\s+version\s+3\b|\bGPL-3\.0\b/i, 'GPL-3.0'],
    [/\bMozilla\s+Public\s+License\s+2\.0\b|\bMPL-2\.0\b/i, 'MPL-2.0'],
    [/\bApache\s+License[\s,]+Version\s+2\.0\b|\bApache-2\.0\b/i, 'Apache-2.0'],
    [/\bBSD\s+3-Clause\b|\bBSD-3-Clause\b/i, 'BSD-3-Clause'],
    [/\bBSD\s+2-Clause\b|\bBSD-2-Clause\b/i, 'BSD-2-Clause'],
    [/\bISC\s+License\b|\bLicense:\s*ISC\b/i, 'ISC'],
    [/\bMIT\s+License\b|\bPermission is hereby granted, free of charge\b|\bLicense:\s*MIT\b/i, 'MIT'],
    [/\bCC0[-\s]1\.0\b|\bPublic\s+Domain\b|\bUnlicense\b/i, 'CC0-1.0'],
  ];
  for (const [re, value] of patterns) {
    if (re.test(text)) return value;
  }
  return null;
}

function formatNumber(packMcmeta) {
  if (typeof packMcmeta.packFormat === 'number') return packMcmeta.packFormat;
  if (typeof packMcmeta.maxFormat === 'number') return packMcmeta.maxFormat;
  if (Array.isArray(packMcmeta.maxFormat) && typeof packMcmeta.maxFormat[0] === 'number') {
    return packMcmeta.maxFormat[0];
  }
  if (typeof packMcmeta.minFormat === 'number') return packMcmeta.minFormat;
  if (Array.isArray(packMcmeta.minFormat) && typeof packMcmeta.minFormat[0] === 'number') {
    return packMcmeta.minFormat[0];
  }
  return null;
}

function detectLegacyWorldgenSchema(category, json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
  if (category === 'noise') {
    return Object.prototype.hasOwnProperty.call(json, 'firstOctave')
      || Object.prototype.hasOwnProperty.call(json, 'amplitudes');
  }
  if (category === 'density_function') {
    return hasLegacyDensityKeys(json);
  }
  if (category === 'noise_settings') {
    return Object.prototype.hasOwnProperty.call(json, 'surface_rule')
      || (json.noise && (Object.prototype.hasOwnProperty.call(json.noise, 'size_horizontal')
        || Object.prototype.hasOwnProperty.call(json.noise, 'size_vertical')))
      || Boolean(json.noise_router && (
        Object.prototype.hasOwnProperty.call(json.noise_router, 'barrier')
        || Object.prototype.hasOwnProperty.call(json.noise_router, 'vein_toggle')
        || Object.prototype.hasOwnProperty.call(json.noise_router, 'preliminary_surface_level')
      ));
  }
  if (category === 'biome') {
    return Object.prototype.hasOwnProperty.call(json, 'spawners')
      || Object.prototype.hasOwnProperty.call(json, 'spawn_costs')
      || Object.prototype.hasOwnProperty.call(json, 'creature_spawn_probability');
  }
  if (category === 'placed_feature') {
    return Array.isArray(json.placement)
      && json.placement.some((entry) => entry && typeof entry === 'object' && entry.type === 'minecraft:random_offset');
  }
  if (category === 'dimension_type') {
    return Boolean(json.bed_rule && typeof json.bed_rule === 'object'
      && Object.prototype.hasOwnProperty.call(json.bed_rule, 'explodes'));
  }
  if (category === 'configured_feature' || category === 'configured_carver') {
    return true;
  }
  return false;
}

function hasLegacyDensityKeys(node) {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasLegacyDensityKeys);
  const legacyTypes = new Set([
    'minecraft:invert',
    'minecraft:y_clamped_gradient',
    'minecraft:shifted_noise',
    'minecraft:flat_cache',
    'minecraft:cache_2d',
    'minecraft:cache_once',
    'minecraft:cache_all_in_cell',
    'minecraft:end_islands',
    'invert',
    'y_clamped_gradient',
    'shifted_noise',
    'flat_cache',
    'cache_2d',
    'cache_once',
    'cache_all_in_cell',
    'end_islands',
  ]);
  if (typeof node.type === 'string' && legacyTypes.has(node.type)) return true;
  if (Object.prototype.hasOwnProperty.call(node, 'argument')
    || Object.prototype.hasOwnProperty.call(node, 'argument1')
    || Object.prototype.hasOwnProperty.call(node, 'argument2')) {
    return true;
  }
  return Object.values(node).some(hasLegacyDensityKeys);
}

function incrementCount(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

function sortRecord(obj) {
  const out = {};
  for (const key of Object.keys(obj).sort(comparePaths)) {
    out[key] = obj[key];
  }
  return out;
}

export function inspectDataPack(input, options = {}) {
  const inputAbs = path.resolve(String(input));
  if (!exists(inputAbs)) {
    throw new Error(`Data pack path not found: ${inputAbs}`);
  }
  const limits = resolveArchiveLimits(options.limits ?? {});
  const mat = materialize(inputAbs, limits);
  try {
    const root = mat.root;
    const packMcmeta = parsePackMcmeta(root);
    const license = detectDataPackLicense(root);
    const modManifests = MOD_MANIFEST_PATHS.filter((rel) => exists(path.join(root, rel))).sort(comparePaths);
    const dataDir = path.join(root, 'data');
    const hasDataDir = exists(dataDir);

    const namespaces = new Set();
    const worldgen = {};
    const gameplay = {};
    const mcfunctions = [];
    const pluralRenamesNeeded = new Set();
    const worldgenRenamesNeeded = new Set();
    const worldPresets = [];
    const legacyWorldgenFiles = [];
    const jsonErrors = [];
    let fileCount = 0;

    if (hasDataDir) {
      const files = [];
      walkFiles(dataDir, (file) => {
        files.push({ file, rel: `data/${relative(dataDir, file)}` });
      });
      files.sort((a, b) => comparePaths(a.rel, b.rel));
      fileCount = files.length;

      for (const entry of files) {
        const parts = entry.rel.split('/');
        if (parts.length < 4) continue;
        const ns = parts[1];
        const category = parts[2];
        const rest = parts.slice(3);
        namespaces.add(ns);

        if (category === 'worldgen' && rest.length >= 2) {
          const wgCategory = rest[0];
          incrementCount(worldgen, wgCategory);
          if (wgCategory === 'world_preset') {
            worldPresets.push(entry.rel);
          }
          if (wgCategory === 'configured_feature' || wgCategory === 'configured_carver') {
            worldgenRenamesNeeded.add(`${wgCategory} -> ${DATA_MIGRATION_RULES.worldgenRenames[wgCategory]}`);
          }
          if (WORLDGEN_SET.has(wgCategory) && entry.rel.toLowerCase().endsWith('.json')) {
            try {
              const parsed = JSON.parse(readText(entry.file));
              if (detectLegacyWorldgenSchema(wgCategory, parsed)) {
                legacyWorldgenFiles.push(entry.rel);
              }
            } catch (err) {
              jsonErrors.push({ path: entry.rel, error: err.message });
            }
          }
          continue;
        }

        if (category === 'tags' && rest.length >= 2) {
          const tagCat = rest[0] === 'worldgen' && rest.length >= 3 ? `worldgen/${rest[1]}` : rest[0];
          incrementCount(gameplay, `tags/${tagCat}`);
          const renamed = DATAPACK_TAG_PLURAL_RENAMES[tagCat];
          if (renamed) {
            pluralRenamesNeeded.add(`tags/${tagCat} -> tags/${renamed}`);
          }
          continue;
        }

        if (DATAPACK_PLURAL_RENAMES[category]) {
          pluralRenamesNeeded.add(`${category} -> ${DATAPACK_PLURAL_RENAMES[category]}`);
          incrementCount(gameplay, category);
        } else {
          incrementCount(gameplay, category);
        }

        if ((category === 'function' || category === 'functions') && entry.rel.toLowerCase().endsWith('.mcfunction')) {
          mcfunctions.push(entry.rel);
        }
      }
    }

    const numericFormat = formatNumber(packMcmeta);
    const needsWorldgenUpgrade = legacyWorldgenFiles.length > 0
      || worldgenRenamesNeeded.size > 0
      || (numericFormat !== null && numericFormat < DATAPACK_TARGET_PACK_FORMAT);
    const isStandaloneDataPack = packMcmeta.present && hasDataDir && modManifests.length === 0;
    const schemaEra = numericFormat === null
      ? 'unknown'
      : (numericFormat >= DATAPACK_TARGET_PACK_FORMAT && legacyWorldgenFiles.length === 0 && worldgenRenamesNeeded.size === 0 && pluralRenamesNeeded.size === 0
        ? '26.3'
        : '26.2-or-earlier');

    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_INSPECTION_KIND,
      source: {
        name: path.basename(inputAbs),
        type: mat.sourceType === 'archive' ? 'zip' : 'directory',
      },
      isStandaloneDataPack,
      hasDataDir,
      modManifests,
      packMcmeta,
      license,
      namespaces: [...namespaces].sort(comparePaths),
      fileCount,
      worldgen: sortRecord(worldgen),
      gameplay: sortRecord(gameplay),
      mcfunctions: mcfunctions.sort(comparePaths),
      worldPresets: worldPresets.sort(comparePaths),
      legacyWorldgenFiles: legacyWorldgenFiles.sort(comparePaths),
      pluralRenamesNeeded: [...pluralRenamesNeeded].sort(comparePaths),
      worldgenRenamesNeeded: [...worldgenRenamesNeeded].sort(comparePaths),
      jsonErrors,
      schemaEra,
      needsWorldgenUpgrade,
      targetPackFormat: DATAPACK_TARGET_PACK_FORMAT,
    };
  } finally {
    mat.cleanup();
  }
}

export function classifyDataPack(inspection) {
  if (!inspection || typeof inspection !== 'object') {
    throw new Error('classifyDataPack requires an inspection object');
  }
  const reasons = [];
  if (!inspection.packMcmeta?.present) {
    reasons.push('Missing pack.mcmeta at data pack root.');
  } else if (!inspection.packMcmeta?.valid) {
    reasons.push(`Invalid pack.mcmeta: ${inspection.packMcmeta.error}.`);
  }
  if (!inspection.hasDataDir) {
    reasons.push('Missing data/ directory.');
  }
  if (!inspection.packMcmeta?.present || !inspection.packMcmeta?.valid || !inspection.hasDataDir) {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_CLASSIFICATION_KIND,
      label: "Doesn't-run",
      score: 0,
      reasons,
      license: inspection.license ?? classifyLicense(null),
      summary: {
        schemaEra: inspection.schemaEra ?? 'unknown',
        needsWorldgenUpgrade: Boolean(inspection.needsWorldgenUpgrade),
        pluralRenameCount: inspection.pluralRenamesNeeded?.length ?? 0,
        worldgenRenameCount: inspection.worldgenRenamesNeeded?.length ?? 0,
        worldPresetCount: inspection.worldPresets?.length ?? 0,
        mcfunctionCount: inspection.mcfunctions?.length ?? 0,
        jsonErrorCount: inspection.jsonErrors?.length ?? 0,
      },
    };
  }

  let score = 100;
  let partial = false;

  if (inspection.worldPresets?.length > 0) {
    partial = true;
    score -= 20;
    reasons.push(`Contains ${inspection.worldPresets.length} world_preset file(s), which are unsupported in Horizon.`);
  }
  if (inspection.legacyWorldgenFiles?.length > 0 || inspection.worldgenRenamesNeeded?.length > 0) {
    partial = true;
    score -= 25;
    reasons.push(`Contains 26.2-era worldgen definitions requiring 26.2 to 26.3 upgrade (${inspection.legacyWorldgenFiles.length} legacy file(s), ${inspection.worldgenRenamesNeeded.length} directory rename(s)).`);
  }
  if (inspection.pluralRenamesNeeded?.length > 0) {
    partial = true;
    score -= 10;
    reasons.push(`Contains ${inspection.pluralRenamesNeeded.length} plural directory rename(s) for singular 26.3 paths.`);
  }
  if (inspection.mcfunctions?.length > 0) {
    partial = true;
    score -= 10;
    reasons.push(`Contains ${inspection.mcfunctions.length} .mcfunction file(s) requiring command and path migration audit.`);
  }
  if (inspection.jsonErrors?.length > 0) {
    partial = true;
    score -= 15;
    reasons.push(`Contains ${inspection.jsonErrors.length} malformed JSON file(s).`);
  }
  if (inspection.schemaEra === '26.2-or-earlier' && !partial) {
    partial = true;
    score -= 10;
    reasons.push(`pack.mcmeta format predates Horizon target pack_format ${DATAPACK_TARGET_PACK_FORMAT}.`);
  }
  if (!partial) {
    reasons.push('Standalone 26.3-ready data pack structure with no detected upgrades or unsupported world_preset entries.');
  }
  const boundedScore = Math.max(0, Math.min(100, score));
  return {
    schemaVersion: DATAPACK_SCHEMA_VERSION,
    kind: DATAPACK_CLASSIFICATION_KIND,
    label: partial ? 'Partly' : 'Works',
    score: boundedScore,
    reasons,
    license: inspection.license ?? classifyLicense(null),
    summary: {
      schemaEra: inspection.schemaEra ?? 'unknown',
      needsWorldgenUpgrade: Boolean(inspection.needsWorldgenUpgrade),
      pluralRenameCount: inspection.pluralRenamesNeeded?.length ?? 0,
      worldgenRenameCount: inspection.worldgenRenamesNeeded?.length ?? 0,
      worldPresetCount: inspection.worldPresets?.length ?? 0,
      mcfunctionCount: inspection.mcfunctions?.length ?? 0,
      jsonErrorCount: inspection.jsonErrors?.length ?? 0,
    },
  };
}

function boundText(text, maxBytes = MAX_CLI_OUTPUT_BYTES) {
  const buf = Buffer.from(String(text ?? ''), 'utf8');
  if (buf.length <= maxBytes) return buf.toString('utf8');
  return `${buf.subarray(0, maxBytes).toString('utf8')}\n... (truncated)`;
}

function redactPaths(text, pairs) {
  let out = String(text ?? '');
  for (const [abs, label] of pairs) {
    if (!abs) continue;
    out = out.split(abs).join(label);
  }
  return out;
}

export function runHorizonDatapackUpgrade(input, outDir, options = {}) {
  if (!input) throw new Error('runHorizonDatapackUpgrade requires an input path');
  if (!outDir) throw new Error('runHorizonDatapackUpgrade requires an output directory');
  const env = options.env ?? process.env;
  const timeout = options.timeout ?? 30000;
  const configuredBinary = options.binary ?? env.HORIZON_PORT_PACK_CLI_BIN ?? null;
  const binary = configuredBinary
    ? (exists(configuredBinary) ? configuredBinary : null)
    : resolveToolExecutable('horizon-port-pack-cli', env);

  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  const redactPairs = [
    [inputAbs, '<input>'],
    [outAbs, '<out>'],
  ];

  if (!binary) {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_CLI_KIND,
      status: 'blocked',
      exitCode: null,
      binary: null,
      input: path.basename(inputAbs),
      outputDir: path.basename(outAbs),
      detail: 'horizon-port-pack-cli not found on PATH or via HORIZON_PORT_PACK_CLI_BIN. Use the built-in pure-JS upgrader instead.',
      stdout: '',
      stderr: '',
      fallback: {
        mode: 'builtin-upgrader',
        missingTool: 'horizon-port-pack-cli',
      },
    };
  }

  const args = ['upgrade-datapack', inputAbs, '--out', outAbs];
  if (options.force) args.push('--force');
  const res = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout,
    env,
    maxBuffer: 2 * 1024 * 1024,
  });

  const stdout = boundText(redactPaths((res.stdout ?? '').trim(), redactPairs));
  const stderr = boundText(redactPaths((res.stderr ?? '').trim(), redactPairs));

  if (res.error?.code === 'ETIMEDOUT') {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_CLI_KIND,
      status: 'timed-out',
      exitCode: null,
      binary: path.basename(binary),
      input: path.basename(inputAbs),
      outputDir: path.basename(outAbs),
      detail: `horizon-port-pack-cli timed out after ${timeout} ms`,
      stdout,
      stderr,
    };
  }
  if (res.error) {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_CLI_KIND,
      status: 'failed',
      exitCode: null,
      binary: path.basename(binary),
      input: path.basename(inputAbs),
      outputDir: path.basename(outAbs),
      detail: `horizon-port-pack-cli failed to execute (${res.error.code ?? 'spawn error'})`,
      stdout,
      stderr,
    };
  }
  if (res.status !== 0) {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_CLI_KIND,
      status: 'failed',
      exitCode: res.status,
      binary: path.basename(binary),
      input: path.basename(inputAbs),
      outputDir: path.basename(outAbs),
      detail: stderr.split(/\r?\n/)[0] || `horizon-port-pack-cli exited with status ${res.status}`,
      stdout,
      stderr,
    };
  }
  return {
    schemaVersion: DATAPACK_SCHEMA_VERSION,
    kind: DATAPACK_CLI_KIND,
    status: 'passed',
    exitCode: 0,
    binary: path.basename(binary),
    input: path.basename(inputAbs),
    outputDir: path.basename(outAbs),
    detail: stdout.split(/\r?\n/)[0] || 'horizon-port-pack-cli upgrade-datapack succeeded',
    stdout,
    stderr,
  };
}
