// Horizon .hmod layout validation.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { asText } from './inspect.mjs';
import { comparePaths, exists } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const HMOD_LAYOUT_SCHEMA_VERSION = 1;
export const HMOD_LAYOUT_KIND = 'horizon-port-hmod-layout';
export const HMOD_ID_PATTERN = /^[a-z0-9_]{1,64}$/;
export const HMOD_ICON_LIMITS = Object.freeze({ maxSide: 512, maxBytes: 256 * 1024 });
export const HMOD_LAYOUT_LIMITS = Object.freeze({ maxEntries: 20000 });

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const SHA512_LOWER_HEX_PATTERN = /^[0-9a-f]{128}$/;

function hmodIssue(list, code, file, message) {
  list.push({ code, path: file, message });
}

function sortIssues(list) {
  return [...list].sort((a, b) => comparePaths(a.code, b.code) || comparePaths(a.path, b.path) || comparePaths(a.message, b.message));
}

function pngSize(buffer) {
  if (buffer.length < 24) return null;
  if (buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

export function hmodInstallTarget({ id, native = false } = {}) {
  if (typeof id !== 'string' || !HMOD_ID_PATTERN.test(id)) throw new Error(`invalid Horizon mod id: ${id}`);
  return {
    directory: native ? 'horizon-native-mods' : 'horizon-mods',
    enableFile: 'horizon-mods.txt',
    enableLine: `mod.${id}:true`,
    trustNativeCode: Boolean(native),
    warning: native
      ? 'Native code runs unsandboxed with the player rights. Use --trust-native-code only for code you trust.'
      : null,
  };
}

export function validateHmodLayout(input, options = {}) {
  const materialized = materialize(input, options.limits);
  try {
    return validateHmodRoot(materialized.root, {
      sourceType: materialized.sourceType,
      maxEntries: options.maxEntries ?? HMOD_LAYOUT_LIMITS.maxEntries,
    });
  } finally {
    materialized.cleanup();
  }
}

function validateHmodRoot(root, { sourceType, maxEntries }) {
  const errors = [];
  const warnings = [];
  const files = [];
  let entryCount = 0;
  let overLimit = false;
  const walk = (dir, base) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
    for (const entry of entries) {
      if (overLimit) return;
      entryCount += 1;
      if (entryCount > maxEntries) {
        overLimit = true;
        return;
      }
      const rel = base ? `${base}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) {
        hmodIssue(errors, 'HMOD_SYMLINK', rel, 'symbolic links are not allowed in a .hmod package');
        continue;
      }
      if (entry.name.includes('\\')) hmodIssue(errors, 'HMOD_PATH_SEPARATOR', rel, 'paths must use forward slashes');
      if (entry.name === '..' || entry.name === '.') hmodIssue(errors, 'HMOD_PATH_TRAVERSAL', rel, 'dot segments are not allowed');
      if (stat.isDirectory()) {
        walk(full, rel);
        continue;
      }
      files.push({ rel, full, size: stat.size });
    }
  };
  walk(root, '');
  if (overLimit) hmodIssue(errors, 'HMOD_ENTRY_LIMIT', '', `more than ${maxEntries} entries`);
  files.sort((a, b) => comparePaths(a.rel, b.rel));

  const manifestFile = files.find((file) => file.rel === 'horizon-mod.toml');
  const manifest = { present: Boolean(manifestFile), id: null, name: null, version: null, api: null, side: null };
  let toml = null;
  let id = null;
  if (!manifestFile) {
    hmodIssue(errors, 'HMOD_MANIFEST_MISSING', 'horizon-mod.toml', 'the package root must contain horizon-mod.toml');
  } else {
    toml = parseTomlLite(fs.readFileSync(manifestFile.full, 'utf8'));
    id = asText(toml.top.id);
    manifest.id = id;
    manifest.name = asText(toml.top.name);
    manifest.version = asText(toml.top.version);
    manifest.api = asText(toml.top.api);
    manifest.side = asText(toml.top.side);
    if (!id) hmodIssue(errors, 'HMOD_ID_MISSING', 'horizon-mod.toml', 'id is required');
    else if (!HMOD_ID_PATTERN.test(id)) hmodIssue(errors, 'HMOD_ID_INVALID', 'horizon-mod.toml', `id "${id}" must match [a-z0-9_]{1,64}`);
    if (!manifest.name) hmodIssue(warnings, 'HMOD_NAME_MISSING', 'horizon-mod.toml', 'name is not set');
    if (!manifest.version) hmodIssue(warnings, 'HMOD_VERSION_MISSING', 'horizon-mod.toml', 'version is not set');
    if (manifest.side && !['client', 'both', 'server'].includes(manifest.side)) {
      hmodIssue(errors, 'HMOD_SIDE_INVALID', 'horizon-mod.toml', `side "${manifest.side}" must be client, both or server`);
    }
  }

  const declared = new Set();
  if (Array.isArray(toml?.top.namespaces)) {
    for (const ns of toml.top.namespaces) if (typeof ns === 'string') declared.add(ns);
  }
  const contentNamespaces = { assets: new Set(), data: new Set() };
  for (const file of files) {
    const match = file.rel.match(/^(assets|data)\/([^/]+)\//);
    if (!match) continue;
    contentNamespaces[match[1]].add(match[2]);
    if (id && match[2] !== id && !declared.has(match[2])) {
      hmodIssue(errors, 'HMOD_NAMESPACE_MISMATCH', file.rel, `${match[1]} namespace "${match[2]}" is neither the mod id "${id}" nor declared in namespaces`);
    }
  }

  const nativeTable = toml?.tables?.native ?? (isPlainObject(toml?.top?.native) ? toml.top.native : null);
  const wasmTable = toml?.tables?.wasm ?? (isPlainObject(toml?.top?.wasm) ? toml.top.wasm : null);
  const hasCargo = files.some((file) => file.rel === 'Cargo.toml');
  const srcPath = path.join(root, 'src');
  const hasSrc = exists(srcPath) && fs.statSync(srcPath).isDirectory();
  const hasWasm = files.some((file) => file.rel === 'mod.wasm');
  const hasNativeSubtable = Boolean(
    toml && (
      isPlainObject(toml.top?.native) ||
      Object.keys(toml.tables ?? {}).some((name) => name === 'native' || name.startsWith('native.')) ||
      Object.keys(toml.arrays ?? {}).some((name) => name === 'native' || name.startsWith('native.'))
    ),
  );
  const native = hasNativeSubtable || hasCargo;
  const wasm = Boolean(wasmTable) || hasWasm;
  if (native && wasm) {
    hmodIssue(errors, 'HMOD_MARKER_CONFLICT', 'horizon-mod.toml', 'a package is either native or wasm, not both');
  }
  if (nativeTable) {
    if (!hasCargo) hmodIssue(errors, 'HMOD_NATIVE_CARGO_MISSING', 'Cargo.toml', 'a [native] table requires Cargo.toml');
    if (!hasSrc) hmodIssue(errors, 'HMOD_NATIVE_SRC_MISSING', 'src', 'a [native] table requires src/');
    for (const pin of ['horizon', 'mixins']) {
      const value = asText(nativeTable[pin]);
      if (!value) hmodIssue(errors, 'HMOD_NATIVE_PIN_MISSING', `horizon-mod.toml [native] ${pin}`, `${pin} must pin an exact 40 hex commit`);
      else if (!/^[0-9a-f]{40}$/i.test(value)) hmodIssue(errors, 'HMOD_NATIVE_PIN_INVALID', `horizon-mod.toml [native] ${pin}`, `${pin} "${value}" is not a 40 hex commit`);
    }
    if (toml?.tables?.['native.state'] || toml?.arrays?.['native.state']) {
      hmodIssue(errors, 'HMOD_NATIVE_STATE_REFUSED', 'horizon-mod.toml [native.state]', '[[native.state]] is refused');
    }
    if (toml?.top?.inject || toml?.arrays?.inject) {
      hmodIssue(errors, 'HMOD_INJECT_REMOVED', 'horizon-mod.toml', 'top-level [[inject]] was removed');
    }
  } else if (hasCargo || hasSrc) {
    hmodIssue(warnings, 'HMOD_NATIVE_TABLE_MISSING', 'horizon-mod.toml', 'Cargo.toml or src/ is present without a [native] table');
  }
  if (wasmTable) {
    if (!hasWasm) hmodIssue(errors, 'HMOD_WASM_BINARY_MISSING', 'mod.wasm', 'a [wasm] table requires mod.wasm');
    const sha512 = asText(wasmTable.sha512);
    if (!sha512) {
      hmodIssue(warnings, 'HMOD_WASM_SHA512_MISSING', 'horizon-mod.toml [wasm] sha512', 'sha512 is not set');
    } else if (!SHA512_LOWER_HEX_PATTERN.test(sha512)) {
      hmodIssue(errors, 'HMOD_WASM_SHA512_INVALID', 'horizon-mod.toml [wasm] sha512', `sha512 "${sha512}" must be 128 lowercase hex digits`);
    } else if (hasWasm) {
      const wasmFile = files.find((file) => file.rel === 'mod.wasm');
      const actual = crypto.createHash('sha512').update(fs.readFileSync(wasmFile.full)).digest('hex');
      if (actual !== sha512) {
        hmodIssue(errors, 'HMOD_WASM_SHA512_MISMATCH', 'mod.wasm', `mod.wasm SHA-512 "${actual}" does not match [wasm].sha512 "${sha512}"`);
      }
    }
    const linked = wasmTable.linked ?? toml?.tables?.['wasm.linked'] ?? null;
    if (linked !== null) {
      if (!isPlainObject(linked)) {
        hmodIssue(errors, 'HMOD_WASM_LINKED_INVALID', 'horizon-mod.toml [wasm] linked', 'linked must be a map of module names to 128 lowercase hex SHA-512 digests');
      } else {
        for (const [name, digest] of Object.entries(linked).sort(([a], [b]) => comparePaths(a, b))) {
          const text = asText(digest);
          if (!text || !SHA512_LOWER_HEX_PATTERN.test(text)) {
            hmodIssue(errors, 'HMOD_WASM_LINKED_INVALID', `horizon-mod.toml [wasm.linked] ${name}`, `linked.${name} must be 128 lowercase hex digits`);
          }
        }
      }
    }
    for (const field of ['toolchain', 'built_with']) {
      if (!asText(wasmTable[field])) {
        hmodIssue(warnings, `HMOD_WASM_${field.toUpperCase()}_MISSING`, `horizon-mod.toml [wasm] ${field}`, `${field} is not set`);
      }
    }
  } else if (hasWasm) {
    hmodIssue(errors, 'HMOD_WASM_TABLE_MISSING', 'horizon-mod.toml', 'mod.wasm is present without a [wasm] table');
  }

  const iconFile = files.find((file) => file.rel === 'icon.png');
  if (iconFile) {
    const buffer = fs.readFileSync(iconFile.full);
    const size = pngSize(buffer);
    if (!size) hmodIssue(errors, 'HMOD_ICON_INVALID', 'icon.png', 'icon.png must be a PNG image');
    else {
      if (size.width !== size.height) hmodIssue(errors, 'HMOD_ICON_INVALID', 'icon.png', `icon.png must be square, got ${size.width}x${size.height}`);
      if (size.width > HMOD_ICON_LIMITS.maxSide || size.height > HMOD_ICON_LIMITS.maxSide) {
        hmodIssue(errors, 'HMOD_ICON_INVALID', 'icon.png', `icon.png must be at most ${HMOD_ICON_LIMITS.maxSide} by ${HMOD_ICON_LIMITS.maxSide}`);
      }
    }
    if (buffer.length > HMOD_ICON_LIMITS.maxBytes) {
      hmodIssue(errors, 'HMOD_ICON_INVALID', 'icon.png', `icon.png must be at most ${HMOD_ICON_LIMITS.maxBytes} bytes`);
    }
  }

  return {
    schemaVersion: HMOD_LAYOUT_SCHEMA_VERSION,
    kind: HMOD_LAYOUT_KIND,
    sourceType,
    valid: errors.length === 0,
    errors: sortIssues(errors),
    warnings: sortIssues(warnings),
    manifest,
    markers: { content: !native && !wasm, native, wasm },
    namespaces: {
      declared: [...declared].sort(comparePaths),
      assets: [...contentNamespaces.assets].sort(comparePaths),
      data: [...contentNamespaces.data].sort(comparePaths),
    },
    counts: {
      entries: entryCount,
      files: files.length,
      assets: files.filter((file) => file.rel.startsWith('assets/')).length,
      data: files.filter((file) => file.rel.startsWith('data/')).length,
      nativeMixins: toml?.arrays?.['native.mixin']?.length ?? 0,
      nativeLoops: toml?.arrays?.['native.loop']?.length ?? 0,
      nativeBridges: toml?.arrays?.['native.bridge']?.length ?? 0,
      nativeModules: toml?.arrays?.['native.module']?.length ?? 0,
    },
    install: id && HMOD_ID_PATTERN.test(id) ? hmodInstallTarget({ id, native }) : null,
  };
}

export function hmodLayoutToText(layout) {
  const manifest = layout.manifest.present
    ? [layout.manifest.id ?? 'unknown', layout.manifest.name, layout.manifest.version].filter(Boolean).join(' ')
    : 'missing';
  const markers = ['content', 'native', 'wasm'].filter((key) => layout.markers[key]).join(', ') || 'none';
  const namespaces = `declared=${layout.namespaces.declared.join(', ') || 'none'} assets=${layout.namespaces.assets.join(', ') || 'none'} data=${layout.namespaces.data.join(', ') || 'none'}`;
  const counts = [
    `entries=${layout.counts.entries}`,
    `files=${layout.counts.files}`,
    `assets=${layout.counts.assets}`,
    `data=${layout.counts.data}`,
    `nativeMixins=${layout.counts.nativeMixins}`,
    `nativeLoops=${layout.counts.nativeLoops}`,
    `nativeBridges=${layout.counts.nativeBridges}`,
    `nativeModules=${layout.counts.nativeModules}`,
  ].join(' ');
  const install = layout.install
    ? `${layout.install.directory} (${layout.install.enableFile}: ${layout.install.enableLine}) trustNativeCode=${layout.install.trustNativeCode ? 'yes' : 'no'}`
    : 'none';
  const lines = [
    `# Horizon .hmod layout: ${layout.sourceType}`,
    `Valid: ${layout.valid ? 'yes' : 'no'}`,
    `Manifest: ${manifest}`,
    `Markers: ${markers}`,
    `Namespaces: ${namespaces}`,
    `Counts: ${counts}`,
    `Install: ${install}`,
  ];
  if (layout.install?.warning) lines.push(`Warning: ${layout.install.warning}`);
  lines.push('', `Errors: ${layout.errors.length}`);
  for (const issue of layout.errors) lines.push(`- ${issue.code} ${issue.path ? `${issue.path}: ` : ''}${issue.message}`);
  lines.push('', `Warnings: ${layout.warnings.length}`);
  for (const issue of layout.warnings) lines.push(`- ${issue.code} ${issue.path ? `${issue.path}: ` : ''}${issue.message}`);
  return `${lines.join('\n')}\n`;
}

// Static wasm inventory for conversion planning. The binary is read as data:
// no module is instantiated or executed. Only the header, section table,
// imports, exports and memory limits are decoded, which is what decides
// native feasibility.
