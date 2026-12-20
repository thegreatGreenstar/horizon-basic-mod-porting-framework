// Horizon SDK surface diffing, retired-layout detection, and .hmod upgrade audit.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { asText } from './inspect.mjs';
import { resolveTargetVersion } from './mc-version.mjs';
import { comparePaths, exists, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const HMOD_UPGRADE_AUDIT_SCHEMA_VERSION = 1;
export const HMOD_UPGRADE_AUDIT_KIND = 'horizon-port-hmod-upgrade-audit';
export const SURFACE_DIFF_KIND = 'horizon-port-surface-diff';
export const SURFACE_COMMAND_KIND = 'horizon-port-surface-command';
export const SUPPORTED_SURFACE_SCHEMA_VERSIONS = Object.freeze([1]);
export const RETIRED_HORIZON_FILES = Object.freeze(['horizon-mixin.toml', 'horizon-native.json']);

const HEX_40_PATTERN = /^[0-9a-f]{40}$/i;
const MAX_COMMAND_OUTPUT_BYTES = 16 * 1024;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSurfaceItems(surface, label) {
  if (!isPlainObject(surface)) {
    throw new Error(`${label} must be a JSON object`);
  }
  const schema = surface.schema ?? surface.schemaVersion ?? 1;
  if (!SUPPORTED_SURFACE_SCHEMA_VERSIONS.includes(schema)) {
    throw new Error(`Unsupported ${label} schema version: ${String(schema)}`);
  }
  const rawItems = Array.isArray(surface.items) ? surface.items : [];
  const items = new Map();
  for (const item of rawItems) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
      throw new Error(`Malformed item in ${label}: missing string id`);
    }
    const id = item.id.trim();
    items.set(id, {
      id,
      kind: typeof item.kind === 'string' ? item.kind : 'unknown',
      hash: typeof item.hash === 'string' ? item.hash : null,
      fields_hash: typeof item.fields_hash === 'string' ? item.fields_hash : null,
      wire_hash: typeof item.wire_hash === 'string' ? item.wire_hash : (typeof item.layout_hash === 'string' ? item.layout_hash : null),
      traits: Array.isArray(item.traits) ? [...new Set(item.traits.filter((t) => typeof t === 'string'))].sort(comparePaths) : [],
      counterparts: Array.isArray(item.counterparts) ? [...new Set(item.counterparts.filter((c) => typeof c === 'string'))].sort(comparePaths) : [],
      deprecated: Boolean(item.deprecated),
      replacement: typeof item.replacement === 'string' ? item.replacement : null,
    });
  }
  return {
    schema,
    horizonVersion: typeof surface.horizon_version === 'string'
      ? surface.horizon_version
      : (typeof surface.horizonVersion === 'string' ? surface.horizonVersion : null),
    commit: typeof surface.commit === 'string' ? surface.commit : null,
    items,
  };
}

