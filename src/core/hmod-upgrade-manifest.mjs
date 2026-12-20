// Deterministic Horizon manifest, Cargo.toml, SDK pin, and retired-layout upgrader.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { validateHmodLayout } from './hmod.mjs';
import { RETIRED_HORIZON_FILES } from './hmod-upgrade-audit.mjs';
import { asText } from './inspect.mjs';
import { resolveTargetVersion } from './mc-version.mjs';
import { comparePaths, exists, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const HMOD_MANIFEST_UPGRADE_SCHEMA_VERSION = 1;
export const HMOD_MANIFEST_UPGRADE_KIND = 'horizon-port-hmod-manifest-upgrade';
export const LOCAL_SDK_API_PATH = '.horizon/sdk/api/crates/horizon-mod-api';

const HEX_40_PATTERN = /^[0-9a-f]{40}$/i;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSubPath(parentDir, childDir) {
  const rel = path.relative(path.resolve(parentDir), path.resolve(childDir));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function tomlValue(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map((v) => tomlValue(v)).join(', ')}]`;
  return JSON.stringify(String(value));
}

function renderCleanManifest(toml, { targetApi, targetGame, targetHorizonCommit, targetMixinsCommit, hasSrc, changes }) {
  const lines = [];
  const topKeys = ['id', 'name', 'version', 'description', 'authors', 'license', 'license_url', 'credits', 'homepage', 'issues', 'api', 'side', 'capabilities', 'namespaces'];
  for (const key of topKeys) {
    if (key === 'api') {
      const oldApi = asText(toml.top.api);
      if (oldApi && oldApi !== targetApi) {
        changes.push(`Upgraded api from "${oldApi}" to "${targetApi}"`);
      }
      lines.push(`api = ${tomlValue(targetApi)}`);
      continue;
    }
    if (toml.top[key] !== undefined && toml.top[key] !== null) {
      lines.push(`${key} = ${tomlValue(toml.top[key])}`);
    }
  }

  if (toml.top?.inject || toml.arrays?.inject) {
    changes.push('Scrapped removed top-level [[inject]] table');
  }
  if (toml.tables?.['native.state'] || toml.arrays?.['native.state']) {
    changes.push('Scrapped refused [[native.state]] table');
  }

  // Preserve ported_from attribution
  const portedFrom = toml.tables?.ported_from ?? (isPlainObject(toml.top?.ported_from) ? toml.top.ported_from : null);
  if (portedFrom) {
    lines.push('', '[ported_from]');
    for (const [k, v] of Object.entries(portedFrom).sort(([a], [b]) => comparePaths(a, b))) {
      lines.push(`${k} = ${tomlValue(v)}`);
    }
  }

  // Native table
  const nativeTable = toml.tables?.native ?? (isPlainObject(toml.top?.native) ? toml.top.native : null);
  if (nativeTable) {
    lines.push('', '[native]');
    const oldGame = asText(nativeTable.game);
    const game = targetGame ?? oldGame;
    if (game) {
      if (oldGame && game !== oldGame) changes.push(`Updated [native].game from "${oldGame}" to "${game}"`);
      lines.push(`game = ${tomlValue(game)}`);
    }
    const oldHorizon = asText(nativeTable.horizon);
    const nextHorizon = targetHorizonCommit && HEX_40_PATTERN.test(targetHorizonCommit)
      ? targetHorizonCommit.toLowerCase()
      : oldHorizon;
    if (nextHorizon) {
      if (oldHorizon && nextHorizon !== oldHorizon) changes.push(`Repinned [native].horizon to ${nextHorizon}`);
      lines.push(`horizon = ${tomlValue(nextHorizon)}`);
    } else {
      changes.push('No [native].horizon pin supplied; operator must pin target 40-hex commit');
    }
    const oldMixins = asText(nativeTable.mixins);
    const nextMixins = targetMixinsCommit && HEX_40_PATTERN.test(targetMixinsCommit)
      ? targetMixinsCommit.toLowerCase()
      : oldMixins;
    if (nextMixins) {
      if (oldMixins && nextMixins !== oldMixins) changes.push(`Repinned [native].mixins to ${nextMixins}`);
      lines.push(`mixins = ${tomlValue(nextMixins)}`);
    }
    for (const boolKey of ['world_control', 'level_reset', 'http']) {
      if (nativeTable[boolKey] !== undefined) lines.push(`${boolKey} = ${tomlValue(nativeTable[boolKey])}`);
    }
    for (const arrKey of ['native.mixin', 'native.loop', 'native.bridge', 'native.module']) {
      const entries = toml.arrays?.[arrKey] ?? [];
      for (const entry of entries) {
        if (!isPlainObject(entry)) continue;
        lines.push('', `[[${arrKey}]]`);
        for (const [k, v] of Object.entries(entry).sort(([a], [b]) => comparePaths(a, b))) {
          lines.push(`${k} = ${tomlValue(v)}`);
        }
      }
    }
  }

  // Wasm table: clear stale build stamps only for source-backed crates.
  const wasmTable = toml.tables?.wasm ?? (isPlainObject(toml.top?.wasm) ? toml.top.wasm : null);
  if (wasmTable) {
    lines.push('', '[wasm]');
    if (hasSrc) {
      for (const stamp of ['sha512', 'toolchain', 'built_with', 'linked']) {
        if (wasmTable[stamp] !== undefined) {
          changes.push(`Cleared stale [wasm].${stamp} prior to rebuild`);
        }
      }
    } else {
      for (const [k, v] of Object.entries(wasmTable).sort(([a], [b]) => comparePaths(a, b))) {
        lines.push(`${k} = ${tomlValue(v)}`);
      }
      changes.push('Preserved [wasm] hashes verbatim for binary-only package without src/');
    }
  }

  // Preserve dependency & property tables
  for (const tableName of ['dependencies', 'incompatible', 'discouraged', 'properties']) {
    const tbl = toml.tables?.[tableName];
    if (!tbl || !isPlainObject(tbl) || Object.keys(tbl).length === 0) continue;
    lines.push('', `[${tableName}]`);
    for (const [k, v] of Object.entries(tbl).sort(([a], [b]) => comparePaths(a, b))) {
      lines.push(`${k} = ${tomlValue(v)}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function normalizeCargoToml(cargoText, { targetSdkPin, changes }) {
  let out = cargoText;
  const sdkDepRe = /(horizon-mod-api\s*=\s*\{[^}]*?\bpath\s*=\s*")([^"]*)(")/g;
  out = out.replace(sdkDepRe, (match, pre, oldPath, post) => {
    if (oldPath !== LOCAL_SDK_API_PATH) {
      changes.push(`Normalized horizon-mod-api path from "${oldPath}" to "${LOCAL_SDK_API_PATH}"`);
      return `${pre}${LOCAL_SDK_API_PATH}${post}`;
    }
    return match;
  });
  // Handle git/version dependency sources refused by E_SDK_SOURCE
  const nonLocalDepRe = /(horizon-mod-api\s*=\s*\{[^}]*?\b(?:git|version)\s*=\s*"[^"]*"[^}]*\})/g;
  if (nonLocalDepRe.test(out) && !out.includes(LOCAL_SDK_API_PATH)) {
    out = out.replace(nonLocalDepRe, `horizon-mod-api = { path = "${LOCAL_SDK_API_PATH}" }`);
    changes.push(`Replaced non-local horizon-mod-api dependency with local path "${LOCAL_SDK_API_PATH}"`);
  }
  if (targetSdkPin) {
    if (/\[package\.metadata\.horizon\]/.test(out)) {
      if (/\bsdk\s*=\s*"[^"]*"/.test(out)) {
        out = out.replace(/(\[package\.metadata\.horizon\][\s\S]*?\bsdk\s*=\s*")[^"]*(")/, `$1${targetSdkPin}$2`);
      } else {
        out = out.replace(/\[package\.metadata\.horizon\]/, `[package.metadata.horizon]\nsdk = "${targetSdkPin}"`);
      }
    } else {
      out = `${out.trimEnd()}\n\n[package.metadata.horizon]\nsdk = "${targetSdkPin}"\n`;
    }
    changes.push(`Updated [package.metadata.horizon].sdk to "${targetSdkPin}"`);
  }
  return out;
}

export function upgradeHmodManifestLayout(input, outDir, options = {}) {
  if (!input) throw new Error('input path is required');
  if (!outDir) throw new Error('outDir path is required');
  const resolvedOut = path.resolve(outDir);
  if (exists(input) && fs.statSync(input).isDirectory() && isSubPath(input, resolvedOut)) {
    throw new Error('outDir must not be inside input directory');
  }
  if (exists(resolvedOut)) {
    const existing = fs.readdirSync(resolvedOut);
    if (existing.length > 0 && !options.force) {
      throw new Error('outDir is not empty (pass force: true to overwrite)');
    }
    if (options.force) {
      fs.rmSync(resolvedOut, { recursive: true, force: true });
    }
  }
  fs.mkdirSync(resolvedOut, { recursive: true });

  const materialized = materialize(input, options.limits);
  try {
    const root = materialized.root;
    const files = [];
    walkFiles(root, (full) => {
      files.push(toPosix(path.relative(root, full)));
    });
    files.sort(comparePaths);

    const hasSrc = files.some((f) => f.startsWith('src/'));
    const changes = [];
    const scrappedFiles = [];

    for (const rel of files) {
      if (RETIRED_HORIZON_FILES.includes(rel)) {
        scrappedFiles.push(rel);
        changes.push(`Scrapped retired file ${rel}`);
        continue;
      }
      if (rel === 'horizon-mod.toml' || rel === 'Cargo.toml') continue;
      const dest = path.join(resolvedOut, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(root, rel), dest);
    }

    const modSupportedVersions = Array.isArray(options.modSupportedVersions) ? [...options.modSupportedVersions] : [];
    const manifestPath = path.join(root, 'horizon-mod.toml');
    let toml = null;
    if (exists(manifestPath)) {
      toml = parseTomlLite(fs.readFileSync(manifestPath, 'utf8'));
      const game = asText(toml.tables?.native?.game);
      if (game && modSupportedVersions.length === 0) modSupportedVersions.push(game);
    }

    const target = resolveTargetVersion(
      modSupportedVersions,
      options.horizonSupportedVersions ?? [],
      { targetHorizon: options.targetHorizon ?? null, allowUnstable: Boolean(options.allowUnstable) },
    );
    const targetApi = options.targetApi ?? '0.2';

    if (toml) {
      const manifestOut = renderCleanManifest(toml, {
        targetApi,
        targetGame: target.target,
        targetHorizonCommit: options.targetHorizonCommit ?? null,
        targetMixinsCommit: options.targetMixinsCommit ?? null,
        hasSrc,
        changes,
      });
      fs.writeFileSync(path.join(resolvedOut, 'horizon-mod.toml'), manifestOut, 'utf8');
    }

    const cargoPath = path.join(root, 'Cargo.toml');
    if (exists(cargoPath)) {
      const nextCargo = normalizeCargoToml(fs.readFileSync(cargoPath, 'utf8'), {
        targetSdkPin: options.targetSdkPin ?? null,
        changes,
      });
      fs.writeFileSync(path.join(resolvedOut, 'Cargo.toml'), nextCargo, 'utf8');
    }

    const sortedChanges = [...changes].sort(comparePaths);
    const sortedScrapped = [...scrappedFiles].sort(comparePaths);
    const reportMd = [
      '# Horizon Mod Upgrade Changes',
      '',
      `- Target Horizon version: \`${target.target}\` (${target.reason})`,
      `- Target API: \`${targetApi}\``,
      `- Scrapped retired files: ${sortedScrapped.length}`,
      '',
      '## Changes',
      '',
      ...(sortedChanges.length > 0 ? sortedChanges.map((c) => `- ${c}`) : ['- No manifest or layout changes required.']),
      '',
    ].join('\n');
    fs.writeFileSync(path.join(resolvedOut, 'UPGRADE_CHANGES.md'), reportMd, 'utf8');

    const validation = validateHmodLayout(resolvedOut);
    return {
      schemaVersion: HMOD_MANIFEST_UPGRADE_SCHEMA_VERSION,
      kind: HMOD_MANIFEST_UPGRADE_KIND,
      target,
      targetApi,
      scrappedFiles: sortedScrapped,
      changes: sortedChanges,
      validation,
    };
  } finally {
    materialized.cleanup();
  }
}