export function diffHorizonSurfaces(oldSurface, newSurface) {
  const prev = normalizeSurfaceItems(oldSurface, 'oldSurface');
  const next = normalizeSurfaceItems(newSurface, 'newSurface');
  const allIds = [...new Set([...prev.items.keys(), ...next.items.keys()])].sort(comparePaths);
  const breaking = [];
  const conditional = [];
  const additive = [];
  const deprecated = [];

  for (const id of allIds) {
    const a = prev.items.get(id);
    const b = next.items.get(id);
    if (a && !b) {
      breaking.push({
        id,
        kind: a.kind,
        changeClass: 'Breaking',
        reason: 'removed',
        replacement: a.replacement,
        oldHash: a.hash,
        newHash: null,
      });
      continue;
    }
    if (!a && b) {
      additive.push({
        id,
        kind: b.kind,
        changeClass: 'Additive',
        reason: 'added',
        replacement: null,
        oldHash: null,
        newHash: b.hash,
      });
      continue;
    }
    // Present in both surfaces.
    if (a.wire_hash && b.wire_hash && a.wire_hash !== b.wire_hash) {
      breaking.push({
        id,
        kind: b.kind,
        changeClass: 'Breaking',
        reason: 'wire-layout-changed',
        replacement: b.replacement,
        oldHash: a.wire_hash,
        newHash: b.wire_hash,
      });
    } else if (a.hash && b.hash && a.hash !== b.hash) {
      breaking.push({
        id,
        kind: b.kind,
        changeClass: 'Breaking',
        reason: 'signature-changed',
        replacement: b.replacement,
        oldHash: a.hash,
        newHash: b.hash,
      });
    } else if (a.fields_hash && b.fields_hash && a.fields_hash !== b.fields_hash) {
      conditional.push({
        id,
        kind: b.kind,
        changeClass: 'Conditional',
        reason: 'fields-hash-changed',
        replacement: b.replacement,
        oldHash: a.fields_hash,
        newHash: b.fields_hash,
      });
    } else if (JSON.stringify(a.traits) !== JSON.stringify(b.traits)) {
      conditional.push({
        id,
        kind: b.kind,
        changeClass: 'Conditional',
        reason: 'traits-changed',
        replacement: b.replacement,
        oldHash: a.hash,
        newHash: b.hash,
      });
    }
    if (b.deprecated) {
      deprecated.push({
        id,
        kind: b.kind,
        changeClass: 'Conditional',
        reason: 'deprecated',
        replacement: b.replacement,
        newlyDeprecated: !a.deprecated,
      });
    }
  }

  return {
    schemaVersion: HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
    kind: SURFACE_DIFF_KIND,
    from: { version: prev.horizonVersion, commit: prev.commit },
    to: { version: next.horizonVersion, commit: next.commit },
    summary: {
      breaking: breaking.length,
      conditional: conditional.length,
      additive: additive.length,
      deprecated: deprecated.length,
    },
    breaking,
    conditional,
    additive,
    deprecated,
  };
}

function collectUsesFromJson(usesJson) {
  if (!isPlainObject(usesJson)) {
    throw new Error('uses.json must be a JSON object');
  }
  const schema = usesJson.schema ?? usesJson.schemaVersion ?? 1;
  if (!SUPPORTED_SURFACE_SCHEMA_VERSIONS.includes(schema)) {
    throw new Error(`Unsupported uses.json schema version: ${String(schema)}`);
  }
  const used = new Map();
  const entries = Array.isArray(usesJson.items)
    ? usesJson.items
    : (Array.isArray(usesJson.uses) ? usesJson.uses : []);
  for (const entry of entries) {
    if (typeof entry === 'string' && entry.trim()) {
      const id = entry.trim();
      used.set(id, { id, source: 'uses.json', file: null });
    } else if (isPlainObject(entry) && typeof entry.id === 'string' && entry.id.trim()) {
      const id = entry.id.trim();
      used.set(id, {
        id,
        source: 'uses.json',
        file: typeof entry.file === 'string' ? toPosix(entry.file) : null,
      });
    }
  }
  return [...used.values()].sort((a, b) => comparePaths(a.id, b.id));
}

function scanRustSourceUses(root, files) {
  const used = new Map();
  const addUse = (id, rel) => {
    if (!id || used.has(id)) return;
    used.set(id, { id, source: 'rust-scan', file: rel });
  };
  const rsFiles = files.filter((rel) => rel.endsWith('.rs')).sort(comparePaths);
  const macroHiddenWarnings = [];

  for (const rel of rsFiles) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    // mod_api::... paths
    for (const m of text.matchAll(/\bmod_api::([A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*)/g)) {
      addUse(`mod_api::${m[1]}`, rel);
    }
    // impl Hooks / impl *Part methods
    for (const m of text.matchAll(/\bfn\s+([a-z_][a-z0-9_]*)\s*\(\s*&(?:mut\s+)?self\b/g)) {
      addUse(`hook:${m[1]}`, rel);
    }
    // #[derive(...Wire...)]
    if (/\bWire\b/.test(text) && /#\[\s*derive\s*\([^)]*\bWire\b/.test(text)) {
      for (const m of text.matchAll(/\b(?:pub\s+)?(?:struct|enum)\s+([A-Z][A-Za-z0-9_]*)/g)) {
        addUse(`wire:${m[1]}`, rel);
      }
    }
    // Flag macro invocations conservatively (matching horizon-stage uses limitations).
    if (/\bmacro_rules!\s+[A-Za-z_][A-Za-z0-9_]*/.test(text)) {
      macroHiddenWarnings.push({
        code: 'AUDIT_MACRO_HIDDEN_USAGE',
        path: rel,
        message: 'macro_rules! definition may hide SDK surface usages from static JS scanning',
      });
    }
  }
  return {
    uses: [...used.values()].sort((a, b) => comparePaths(a.id, b.id)),
    macroWarnings: macroHiddenWarnings,
  };
}

function boundText(value) {
  if (typeof value !== 'string') return '';
  if (value.length <= MAX_COMMAND_OUTPUT_BYTES) return value;
  return `${value.slice(0, MAX_COMMAND_OUTPUT_BYTES)}\n... [truncated]`;
}

export function runHorizonSurfaceCommand(action, args = {}, options = {}) {
  const validActions = new Set(['sdk-diff', 'fits']);
  if (!validActions.has(action)) {
    throw new Error(`Unknown Horizon surface command action: ${String(action)}`);
  }
  const cmd = options.command ?? 'cargo';
  const cmdArgs = action === 'sdk-diff'
    ? ['horizon-mod', 'sdk', 'diff', args.oldSurface, args.newSurface].filter(Boolean)
    : ['horizon-mod', 'fits', args.target, ...(args.uses ? ['--uses', args.uses] : [])].filter(Boolean);
  const run = options.spawnSyncImpl ?? spawnSync;
  const result = run(cmd, cmdArgs, {
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 30000,
    maxBuffer: MAX_COMMAND_OUTPUT_BYTES * 2,
    cwd: options.cwd,
    env: options.env,
  });
  if (result.error) {
    const missing = result.error.code === 'ENOENT';
    return {
      schemaVersion: HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
      kind: SURFACE_COMMAND_KIND,
      action,
      status: 'blocked',
      exitCode: missing ? null : 2,
      verdict: missing ? 'command-not-found' : 'cannot-judge',
      reason: missing ? `${cmd} not available on PATH` : result.error.message,
      stdout: '',
      stderr: '',
    };
  }
  const exitCode = typeof result.status === 'number' ? result.status : 2;
  const stdout = boundText(result.stdout ?? '');
  const stderr = boundText(result.stderr ?? '');
  const missingSubcommand = /no such subcommand/i.test(stderr);
  if (missingSubcommand) {
    return {
      schemaVersion: HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
      kind: SURFACE_COMMAND_KIND,
      action,
      status: 'blocked',
      exitCode: 2,
      verdict: 'subcommand-unavailable',
      reason: 'cargo horizon-mod subcommand is unavailable',
      stdout,
      stderr,
    };
  }
  let status = 'blocked';
  let verdict = 'cannot-judge';
  if (exitCode === 0) {
    status = 'passed';
    verdict = action === 'fits' ? 'fits' : 'diff-ok';
  } else if (exitCode === 1) {
    status = 'failed';
    verdict = action === 'fits' ? 'does-not-fit' : 'breaking-diff';
  }
  return {
    schemaVersion: HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
    kind: SURFACE_COMMAND_KIND,
    action,
    status,
    exitCode,
    verdict,
    reason: null,
    stdout,
    stderr,
  };
}

export function auditHmodUpgrade(input, options = {}) {
  const inputIsHnmod = typeof input === 'string' && input.toLowerCase().endsWith('.hnmod');
  const materialized = materialize(input, options.limits);
  try {
    const root = materialized.root;
    const files = [];
    walkFiles(root, (full) => {
      files.push(toPosix(path.relative(root, full)));
    });
    files.sort(comparePaths);
    const retiredFindings = [];
    const warnings = [];

    if (inputIsHnmod) {
      retiredFindings.push({
        code: 'RETIRED_HNMOD_ARCHIVE',
        path: path.basename(input),
        severity: 'error',
        defaultAction: 'scrap-and-replace',
        message: 'Legacy .hnmod archive extension is retired; migrate to .hmod',
      });
    }

    for (const retiredFile of RETIRED_HORIZON_FILES) {
      if (files.includes(retiredFile)) {
        retiredFindings.push({
          code: retiredFile === 'horizon-mixin.toml' ? 'RETIRED_MIXIN_TOML' : 'RETIRED_NATIVE_JSON',
          path: retiredFile,
          severity: 'error',
          defaultAction: 'scrap-and-replace',
          message: `${retiredFile} is retired; replace with horizon-mod.toml [native] table`,
        });
      }
    }

    const hasManifest = files.includes('horizon-mod.toml');
    const manifest = { present: hasManifest, id: null, version: null, api: null, side: null, modKind: 'content' };
    let toml = null;
    const modSupportedVersions = Array.isArray(options.modSupportedVersions) ? [...options.modSupportedVersions] : [];

    if (hasManifest) {
      toml = parseTomlLite(fs.readFileSync(path.join(root, 'horizon-mod.toml'), 'utf8'));
      manifest.id = asText(toml.top.id);
      manifest.version = asText(toml.top.version);
      manifest.api = asText(toml.top.api);
      manifest.side = asText(toml.top.side);
      const nativeTable = toml.tables?.native ?? (isPlainObject(toml.top?.native) ? toml.top.native : null);
      const wasmTable = toml.tables?.wasm ?? (isPlainObject(toml.top?.wasm) ? toml.top.wasm : null);
      const hasCargo = files.includes('Cargo.toml');
      const hasSrc = files.some((f) => f.startsWith('src/'));
      const hasWasm = files.includes('mod.wasm');

      if (nativeTable || hasCargo) manifest.modKind = 'native';
      else if (wasmTable || hasWasm) manifest.modKind = 'wasm';

      if (manifest.api && manifest.api !== '0.2') {
        retiredFindings.push({
          code: 'RETIRED_API_VERSION',
          path: 'horizon-mod.toml',
          severity: 'error',
          defaultAction: 'scrap-and-replace',
          message: `Horizon api = "${manifest.api}" is outdated; upgrade to api = "0.2"`,
        });
      }
      if (toml.top?.inject || toml.arrays?.inject) {
        retiredFindings.push({
          code: 'RETIRED_INJECT_TABLE',
          path: 'horizon-mod.toml',
          severity: 'error',
          defaultAction: 'scrap-and-replace',
          message: 'Top-level [[inject]] was removed; migrate to Hooks or [[native.mixin]]',
        });
      }
      if (toml.tables?.['native.state'] || toml.arrays?.['native.state']) {
        retiredFindings.push({
          code: 'REFUSED_NATIVE_STATE',
          path: 'horizon-mod.toml',
          severity: 'error',
          defaultAction: 'scrap-and-replace',
          message: '[[native.state]] is refused; migrate to Attachments or mod state structs',
        });
      }
      const targetCommit = options.targetHorizonCommit ?? options.newSurface?.commit ?? null;
      if (nativeTable) {
        const game = asText(nativeTable.game);
        if (game && modSupportedVersions.length === 0) modSupportedVersions.push(game);
        for (const pin of ['horizon', 'mixins']) {
          const val = asText(nativeTable[pin]);
          if (val && !HEX_40_PATTERN.test(val)) {
            retiredFindings.push({
              code: 'INVALID_NATIVE_PIN',
              path: 'horizon-mod.toml',
              severity: 'error',
              defaultAction: 'scrap-and-replace',
              message: `[native] ${pin} "${val}" is not a valid 40-hex commit`,
            });
          } else if (val && targetCommit && pin === 'horizon' && val.toLowerCase() !== targetCommit.toLowerCase()) {
            retiredFindings.push({
              code: 'STALE_NATIVE_PIN',
              path: 'horizon-mod.toml',
              severity: 'warning',
              defaultAction: 'scrap-and-replace',
              message: `[native] horizon pin "${val}" does not match target commit "${targetCommit}"`,
            });
          }
        }
      }
      if (wasmTable) {
        const toolchain = asText(wasmTable.toolchain);
        if (toolchain && options.targetToolchain && toolchain !== options.targetToolchain) {
          retiredFindings.push({
            code: 'OBSOLETE_WASM_TOOLCHAIN',
            path: 'horizon-mod.toml',
            severity: 'warning',
            defaultAction: 'scrap-and-replace',
            message: `[wasm] toolchain "${toolchain}" does not match target "${options.targetToolchain}"`,
          });
        }
        if (hasWasm && !hasSrc) {
          warnings.push({
            code: 'WASM_BINARY_ONLY',
            path: 'mod.wasm',
            message: 'Wasm-only package lacks Rust source (src/); direct AST rewrite unavailable, inspect imports or rebuild from upstream source',
          });
        }
      }
    } else {
      warnings.push({
        code: 'AUDIT_MANIFEST_MISSING',
        path: 'horizon-mod.toml',
        message: 'horizon-mod.toml is missing from package root',
      });
    }

    const target = resolveTargetVersion(
      modSupportedVersions,
      options.horizonSupportedVersions ?? [],
      {
        targetHorizon: options.targetHorizon ?? options.newSurface?.horizon_version ?? options.newSurface?.horizonVersion ?? null,
        allowUnstable: Boolean(options.allowUnstable),
      },
    );

    let usedItems = [];
    if (options.uses) {
      usedItems = collectUsesFromJson(options.uses);
    } else if (files.includes('uses.json') && exists(path.join(root, 'uses.json'))) {
      usedItems = collectUsesFromJson(JSON.parse(fs.readFileSync(path.join(root, 'uses.json'), 'utf8')));
    } else {
      const scanned = scanRustSourceUses(root, files);
      usedItems = scanned.uses;
      warnings.push(...scanned.macroWarnings);
    }

    const surfaceDiff = options.oldSurface && options.newSurface
      ? diffHorizonSurfaces(options.oldSurface, options.newSurface)
      : null;

    const surfaceHits = [];
    if (surfaceDiff) {
      const breakingById = new Map(surfaceDiff.breaking.map((e) => [e.id, e]));
      const conditionalById = new Map(surfaceDiff.conditional.map((e) => [e.id, e]));
      const deprecatedById = new Map(surfaceDiff.deprecated.map((e) => [e.id, e]));
      for (const use of usedItems) {
        const b = breakingById.get(use.id);
        const c = conditionalById.get(use.id);
        const d = deprecatedById.get(use.id);
        if (b) {
          surfaceHits.push({
            id: use.id,
            source: use.source,
            file: use.file,
            classification: b.reason === 'removed' ? 'breaking-removed' : 'breaking-changed',
            defaultAction: 'scrap-and-replace',
            replacement: b.replacement,
            reason: b.reason,
          });
        } else if (d) {
          surfaceHits.push({
            id: use.id,
            source: use.source,
            file: use.file,
            classification: 'deprecated-eol',
            defaultAction: 'scrap-and-replace',
            replacement: d.replacement,
            reason: d.reason,
          });
        } else if (c) {
          surfaceHits.push({
            id: use.id,
            source: use.source,
            file: use.file,
            classification: 'conditional-struct-literal',
            defaultAction: 'scrap-and-replace',
            replacement: c.replacement,
            reason: c.reason,
          });
        } else {
          surfaceHits.push({
            id: use.id,
            source: use.source,
            file: use.file,
            classification: 'compatible',
            defaultAction: 'keep',
            replacement: null,
            reason: null,
          });
        }
      }
    }

    const commandResults = {};
    if (options.runFits) {
      commandResults.fits = runHorizonSurfaceCommand('fits', {
        target: options.fitsTarget ?? input,
        uses: options.usesPath ?? null,
      }, options.commandOptions ?? {});
    }
    if (options.runSdkDiff && options.oldSurfacePath && options.newSurfacePath) {
      commandResults.sdkDiff = runHorizonSurfaceCommand('sdk-diff', {
        oldSurface: options.oldSurfacePath,
        newSurface: options.newSurfacePath,
      }, options.commandOptions ?? {});
    }

    retiredFindings.sort((a, b) => comparePaths(a.code, b.code) || comparePaths(a.path, b.path));
    warnings.sort((a, b) => comparePaths(a.code, b.code) || comparePaths(a.path, b.path));
    surfaceHits.sort((a, b) => comparePaths(a.classification, b.classification) || comparePaths(a.id, b.id));

    return {
      schemaVersion: HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
      kind: HMOD_UPGRADE_AUDIT_KIND,
      sourceType: materialized.sourceType,
      manifest,
      target,
      retiredFindings,
      warnings,
      usesCount: usedItems.length,
      surfaceDiff,
      surfaceHits,
      summary: {
        retired: retiredFindings.length,
        warnings: warnings.length,
        breakingRemoved: surfaceHits.filter((h) => h.classification === 'breaking-removed').length,
        breakingChanged: surfaceHits.filter((h) => h.classification === 'breaking-changed').length,
        conditionalStructLiteral: surfaceHits.filter((h) => h.classification === 'conditional-struct-literal').length,
        deprecatedEol: surfaceHits.filter((h) => h.classification === 'deprecated-eol').length,
        compatible: surfaceHits.filter((h) => h.classification === 'compatible').length,
      },
      commands: commandResults,
    };
  } finally {
    materialized.cleanup();
  }
}
