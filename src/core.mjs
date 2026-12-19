// Core inspection utilities for the Horizon port kit.
// No third-party dependencies: archive reading shells out to `unzip`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import { HOOK_GROUPS, HOOK_SOURCE, HOOK_SUMMARY } from './horizon-hooks.mjs';

const ARCHIVE_EXT = new Set(['.jar', '.zip', '.hmod', '.hpack']);

// Extraction limits are checked against the zip central directory before
// anything is written to disk. They are generous for real mod packages while
// stopping zip bombs, entry floods and single oversized files.
export const ARCHIVE_LIMITS = Object.freeze({
  maxEntries: 20000,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
});

// Nested jars are jar-in-jar packages such as Fabric META-INF/jars and Forge
// jarjar entries. The outer archive is depth 0, so two levels of nesting are
// opened and anything deeper is recorded as skipped.
export const NESTED_ARCHIVE_MAX_DEPTH = 2;

// Stable identifiers for the JSON documents returned by the library, CLI and
// MCP server. Adding an optional field keeps the version; renaming, removing
// or retyping a field bumps it.
export const RESULT_SCHEMA_VERSION = 1;
export const INSPECTION_KIND = 'horizon-port-inspection';
export const CLASSIFICATION_KIND = 'horizon-port-classification';
export const EXTRACTION_KIND = 'horizon-port-extraction';
export const PARITY_COMPARISON_KIND = 'horizon-port-parity-comparison';
export const SEARCH_KIND = 'horizon-port-search';

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_SIGNATURE = 0x02014b50;
const ZIP_UNIX_HOSTS = new Set([3, 19]); // Unix and OS X
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

function readFully(fd, buffer, position) {
  let read = 0;
  while (read < buffer.length) {
    const n = fs.readSync(fd, buffer, read, buffer.length - read, position + read);
    if (n === 0) break;
    read += n;
  }
  return read;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

// Reads the zip central directory without extracting anything, so entry names,
// declared sizes and Unix modes can be checked first.
function readArchiveEntries(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    if (size < 22) throw new Error(`Not a zip archive (too small): ${file}`);
    const tailLength = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLength);
    readFully(fd, tail, size - tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) !== ZIP_EOCD_SIGNATURE) continue;
      const commentLength = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLength === tail.length) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error(`Not a zip archive (no end of central directory): ${file}`);
    const entryCount = tail.readUInt16LE(eocd + 10);
    const directorySize = tail.readUInt32LE(eocd + 12);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
      throw new Error(`Archive uses ZIP64 or exceeds the supported size limits: ${file}`);
    }
    if (directoryOffset + directorySize > size) {
      throw new Error(`Corrupt zip central directory: ${file}`);
    }
    const directory = Buffer.alloc(directorySize);
    if (readFully(fd, directory, directoryOffset) !== directorySize) {
      throw new Error(`Truncated zip central directory: ${file}`);
    }
    const entries = [];
    let offset = 0;
    for (let i = 0; i < entryCount; i += 1) {
      if (offset + 46 > directory.length || directory.readUInt32LE(offset) !== ZIP_CENTRAL_SIGNATURE) {
        throw new Error(`Corrupt zip central directory: ${file}`);
      }
      const madeBy = directory.readUInt16LE(offset + 4);
      const uncompressedSize = directory.readUInt32LE(offset + 24);
      const nameLength = directory.readUInt16LE(offset + 28);
      const extraLength = directory.readUInt16LE(offset + 30);
      const commentLength = directory.readUInt16LE(offset + 32);
      const externalAttrs = directory.readUInt32LE(offset + 38);
      const nameStart = offset + 46;
      const name = directory.toString('utf8', nameStart, nameStart + nameLength);
      const hostSystem = madeBy >>> 8;
      const unixMode = ZIP_UNIX_HOSTS.has(hostSystem) ? (externalAttrs >>> 16) : 0;
      entries.push({ name, uncompressedSize, unixMode });
      offset = nameStart + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

function resolveArchiveLimits(overrides = {}) {
  const limits = { ...ARCHIVE_LIMITS };
  for (const key of Object.keys(ARCHIVE_LIMITS)) {
    if (overrides[key] === undefined) continue;
    const value = overrides[key];
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`Archive limit ${key} must be a positive integer`);
    }
    limits[key] = value;
  }
  return limits;
}

function validateArchiveEntries(entries, file, limits) {
  if (entries.length > limits.maxEntries) {
    throw new Error(`Archive has ${entries.length} entries, over the ${limits.maxEntries} entry limit: ${file}`);
  }
  let total = 0;
  for (const entry of entries) {
    const name = entry.name;
    if (!name) throw new Error(`Archive contains an entry with an empty name: ${file}`);
    if (name.includes('\0')) throw new Error(`Archive entry name contains a NUL byte: ${file}`);
    const normalized = name.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
      throw new Error(`Archive entry uses an absolute path: ${JSON.stringify(name)} in ${file}`);
    }
    if (normalized.split('/').includes('..')) {
      throw new Error(`Archive entry escapes the extraction directory: ${JSON.stringify(name)} in ${file}`);
    }
    if ((entry.unixMode & S_IFMT) === S_IFLNK) {
      throw new Error(`Archive entry is a symlink: ${JSON.stringify(name)} in ${file}`);
    }
    if (entry.uncompressedSize > limits.maxEntryBytes) {
      throw new Error(`Archive entry ${JSON.stringify(name)} is ${formatBytes(entry.uncompressedSize)}, over the ${formatBytes(limits.maxEntryBytes)} per-entry limit: ${file}`);
    }
    total += entry.uncompressedSize;
    if (total > limits.maxTotalBytes) {
      throw new Error(`Archive expands to more than the ${formatBytes(limits.maxTotalBytes)} total limit: ${file}`);
    }
  }
}

// Defence in depth: even after the central directory checks, reject anything
// the extractor turned into a symlink, special file or path outside the root.
function validateExtractedTree(root, file) {
  const realRoot = fs.realpathSync(root);
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      const rel = relative(root, full);
      if (stat.isSymbolicLink()) {
        throw new Error(`Archive extracted a symlink: ${JSON.stringify(rel)} in ${file}`);
      }
      if (stat.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!stat.isFile()) {
        throw new Error(`Archive extracted a non-regular file: ${JSON.stringify(rel)} in ${file}`);
      }
      if (fs.realpathSync(full) !== path.join(realRoot, rel)) {
        throw new Error(`Archive entry resolves outside the extraction directory: ${JSON.stringify(rel)} in ${file}`);
      }
    }
  }
}

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

// Locale-independent ordering, so reports are identical on every host.
export function comparePaths(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function textField(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function walkFiles(root, visit, { skipDirs = ['.git', 'build', 'target', '.gradle', 'node_modules'] } = {}) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => comparePaths(a.name, b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.includes(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        count += 1;
        if (visit(full) === false) return count;
      }
    }
  }
  return count;
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function relative(root, p) {
  return toPosix(path.relative(root, p)) || '.';
}

function extractArchiveToTemp(abs, limits) {
  const ext = path.extname(abs).toLowerCase();
  validateArchiveEntries(readArchiveEntries(abs), abs, limits);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-'));
  try {
    const res = spawnSync('unzip', ['-q', '-o', abs, '-d', tmp], { encoding: 'utf8' });
    if (res.error?.code === 'ENOENT') {
      throw new Error(`unzip is required to read ${ext} archives but was not found on PATH. Install unzip, or extract ${abs} and pass the directory instead.`);
    }
    if (res.status !== 0) {
      throw new Error(`unzip failed for ${abs}: ${res.stderr || res.stdout || res.error?.message || `exit code ${res.status}`}`);
    }
    validateExtractedTree(tmp, abs);
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
  return tmp;
}

// A jar/zip/hmod is checked, then unpacked into a temp dir; a plain directory
// is used as is. `limitOverrides` replaces individual ARCHIVE_LIMITS values.
export function materialize(input, limitOverrides = {}) {
  const abs = path.resolve(String(input));
  if (!fs.existsSync(abs)) throw new Error(`Not found: ${abs}`);
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    return { root: abs, archive: null, sourceType: 'directory', cleanup() {} };
  }
  const ext = path.extname(abs).toLowerCase();
  if (!ARCHIVE_EXT.has(ext)) {
    throw new Error(`Expected a directory or one of ${[...ARCHIVE_EXT].join(', ')}: ${abs}`);
  }
  const limits = resolveArchiveLimits(limitOverrides);
  const tmp = extractArchiveToTemp(abs, limits);
  return {
    root: tmp,
    archive: abs,
    sourceType: 'archive',
    cleanup() {
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

export function resourceRoot(root) {
  for (const candidate of ['src/main/resources', 'src/client/resources', 'src/main/resource', 'resources']) {
    const full = path.join(root, candidate);
    if (exists(full)) return full;
  }
  return root;
}

function firstExisting(root, candidates) {
  for (const candidate of candidates) {
    const full = path.join(root, candidate);
    if (exists(full)) return full;
  }
  return null;
}

function stripTomlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function findTomlEquals(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '=') return i;
  }
  return -1;
}

function splitTomlInline(body) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (quote === '"' && ch === '\\' && i + 1 < body.length) { current += body[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function parseTomlBasicString(value) {
  let out = '';
  for (let i = 1; i < value.length; i++) {
    const ch = value[i];
    if (ch === '"') break;
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[++i];
      if (next === 'n') out += '\n';
      else if (next === 't') out += '\t';
      else if (next === 'r') out += '\r';
      else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(value.slice(i + 1, i + 5))) {
        out += String.fromCharCode(parseInt(value.slice(i + 1, i + 5), 16));
        i += 4;
      } else out += next;
    } else out += ch;
  }
  return out;
}

function unquoteTomlKey(raw) {
  const key = String(raw).trim();
  if (!key) return '';
  if (key.startsWith('"')) return parseTomlBasicString(key);
  if (key.startsWith("'")) {
    const end = key.indexOf("'", 1);
    return end > 0 ? key.slice(1, end) : key.slice(1);
  }
  return key;
}

function parseTomlValue(raw) {
  const value = String(raw).trim();
  if (!value) return '';
  if ((value.startsWith('"""') && value.endsWith('"""')) || (value.startsWith("'''") && value.endsWith("'''"))) {
    return value.length >= 6 ? value.slice(3, -3) : '';
  }
  if (value.startsWith('"')) return parseTomlBasicString(value);
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    return end > 0 ? value.slice(1, end) : value.slice(1);
  }
  if (value.startsWith('[')) {
    const end = value.lastIndexOf(']');
    const body = end > 0 ? value.slice(1, end) : value.slice(1);
    return splitTomlInline(body).map((part) => parseTomlValue(part));
  }
  if (value.startsWith('{')) {
    const end = value.lastIndexOf('}');
    const body = end > 0 ? value.slice(1, end) : value.slice(1);
    const table = {};
    for (const part of splitTomlInline(body)) {
      const eq = findTomlEquals(part);
      if (eq < 0) continue;
      const key = unquoteTomlKey(part.slice(0, eq));
      if (!key) continue;
      table[key] = parseTomlValue(part.slice(eq + 1));
    }
    return table;
  }
  return value;
}

// Minimal, lenient TOML reader for the fields mods.toml / neoforge.mods.toml /
// horizon-mod.toml actually use. It never throws: unreadable lines are skipped.
// Scalars stay text, arrays become arrays and inline tables become objects.
export function parseTomlLite(text) {
  const out = { top: {}, mods: [], dependencies: [], tables: {}, arrays: {} };
  out.arrays.mods = out.mods;
  out.arrays.dependencies = out.dependencies;
  let target = out.top;

  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;
    if (line.startsWith('[[')) {
      const m = line.match(/^\[\[\s*([^\]]+?)\s*\]\]/);
      if (!m) continue;
      const name = m[1];
      const entry = {};
      let bucket;
      if (name === 'mods') bucket = out.mods;
      else if (name === 'dependencies' || name.startsWith('dependencies.')) bucket = out.dependencies;
      else bucket = out.arrays[name] ??= [];
      bucket.push(entry);
      target = entry;
      continue;
    }
    if (line.startsWith('[')) {
      const m = line.match(/^\[\s*([^\]]+?)\s*\]/);
      if (!m) continue;
      target = out.tables[m[1]] ??= {};
      continue;
    }
    const eq = findTomlEquals(line);
    if (eq < 0) continue;
    const key = unquoteTomlKey(line.slice(0, eq));
    if (!key) continue;
    let valueText = line.slice(eq + 1).trim();
    if (!valueText) continue;
    const multi = valueText.match(/^("""|''')/);
    if (multi && valueText.indexOf(multi[1], multi[1].length) === -1) {
      const delim = multi[1];
      const chunks = [valueText.slice(delim.length)];
      while (i + 1 < lines.length) {
        const next = lines[++i];
        const at = next.indexOf(delim);
        if (at >= 0) {
          chunks.push(next.slice(0, at));
          break;
        }
        chunks.push(next);
      }
      valueText = `${delim}${chunks.join('\n')}${delim}`;
    }
    target[key] = parseTomlValue(valueText);
  }
  return out;
}

function asText(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function asLicense(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts = value.map(asLicense).filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof value === 'object') return asText(value.name ?? value.id ?? value.url);
  return String(value);
}

function asVersionSpec(value) {
  if (value == null) return '*';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(asVersionSpec).join(', ');
  if (typeof value === 'object') {
    if (Array.isArray(value.any)) return value.any.map(asVersionSpec).join(' || ');
    if (Array.isArray(value.all)) return value.all.map(asVersionSpec).join(' && ');
    return JSON.stringify(value);
  }
  return String(value);
}

function addLoaderDependencies(meta, entries, { target = 'depends', optionalToRecommends = false } = {}) {
  for (const raw of Array.isArray(entries) ? entries : entries == null ? [] : [entries]) {
    const entry = typeof raw === 'string' ? { id: raw } : raw;
    if (!entry || typeof entry !== 'object') continue;
    const id = asText(entry.id ?? entry.modId);
    if (!id) continue;
    const spec = asVersionSpec(entry.versions ?? entry.versionRange ?? entry.version) || '*';
    if (optionalToRecommends && String(entry.optional).toLowerCase() === 'true') meta.recommends[id] = spec;
    else meta[target][id] = spec;
  }
}

function addForgeDependencies(meta, entries) {
  for (const entry of entries ?? []) {
    const id = asText(entry.modId ?? entry.id);
    if (!id) continue;
    const spec = asVersionSpec(entry.versionRange ?? entry.version) || '*';
    const type = String(entry.type ?? '').toLowerCase()
      || (String(entry.mandatory ?? '').toLowerCase() === 'false' ? 'optional' : 'required');
    if (type === 'optional') meta.recommends[id] = spec;
    else if (type === 'incompatible') meta.breaks[id] = spec;
    else if (type === 'discouraged') meta.discouraged[id] = spec;
    else meta.depends[id] = spec;
  }
}

function addTableDependencies(meta, table, target = 'depends') {
  for (const [id, raw] of Object.entries(table ?? {})) {
    if (!id) continue;
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { version: raw };
    const spec = asVersionSpec(entry.version) || '*';
    if (target === 'depends' && String(entry.optional).toLowerCase() === 'true') meta.recommends[id] = spec;
    else meta[target][id] = spec;
  }
}

function mixinConfigs(value) {
  const out = [];
  for (const entry of Array.isArray(value) ? value : value == null ? [] : [value]) {
    if (typeof entry === 'string') out.push(entry);
    else if (entry && typeof entry === 'object' && entry.config) out.push(entry.config);
  }
  return out.filter(Boolean);
}

function accessWidenerText(value) {
  if (value == null) return null;
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ') || null;
  return asText(value);
}

function entrypointEvidence(metadata) {
  const evidence = [];
  for (const [key, value] of sortedObjectEntries(metadata?.entrypoints)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      const text = typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? asText(entry.value ?? entry.class ?? entry.name)
          : null;
      if (text) evidence.push(`${metadata.manifestPath || metadata.loader || 'manifest'} entrypoints.${key}=${text}`);
    }
  }
  return evidence;
}

// Forge-family coremods are declared outside mods.toml. Record only the
// signatures that are actually present so a normal Forge mod is not blocked.
const FORGE_COREMOD_SERVICE = 'META-INF/services/cpw.mods.modlauncher.api.ITransformationService';

function readForgeCoreModSignals(resRoot) {
  const signals = [];
  const manifest = firstExisting(resRoot, ['META-INF/MANIFEST.MF']);
  if (manifest) {
    for (const line of (readText(manifest) || '').split(/\r?\n/)) {
      const match = line.match(/^(FMLCorePlugin|FMLCorePluginContainsFMLMod)\s*:\s*(.+)$/i);
      if (match) signals.push(`META-INF/MANIFEST.MF ${match[1]}=${match[2].trim()}`);
    }
  }
  if (exists(path.join(resRoot, 'META-INF/coremods.json'))) signals.push('META-INF/coremods.json');
  if (exists(path.join(resRoot, FORGE_COREMOD_SERVICE))) signals.push(FORGE_COREMOD_SERVICE);
  if (exists(path.join(resRoot, 'coremods'))) signals.push('coremods/');
  return signals.sort();
}

// Manifest files the toolkit recognizes. Loaders are ordered by how specific
// their metadata is: a Horizon package first, then Fabric, Quilt, NeoForge and
// Forge. Legacy Forge (mcmod.info) and LiteLoader (litemod.json) are not read:
// both stop at Minecraft 1.12.2, below the 1.21 floor of Horizon's port
// pipeline. See docs/upstream.md.
const MANIFEST_FILES = [
  { loader: 'horizon', path: 'horizon-mod.toml' },
  { loader: 'fabric', path: 'fabric.mod.json' },
  { loader: 'quilt', path: 'quilt.mod.json' },
  { loader: 'neoforge', path: 'META-INF/neoforge.mods.toml' },
  { loader: 'forge', path: 'META-INF/mods.toml' },
];

function emptyModMetadata() {
  return {
    loader: null,
    id: null,
    name: null,
    version: null,
    license: null,
    environment: null,
    entrypoints: {},
    depends: {},
    recommends: {},
    breaks: {},
    discouraged: {},
    mixinConfigs: [],
    manifestPath: null,
    manifests: [],
    conflicts: [],
    api: null,
    side: null,
    portedFrom: null,
    accessWidener: null,
    accessTransformer: null,
    coreMods: [],
    capabilities: [],
  };
}

function readOneManifest(resRoot, candidate) {
  const meta = emptyModMetadata();
  meta.loader = candidate.loader;
  meta.manifestPath = path.join(resRoot, candidate.path);

  if (candidate.loader === 'horizon') {
    const toml = parseTomlLite(readText(meta.manifestPath) || '');
    const first = toml.mods[0] ?? {};
    meta.id = asText(toml.top.id ?? first.modId);
    meta.name = asText(toml.top.name ?? first.displayName);
    meta.version = asText(toml.top.version ?? first.version);
    meta.license = asLicense(toml.top.license);
    meta.environment = asText(toml.top.side);
    meta.api = asText(toml.top.api);
    meta.side = asText(toml.top.side);
    meta.portedFrom = toml.top.ported_from ?? toml.tables.ported_from ?? null;
    meta.loaderVersion = asText(toml.top.api);
    meta.capabilities = Array.isArray(toml.top.capabilities) ? toml.top.capabilities.map(asText).filter(Boolean) : [];
    addTableDependencies(meta, toml.tables.dependencies);
    addTableDependencies(meta, toml.tables.incompatible, 'breaks');
    addTableDependencies(meta, toml.tables.discouraged, 'discouraged');
  } else if (candidate.loader === 'fabric') {
    const json = readJson(meta.manifestPath) || {};
    meta.id = asText(json.id);
    meta.name = asText(json.name);
    meta.version = asText(json.version);
    meta.license = asLicense(json.license);
    meta.environment = asText(json.environment);
    meta.entrypoints = json.entrypoints ?? {};
    meta.depends = json.depends ?? {};
    meta.recommends = json.recommends ?? {};
    meta.breaks = json.breaks ?? {};
    meta.accessWidener = accessWidenerText(json.accessWidener);
    meta.mixinConfigs = mixinConfigs(json.mixins);
    meta.loaderVersion = json.depends?.fabricloader ?? null;
  } else if (candidate.loader === 'quilt') {
    const json = readJson(meta.manifestPath) || {};
    const loader = json.quilt_loader ?? {};
    meta.id = asText(loader.id);
    meta.name = asText(loader.metadata?.name);
    meta.version = asText(loader.version);
    meta.license = asLicense(loader.metadata?.license);
    meta.environment = asText(json.minecraft?.environment);
    meta.entrypoints = loader.entrypoints ?? {};
    meta.accessWidener = accessWidenerText(json.access_widener);
    meta.mixinConfigs = mixinConfigs(json.mixin);
    addLoaderDependencies(meta, loader.depends, { optionalToRecommends: true });
    addLoaderDependencies(meta, loader.breaks, { target: 'breaks' });
    meta.loaderVersion = meta.depends.quilt_loader ?? null;
  } else {
    const toml = parseTomlLite(readText(meta.manifestPath) || '');
    const first = toml.mods[0] ?? {};
    meta.id = asText(first.modId);
    meta.name = asText(first.displayName);
    meta.version = asText(first.version);
    meta.license = asLicense(toml.top.license);
    meta.loaderVersion = asText(toml.top.loaderVersion);
    addForgeDependencies(meta, toml.dependencies);
    meta.mixinConfigs = (toml.arrays.mixins ?? []).map((entry) => asText(entry.config)).filter(Boolean);
    const declaredTransformer = (toml.arrays.accessTransformers ?? []).map((entry) => asText(entry.file)).filter(Boolean)[0] ?? null;
    meta.accessTransformer = declaredTransformer
      ?? (exists(path.join(resRoot, 'META-INF/accesstransformer.cfg')) ? 'META-INF/accesstransformer.cfg' : null);
    meta.coreMods = readForgeCoreModSignals(resRoot);
  }
  return meta;
}

function relativeManifestPath(resRoot, meta) {
  return meta.manifestPath ? relative(resRoot, meta.manifestPath) : null;
}

function mergeDependencyField(parsed, resRoot, field, conflicts) {
  const byId = new Map();
  for (const meta of parsed) {
    for (const [id, value] of Object.entries(meta[field] ?? {})) {
      if (!id) continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ loader: meta.loader, path: relativeManifestPath(resRoot, meta), value });
    }
  }
  const merged = {};
  for (const id of [...byId.keys()].sort()) {
    const entries = byId.get(id);
    merged[id] = entries[0].value;
    if (new Set(entries.map((entry) => JSON.stringify(entry.value))).size > 1) {
      conflicts.push({ field, id, values: entries });
    }
  }
  return merged;
}

function mergeIdentityField(parsed, resRoot, field, conflicts) {
  const entries = parsed
    .filter((meta) => meta[field] != null)
    .map((meta) => ({ loader: meta.loader, path: relativeManifestPath(resRoot, meta), value: meta[field] }));
  if (entries.length > 1 && new Set(entries.map((entry) => JSON.stringify(entry.value))).size > 1) {
    conflicts.push({ field, values: entries });
  }
}

export function readModMetadata(resRoot) {
  const parsed = MANIFEST_FILES
    .filter((candidate) => exists(path.join(resRoot, candidate.path)))
    .map((candidate) => readOneManifest(resRoot, candidate));
  const primary = parsed[0] ?? null;
  const meta = primary ? { ...emptyModMetadata(), ...primary } : emptyModMetadata();
  const conflicts = [];

  for (const field of ['depends', 'recommends', 'breaks', 'discouraged']) {
    meta[field] = mergeDependencyField(parsed, resRoot, field, conflicts);
  }
  mergeIdentityField(parsed, resRoot, 'id', conflicts);
  mergeIdentityField(parsed, resRoot, 'version', conflicts);
  meta.mixinConfigs = [...new Set(parsed.flatMap((entry) => entry.mixinConfigs ?? []))].sort();
  meta.coreMods = [...new Set(parsed.flatMap((entry) => entry.coreMods ?? []))].sort();
  meta.accessTransformer = parsed.map((entry) => entry.accessTransformer).find(Boolean) ?? null;
  meta.manifests = parsed.map((entry) => ({
    loader: entry.loader,
    path: relativeManifestPath(resRoot, entry),
    id: entry.id,
    version: entry.version,
  }));
  const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  conflicts.sort((a, b) => (a.field === b.field
    ? compareText(String(a.id ?? ''), String(b.id ?? ''))
    : compareText(a.field, b.field)));
  meta.conflicts = conflicts;

  // A few mods ship a META-INF/MANIFEST.MF with a license even without a loader file.
  if (!meta.license) {
    const manifest = firstExisting(resRoot, ['META-INF/MANIFEST.MF']);
    if (manifest) {
      const line = (readText(manifest) || '').split(/\r?\n/).find((l) => /^License/i.test(l));
      if (line) meta.license = line.split(':').slice(1).join(':').trim();
    }
  }
  return meta;
}

// Licence classification is a workflow hint, not legal advice. It maps a
// manifest licence string to one row of the matrix in docs/policy.md so reports,
// plans and skills can show the evidence sources and publication gate that
// apply. Unknown and ambiguous values fall back to restrictive handling.
const LICENSE_EVIDENCE_ORDER = [
  'source',
  'jar-metadata',
  'resource-files',
  'runtime-oracle',
  'runtime-observation',
  'public-docs',
  'logs',
  'scenario-outputs',
];

const LICENSE_POLICIES = {
  permissive: {
    label: 'Permissive open source',
    automation: 'strongest automation and source mapping',
    evidenceSources: ['source', 'jar-metadata', 'resource-files', 'runtime-oracle', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publish with attribution, the original licence terms and ported_from',
    publishable: true,
    cleanRoom: false,
    note: 'Source may be read for requirements. Reimplement cleanly and keep the notice.',
  },
  copyleft: {
    label: 'Copyleft open source',
    automation: 'strong automation and source mapping',
    evidenceSources: ['source', 'jar-metadata', 'resource-files', 'runtime-oracle', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publish only with the required source, notices and licence terms, or with permission',
    publishable: true,
    cleanRoom: false,
    note: 'Check licence obligations before distributing the port.',
  },
  'all-rights-reserved': {
    label: 'All rights reserved',
    automation: 'black-box support',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: publish only an independently written port after a legal check and permission review',
    publishable: false,
    cleanRoom: true,
    note: 'Do not copy code. Recover behaviour from observation and public docs.',
  },
  'no-derivatives': {
    label: 'No derivatives',
    automation: 'triage and private research only',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: never publish without written permission from the rightsholder',
    publishable: false,
    cleanRoom: true,
    note: 'Observe and record requirements only. Do not create a derivative without permission.',
  },
  'non-commercial': {
    label: 'Non-commercial',
    automation: 'triage and private research only',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: never publish for a commercial purpose without written permission; confirm the non-commercial terms',
    publishable: false,
    cleanRoom: true,
    note: 'Observe and record requirements only. Do not publish under non-commercial terms without permission.',
  },
  unknown: {
    label: 'Unknown or unclear licence',
    automation: 'metadata and observed behaviour only',
    evidenceSources: ['jar-metadata', 'public-docs', 'runtime-observation'],
    publication: 'publication checkpoint: verify the licence and record the maintainer decision before publishing',
    publishable: false,
    cleanRoom: true,
    note: 'Treat as all rights reserved until the licence is verified.',
  },
};

// Most restrictive first. A compound licence expression is read
// conservatively: the most restrictive recognizable term decides the tier.
const LICENSE_TIER_ORDER = ['no-derivatives', 'non-commercial', 'all-rights-reserved', 'unknown', 'copyleft', 'permissive'];

function licenseTerms(text) {
  const terms = new Set();
  if (!text) return terms;
  if (/(?:^|[^a-z0-9])(?:nd|no-?deriv(?:ative)?s?|non-?deriv)/.test(text)) terms.add('no-derivatives');
  if (/(?:^|[^a-z0-9])(?:nc|non-?commercial)/.test(text)) terms.add('non-commercial');
  if (/all rights reserved|any rights reserved|proprietary|closed[- ]source|unlicen[cs]ed|\barr\b|no licen[cs]e/.test(text)) terms.add('all-rights-reserved');
  if (/(?:^|[^a-z0-9])(?:unknown|unclear|custom|other)\b|see licen[cs]e|licen[cs]e (?:file|text)\b|licen[cs]eref|\bbusl\b|business source|elastic-2/.test(text)) terms.add('unknown');
  if (/gpl|agpl|mpl|epl|cddl|eupl|\bosl\b|cc[- ]by[- ]sa|share[- ]alike|copyleft|cecill|artistic|\bofl\b/.test(text)) terms.add('copyleft');
  if (/mit|apache|bsd|isc|unlicen[cs]e|cc0|cc[- ]by\b|zlib|bsl-1\.0|0bsd|x11|wtfpl|ms-pl|public domain|postgresql|python-2/.test(text)) terms.add('permissive');
  return terms;
}

function licenseTier(terms) {
  for (const tier of LICENSE_TIER_ORDER) {
    if (terms.has(tier)) return tier;
  }
  return 'unknown';
}

export function classifyLicense(value) {
  const raw = asLicense(value);
  const text = String(raw ?? '').trim().toLowerCase();
  const terms = licenseTerms(text);
  const tier = licenseTier(terms);
  const policy = LICENSE_POLICIES[tier];
  const notes = [policy.note];
  if (!text) notes.push('No licence metadata was found.');
  if (terms.size > 1) notes.push(`Compound licence text matched ${[...terms].sort().join(', ')}; the most restrictive term decides the tier.`);
  if (tier === 'unknown' && text) notes.push('The licence text was not recognized. Ask the maintainer before publishing.');
  return {
    license: raw ?? null,
    tier,
    label: policy.label,
    matched: [...terms].sort(),
    automation: policy.automation,
    evidenceSources: [...policy.evidenceSources].sort((a, b) => LICENSE_EVIDENCE_ORDER.indexOf(a) - LICENSE_EVIDENCE_ORDER.indexOf(b)),
    publication: policy.publication,
    publishable: policy.publishable,
    cleanRoom: policy.cleanRoom,
    hints: notes,
  };
}

function normalizePortedFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = {};
  for (const key of ['id', 'version', 'license', 'url']) {
    const text = asText(value[key]);
    if (text) fields[key] = text;
  }
  return Object.keys(fields).length ? fields : null;
}

function missingPortedFromFields(portedFrom) {
  return ['id', 'version', 'license', 'url'].filter((key) => !portedFrom?.[key]);
}

export function readMixinConfigs(resRoot, metadata) {
  const configs = [];
  const seen = new Set();

  const add = (configPath, source) => {
    if (!configPath) return;
    const clean = String(configPath).replace(/^\/+/, '');
    const full = path.join(resRoot, clean);
    if (!exists(full) || seen.has(full)) return;
    seen.add(full);
    const json = readJson(full) || {};
    const classes = [];
    for (const key of ['mixins', 'client', 'server']) {
      for (const entry of json[key] ?? []) classes.push({ name: entry, env: key });
    }
    configs.push({
      path: relative(resRoot, full),
      source,
      package: json.package ?? null,
      required: json.required ?? null,
      plugin: json.plugin ?? null,
      compatibilityLevel: json.compatibilityLevel ?? null,
      mixins: classes,
    });
  };

  for (const config of metadata.mixinConfigs ?? []) add(config, 'manifest');

  // Also catch configs the manifest forgot to list.
  walkFiles(resRoot, (file) => {
    const base = path.basename(file);
    if (/\.mixins\.json$/i.test(base) || /^mixins\..*\.json$/i.test(base)) add(relative(resRoot, file), 'discovered');
  }, { skipDirs: ['.git', 'build', 'target', '.gradle'] });

  return configs;
}

const ASSET_CATEGORIES = ['models', 'textures', 'lang', 'blockstates', 'sounds', 'shaders', 'particles', 'font', 'atlases'];
const DATA_CATEGORIES = ['recipes', 'recipe', 'loot_tables', 'loot_table', 'tags', 'worldgen', 'advancements', 'advancement', 'functions', 'structures', 'dimension', 'damage_type', 'enchantment'];

function categorize(relPath) {
  const parts = relPath.split('/');
  // assets/<ns>/<category>/... or data/<ns>/<category>/...
  const category = parts[2] ?? 'other';
  return category;
}

export function scanContent(resRoot) {
  const assets = { total: 0, byCategory: {}, namespaces: new Set() };
  const data = { total: 0, byCategory: {}, namespaces: new Set() };
  const files = [];

  for (const kind of ['assets', 'data']) {
    const dir = path.join(resRoot, kind);
    if (!exists(dir)) continue;
    const bucket = kind === 'assets' ? assets : data;
    walkFiles(dir, (file) => {
      const rel = relative(resRoot, file);
      const parts = rel.split('/');
      if (parts[1]) bucket.namespaces.add(parts[1]);
      const category = categorize(rel);
      bucket.byCategory[category] = (bucket.byCategory[category] ?? 0) + 1;
      bucket.total += 1;
      if (files.length < 500) files.push(rel);
    });
  }

  assets.namespaces = [...assets.namespaces].sort();
  data.namespaces = [...data.namespaces].sort();
  return { assets, data, files };
}

export function scanClasses(root, sourceType, nestedRoots = []) {
  const byPackage = {};
  const origins = [];
  let total = 0;
  const scan = (base, origin, want) => {
    const originByPackage = {};
    let originTotal = 0;
    walkFiles(base, (file) => {
      if (!want.test(file)) return;
      originTotal += 1;
      total += 1;
      const rel = relative(base, file);
      const parts = rel.split('/');
      const pkg = parts.slice(0, Math.max(0, parts.length - 1)).join('.') || '(root)';
      byPackage[pkg] = (byPackage[pkg] ?? 0) + 1;
      if (origin) originByPackage[pkg] = (originByPackage[pkg] ?? 0) + 1;
    });
    if (origin) origins.push({ origin, total: originTotal, byPackage: Object.fromEntries(sortedObjectEntries(originByPackage)) });
  };
  scan(root, null, sourceType === 'archive' ? /\.class$/ : /\.(java|kt)$/);
  for (const nested of nestedRoots) scan(nested.root, nested.origin, /\.class$/);
  origins.sort((a, b) => (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
  return { total, byPackage: Object.fromEntries(sortedObjectEntries(byPackage)), origins };
}

const EVENT_PATTERNS = [
  { kind: 'fabric-event', re: /\b(ClientTickEvents|ServerTickEvents|HudRenderCallback|WorldRenderEvents|ScreenEvents|KeyBindingHelper|PayloadTypeRegistry|ServerPlayConnectionEvents|PlayerBlockBreakEvents)\b/ },
  { kind: 'neoforge-event', re: /\b(SubscribeEvent|@EventBusSubscriber|EventBusSubscriber|ClientTickEvent|ServerTickEvent|TickEvent|RenderLevelStageEvent|RegisterKeyMappingsEvent|RegisterGuiLayersEvent|RegisterEvent|FMLCommonSetupEvent|FMLClientSetupEvent|BuildCreativeModeTabContentsEvent|RegisterCapabilitiesEvent|ModLifecycleEvent|PlayerEvent|LevelEvent)\b/ },
  { kind: 'entrypoint', re: /\b(ClientModInitializer|ModInitializer|DedicatedServerModInitializer|PreLaunchEntrypoint|QuiltModInitializer)\b/ },
  { kind: 'entrypoint', re: /(@Mod\b|ModLoadingContext|FMLModContainer|net\.minecraftforge\.fml|net\.neoforged\.fml)/ },
  { kind: 'registry', re: /\b(Registry\.register|Registries\.|DeferredRegister|BlockEntityType|EntityType|Item\.Properties)\b/ },
  { kind: 'config', re: /\b(YACL|YetAnotherConfigLib|ConfigScreen|ClothConfig|ConfigBuilder|ConfigManager)\b/ },
  { kind: 'keybind', re: /\b(KeyMapping|KeyBinding)\b/ },
  { kind: 'render', re: /\b(GuiGraphics|PoseStack|MultiBufferSource|RenderType|ShaderInstance|RenderSystem)\b/ },
  { kind: 'sodium', re: /\b(Sodium|Embeddium|Iris|OptiFine)\b/ },
  { kind: 'command', re: /\b(CommandRegistrationCallback|CommandDispatcher|LiteralArgumentBuilder|registerCommands|@command|SimpleCommand)\b/ },
  { kind: 'network', re: /\b(PayloadTypeRegistry|ServerPlayNetworking|ClientPlayNetworking|CustomPacketPayload|SimpleChannel|NetworkRegistry|PayloadCodec)\b/ },
  { kind: 'accesswidener', re: /\b(AccessWidener|accessWidener|ClassTweaker)\b/ },
];

const RISK_PATTERNS = [
  { kind: 'coremod-asm', re: /\b(org\.objectweb\.asm|IClassTransformer|ILaunchPluginService|IExtensionPoint|ModLauncher|CoreMod|cpw\.mods\.modlauncher|IFMLLoadingPlugin|ITransformationService|FMLCorePlugin)\b/ },
  { kind: 'jni-native', re: /\b(System\.loadLibrary|System\.load\(|JNIEnv|com\.sun\.jna|Native\.load)\b/ },
  { kind: 'jvm-internals', re: /\b(sun\.misc\.Unsafe|java\.lang\.instrument|URLClassLoader|defineClass)\b/ },
  { kind: 'reflection', re: /\b(java\.lang\.reflect|Class\.forName|getDeclaredField|setAccessible)\b/ },
];

const MIXIN_INJECTOR_KINDS = [
  'Inject', 'Redirect', 'ModifyArg', 'ModifyArgs', 'ModifyVariable',
  'ModifyConstant', 'Overwrite', 'WrapOperation', 'WrapWithCondition',
];

// Slice a parenthesised call from openIndex, ignoring parentheses inside
// string literals so descriptors such as "Lnet/minecraft/Gui;render()V" work.
function readBalancedCall(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (!depth) return text.slice(openIndex + 1, i);
    }
  }
  return text.slice(openIndex + 1);
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

function quotedStrings(text) {
  return [...String(text ?? '').matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

function compareInjectors(a, b) {
  return comparePaths(a.file, b.file)
    || a.line - b.line
    || comparePaths(a.kind, b.kind)
    || comparePaths(a.at ?? '', b.at ?? '')
    || comparePaths(a.atTarget ?? '', b.atTarget ?? '')
    || comparePaths(a.methods.join(','), b.methods.join(','));
}

// Read Mixin annotations from the whole file text so annotations split over
// several lines keep their method and @At values. Only annotation arguments
// are recorded; no third-party code is copied.
function scanMixinAnnotations(text, rel) {
  const mixins = [];
  const injectors = [];
  const pattern = new RegExp(`@(Mixin|${MIXIN_INJECTOR_KINDS.join('|')})\\b`, 'g');
  let match;
  while ((match = pattern.exec(text))) {
    const kind = match[1];
    const line = lineNumberAt(text, match.index);
    let cursor = match.index + match[0].length;
    let args = '';
    const open = text.slice(cursor).match(/^\s*\(/);
    if (open) {
      const openIndex = cursor + open[0].length - 1;
      args = readBalancedCall(text, openIndex);
      cursor = openIndex + args.length + 2;
    }
    if (kind === 'Mixin') {
      const target = args.match(/([A-Za-z0-9_$.]+)\.class/);
      if (target) mixins.push({ target: target[1], file: rel, line });
    } else {
      const method = args.match(/\bmethod\s*=\s*(\{[^}]*\}|"[^"]*")/);
      const atMatch = args.match(/(?:@\s*)?(?:[A-Za-z0-9_$.]+\.)?At\s*\(/);
      let at = null;
      let atTarget = null;
      if (atMatch) {
        const atArgs = readBalancedCall(args, atMatch.index + atMatch[0].length - 1);
        at = atArgs.match(/\bvalue\s*=\s*"([A-Z_]+)"/)?.[1]
          ?? atArgs.match(/"([A-Z_]+)"/)?.[1]
          ?? null;
        atTarget = atArgs.match(/\btarget\s*=\s*"([^"]*)"/)?.[1] ?? null;
      }
      injectors.push({ kind, methods: quotedStrings(method?.[1]), at, atTarget, file: rel, line });
    }
    pattern.lastIndex = cursor;
  }
  return { mixins, injectors };
}

function summarizeInjectors(injectors) {
  const byKind = {};
  for (const injector of injectors) byKind[injector.kind] = (byKind[injector.kind] ?? 0) + 1;
  return {
    total: injectors.length,
    byKind: Object.fromEntries(Object.entries(byKind).sort(([a], [b]) => comparePaths(a, b))),
    targets: [...new Set(injectors.flatMap((injector) => injector.methods))].sort(comparePaths),
    at: [...new Set(injectors.map((injector) => injector.at).filter(Boolean))].sort(comparePaths),
  };
}

export function scanSource(root) {
  const imports = new Set();
  const events = [];
  const signals = [];
  const mixinTargets = [];
  const injectors = [];
  let javaFiles = 0;
  let kotlinFiles = 0;

  walkFiles(root, (file) => {
    if (!/\.(java|kt)$/.test(file)) return;
    if (/\.java$/.test(file)) javaFiles += 1;
    else kotlinFiles += 1;
    const rel = relative(root, file);
    const lines = (readText(file) || '').split(/\r?\n/);
    lines.forEach((line, i) => {
      const imp = line.match(/^\s*import\s+([A-Za-z0-9_.*]+)\s*;?/);
      if (imp) imports.add(imp[1]);
      for (const pattern of EVENT_PATTERNS) {
        const m = line.match(pattern.re);
        if (m) events.push({ kind: pattern.kind, match: m[0], file: rel, line: i + 1 });
      }
      for (const risk of RISK_PATTERNS) {
        const m = line.match(risk.re);
        if (m) signals.push({ kind: risk.kind, match: m[0], file: rel, line: i + 1 });
      }
    });
    const scanned = scanMixinAnnotations(lines.join('\n'), rel);
    mixinTargets.push(...scanned.mixins);
    injectors.push(...scanned.injectors);
    for (const injector of scanned.injectors) {
      events.push({
        kind: 'inject',
        match: injector.kind,
        method: injector.methods.join('|'),
        at: injector.at,
        file: rel,
        line: injector.line,
      });
    }
  });

  const annotations = {};
  if (mixinTargets.length) annotations.mixin = mixinTargets.sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line);
  if (injectors.length) {
    injectors.sort(compareInjectors);
    annotations.inject = injectors.length;
    annotations.injectors = injectors;
    annotations.injectorSummary = summarizeInjectors(injectors);
  }

  return {
    javaFiles,
    kotlinFiles,
    imports: [...imports].sort(),
    annotations,
    events: events.slice(0, 1000),
    signals: signals.slice(0, 1000),
  };
}

function listNestedJarFiles(root) {
  const found = [];
  walkFiles(root, (file) => {
    if (path.extname(file).toLowerCase() !== '.jar') return;
    found.push(relative(root, file));
  });
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function collectNestedJars(root, limits, cleanups) {
  const records = [];
  const origins = [];
  const visit = (baseRoot, prefix, depth) => {
    for (const rel of listNestedJarFiles(baseRoot)) {
      const label = prefix ? `${prefix}!/${rel}` : rel;
      const jarDepth = depth + 1;
      if (jarDepth > NESTED_ARCHIVE_MAX_DEPTH) {
        records.push({
          path: label,
          depth: jarDepth,
          skipped: true,
          reason: `Nested jar depth ${jarDepth} exceeds the maximum depth of ${NESTED_ARCHIVE_MAX_DEPTH}`,
          metadata: null,
          classes: null,
        });
        continue;
      }
      const tmp = extractArchiveToTemp(path.join(baseRoot, rel), limits);
      cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
      const nestedResRoot = resourceRoot(tmp);
      const metadata = readModMetadata(nestedResRoot);
      if (metadata.manifestPath) metadata.manifestPath = relative(nestedResRoot, metadata.manifestPath);
      records.push({ path: label, depth: jarDepth, skipped: false, metadata, classes: null });
      origins.push({ origin: label, root: tmp });
      visit(tmp, label, jarDepth);
    }
  };
  visit(root, null, 0);
  records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { records, origins };
}

export function inspectMod(input, limitOverrides = {}) {
  const mat = materialize(input, limitOverrides);
  const nestedCleanups = [];
  try {
    const resRoot = resourceRoot(mat.root);
    const metadata = readModMetadata(resRoot);
    if (metadata.manifestPath) metadata.manifestPath = relative(resRoot, metadata.manifestPath);
    const mixins = readMixinConfigs(resRoot, metadata);
    const content = scanContent(resRoot);
    const nested = collectNestedJars(mat.root, resolveArchiveLimits(limitOverrides), nestedCleanups);
    const classes = scanClasses(mat.root, mat.sourceType, nested.origins);
    const classOrigins = new Map((classes.origins ?? []).map((entry) => [entry.origin, {
      total: entry.total,
      byPackage: entry.byPackage,
    }]));
    const nestedJars = nested.records.map((record) => (record.skipped
      ? record
      : { ...record, classes: classOrigins.get(record.path) ?? { total: 0, byPackage: {} } }));
    const source = scanSource(mat.root);
    return {
      schemaVersion: RESULT_SCHEMA_VERSION,
      kind: INSPECTION_KIND,
      input: path.resolve(String(input)),
      sourceType: mat.sourceType,
      resourceRoot: relative(mat.root, resRoot),
      metadata,
      mixins,
      content,
      classes,
      nestedJars,
      source,
    };
  } finally {
    for (const cleanup of nestedCleanups.reverse()) cleanup();
    mat.cleanup();
  }
}

export function copyTree(from, to, onFile) {
  const copied = [];
  walkFiles(from, (file) => {
    const rel = relative(from, file);
    const dest = path.join(to, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    copied.push(rel);
    if (onFile) onFile(rel, dest);
  });
  return copied;
}

// ---------------------------------------------------------------------------
// Horizon API mapping, classification, parity plans, extraction and reports
// ---------------------------------------------------------------------------

function eventList(inspection, kind) {
  return (inspection.source?.events ?? []).filter((event) => event.kind === kind);
}

function signalList(inspection, kind) {
  return (inspection.source?.signals ?? []).filter((signal) => signal.kind === kind);
}

function importMatches(inspection, re) {
  return (inspection.source?.imports ?? []).filter((name) => re.test(name));
}

function eventEvidence(events) {
  return [...new Set(events.map((e) => `${e.file}:${e.line} ${e.match}`))].sort();
}

function signalEvidence(signals) {
  return [...new Set(signals.map((e) => `${e.file}:${e.line} ${e.match}`))].sort();
}

function importEvidence(imports) {
  return [...new Set(imports.map((name) => `import ${name}`))].sort();
}

function sortedObjectEntries(obj) {
  return Object.entries(obj ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

function categorySummary(byCategory) {
  return sortedObjectEntries(byCategory).map(([cat, count]) => `${cat}=${count}`).join(', ');
}

// Reference keys from docs/refs.md for each mapping. Every entry in API_MAP
// must have a non-empty list here; test/core.test.mjs checks the schema and
// that each key is defined in docs/refs.md.
const MAPPING_SOURCES = {
  'horizon-native': ['HORIZON-MANIFEST', 'HORIZON-CONTENT'],
  'loader-manifest': ['FABRIC-DOCS', 'QUILT-DOCS', 'FORGE-DOCS', 'NEOFORGE-DOCS', 'HORIZON-MANIFEST'],
  'java-source': ['HORIZON-HOOKS-DIR'],
  'kotlin-source': ['HORIZON-HOOKS-DIR'],
  'java-bytecode': ['HORIZON-HOOKS-DIR'],
  entrypoint: ['HORIZON-HOOKS', 'HORIZON-PHASES'],
  registry: ['HORIZON-CONTENT', 'HORIZON-PARTS', 'HORIZON-HOOKS-DIR'],
  'fabric-events': ['FABRIC-DOCS', 'HORIZON-HOOKS'],
  'neoforge-events': ['NEOFORGE-DOCS', 'HORIZON-HOOKS', 'HORIZON-NEOFORGE'],
  commands: ['HORIZON-COMMANDS', 'HORIZON-HOOKS'],
  networking: ['HORIZON-HOOKS'],
  config: ['HORIZON-HOOKS'],
  keybind: ['HORIZON-HOOKS'],
  render: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
  mixin: ['HORIZON-NATIVE-MIXINS', 'HORIZON-NATIVE', 'MIXIN-WIKI'],
  'access-widener': ['HORIZON-MANIFEST', 'HORIZON-NATIVE-MIXINS'],
  reflection: ['HORIZON-HOOKS-DIR'],
  'sodium-optifine': ['HORIZON-HOOKS-DIR'],
  'coremod-asm': ['HORIZON-NATIVE-MIXINS', 'HORIZON-HOOKS'],
  'jni-native': ['HORIZON-NATIVE'],
  'jvm-internals': ['HORIZON-NATIVE'],
  'content-assets': ['HORIZON-CONTENT'],
  'content-data': ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
};

// Canonical orders keep hook semantics arrays deterministic no matter how a
// caller wrote them.
const HOOK_KIND_ORDER = ['collection', 'cancellable', 'listener', 'replacement'];
const HOOK_CONTRACT_ORDER = ['cancel', 'collect', 'listen', 'replace'];

const DEFAULT_DATA_MIGRATION = {
  schema: 'horizon-api-0.2',
  action: 'validate-or-migrate',
  sourceRoot: 'data/<namespace>/<category>/',
  horizonRoot: 'data/<namespace>/horizon/<category>/',
  sources: ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
};

function orderedUnique(values, order) {
  const set = new Set(values ?? []);
  const known = order.filter((value) => set.has(value));
  const rest = [...set].filter((value) => !order.includes(value)).sort(comparePaths);
  return [...known, ...rest];
}

// Hook semantics flags are yes, no, mixed or unknown. Unknown is kept
// explicit so a plan never turns an unchecked hook family into a false claim.
function semanticsFlag(value) {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return ['yes', 'no', 'mixed', 'unknown'].includes(value) ? value : 'unknown';
}

function normalizeHookSemantics(semantics = {}) {
  return {
    kinds: orderedUnique(semantics.kinds, HOOK_KIND_ORDER),
    contracts: orderedUnique(semantics.contracts, HOOK_CONTRACT_ORDER),
    cancellable: semanticsFlag(semantics.cancellable),
    priority: semanticsFlag(semantics.priority),
    receiveCancelled: semanticsFlag(semantics.receiveCancelled),
    out: [...new Set(semantics.out ?? [])].sort(comparePaths),
    sources: [...new Set(semantics.sources ?? [])].sort(comparePaths),
  };
}

function normalizeDataMigration(meta = {}) {
  return {
    schema: textField(meta.schema) ?? DEFAULT_DATA_MIGRATION.schema,
    action: textField(meta.action) ?? DEFAULT_DATA_MIGRATION.action,
    sourceRoot: textField(meta.sourceRoot) ?? DEFAULT_DATA_MIGRATION.sourceRoot,
    horizonRoot: textField(meta.horizonRoot) ?? DEFAULT_DATA_MIGRATION.horizonRoot,
    sources: [...new Set(meta.sources ?? DEFAULT_DATA_MIGRATION.sources)].sort(comparePaths),
  };
}

function mechanicsValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

function normalizeMechanics(mechanics) {
  if (mechanics == null) return [];
  if (!Array.isArray(mechanics)) throw new TypeError('mechanics must be an array of { name, group, value, unit, source } objects');
  const seen = new Set();
  const rows = [];
  mechanics.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`mechanics[${index}] must be an object`);
    }
    const name = textField(entry.name);
    const group = textField(entry.group);
    const unit = textField(entry.unit);
    const source = textField(entry.source);
    const value = mechanicsValue(entry.value);
    const missing = [
      name ? null : 'name',
      group ? null : 'group',
      value === null ? 'value' : null,
      unit ? null : 'unit',
      source ? null : 'source',
    ].filter(Boolean);
    if (missing.length) throw new TypeError(`mechanics[${index}] is missing ${missing.join(', ')}`);
    const key = JSON.stringify([group, name, value, unit, source]);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ group, name, value, unit, source });
  });
  return rows.sort((a, b) => comparePaths(a.group, b.group)
    || comparePaths(a.name, b.name)
    || comparePaths(a.source, b.source)
    || comparePaths(String(a.value), String(b.value))
    || comparePaths(a.unit, b.unit));
}

// Java injector names overlap some native mixin kind names, but the pinned
// native-route pages describe no one-to-one mapping. These are candidates for
// guidance only and are labelled that way in mapping evidence.
function nativeMixinCandidate(injector) {
  if (injector.kind === 'Inject') {
    if (injector.at === 'HEAD') return 'HEAD';
    if (injector.at === 'RETURN' || injector.at === 'TAIL') return 'RETURN';
    if (injector.at === 'INVOKE') return 'BEFORE_CALL/AFTER_CALL';
    return null;
  }
  return {
    Redirect: 'WRAP_OPERATION',
    ModifyArg: 'MODIFY_ARG',
    ModifyArgs: 'MODIFY_ARGS',
    ModifyVariable: 'MODIFY_VARIABLE',
    ModifyConstant: 'MODIFY_CONSTANT',
    Overwrite: 'OVERWRITE',
    WrapOperation: 'WRAP_OPERATION',
    WrapWithCondition: 'WRAP_OPERATION',
  }[injector.kind] ?? null;
}

const API_MAP = [
  {
    id: 'horizon-native',
    category: 'metadata',
    java: 'Horizon .hmod manifest',
    horizon: 'horizon-mod.toml (already a Horizon package)',
    status: 'supported',
    requirement: 'Verify the existing Horizon package manifest and content inventory.',
    verification: 'Run cargo horizon-mod check on the .hmod and compare the manifest fields with this report.',
    notes: 'This input is already a Horizon package. No JVM loader conversion is needed.',
    detect: (ins) => (ins.metadata?.loader === 'horizon'
      ? { count: 1, evidence: [ins.metadata.manifestPath || 'horizon-mod.toml'] }
      : null),
  },
  {
    id: 'loader-manifest',
    category: 'metadata',
    java: 'Fabric / Quilt / Forge / NeoForge manifest',
    horizon: 'horizon-mod.toml (api = "0.2") with ported_from metadata',
    status: 'supported',
    requirement: 'Create horizon-mod.toml with id, name, version, license, side and ported_from fields.',
    verification: 'Inspect horizon-mod.toml and run cargo horizon-mod check <file.hmod> --json.',
    notes: 'The JVM loader metadata is not carried over. It is translated into a Horizon manifest scaffold.',
    detect: (ins) => {
      const loader = ins.metadata?.loader;
      if (!['fabric', 'quilt', 'forge', 'neoforge'].includes(loader)) return null;
      return { count: 1, evidence: [ins.metadata.manifestPath || `${loader} manifest`] };
    },
  },
  {
    id: 'java-source',
    category: 'code',
    java: 'Java source (JVM mod code)',
    horizon: 'Rust crate using horizon-mod-api (crate mod_api), rewritten clean-room',
    status: 'partial',
    requirement: 'Reimplement the mod behaviour in Rust using horizon-mod-api; do not translate Java code verbatim.',
    verification: 'Show the Rust implementation and a scenario test or log proving the mapped behaviour matches the original.',
    notes: 'Horizon runs Rust mods only. Source inspection is for requirements when the licence permits. Closed-source or unlicensed mods use black-box observation.',
    detect: (ins) => {
      const n = ins.source?.javaFiles ?? 0;
      return n > 0 ? { count: n, evidence: [`${n} .java source file(s)`] } : null;
    },
  },
  {
    id: 'kotlin-source',
    category: 'code',
    java: 'Kotlin source (JVM mod code)',
    horizon: 'Rust crate using horizon-mod-api, rewritten clean-room',
    status: 'partial',
    requirement: 'Recover the Kotlin mod behaviour and reimplement it in Rust.',
    verification: 'Show the Rust implementation and behaviour evidence matching the original mod.',
    notes: 'Horizon has no JVM or Kotlin runtime.',
    detect: (ins) => {
      const n = ins.source?.kotlinFiles ?? 0;
      return n > 0 ? { count: n, evidence: [`${n} .kt source file(s)`] } : null;
    },
  },
  {
    id: 'java-bytecode',
    category: 'code',
    java: 'Compiled Java bytecode (.class only)',
    horizon: 'Rust rewrite from decompilation or black-box observation, under clean-room rules',
    status: 'partial',
    requirement: 'Recover behaviour from compiled classes and reimplement it in Rust without copying code.',
    verification: 'Record the decompilation or observation method and scenario tests that cover the recovered behaviour.',
    notes: 'No source files were found. Use runtime observation or decompilation only where the licence allows it.',
    detect: (ins) => {
      const n = ins.classes?.total ?? 0;
      const java = ins.source?.javaFiles ?? 0;
      if (n <= 0 || java > 0) return null;
      return { count: n, evidence: [`${n} .class file(s) in ${Object.keys(ins.classes?.byPackage ?? {}).length} package(s)`] };
    },
  },
  {
    id: 'entrypoint',
    category: 'lifecycle',
    java: 'Mod initializer / entrypoint (ModInitializer, @EventBusSubscriber, etc.)',
    horizon: '`#[mod_api::horizon_mod] impl Hooks` and `Hooks::register(Registrar)`',
    status: 'partial',
    requirement: 'Recreate the mod entrypoint as a Horizon Hooks implementation and move registration into Hooks::register.',
    verification: 'Build the .hmod, run cargo horizon-mod check --json, and show the entrypoint hook executing in a server or client log.',
    notes: 'Entrypoint interfaces are JVM specific. Map lifecycle work to Horizon load phases: Packages, Registration, Setup, Config, World.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'no',
      priority: 'unknown',
      receiveCancelled: 'no',
      sources: ['HORIZON-HOOKS', 'HORIZON-PHASES'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'entrypoint');
      const imports = importMatches(ins, /\b(ModInitializer|ClientModInitializer|DedicatedServerModInitializer|PreLaunchEntrypoint|QuiltModInitializer|ModLoadingContext)\b/);
      const manifest = entrypointEvidence(ins.metadata);
      const evidence = [...manifest, ...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'registry',
    category: 'registries',
    java: 'Registry APIs (Registry.register, Registries, DeferredRegister, BlockEntityType, EntityType)',
    horizon: 'Content JSON under data/<id>/horizon/ or Registrar plus BlockPart / ItemPart / EntityPart',
    status: 'partial',
    requirement: 'Register blocks, items, entities and block entities through Horizon content JSON or Hooks::register using Parts.',
    verification: 'Show registered ids in the Horizon registry and a scenario test that places or uses each registered object.',
    notes: 'Pure content mods can use data-driven JSON. Native mods use Registrar and Part traits.',
    detect: (ins) => {
      const events = eventList(ins, 'registry');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'fabric-events',
    category: 'events',
    java: 'Fabric API events and callbacks',
    horizon: 'Hooks trait listeners, with priority and cancellation where applicable',
    status: 'partial',
    requirement: 'Map each Fabric event callback to the matching Horizon Hook listener with equivalent cancellation and ordering.',
    verification: 'Run a scenario that triggers the original event and show the mapped Hook firing with the same observable effect.',
    notes: 'Horizon hooks are typed listener, cancellable, replacement and collection kinds. See docs/modding/src/concepts/hooks-and-the-host.md.',
    hookSemantics: {
      kinds: ['cancellable', 'listener'],
      contracts: ['cancel', 'listen'],
      cancellable: 'mixed',
      priority: 'yes',
      receiveCancelled: 'yes',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'fabric-event');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'neoforge-events',
    category: 'events',
    java: 'Forge / NeoForge event bus handlers',
    horizon: 'Hooks trait listeners and #[listener(priority, receive_cancelled)]',
    status: 'partial',
    requirement: 'Map Forge or NeoForge event handlers to Horizon Hook listeners by event name and semantics.',
    verification: 'Show each mapped Hook firing in a scenario test with equivalent observable behaviour.',
    notes: 'The Java event bus does not exist on Horizon. Forge/NeoForge event names map to Hooks by name, not by shared runtime.',
    hookSemantics: {
      kinds: ['cancellable', 'listener'],
      contracts: ['cancel', 'listen'],
      cancellable: 'mixed',
      priority: 'yes',
      receiveCancelled: 'yes',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR', 'HORIZON-NEOFORGE'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'neoforge-event');
      const imports = importMatches(ins, /\b(net\.minecraftforge\.event|net\.minecraftforge\.eventbus|net\.neoforged\.bus|net\.neoforged\.neoforge\.event)\b/);
      const evidence = [...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'commands',
    category: 'commands',
    java: 'Brigadier / command registration callbacks',
    horizon: 'Hooks::register_commands and #[command] typed server commands',
    status: 'partial',
    requirement: 'Recreate each command with its arguments, permissions and output using Horizon server commands.',
    verification: 'Run the command in a test server and record its output and argument errors.',
    notes: 'Horizon supports typed server commands through register_commands or #[command].',
    detect: (ins) => {
      const events = eventList(ins, 'command');
      const imports = importMatches(ins, /\b(brigadier|CommandRegistrationCallback|CommandDispatcher|LiteralArgumentBuilder)\b/);
      const evidence = [...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'networking',
    category: 'networking',
    java: 'Fabric / Forge / NeoForge packet and payload APIs',
    horizon: 'Typed PayloadCodec payloads or raw play packets',
    status: 'partial',
    requirement: 'Reimplement each packet channel using Horizon typed payloads or raw play packet handling.',
    verification: 'Run client and server together and show a payload round trip with matching decoded values.',
    notes: 'There is no shared Java channel registry. Define the payload schema in Rust and test both sides.',
    detect: (ins) => {
      const events = eventList(ins, 'network');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'config',
    category: 'config',
    java: 'YACL / Cloth Config / custom config screens and config managers',
    horizon: 'Hooks::register_configs, register_setting and Horizon mod config files',
    status: 'partial',
    requirement: 'Recreate configuration values, defaults and reload behaviour with Horizon config hooks.',
    verification: 'Change a setting, reload, and show the new value takes effect in a scenario test.',
    notes: 'Settings are stored under horizon-mods/.horizon-mod-data/<id>/ by Horizon.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'config');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'keybind',
    category: 'input',
    java: 'KeyMapping / KeyBinding / KeyBindingHelper',
    horizon: 'Horizon client input hooks',
    status: 'partial',
    requirement: 'Recreate key bindings and input handling through Horizon client hooks.',
    verification: 'Show the key action triggering the mapped behaviour in a client test or recorded scenario.',
    notes: 'Java key mapping APIs are not available. Confirm client-side hook support in the pinned Horizon build.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'keybind');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'render',
    category: 'rendering',
    java: 'GuiGraphics / PoseStack / RenderType / RenderSystem and render callbacks',
    horizon: 'Horizon client hooks, register_entity_renderers and register_render_pipelines',
    status: 'partial',
    requirement: 'Rewrite rendering and HUD work against Horizon client render hooks and pipelines.',
    verification: 'Record a client screenshot or render log from the same scene showing the expected visual result.',
    notes: 'Horizon rendering is Rust only. Rendering hooks change between Horizon builds, so check the pinned commit.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'render');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'mixin',
    category: 'mixins',
    java: 'Sponge / Fabric / NeoForge Mixin classes, injectors and mixin configs',
    horizon: 'Rewrite as Hooks listeners first; only a native mod may use [[native.mixin]], pinned to the exact Horizon and horizon-mixins commits',
    status: 'partial',
    requirement: 'Replace each mixin injection with an equivalent Hooks listener, or a pinned native mixin when no hook fits, preserving the original target behaviour.',
    verification: 'Show the target scenario behaving identically and record the exact Horizon commit for any native mixin.',
    notes: 'There is no Java Mixin runtime. Native mods are unsandboxed and run with the player\'s rights, so [[native.mixin]] is a last resort. Java injectors have no documented one-to-one native kind mapping.',
    hookSemantics: {
      kinds: ['listener', 'replacement'],
      contracts: ['listen', 'replace'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR', 'HORIZON-NATIVE-MIXINS'],
    },
    detect: (ins) => {
      const annotations = ins.source?.annotations?.mixin ?? [];
      const injectors = ins.source?.annotations?.injectors ?? [];
      const configs = ins.mixins ?? [];
      const configMixins = configs.flatMap((config) => (config.mixins ?? []).map((m) => ({
        config: config.path,
        name: m.name,
        env: m.env,
      })));
      if (!annotations.length && !injectors.length && !configMixins.length) return null;
      const evidence = [
        ...annotations.map((a) => `${a.file}:${a.line} @Mixin(${a.target})`),
        ...injectors.map((i) => `${i.file}:${i.line} @${i.kind}${i.methods.length ? ` method=${i.methods.join('|')}` : ''}${i.at ? ` at=${i.at}` : ''}${i.atTarget ? ` target=${i.atTarget}` : ''} -> Hooks first; native candidate ${nativeMixinCandidate(i) ?? 'not documented'} only if pinned`),
        ...configs.map((c) => `${c.path}${c.package ? ` package=${c.package}` : ''}${(c.mixins ?? []).length ? ` targets=${c.mixins.map((m) => m.name).join(',')}` : ''}`),
      ];
      const count = annotations.length + injectors.length || configMixins.length;
      return { count, evidence };
    },
  },
  {
    id: 'access-widener',
    category: 'access',
    java: 'Fabric / Quilt access widener or Forge / NeoForge access transformer',
    horizon: 'Rewrite access through Hooks or pinned native mixin; no Java access widener or access transformer is loaded',
    status: 'partial',
    requirement: 'Replace widened or transformed access with public Horizon APIs, Hooks or a pinned native mixin.',
    verification: 'Build the port and show the formerly widened behaviour working without a Java access widener or access transformer.',
    notes: 'Horizon does not load Fabric or Quilt access widener files or Forge and NeoForge access transformers.',
    detect: (ins) => {
      const events = eventList(ins, 'accesswidener');
      const manifest = [
        ins.metadata?.accessWidener ? `metadata accessWidener=${ins.metadata.accessWidener}` : null,
        ins.metadata?.accessTransformer ? `metadata accessTransformer=${ins.metadata.accessTransformer}` : null,
      ].filter(Boolean);
      const evidence = [...eventEvidence(events), ...manifest];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'reflection',
    category: 'reflection',
    java: 'Java reflection and dynamic class lookup',
    horizon: 'Explicit Rust types, traits and data-driven registries',
    status: 'unsupported',
    requirement: 'Replace reflection and dynamic class lookup with compile-time Rust references or explicit registry data.',
    verification: 'Show the replacement code and a scenario test covering the formerly reflective behaviour.',
    notes: 'JVM reflection has no direct Horizon equivalent. This is a rewrite task, not a runtime blocker.',
    detect: (ins) => {
      const signals = signalList(ins, 'reflection');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'sodium-optifine',
    category: 'rendering',
    java: 'Sodium / Embeddium / Iris / OptiFine-specific integration',
    horizon: 'Rewrite using Horizon client render hooks and pipelines; drop Java-only integration',
    status: 'unsupported',
    requirement: 'Remove Java-only renderer integration and reimplement required visual behaviour with Horizon render hooks.',
    verification: 'Record a Horizon client scenario showing the required visual behaviour without the Java renderer mod.',
    notes: 'These Java renderer mods do not load on Horizon. A mod may not need the integration after porting.',
    detect: (ins) => {
      const events = eventList(ins, 'sodium');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'coremod-asm',
    category: 'blocker',
    java: 'JVM coremod / ASM / ModLauncher bytecode transformation',
    horizon: 'No equivalent; redesign as Hooks or a pinned native mixin',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JVM bytecode transformation with Hooks or a pinned native mixin, then verify the changed behaviour.',
    verification: 'Show the redesigned code and a scenario test covering every transformed target.',
    notes: 'Blocking for baseline scaffolding: Horizon has no JVM bytecode transformation runtime. Raised only when a coremod, ASM or ModLauncher signature is observed.',
    detect: (ins) => {
      const signals = signalList(ins, 'coremod-asm');
      const imports = importMatches(ins, /\b(org\.objectweb\.asm|cpw\.mods\.modlauncher|IClassTransformer|ILaunchPluginService|ITransformationService|IFMLLoadingPlugin|FMLCorePlugin)\b/);
      const metadata = (ins.metadata?.coreMods ?? []).map((entry) => `metadata coremod=${entry}`);
      const evidence = [...signalEvidence(signals), ...importEvidence(imports), ...metadata];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'jni-native',
    category: 'blocker',
    java: 'JNI / native library loading',
    horizon: 'Rewrite in Rust or move to an external process; JNI libraries cannot load',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JNI or native library calls with Rust code, FFI inside the mod, or an external process design.',
    verification: 'Show the replacement implementation and a scenario test that exercises the native-dependent behaviour.',
    notes: 'Blocking for baseline scaffolding: JVM native libraries and JNI entrypoints are not available.',
    detect: (ins) => {
      const signals = signalList(ins, 'jni-native');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'jvm-internals',
    category: 'blocker',
    java: 'JVM internals / custom class loading / instrumentation',
    horizon: 'No equivalent; redesign as a normal Rust mod',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JVM internals, instrumentation or custom class loading with a normal Horizon mod architecture.',
    verification: 'Show the redesigned implementation and scenario tests covering the behaviour it provided.',
    notes: 'Blocking for baseline scaffolding: Horizon does not run a JVM for mods.',
    detect: (ins) => {
      const signals = signalList(ins, 'jvm-internals');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'content-assets',
    category: 'content',
    java: 'Asset files (models, textures, lang, sounds, shaders, ...)',
    horizon: 'assets/<namespace>/... inside the .hmod',
    status: 'supported',
    requirement: 'Carry over asset files with their namespace layout and verify resource loading.',
    verification: 'Compare extracted asset inventory and SHA-256 digests, then show the assets loading in Horizon logs or a client scenario.',
    notes: 'Asset files are carried over by content extraction. Namespace ids should match the Horizon mod id.',
    detect: (ins) => {
      const assets = ins.content?.assets;
      if (!assets || !assets.total) return null;
      return {
        count: assets.total,
        evidence: [
          `assets total=${assets.total} categories=${categorySummary(assets.byCategory)} namespaces=${(assets.namespaces ?? []).join(',') || 'none'}`,
        ],
      };
    },
  },
  {
    id: 'content-data',
    category: 'content',
    java: 'Data files (recipes, loot tables, tags, worldgen, advancements, ...)',
    horizon: 'data/<namespace>/horizon/... or converted 26.3 data files inside the .hmod',
    status: 'supported',
    requirement: 'Extract data files and validate or migrate them to Horizon 26.3 layouts and schemas.',
    verification: 'Compare extracted data inventory and digests, validate the converted files with the pinned Horizon build, and run a content scenario.',
    notes: 'Extraction is deterministic. Schema and path migration to Horizon API 0.2 is checked by the parity plan and build verification.',
    dataMigration: {
      schema: 'horizon-api-0.2',
      action: 'validate-or-migrate',
      sourceRoot: 'data/<namespace>/<category>/',
      horizonRoot: 'data/<namespace>/horizon/<category>/',
      sources: ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
    },
    detect: (ins) => {
      const data = ins.content?.data;
      if (!data || !data.total) return null;
      return {
        count: data.total,
        evidence: [
          `data total=${data.total} categories=${categorySummary(data.byCategory)} namespaces=${(data.namespaces ?? []).join(',') || 'none'}`,
        ],
      };
    },
  },
];

function publicMappingDescriptor(entry) {
  return {
    id: entry.id,
    category: entry.category,
    java: entry.java,
    horizon: entry.horizon,
    status: entry.status,
    blocking: Boolean(entry.blocking),
    sources: [...(MAPPING_SOURCES[entry.id] ?? [])],
    requirement: entry.requirement,
    verification: entry.verification,
    notes: entry.notes,
    ...(entry.hookSemantics ? { hookSemantics: normalizeHookSemantics(entry.hookSemantics) } : {}),
    ...(entry.dataMigration ? { dataMigration: normalizeDataMigration(entry.dataMigration) } : {}),
  };
}

export function listApiMappings() {
  return API_MAP.map(publicMappingDescriptor);
}

// Verified NeoForge counterpart families and the Horizon hook method names
// that declare them. The data is generated by scripts/collect-hooks.mjs from
// horizon-rust/horizon at the commit in HOOK_SOURCE.
export function listHookMappings() {
  return HOOK_GROUPS.map((group) => ({
    id: group.id,
    family: group.family,
    neoforge: [...group.neoforge],
    hooks: [...group.hooks],
    sources: [...group.sources],
  }));
}

export function hookMappingSource() {
  return {
    ...HOOK_SOURCE,
    refs: [...HOOK_SOURCE.refs],
    summary: { ...HOOK_SUMMARY },
  };
}

export function mapJavaToHorizon(inspection) {
  const mappings = [];
  for (const entry of API_MAP) {
    const detected = entry.detect(inspection);
    if (!detected) continue;
    const evidence = [...new Set(detected.evidence ?? [])].sort();
    mappings.push({
      ...publicMappingDescriptor(entry),
      count: detected.count ?? evidence.length,
      evidence: evidence.slice(0, 12),
    });
  }
  const summary = { supported: 0, partial: 0, unsupported: 0, blocking: 0, total: mappings.length };
  for (const mapping of mappings) {
    summary[mapping.status] += 1;
    if (mapping.blocking) summary.blocking += 1;
  }
  const metadata = inspection.metadata ?? {};
  return {
    mod: {
      id: metadata.id ?? null,
      name: metadata.name ?? null,
      version: metadata.version ?? null,
      loader: metadata.loader ?? null,
      license: metadata.license ?? null,
    },
    mappings,
    summary,
  };
}

export function classifyInspection(inspection, mapping = mapJavaToHorizon(inspection)) {
  const mappings = mapping.mappings ?? [];
  const hasManifest = Boolean(inspection.metadata?.loader);
  const blockers = mappings.filter((m) => m.blocking && m.status === 'unsupported');
  const supported = mappings.filter((m) => m.status === 'supported');
  const partial = mappings.filter((m) => m.status === 'partial');
  const unsupported = mappings.filter((m) => m.status === 'unsupported' && !m.blocking);

  let classification;
  if (!hasManifest || blockers.length || !mappings.length) {
    classification = "Doesn't-run";
  } else if (!partial.length && !unsupported.length) {
    classification = 'Works';
  } else if (supported.length + partial.length > 0) {
    classification = 'Partly';
  } else {
    classification = "Doesn't-run";
  }

  // Fixed order so one inspection always yields the same reason list:
  // cause reasons by severity, then the note that explains the label.
  const reasons = [];
  if (!hasManifest) reasons.push('No recognized Fabric, Quilt, Forge, NeoForge or Horizon mod manifest was found.');
  if (blockers.length) {
    reasons.push(`Blocking runtime feature(s): ${blockers.map((m) => m.id).sort().join(', ')}.`);
  }
  if (!mappings.length) reasons.push('No recognized mod features or content were detected.');
  if (partial.length) reasons.push(`Manual rewrite required for: ${partial.map((m) => m.id).sort().join(', ')}.`);
  if (unsupported.length) reasons.push(`No direct mapping for: ${unsupported.map((m) => m.id).sort().join(', ')}.`);
  if (classification === 'Works') {
    reasons.push('All detected features are supported for carry-over or direct scaffolding.');
  }
  if (classification === "Doesn't-run" && !hasManifest) {
    reasons.push('Static triage cannot start a baseline port without a recognized manifest.');
  }

  const total = mappings.length || 1;
  const score = Math.round(((supported.length + partial.length * 0.5) / total) * 100);
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: CLASSIFICATION_KIND,
    classification,
    score,
    reasons,
    counts: {
      supported: supported.length,
      partial: partial.length,
      unsupported: unsupported.length,
      blocking: blockers.length,
      total: mappings.length,
    },
    blockers: blockers.map((m) => m.id).sort(),
    partial: partial.map((m) => m.id).sort(),
    unsupported: [...blockers, ...unsupported].map((m) => m.id).sort(),
  };
}

export function classifyMod(input) {
  const inspection = inspectMod(input);
  const mapping = mapJavaToHorizon(inspection);
  return classifyInspection(inspection, mapping);
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function safeRelativeInside(root, file) {
  const rel = relative(root, file);
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
  return rel;
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// Reject names that cannot be represented on common filesystems. A mod may be
// extracted on Linux and copied to Windows or macOS later, so the check does
// not depend on the current platform.
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function portablePathProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return 'path is empty';
  if (rel.includes('\0')) return 'path contains a NUL byte';
  if (rel.includes('\\')) return 'path contains a backslash separator';
  if (path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) return 'path is absolute';
  if (Buffer.byteLength(rel) > 1024) return 'path is longer than 1024 bytes';
  for (const segment of rel.split('/')) {
    if (!segment || segment === '.' || segment === '..') return `path segment ${JSON.stringify(segment)} is not allowed`;
    if (/[\u0000-\u001f<>:"|?*]/.test(segment)) return 'path contains a character that is not portable across filesystems';
    if (/[. ]$/.test(segment)) return 'path segment ends with a dot or space';
    if (WINDOWS_RESERVED_NAME.test(segment)) return `path segment ${JSON.stringify(segment)} is reserved on Windows`;
    if (Buffer.byteLength(segment) > 255) return 'path segment is longer than 255 bytes';
  }
  return null;
}

function assertPortablePath(rel, label) {
  const problem = portablePathProblem(rel);
  if (problem) throw new Error(`${label} ${JSON.stringify(rel)} is not portable: ${problem}`);
}

// Case-insensitive and Unicode-normalized collision detection, because two
// paths that differ only by case or normalization are one file on Windows or
// macOS.
function createPathClaims() {
  const exact = new Set();
  const folded = new Map();
  return {
    add(rel) {
      if (exact.has(rel)) return false;
      const key = rel.normalize('NFC').toLowerCase();
      const previous = folded.get(key);
      if (previous !== undefined && previous !== rel) {
        throw new Error(`Output paths collide on case-insensitive filesystems: ${JSON.stringify(previous)} and ${JSON.stringify(rel)}`);
      }
      exact.add(rel);
      folded.set(key, rel);
      return true;
    },
  };
}

function createExtractionBudget(limits) {
  let entries = 0;
  let total = 0;
  return {
    add(bytes, rel) {
      entries += 1;
      if (entries > limits.maxEntries) {
        throw new Error(`Extraction has more than ${limits.maxEntries} files at ${JSON.stringify(rel)}`);
      }
      if (bytes > limits.maxEntryBytes) {
        throw new Error(`Extraction file ${JSON.stringify(rel)} is ${formatBytes(bytes)}, over the ${formatBytes(limits.maxEntryBytes)} per-file limit`);
      }
      total += bytes;
      if (total > limits.maxTotalBytes) {
        throw new Error(`Extraction expands to more than the ${formatBytes(limits.maxTotalBytes)} total limit at ${JSON.stringify(rel)}`);
      }
    },
  };
}

function resolveOutputPath(root, ...parts) {
  const full = path.resolve(root, ...parts);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Refusing to write outside the extraction directory: ${JSON.stringify(parts.join('/'))}`);
  }
  return full;
}

function copyFileTracked(from, to, rel, records, budget) {
  const stat = fs.statSync(from);
  budget.add(stat.size, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  records.push({ path: rel, bytes: stat.size, sha256: sha256File(to) });
}

const INVENTORY_KINDS = new Map([
  ['.java', 'java'],
  ['.kt', 'kotlin'],
  ['.kts', 'kotlin'],
  ['.class', 'class'],
]);

// Opt-in clean-room inventory: file identity, size and digest only. Bodies are
// never copied into the output or embedded in the report.
export function buildSourceInventory(root, { limits = {} } = {}) {
  const resolved = resolveArchiveLimits(limits);
  const budget = createExtractionBudget(resolved);
  const files = [];
  walkFiles(root, (file) => {
    const kind = INVENTORY_KINDS.get(path.extname(file).toLowerCase());
    if (!kind) return;
    const rel = relative(root, file);
    assertPortablePath(rel, 'Inventory path');
    const stat = fs.statSync(file);
    budget.add(stat.size, rel);
    files.push({ path: rel, kind, bytes: stat.size, sha256: sha256File(file) });
  });
  files.sort((a, b) => comparePaths(a.path, b.path));
  const counts = { java: 0, kotlin: 0, class: 0 };
  let bytes = 0;
  for (const entry of files) {
    counts[entry.kind] += 1;
    bytes += entry.bytes;
  }
  return { files, counts, total: files.length, bytes };
}

function reportValue(value) {
  const text = String(value ?? 'unknown').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return text || 'unknown';
}

function inventoryReport(metadata, sourceType, inventory) {
  return [
    '# Horizon port kit source/class inventory',
    '# Deterministic output: sorted relative paths, sizes and SHA-256 digests. File bodies are not copied.',
    `mod: ${reportValue(metadata.id)} (${reportValue(metadata.name)}) version=${reportValue(metadata.version)} loader=${reportValue(metadata.loader)}`,
    `source-type: ${sourceType}`,
    `java: ${inventory.counts.java}`,
    `kotlin: ${inventory.counts.kotlin}`,
    `class: ${inventory.counts.class}`,
    `files: ${inventory.total}`,
    `bytes: ${inventory.bytes}`,
    ...inventory.files.map((entry) => `sha256 ${entry.sha256}  ${entry.bytes}  ${entry.path}`),
    '',
  ].join('\n');
}

export function extractMod(input, outDir, { force = false, inventory = false, limits = {} } = {}) {
  if (!outDir) throw new Error('extractMod requires an output directory');
  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) throw new Error('Refusing to use a filesystem root as the output directory');
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to extract into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to extract into a directory inside the input');
  }
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const resolvedLimits = resolveArchiveLimits(limits);
  const mat = materialize(inputAbs, resolvedLimits);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  // Write into a sibling staging directory first, so a failure never leaves a
  // half-written output or destroys an existing one that --force would replace.
  const staging = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
  let staged = true;
  try {
    const resRoot = resourceRoot(mat.root);
    const metadata = readModMetadata(resRoot);
    const mixins = readMixinConfigs(resRoot, metadata);
    const content = scanContent(resRoot);
    const records = [];
    const claims = createPathClaims();
    const budget = createExtractionBudget(resolvedLimits);

    const copyResource = (srcFile, rel) => {
      assertPortablePath(rel, 'Resource path');
      if (!claims.add(rel)) return;
      copyFileTracked(srcFile, resolveOutputPath(staging, 'resources', rel), rel, records, budget);
    };

    const addPath = (srcFile) => {
      if (!srcFile || !exists(srcFile)) return;
      const rel = safeRelativeInside(resRoot, srcFile);
      if (!rel || rel === '.') return;
      copyResource(srcFile, rel);
    };

    const copyDir = (relDir) => {
      const srcDir = path.join(resRoot, relDir);
      if (!exists(srcDir)) return;
      walkFiles(srcDir, (file) => {
        copyResource(file, `${relDir}/${relative(srcDir, file)}`);
      });
    };

    copyDir('assets');
    copyDir('data');

    addPath(metadata.manifestPath);
    for (const config of mixins) {
      const rel = String(config.path).replace(/^\/+/, '');
      if (!rel) continue;
      const problem = portablePathProblem(rel);
      if (problem) throw new Error(`Mixin config path ${JSON.stringify(rel)} is not safe: ${problem}`);
      addPath(path.join(resRoot, rel));
    }
    addPath(path.join(resRoot, 'pack.mcmeta'));
    if (exists(resRoot)) {
      let rootEntries = [];
      try {
        rootEntries = fs.readdirSync(resRoot, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
      } catch {
        rootEntries = [];
      }
      for (const entry of rootEntries) {
        if (!entry.isFile() || !/\.accesswidener$/i.test(entry.name)) continue;
        addPath(path.join(resRoot, entry.name));
      }
    }

    records.sort((a, b) => comparePaths(a.path, b.path));
    const manifestRel = metadata.manifestPath ? safeRelativeInside(resRoot, metadata.manifestPath) : null;
    const reportLines = [
      '# Horizon port kit extraction report',
      '# Deterministic output: sorted relative paths and SHA-256 digests, no timestamps.',
      `mod: ${reportValue(metadata.id)} (${reportValue(metadata.name)}) version=${reportValue(metadata.version)} loader=${reportValue(metadata.loader)}`,
      `manifest: ${manifestRel ?? 'none'}`,
      `assets: ${content.assets.total}`,
      `data: ${content.data.total}`,
      `files: ${records.length}`,
      ...records.map((record) => `sha256 ${record.sha256}  ${record.path}`),
      '',
    ];
    const report = reportLines.join('\n');
    fs.writeFileSync(resolveOutputPath(staging, 'extraction-report.txt'), report, 'utf8');

    let inventoryResult;
    if (inventory) {
      const sourceInventory = buildSourceInventory(mat.root, { limits: resolvedLimits });
      const invReport = inventoryReport(metadata, mat.sourceType, sourceInventory);
      fs.writeFileSync(resolveOutputPath(staging, 'inventory-report.txt'), invReport, 'utf8');
      inventoryResult = {
        reportPath: path.join(outAbs, 'inventory-report.txt'),
        report: invReport,
        ...sourceInventory,
      };
    }

    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(staging, outAbs);
    staged = false;

    const result = {
      schemaVersion: RESULT_SCHEMA_VERSION,
      kind: EXTRACTION_KIND,
      outDir: outAbs,
      reportPath: path.join(outAbs, 'extraction-report.txt'),
      files: records.map((record) => record.path),
      digests: Object.fromEntries(records.map((record) => [record.path, record.sha256])),
      mod: {
        id: metadata.id ?? null,
        name: metadata.name ?? null,
        version: metadata.version ?? null,
        loader: metadata.loader ?? null,
      },
      report,
    };
    if (inventoryResult) result.inventory = inventoryResult;
    return result;
  } finally {
    if (staged) fs.rmSync(staging, { recursive: true, force: true });
    mat.cleanup();
  }
}

const PARITY_PLAN_SCHEMA_VERSION = 1;
const PARITY_PLAN_KIND = 'horizon-port-parity-plan';
const PARITY_MAPPING_STATUSES = ['supported', 'partial', 'unsupported'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// Canonical JSON: object keys sorted at every level, array order preserved.
// The same content always serializes to the same bytes, whatever key order a
// caller built the object with.
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Deterministic identity of a parity plan. The digest field itself is excluded
// so a plan can carry its own digest without changing it.
export function planDigest(plan) {
  if (!isPlainObject(plan)) throw new Error('Invalid parity plan: expected an object');
  const content = { ...plan };
  delete content.planDigest;
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(content)).digest('hex')}`;
}

// Dependency-free checker for the plan schema described in
// docs/parity-plan-schema.md. Returns stable, human-readable errors.
export function validateParityPlan(plan) {
  if (!isPlainObject(plan)) return ['plan must be an object'];
  const errors = [];
  if (plan.schemaVersion !== PARITY_PLAN_SCHEMA_VERSION) errors.push(`schemaVersion must be ${PARITY_PLAN_SCHEMA_VERSION}`);
  if (plan.kind !== PARITY_PLAN_KIND) errors.push(`kind must be "${PARITY_PLAN_KIND}"`);
  if (!isPlainObject(plan.mod)) {
    errors.push('mod must be an object');
  } else {
    for (const key of ['id', 'name', 'version', 'loader', 'license', 'manifest']) {
      if (!Object.prototype.hasOwnProperty.call(plan.mod, key)) errors.push(`mod.${key} is required`);
      else if (plan.mod[key] !== null && typeof plan.mod[key] !== 'string') errors.push(`mod.${key} must be a string or null`);
    }
  }
  if (!nonEmptyString(plan.classification)) errors.push('classification must be a non-empty string');
  if (!Array.isArray(plan.rows)) {
    errors.push('rows must be an array');
  } else {
    if (plan.rows.length === 0) errors.push('rows must contain at least one row');
    const ids = new Set();
    plan.rows.forEach((row, index) => {
      const label = `rows[${index}]`;
      if (!isPlainObject(row)) {
        errors.push(`${label} must be an object`);
        return;
      }
      if (!nonEmptyString(row.id)) errors.push(`${label}.id must be a non-empty string`);
      else if (ids.has(row.id)) errors.push(`${label}.id duplicates ${row.id}`);
      else ids.add(row.id);
      if (!nonEmptyString(row.category)) errors.push(`${label}.category must be a non-empty string`);
      if (!PARITY_MAPPING_STATUSES.includes(row.mappingStatus)) {
        errors.push(`${label}.mappingStatus must be one of ${PARITY_MAPPING_STATUSES.join(', ')}`);
      }
      for (const key of ['requirement', 'horizonTarget', 'verification']) {
        if (!nonEmptyString(row[key])) errors.push(`${label}.${key} must be a non-empty string`);
      }
      if (!Array.isArray(row.originalEvidence) || row.originalEvidence.some((item) => typeof item !== 'string')) {
        errors.push(`${label}.originalEvidence must be an array of strings`);
      }
      if (row.mappingId !== undefined && !nonEmptyString(row.mappingId)) {
        errors.push(`${label}.mappingId must be a non-empty string when present`);
      }
    });
  }
  if (!isPlainObject(plan.summary)) {
    errors.push('summary must be an object');
  } else {
    if (plan.summary.total !== (Array.isArray(plan.rows) ? plan.rows.length : undefined)) {
      errors.push('summary.total must equal rows.length');
    }
    if (!isPlainObject(plan.summary.byMappingStatus)) {
      errors.push('summary.byMappingStatus must be an object');
    } else {
      const counts = { supported: 0, partial: 0, unsupported: 0 };
      if (Array.isArray(plan.rows)) {
        for (const row of plan.rows) {
          if (counts[row?.mappingStatus] !== undefined) counts[row.mappingStatus] += 1;
        }
      }
      for (const status of PARITY_MAPPING_STATUSES) {
        const value = plan.summary.byMappingStatus[status];
        if (!Number.isInteger(value) || value < 0) errors.push(`summary.byMappingStatus.${status} must be a non-negative integer`);
        else if (value !== counts[status]) errors.push(`summary.byMappingStatus.${status} must be ${counts[status]}`);
      }
      for (const key of Object.keys(plan.summary.byMappingStatus)) {
        if (!PARITY_MAPPING_STATUSES.includes(key)) errors.push(`summary.byMappingStatus has unknown key ${key}`);
      }
    }
  }
  if (plan.planDigest !== undefined) {
    if (typeof plan.planDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(plan.planDigest)) {
      errors.push('planDigest must be "sha256:<64 lowercase hex characters>"');
    } else if (plan.planDigest !== planDigest(plan)) {
      errors.push('planDigest does not match plan content (stale or modified plan)');
    }
  }
  return errors;
}

export function createParityPlan(inspection, mapping = mapJavaToHorizon(inspection), options = {}) {
  const metadata = inspection.metadata ?? {};
  const license = classifyLicense(metadata.license);
  const publicationNote = `${license.publication.charAt(0).toUpperCase()}${license.publication.slice(1)}`;
  const portedFrom = normalizePortedFrom(metadata.portedFrom);
  const portedFromMissing = missingPortedFromFields(portedFrom);
  const content = inspection.content ?? { assets: { total: 0, byCategory: {}, namespaces: [] }, data: { total: 0, byCategory: {}, namespaces: [] } };
  const classification = classifyInspection(inspection, mapping);
  const rows = [];

  const addRow = (row) => {
    rows.push({ id: `PAR-${String(rows.length + 1).padStart(3, '0')}`, ...row });
  };

  if (metadata.loader === 'horizon') {
    addRow({
      category: 'metadata',
      mappingStatus: 'supported',
      requirement: 'Verify the existing Horizon manifest, package layout and content inventory. Record ported_from (id, version, license, url) when this package ports another mod.',
      horizonTarget: 'horizon-mod.toml (api 0.2) and a valid .hmod archive',
      originalEvidence: [metadata.manifestPath || 'horizon-mod.toml'],
      verification: 'Run cargo horizon-mod check <file.hmod> --json and compare the manifest fields with this plan.',
    });
  } else {
    addRow({
      category: 'metadata',
      mappingStatus: metadata.loader ? 'supported' : 'unsupported',
      requirement: metadata.loader
        ? `Create horizon-mod.toml for the port with id, name, version, license, side and ported_from = { id, version, license, url }. Licence tier: ${license.tier} (${license.label}). Allowed evidence: ${license.evidenceSources.join(', ')}. ${publicationNote}.`
        : 'Add a recognized mod manifest or document the missing manifest before porting.',
      horizonTarget: 'horizon-mod.toml (api = "0.2", side, license, ported_from)',
      originalEvidence: [metadata.manifestPath || 'no recognized manifest'],
      verification: 'Inspect horizon-mod.toml and run cargo horizon-mod check <file.hmod> --json.',
    });
  }

  for (const [category, count] of sortedObjectEntries(content.assets?.byCategory ?? {})) {
    addRow({
      category: 'assets',
      mappingStatus: 'supported',
      requirement: `Carry over ${count} asset file(s) in assets/.../${category} across namespace(s) ${(content.assets.namespaces ?? []).join(', ') || 'unknown'}.`,
      horizonTarget: `assets/<namespace>/${category}/... in the .hmod`,
      originalEvidence: [`content.assets.byCategory.${category}=${count}`],
      verification: 'Compare extracted asset inventory and SHA-256 digests, then confirm the resource loads in Horizon logs or a client scenario.',
    });
  }
  for (const [category, count] of sortedObjectEntries(content.data?.byCategory ?? {})) {
    addRow({
      category: 'data',
      mappingStatus: 'supported',
      requirement: `Extract ${count} data file(s) in data/.../${category} across namespace(s) ${(content.data.namespaces ?? []).join(', ') || 'unknown'} and validate or migrate them to Horizon 26.3 schema and paths.`,
      horizonTarget: `data/<namespace>/horizon/... or converted 26.3 data files in the .hmod`,
      originalEvidence: [`content.data.byCategory.${category}=${count}`],
      verification: 'Compare extracted data inventory and digests, run the pinned build validation, and execute a content scenario that exercises the data.',
    });
  }

  const skipMappingIds = new Set(['horizon-native', 'loader-manifest', 'content-assets', 'content-data']);
  for (const m of mapping.mappings ?? []) {
    if (skipMappingIds.has(m.id)) continue;
    addRow({
      category: m.category,
      mappingStatus: m.status,
      requirement: `${m.requirement} Detected ${m.count} occurrence(s) of: ${m.java}.`,
      horizonTarget: m.horizon,
      originalEvidence: m.evidence ?? [],
      verification: m.verification,
      mappingId: m.id,
    });
  }

  // Schema migration rows keep extraction and schema/path conversion as
  // separate obligations. They are appended after the existing rows so ids of
  // earlier rows never change.
  const dataMigrationMeta = normalizeDataMigration(
    (mapping.mappings ?? []).find((entry) => entry.id === 'content-data')?.dataMigration,
  );
  const dataNamespaces = [...(content.data?.namespaces ?? [])];
  for (const [category, count] of sortedObjectEntries(content.data?.byCategory ?? {})) {
    const sourceRoot = dataMigrationMeta.sourceRoot.replace('<category>', category);
    const horizonRoot = dataMigrationMeta.horizonRoot.replace('<category>', category);
    addRow({
      category: 'data-migration',
      mappingStatus: 'supported',
      requirement: `Migrate ${count} ${category} data file(s) to ${dataMigrationMeta.schema} (${horizonRoot}) or validate the 26.3 file where Horizon keeps the original layout.`,
      horizonTarget: `${horizonRoot}... or a validated 26.3 file under ${sourceRoot}`,
      originalEvidence: [
        `content.data.byCategory.${category}=${count}`,
        `content.data.namespaces=${dataNamespaces.join(',') || 'unknown'}`,
      ],
      verification: `Diff extracted and migrated ${category} files by SHA-256, run the pinned Horizon build validation, and execute a ${category} content scenario.`,
      dataMigration: {
        schema: dataMigrationMeta.schema,
        action: dataMigrationMeta.action,
        category,
        fileCount: count,
        namespaces: dataNamespaces,
        sourceRoot,
        horizonRoot,
        sources: dataMigrationMeta.sources,
      },
    });
  }

  // Hook semantics rows record contract, cancellation, priority and output
  // fields separately from the mapping requirement they belong to.
  const hookMappings = (mapping.mappings ?? [])
    .filter((entry) => entry.hookSemantics)
    .sort((a, b) => comparePaths(a.id, b.id));
  for (const entry of hookMappings) {
    const semantics = normalizeHookSemantics(entry.hookSemantics);
    addRow({
      category: 'hook-semantics',
      mappingStatus: entry.status,
      requirement: `Match ${entry.id} to Horizon hook semantics: kind(s) ${semantics.kinds.join(', ') || 'unknown'}, contract(s) ${semantics.contracts.join(', ') || 'unknown'}, cancellable=${String(semantics.cancellable)}, priority=${semantics.priority ? 'yes' : 'no'}, receive_cancelled=${semantics.receiveCancelled ? 'yes' : 'no'}${semantics.out.length ? `, out=${semantics.out.join(',')}` : ''}.`,
      horizonTarget: entry.horizon,
      originalEvidence: [...(entry.evidence ?? [])],
      verification: `Record the exact Horizon hook names from the pinned catalog and show ${semantics.contracts.join('/') || 'hook'} behaviour, ordering and cancellation in a scenario test.`,
      sourceMappingId: entry.id,
      hookSemantics: semantics,
    });
  }

  // The licence gate never blocks inspection or planning. It records the
  // evidence sources that are allowed and the publication checkpoint, and it
  // reminds the porter to fill ported_from. It comes before mechanics so the
  // mechanics rows stay the last appended group.
  const portedFromEvidence = portedFrom
    ? Object.entries(portedFrom).map(([key, value]) => `ported_from.${key}=${value}`)
    : ['ported_from=missing'];
  addRow({
    category: 'licence-gate',
    mappingStatus: 'supported',
    requirement: `Record the licence gate for ${license.tier} (${license.label}): allowed evidence ${license.evidenceSources.join(', ')}; ${license.publication}. ${portedFromMissing.length ? `Fill ported_from = { id, version, license, url } in horizon-mod.toml (missing: ${portedFromMissing.join(', ')}).` : 'ported_from is complete.'}`,
    horizonTarget: 'horizon-mod.toml ported_from and port notes with the licence decision',
    originalEvidence: [`license=${metadata.license ?? 'unknown'}`, `tier=${license.tier}`, ...portedFromEvidence],
    verification: 'Read horizon-mod.toml and the port notes, confirm ported_from matches the original mod, and publish only through the gate in this row.',
    licenseGate: {
      tier: license.tier,
      label: license.label,
      evidenceSources: license.evidenceSources,
      publication: license.publication,
      publishable: license.publishable,
      cleanRoom: license.cleanRoom,
      portedFrom,
      portedFromMissing,
    },
  });

  // Mechanics values are sourced claims, never guessed constants in Rust code.
  for (const mechanics of normalizeMechanics(options?.mechanics)) {
    addRow({
      category: 'mechanics',
      mappingStatus: 'supported',
      requirement: `Record and check mechanics value ${mechanics.group}/${mechanics.name} = ${mechanics.value} ${mechanics.unit} from ${mechanics.source}.`,
      horizonTarget: 'Port mechanics sheet entry asserted by a scenario test.',
      originalEvidence: [mechanics.source],
      verification: `Observe ${mechanics.group}/${mechanics.name} in the original and the port under the same scenario and compare both with ${mechanics.value} ${mechanics.unit}.`,
      mechanics: {
        name: mechanics.name,
        group: mechanics.group,
        value: mechanics.value,
        unit: mechanics.unit,
        source: mechanics.source,
      },
    });
  }

  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) byMappingStatus[row.mappingStatus] = (byMappingStatus[row.mappingStatus] ?? 0) + 1;

  const plan = {
    schemaVersion: PARITY_PLAN_SCHEMA_VERSION,
    kind: PARITY_PLAN_KIND,
    mod: {
      id: metadata.id ?? null,
      name: metadata.name ?? null,
      version: metadata.version ?? null,
      loader: metadata.loader ?? null,
      license: metadata.license ?? null,
      manifest: metadata.manifestPath ?? null,
      licenseTier: license.tier,
      licenseLabel: license.label,
      licenseEvidenceSources: license.evidenceSources,
      licensePublication: license.publication,
      portedFrom,
      portedFromMissing,
    },
    classification: classification.classification,
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
  plan.planDigest = planDigest(plan);
  return plan;
}

export function planToJson(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}

function markdownCell(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function parityPlanToText(plan) {
  const lines = [
    `# Parity Plan: ${plan.mod?.name ?? plan.mod?.id ?? 'unknown'} (${plan.mod?.id ?? 'unknown'}) ${plan.mod?.version ?? ''}`.trim(),
    '',
    `- Classification: ${plan.classification}`,
    `- Plan digest: ${plan.planDigest ?? planDigest(plan)}`,
    `- Loader: ${plan.mod?.loader ?? 'unknown'}`,
    `- License: ${plan.mod?.license ?? 'unknown'}`,
    `- Rows: ${plan.summary?.total ?? plan.rows.length} (supported=${plan.summary?.byMappingStatus?.supported ?? 0}, partial=${plan.summary?.byMappingStatus?.partial ?? 0}, unsupported=${plan.summary?.byMappingStatus?.unsupported ?? 0})`,
    '',
    '| ID | Category | Mapping | Requirement | Horizon target | Verification |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const row of plan.rows) {
    lines.push(`| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.mappingStatus)} | ${markdownCell(row.requirement)} | ${markdownCell(row.horizonTarget)} | ${markdownCell(row.verification)} |`);
  }
  return `${lines.join('\n')}\n`;
}

function normalizeStatus(status) {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'pass' || value === 'passed') return 'pass';
  if (value === 'fail' || value === 'failed') return 'fail';
  if (value === 'blocked' || value === 'block') return 'blocked';
  if (value === 'pending' || value === 'todo') return 'pending';
  return 'invalid';
}

// Evidence authority tiers, strongest first. A plan row can require one with
// `requiredAuthority`, and stronger evidence satisfies a weaker requirement.
export const EVIDENCE_AUTHORITIES = ['shipped-artifact', 'controlled-replay', 'live-observation', 'external'];
const EVIDENCE_AUTHORITY_RANK = new Map(EVIDENCE_AUTHORITIES.map((tier, index) => [tier, EVIDENCE_AUTHORITIES.length - index]));
const EVIDENCE_SHA256 = /^[0-9a-f]{64}$/i;
const EVIDENCE_ATTRIBUTE_KEYS = ['authority', 'artifact', 'sha256', 'plan', 'planDigest'];

function authorityRank(value) {
  return EVIDENCE_AUTHORITY_RANK.get(String(value ?? '').trim().toLowerCase()) ?? 0;
}

// Validate the optional v2 fields shared by evidence lines and JSON entries.
// `label` names the line or entry so errors stay deterministic.
function evidenceMetadata(fields, label, errors) {
  const meta = { authority: null, artifact: null, sha256: null, planDigest: null };
  if (fields.authority !== undefined) {
    const tier = String(fields.authority).trim().toLowerCase();
    if (!EVIDENCE_AUTHORITY_RANK.has(tier)) {
      errors.push(`${label}: unknown authority ${JSON.stringify(fields.authority)} (expected ${EVIDENCE_AUTHORITIES.join(', ')})`);
    } else {
      meta.authority = tier;
    }
  }
  if (fields.artifact !== undefined) {
    const artifact = String(fields.artifact).trim();
    if (!artifact) errors.push(`${label}: artifact must be a non-empty path`);
    else meta.artifact = artifact;
  }
  if (fields.sha256 !== undefined) {
    const digest = String(fields.sha256).trim();
    if (!EVIDENCE_SHA256.test(digest)) errors.push(`${label}: sha256 must be 64 hexadecimal characters`);
    else meta.sha256 = digest.toLowerCase();
  }
  if (fields.plan !== undefined && fields.planDigest !== undefined && fields.plan !== fields.planDigest) {
    errors.push(`${label}: plan digest given twice`);
  }
  const planDigest = fields.planDigest ?? fields.plan;
  if (planDigest !== undefined) {
    const digest = String(planDigest).trim();
    if (!digest) errors.push(`${label}: plan digest must be non-empty`);
    else meta.planDigest = digest;
  }
  if (fields.authority === undefined && (meta.artifact || meta.sha256 || meta.planDigest)) {
    errors.push(`${label}: authority is required when artifact, sha256 or plan digest is given`);
  }
  return meta;
}

// Parse the optional `key=value` attributes that sit between a row id and the
// `|` separator. Values without spaces need no quotes; `artifact="a b.hmod"`
// is accepted for paths with spaces.
function parseEvidenceAttributes(segment, label, errors) {
  const fields = {};
  const pattern = /([A-Za-z][A-Za-z0-9_-]*)=(?:"([^"]*)"|(\S+))/g;
  let match;
  let consumed = 0;
  while ((match = pattern.exec(segment))) {
    const between = segment.slice(consumed, match.index).trim();
    if (between) errors.push(`${label}: unexpected text ${JSON.stringify(between)}`);
    const key = match[1];
    const value = match[2] !== undefined ? match[2] : match[3];
    if (!EVIDENCE_ATTRIBUTE_KEYS.includes(key)) errors.push(`${label}: unknown evidence field ${JSON.stringify(key)}`);
    else if (fields[key] !== undefined) errors.push(`${label}: duplicate evidence field ${JSON.stringify(key)}`);
    else fields[key] = value;
    consumed = pattern.lastIndex;
  }
  const trailing = segment.slice(consumed).trim();
  if (trailing) errors.push(`${label}: unexpected text ${JSON.stringify(trailing)}`);
  return fields;
}

export function parseEvidenceText(text) {
  const entries = new Map();
  const errors = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const label = `line ${index + 1}`;
    const match = line.match(/^(PASS|FAIL|BLOCKED|PENDING)\s+([A-Za-z0-9_.-]+)(.*)$/i);
    if (!match) {
      errors.push(`${label}: expected "<PASS|FAIL|BLOCKED|PENDING> <row-id> [authority=<tier> artifact=<path> sha256=<hex> plan=<digest>] | <evidence>"`);
      return;
    }
    const id = match[2];
    if (entries.has(id)) {
      errors.push(`${label}: duplicate evidence for ${id}`);
      return;
    }
    const rest = match[3];
    const pipe = rest.indexOf('|');
    const fields = parseEvidenceAttributes(pipe === -1 ? rest : rest.slice(0, pipe), label, errors);
    const meta = evidenceMetadata(fields, label, errors);
    entries.set(id, {
      id,
      status: normalizeStatus(match[1]),
      evidence: pipe === -1 ? '' : rest.slice(pipe + 1).trim(),
      ...meta,
    });
  });
  return { entries, errors };
}

function evidenceFromObject(input) {
  const entries = new Map();
  const errors = [];
  const add = (id, record, lineLabel) => {
    if (!id) {
      errors.push(`${lineLabel}: missing row id`);
      return;
    }
    if (entries.has(id)) {
      errors.push(`${lineLabel}: duplicate evidence for ${id}`);
      return;
    }
    const status = normalizeStatus(record?.status ?? record);
    let note = '';
    if (typeof record === 'string') note = '';
    else note = String(record?.evidence ?? record?.note ?? '').trim();
    const fields = {};
    if (record && typeof record === 'object') {
      for (const key of EVIDENCE_ATTRIBUTE_KEYS) {
        if (record[key] !== undefined) fields[key] = record[key];
      }
    }
    const meta = evidenceMetadata(fields, lineLabel, errors);
    entries.set(id, { id, status, evidence: note, ...meta });
  };
  if (Array.isArray(input)) {
    input.forEach((record, i) => add(record?.id, record ?? {}, `entry ${i + 1}`));
  } else if (input && typeof input === 'object') {
    for (const [id, record] of Object.entries(input)) add(id, record, `entry ${id}`);
  } else {
    errors.push('evidence JSON must be an object or array');
  }
  return { entries, errors };
}

function parseEvidenceInput(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return evidenceFromObject(JSON.parse(trimmed));
      } catch {
        // Fall through to line parser and let it report malformed lines.
      }
    }
    return parseEvidenceText(input);
  }
  if (input && typeof input === 'object') return evidenceFromObject(input);
  return { entries: new Map(), errors: ['evidence input must be text or an object'] };
}

export function compareParity(plan, evidenceInput) {
  if (!isPlainObject(plan) || !Array.isArray(plan.rows)) throw new Error('Invalid parity plan: expected an object with a rows array');
  const planErrors = validateParityPlan(plan);
  const digest = planDigest(plan);
  const parsed = parseEvidenceInput(evidenceInput);
  let planIdentity = null;
  if (plan.planDigest !== undefined) {
    if (typeof plan.planDigest !== 'string' || !plan.planDigest.trim()) {
      parsed.errors.push('plan planDigest must be a non-empty string');
    } else {
      planIdentity = plan.planDigest.trim();
    }
  }
  if (planIdentity) {
    for (const [id, entry] of parsed.entries) {
      if (entry.planDigest && entry.planDigest.toLowerCase() !== planIdentity.toLowerCase()) {
        parsed.errors.push(`evidence for ${id}: plan digest ${entry.planDigest} does not match plan ${planIdentity}`);
      }
    }
  }
  const knownIds = new Set(plan.rows.map((row) => row.id));
  const rows = plan.rows.map((row) => {
    const found = parsed.entries.get(row.id);
    if (!found) {
      return {
        id: row.id,
        category: row.category,
        mappingStatus: row.mappingStatus,
        status: 'missing',
        evidence: '',
        requirement: row.requirement,
        authority: null,
        artifact: null,
        sha256: null,
        planDigest: null,
        requiredAuthority: row.requiredAuthority ?? null,
      };
    }
    let status = found.status;
    if (status === 'pass' && !found.evidence) status = 'invalid';
    let requiredAuthority = null;
    if (row.requiredAuthority !== undefined) {
      const required = String(row.requiredAuthority).trim().toLowerCase();
      if (!EVIDENCE_AUTHORITY_RANK.has(required)) {
        parsed.errors.push(`row ${row.id}: unknown requiredAuthority ${JSON.stringify(row.requiredAuthority)}`);
      } else {
        requiredAuthority = required;
        if (status === 'pass') {
          if (!found.authority) {
            status = 'invalid';
            parsed.errors.push(`row ${row.id}: PASS evidence has no authority but requires ${required}`);
          } else if (authorityRank(found.authority) < authorityRank(required)) {
            status = 'invalid';
            parsed.errors.push(`row ${row.id}: authority ${found.authority} is weaker than required ${required}`);
          }
        }
      }
    }
    return {
      id: row.id,
      category: row.category,
      mappingStatus: row.mappingStatus,
      status,
      evidence: found.evidence,
      requirement: row.requirement,
      authority: found.authority,
      artifact: found.artifact,
      sha256: found.sha256,
      planDigest: found.planDigest,
      requiredAuthority,
    };
  });
  const unplanned = [...parsed.entries.keys()].filter((id) => !knownIds.has(id)).sort();
  const parseErrors = [...parsed.errors].sort();
  const summary = { total: rows.length, pass: 0, fail: 0, blocked: 0, missing: 0, invalid: 0, pending: 0, unplanned: unplanned.length };
  for (const row of rows) summary[row.status] = (summary[row.status] ?? 0) + 1;
  const achieved = planErrors.length === 0
    && parseErrors.length === 0
    && rows.length > 0
    && unplanned.length === 0
    && rows.every((row) => row.status === 'pass');
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: PARITY_COMPARISON_KIND,
    achieved,
    result: achieved ? 'PARITY ACHIEVED' : 'NOT ACHIEVED',
    planDigest: digest,
    planErrors,
    mod: plan.mod ?? null,
    summary,
    rows,
    unplanned,
    parseErrors,
  };
}

function evidenceCell(row) {
  const meta = [
    row.authority ? `authority=${row.authority}` : '',
    row.artifact ? `artifact=${row.artifact}` : '',
    row.sha256 ? `sha256=${row.sha256}` : '',
    row.planDigest ? `plan=${row.planDigest}` : '',
  ].filter(Boolean);
  const prefix = meta.length ? `[${meta.join(' ')}] ` : '';
  return `${prefix}${row.evidence || '(none)'}`;
}

export function compareParityToText(result) {
  const lines = [
    `# Parity Comparison: ${result.mod?.name ?? result.mod?.id ?? 'unknown'} (${result.mod?.id ?? 'unknown'}) ${result.mod?.version ?? ''}`.trim(),
    '',
    `Result: ${result.result}`,
    `Plan digest: ${result.planDigest}`,
    `Rows: total=${result.summary.total} pass=${result.summary.pass} fail=${result.summary.fail} blocked=${result.summary.blocked} missing=${result.summary.missing} invalid=${result.summary.invalid} pending=${result.summary.pending} unplanned=${result.summary.unplanned}`,
    '',
    '| ID | Category | Status | Evidence |',
    '| --- | --- | --- | --- |',
  ];
  for (const row of result.rows) {
    lines.push(`| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.status)} | ${markdownCell(evidenceCell(row))} |`);
  }
  if (result.planErrors?.length) {
    lines.push('', 'Plan validation errors:', ...result.planErrors.map((e) => `- ${e}`));
  }
  if (result.unplanned.length) {
    lines.push('', `Unplanned evidence ids: ${result.unplanned.join(', ')}`);
  }
  if (result.parseErrors.length) {
    lines.push('', 'Evidence parse errors:', ...result.parseErrors.map((e) => `- ${e}`));
  }
  return `${lines.join('\n')}\n`;
}

export function buildReport(input, options = {}) {
  const inspection = inspectMod(input);
  const mapping = mapJavaToHorizon(inspection);
  const classification = classifyInspection(inspection, mapping);
  const plan = createParityPlan(inspection, mapping, options);
  return { inspection, mapping, classification, plan };
}

export function renderReport(parts) {
  const { inspection, mapping, classification, plan } = parts;
  const metadata = inspection.metadata ?? {};
  const license = classifyLicense(metadata.license);
  const portedFrom = normalizePortedFrom(metadata.portedFrom);
  const content = inspection.content ?? { assets: { total: 0, byCategory: {}, namespaces: [] }, data: { total: 0, byCategory: {}, namespaces: [] } };
  const deps = sortedObjectEntries(metadata.depends ?? {}).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ') || 'none';
  const mixinTargets = (inspection.mixins ?? []).reduce((sum, config) => sum + (config.mixins?.length ?? 0), 0);
  const assetCats = categorySummary(content.assets?.byCategory) || 'none';
  const dataCats = categorySummary(content.data?.byCategory) || 'none';
  const lines = [
    `# Horizon Port Report: ${metadata.name ?? 'unknown'} (${metadata.id ?? 'unknown'}) ${metadata.version ?? ''}`.trim(),
    '',
    '## Source',
    `- Loader: ${metadata.loader ?? 'unknown'}`,
    `- Manifest: ${metadata.manifestPath ?? 'none'}`,
    `- License: ${metadata.license ?? 'unknown'}`,
    `- Licence tier: ${license.tier} (${license.label})`,
    `- Allowed evidence: ${license.evidenceSources.join(', ')}`,
    `- Publication gate: ${license.publication}`,
    `- Clean-room: ${license.cleanRoom ? 'required' : 'not required for this licence tier'}`,
    `- Ported from: ${portedFrom ? Object.entries(portedFrom).map(([key, value]) => `${key}=${value}`).join(', ') : 'missing from horizon-mod.toml (required fields: id, version, license, url)'}`,
    `- Environment: ${metadata.environment ?? 'unknown'}`,
    `- Dependencies: ${deps}`,
    `- Input type: ${inspection.sourceType}`,
    `- Resource root: ${inspection.resourceRoot}`,
    '',
    '## Classification',
    `- Result: ${classification.classification}`,
    `- Score: ${classification.score}`,
    `- Counts: supported=${classification.counts.supported}, partial=${classification.counts.partial}, unsupported=${classification.counts.unsupported}, blocking=${classification.counts.blocking}, total=${classification.counts.total}`,
    ...classification.reasons.map((reason) => `- Reason: ${reason}`),
    '',
    '## Inventory',
    `- Java files: ${inspection.source?.javaFiles ?? 0}`,
    `- Kotlin files: ${inspection.source?.kotlinFiles ?? 0}`,
    `- Class/source files scanned: ${inspection.classes?.total ?? 0}`,
    `- Mixin configs: ${(inspection.mixins ?? []).length} (declared mixin targets: ${mixinTargets})`,
    `- Assets: ${content.assets?.total ?? 0} (namespaces: ${(content.assets?.namespaces ?? []).join(', ') || 'none'}; categories: ${assetCats})`,
    `- Data: ${content.data?.total ?? 0} (namespaces: ${(content.data?.namespaces ?? []).join(', ') || 'none'}; categories: ${dataCats})`,
    '',
    '## API Mapping',
    '| ID | Category | Status | Java source | Horizon target | Count |',
    '| --- | --- | --- | --- | --- | --- |',
    ...mapping.mappings.map((m) => `| ${markdownCell(m.id)} | ${markdownCell(m.category)} | ${markdownCell(m.status)} | ${markdownCell(m.java)} | ${markdownCell(m.horizon)} | ${m.count} |`),
    '',
    '## Horizon Hook Reference',
    `- Source: ${HOOK_SOURCE.repository} @ ${HOOK_SOURCE.commit}`,
    `- Catalog: ${HOOK_SUMMARY.sourceFiles} hook source files, ${HOOK_SUMMARY.hookDeclarations} hook declarations; ${HOOK_SUMMARY.withNeoForgeCounterpart} declare a NeoForge counterpart`,
    `- Verified mapping groups: ${HOOK_SUMMARY.groupedFamilies} families covering ${HOOK_SUMMARY.groupedHooks} hooks; call listHookMappings() for the table`,
    `- NeoForge counterparts: ${HOOK_SOURCE.neoforgeCounterpartsPath}`,
    '',
    '## Parity Plan',
    `- Rows: ${plan.summary.total} (supported=${plan.summary.byMappingStatus.supported}, partial=${plan.summary.byMappingStatus.partial}, unsupported=${plan.summary.byMappingStatus.unsupported})`,
    '| ID | Category | Mapping | Requirement |',
    '| --- | --- | --- | --- |',
    ...plan.rows.map((row) => `| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.mappingStatus)} | ${markdownCell(row.requirement)} |`),
    '',
    '## Next Steps',
    `- Review the licence gate in docs/policy.md (tier ${license.tier}) before converting code, and record ported_from in horizon-mod.toml.`,
    '- Run `horizon-port extract <input> --out <dir>` to carry over content files.',
    '- Run `horizon-port parity plan <input> --out <plan.json>` and record evidence for every row.',
    '- Follow skills/triage, skills/convert, skills/build-verify and skills/parity.',
    '',
  ];
  return lines.join('\n');
}

export function reportMod(input, options = {}) {
  return renderReport(buildReport(input, options));
}

function hashManifestFile(file) {
  try {
    return sha256File(file).slice(0, 12);
  } catch {
    return null;
  }
}

function metadataFromManifestFile(file) {
  const base = path.basename(file);
  const meta = {
    id: null,
    name: null,
    version: null,
    loader: null,
    license: null,
    manifestPath: file,
    manifestHash: hashManifestFile(file),
  };
  if (base === 'horizon-mod.toml') {
    const toml = parseTomlLite(readText(file) || '');
    meta.loader = 'horizon';
    meta.id = toml.top.id ?? null;
    meta.name = toml.top.name ?? null;
    meta.version = toml.top.version ?? null;
    meta.license = toml.top.license ?? null;
  } else if (base === 'fabric.mod.json') {
    const json = readJson(file) || {};
    meta.loader = 'fabric';
    meta.id = json.id ?? null;
    meta.name = json.name ?? null;
    meta.version = json.version ?? null;
    meta.license = json.license ?? null;
  } else if (base === 'quilt.mod.json') {
    const json = readJson(file) || {};
    const loader = json.quilt_loader ?? {};
    meta.loader = 'quilt';
    meta.id = loader.id ?? null;
    meta.name = loader.metadata?.name ?? null;
    meta.version = loader.version ?? null;
    meta.license = loader.metadata?.license ?? null;
  } else if (base === 'mods.toml' || base === 'neoforge.mods.toml') {
    const toml = parseTomlLite(readText(file) || '');
    const first = toml.mods[0] ?? {};
    meta.loader = base === 'neoforge.mods.toml' || file.includes('neoforge') ? 'neoforge' : 'forge';
    meta.id = first.modId ?? null;
    meta.name = first.displayName ?? null;
    meta.version = first.version ?? null;
    meta.license = toml.top.license ?? null;
  }
  return meta;
}

// A local root can hold many mods, so discovery stops at a cap instead of
// walking an unbounded tree. Duplicate roots and copies of the same manifest
// collapse to one entry, keyed by manifest hash and falling back to a path.
const LOCAL_MOD_LIMIT = 500;
const MANIFEST_BASENAMES = new Set(MANIFEST_FILES.map((entry) => path.posix.basename(entry.path)));

function localModKey(metadata, manifestPath, archivePath = null) {
  if (metadata.manifestHash) return `hash:${metadata.manifestHash}`;
  if (archivePath) return `archive:${path.resolve(archivePath)}:${manifestPath ?? ''}`;
  return `path:${path.resolve(manifestPath)}`;
}

function discoverLocalMods(roots, { limit = LOCAL_MOD_LIMIT } = {}) {
  const cap = limit === null ? Infinity : limit;
  if (!(cap === Infinity || (Number.isInteger(cap) && cap > 0))) {
    throw new Error('local mod limit must be a positive integer or null');
  }
  const mods = [];
  const seen = new Set();
  let duplicates = 0;
  let truncated = false;

  const add = (metadata, { manifestPath, root, source, key }) => {
    if (mods.length >= cap) {
      truncated = true;
      return false;
    }
    if (seen.has(key)) {
      duplicates += 1;
      return true;
    }
    seen.add(key);
    mods.push({ ...metadata, manifestPath, root, source });
    return true;
  };

  for (const rawRoot of roots) {
    if (truncated) break;
    const rootAbs = path.resolve(String(rawRoot));
    if (!fs.existsSync(rootAbs)) continue;
    const stat = fs.statSync(rootAbs);
    if (stat.isFile()) {
      const ext = path.extname(rootAbs).toLowerCase();
      if (!ARCHIVE_EXT.has(ext)) continue;
      const mat = materialize(rootAbs);
      try {
        const resRoot = resourceRoot(mat.root);
        const metadata = readModMetadata(resRoot);
        if (metadata.loader) {
          const manifestPath = metadata.manifestPath ? relative(resRoot, metadata.manifestPath) : null;
          const manifestHash = metadata.manifestHash
            ?? (metadata.manifestPath ? hashManifestFile(metadata.manifestPath) : null);
          add({ ...metadata, manifestHash }, {
            manifestPath,
            root: path.basename(rootAbs),
            source: `local ${ext.slice(1)} archive ${path.basename(rootAbs)}`,
            key: localModKey({ ...metadata, manifestHash }, manifestPath, rootAbs),
          });
        }
      } finally {
        mat.cleanup();
      }
      continue;
    }
    walkFiles(rootAbs, (file) => {
      if (truncated) return false;
      if (!MANIFEST_BASENAMES.has(path.basename(file))) return;
      const metadata = metadataFromManifestFile(file);
      if (!metadata.loader) return;
      add(metadata, {
        manifestPath: relative(rootAbs, file),
        root: rootAbs,
        source: `local ${relative(rootAbs, file)}`,
        key: localModKey(metadata, file),
      });
      return !truncated;
    });
  }
  return { mods, duplicates, truncated, limit: cap === Infinity ? null : cap };
}

function searchScore(query, tokens, fields, id) {
  const haystack = fields.filter(Boolean).join(' ').toLowerCase();
  for (const token of tokens) {
    if (!haystack.includes(token)) return null;
  }
  if (!query) return 1;
  let score = 1;
  const idLower = String(id ?? '').toLowerCase();
  if (idLower === query) score += 100;
  else if (idLower.startsWith(query)) score += 50;
  for (const token of tokens) {
    if (idLower.includes(token)) score += 10;
    const matches = haystack.split(token).length - 1;
    score += Math.min(matches, 8);
  }
  return score;
}

// Registry index schema 1 [HORIZON-REGISTRY-INDEX]. The registry's CI is the
// authority on the full schema; search type-checks the fields it reads, skips
// entries it cannot interpret deterministically and never estimates the rest.
const REGISTRY_INDEX_SCHEMA = 1;
const REGISTRY_PROJECT_ID = /^[a-z0-9_]{1,64}$/;

function readRegistryVersion(raw, stats) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    stats.skippedVersions += 1;
    return null;
  }
  for (const key of ['version', 'published', 'changelog', 'api', 'side', 'game']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') {
      stats.skippedVersions += 1;
      return null;
    }
  }
  if (raw.capabilities !== undefined
    && (!Array.isArray(raw.capabilities) || raw.capabilities.some((value) => typeof value !== 'string'))) {
    stats.skippedVersions += 1;
    return null;
  }
  if (raw.file !== undefined) {
    if (!raw.file || typeof raw.file !== 'object' || Array.isArray(raw.file)) {
      stats.skippedVersions += 1;
      return null;
    }
    for (const key of ['name', 'url', 'sha256', 'signature']) {
      if (raw.file[key] !== undefined && typeof raw.file[key] !== 'string') {
        stats.skippedVersions += 1;
        return null;
      }
    }
    if (raw.file.size !== undefined && (!Number.isInteger(raw.file.size) || raw.file.size < 0)) {
      stats.skippedVersions += 1;
      return null;
    }
  }
  return { ...raw, capabilities: raw.capabilities ?? [] };
}

function readRegistryProject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.id !== 'string' || !REGISTRY_PROJECT_ID.test(raw.id)) return null;
  // license and source are required strings in schema 1.
  if (typeof raw.license !== 'string' || !raw.license.trim()) return null;
  if (typeof raw.source !== 'string' || !raw.source.trim()) return null;
  for (const key of ['kind', 'name', 'summary', 'description', 'icon', 'key', 'companion_of', 'updated']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return null;
  }
  for (const key of ['authors', 'owners', 'categories', 'tags', 'screenshots']) {
    if (raw[key] !== undefined
      && (!Array.isArray(raw[key]) || raw[key].some((value) => typeof value !== 'string'))) return null;
  }
  for (const key of ['downloads', 'stars']) {
    if (raw[key] !== undefined && (!Number.isInteger(raw[key]) || raw[key] < 0)) return null;
  }
  if (raw.versions !== undefined && !Array.isArray(raw.versions)) return null;
  return raw;
}

function readRegistryRevocations(rawRevoked, stats) {
  const byId = new Map();
  let entries = 0;
  if (rawRevoked === undefined) return { byId, entries };
  if (!Array.isArray(rawRevoked)) {
    stats.skippedRevoked += 1;
    return { byId, entries };
  }
  for (const raw of rawRevoked) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || typeof raw.id !== 'string' || !raw.id) {
      stats.skippedRevoked += 1;
      continue;
    }
    if ((raw.sha256 !== undefined && typeof raw.sha256 !== 'string')
      || (raw.reason !== undefined && typeof raw.reason !== 'string')
      || (raw.date !== undefined && typeof raw.date !== 'string')) {
      stats.skippedRevoked += 1;
      continue;
    }
    const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : 'revoked';
    const record = byId.get(raw.id) ?? { all: null, hashes: new Map() };
    if (typeof raw.sha256 === 'string' && raw.sha256) {
      const hash = raw.sha256.toLowerCase();
      if (!record.hashes.has(hash)) record.hashes.set(hash, reason);
    } else if (!record.all) {
      record.all = reason;
    }
    byId.set(raw.id, record);
    entries += 1;
  }
  return { byId, entries };
}

function readRegistryIndex(payload, label = null) {
  const stats = {
    schema: null,
    error: null,
    projects: [],
    revocations: new Map(),
    revokedEntries: 0,
    skippedProjects: 0,
    skippedVersions: 0,
    skippedRevoked: 0,
  };
  let rawProjects = [];
  let rawRevoked;
  if (Array.isArray(payload)) {
    rawProjects = payload;
  } else if (payload && typeof payload === 'object') {
    const schema = payload.schema === undefined ? REGISTRY_INDEX_SCHEMA : payload.schema;
    if (!Number.isInteger(schema) || schema < 1) {
      stats.error = `invalid registry index schema ${JSON.stringify(payload.schema)}`;
      return stats;
    }
    if (schema > REGISTRY_INDEX_SCHEMA) {
      stats.error = `unsupported registry index schema ${schema}: update Horizon`;
      return stats;
    }
    stats.schema = schema;
    if (payload.projects !== undefined && !Array.isArray(payload.projects)) {
      stats.error = 'registry index projects is not an array';
      return stats;
    }
    rawProjects = payload.projects ?? [];
    rawRevoked = payload.revoked;
  } else {
    stats.error = label
      ? `registry index ${label} is missing or not valid JSON`
      : 'registry index is not an object';
    return stats;
  }

  const revocations = readRegistryRevocations(rawRevoked, stats);
  stats.revocations = revocations.byId;
  stats.revokedEntries = revocations.entries;

  const candidates = [];
  for (const raw of rawProjects) {
    const project = readRegistryProject(raw);
    if (!project) {
      stats.skippedProjects += 1;
      continue;
    }
    candidates.push(project);
  }
  // Schema 1 rule: an id listed twice leaves out every project with that id.
  const idCounts = new Map();
  for (const project of candidates) idCounts.set(project.id, (idCounts.get(project.id) ?? 0) + 1);
  for (const project of candidates) {
    if (idCounts.get(project.id) > 1) {
      stats.skippedProjects += 1;
      continue;
    }
    const versions = [];
    for (const rawVersion of project.versions ?? []) {
      const version = readRegistryVersion(rawVersion, stats);
      if (version) versions.push(version);
    }
    if (!versions.length) {
      stats.skippedProjects += 1;
      continue;
    }
    stats.projects.push({ project, versions });
  }
  return stats;
}

function registryRevocationState(record, versions) {
  const state = { all: false, versions: 0, reason: null };
  if (!record) return state;
  const reasons = new Set();
  let revoked = 0;
  for (const version of versions) {
    const hash = typeof version.file?.sha256 === 'string' ? version.file.sha256.toLowerCase() : null;
    if (record.all) {
      revoked += 1;
      reasons.add(record.all);
    } else if (hash && record.hashes.has(hash)) {
      revoked += 1;
      reasons.add(record.hashes.get(hash));
    }
  }
  state.versions = revoked;
  state.all = versions.length > 0 && revoked === versions.length;
  state.reason = [...reasons].sort(comparePaths).join('; ') || null;
  return state;
}

function registryProjectFields(project, versions) {
  const fields = [
    project.id,
    project.kind,
    project.name,
    project.summary,
    project.description,
    project.license,
    project.source,
  ];
  for (const key of ['authors', 'owners', 'categories', 'tags']) {
    if (Array.isArray(project[key])) fields.push(...project[key]);
  }
  for (const version of versions) {
    fields.push(version.version, version.api, version.side, version.game, ...version.capabilities);
  }
  return fields;
}

// Online sources use Node's https client directly so the TLS floor is enforced
// on the socket, certificate checks stay on and redirects are never followed.
// Tests inject `onlineTransport` and never open a socket.
const ONLINE_TIMEOUT = 10000;
const ONLINE_MAX_BYTES = 2 * 1024 * 1024;
const ONLINE_USER_AGENT = 'horizon-port-kit/0.1.0 (+https://github.com/thegreatGreenstar/horizon-basic-mod-porting-framework)';
// One socket per origin serializes concurrent searches instead of bursting an
// API, and the agent itself refuses a handshake below TLS 1.3.
const ONLINE_AGENT = new https.Agent({
  minVersion: 'TLSv1.3',
  keepAlive: true,
  maxSockets: 1,
});

function tlsAtLeast13(protocol) {
  const match = /^TLSv(\d+)\.(\d+)$/.exec(String(protocol ?? ''));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 3);
}

function httpsJson(urlString, { headers = {}, timeout = ONLINE_TIMEOUT } = {}) {
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(urlString);
    } catch {
      resolve({ error: 'invalid request URL' });
      return;
    }
    if (url.protocol !== 'https:') {
      resolve({ error: `refusing non-HTTPS URL (${url.protocol})` });
      return;
    }
    const req = https.request(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': ONLINE_USER_AGENT,
        ...headers,
      },
      agent: ONLINE_AGENT,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: true,
      timeout,
    }, (res) => {
      const protocol = typeof res.socket?.getProtocol === 'function' ? res.socket.getProtocol() : null;
      if (!tlsAtLeast13(protocol)) {
        res.resume();
        req.destroy();
        resolve({ error: `refusing TLS below 1.3 (${protocol ?? 'unknown'})` });
        return;
      }
      const chunks = [];
      let size = 0;
      let settled = false;
      res.on('data', (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > ONLINE_MAX_BYTES) {
          settled = true;
          req.destroy();
          resolve({ error: `response exceeded ${ONLINE_MAX_BYTES} bytes` });
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          status: res.statusCode ?? null,
          retryAfter: res.headers['retry-after'] ?? null,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', () => {
        if (settled) return;
        settled = true;
        resolve({ error: 'response stream failed' });
      });
    });
    req.on('timeout', () => {
      const err = new Error('timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (err) => {
      const code = err?.code ?? 'network error';
      resolve({ error: code === 'ETIMEDOUT' ? `request timed out after ${timeout} ms` : `request failed (${code})` });
    });
    req.end();
  });
}

// Launcher search is opt-in: it may contact the registry over the network, so
// the offline path never starts a process. The JSON shape is not pinned by the
// launcher docs, so the parser accepts a list or the common wrapper keys and
// reports an explicit error instead of guessing.
const LAUNCHER_SEARCH_TIMEOUT = 10000;

function launcherList(payload, wrapperKeys = ['mods', 'results', 'entries', 'items']) {
  const lists = [];
  const collect = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const key of wrapperKeys) {
      if (Array.isArray(value[key])) {
        lists.push(value[key]);
        return;
      }
    }
  };
  if (Array.isArray(payload)) lists.push(payload);
  else if (payload && typeof payload === 'object') {
    collect(payload);
    collect(payload.data);
    collect(payload.payload);
  }
  if (!lists.length) return null;
  return lists[0];
}

function launcherEntries(payload) {
  const list = launcherList(payload);
  if (!list) return null;
  return list.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
}

function launcherSearch(query, { launcherPath = null, env = process.env, timeout = LAUNCHER_SEARCH_TIMEOUT } = {}) {
  const info = {
    requested: true,
    queried: false,
    command: null,
    error: null,
    entries: 0,
    skipped: 0,
    results: 0,
    items: [],
  };
  const args = ['mods', 'search'];
  if (query) args.push(query);
  args.push('--json');
  info.command = `horizon-launcher ${args.join(' ')}`;
  const binary = launcherPath ? path.resolve(String(launcherPath)) : executableOnPath('horizon-launcher', env);
  if (!binary) {
    info.error = 'horizon-launcher not found on PATH';
    return info;
  }
  const res = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout,
    env,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (res.error?.code === 'ETIMEDOUT') {
    info.error = `horizon-launcher mods search timed out after ${timeout} ms`;
    return info;
  }
  if (res.error) {
    info.error = `horizon-launcher mods search failed (${res.error.code ?? 'spawn error'})`;
    return info;
  }
  if (res.status !== 0) {
    info.error = `horizon-launcher mods search exited with code ${res.status}`;
    return info;
  }
  let payload;
  try {
    payload = JSON.parse((res.stdout ?? '').trim());
  } catch {
    info.error = 'horizon-launcher mods search returned invalid JSON';
    return info;
  }
  const entries = launcherEntries(payload);
  if (!entries) {
    info.error = 'horizon-launcher mods search returned an unrecognized JSON shape';
    return info;
  }
  info.queried = true;
  info.entries = entries.length;
  info.items = entries;
  return info;
}

function launcherEntryResult(entry, query, tokens) {
  const id = textField(entry.id) ?? textField(entry.slug) ?? textField(entry.name);
  if (!id) return null;
  const name = textField(entry.name);
  const version = textField(entry.version);
  const source = textField(entry.source);
  const kind = textField(entry.kind);
  const fields = [id, name, version, source, kind, entry.summary, entry.description, entry.license];
  return {
    kind: 'launcher-mod',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      name ?? id,
      version ? `version=${version}` : null,
      `source=${source ?? 'unknown'}`,
      kind ? `kind=${kind}` : null,
    ].filter(Boolean).join(' '),
    status: entry.installed === true ? 'installed' : null,
    category: 'launcher-mod',
    blocking: false,
    source: source ?? 'horizon-launcher',
    launcherSource: source,
  };
}

const SEARCH_KIND_RANK = { api: 0, mod: 1, 'launcher-mod': 2, 'online-mod': 3, 'registry-project': 4 };

function compareSearchResults(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  const rankA = SEARCH_KIND_RANK[a.kind] ?? 9;
  const rankB = SEARCH_KIND_RANK[b.kind] ?? 9;
  if (rankA !== rankB) return rankA - rankB;
  return comparePaths(String(a.id), String(b.id));
}

function summarizeSearchResults(results, { registrySkipped = 0 } = {}) {
  return {
    total: results.length,
    api: results.filter((r) => r.kind === 'api').length,
    mod: results.filter((r) => r.kind === 'mod').length,
    launcherMod: results.filter((r) => r.kind === 'launcher-mod').length,
    onlineMod: results.filter((r) => r.kind === 'online-mod').length,
    registryProject: results.filter((r) => r.kind === 'registry-project' && !r.revoked).length,
    registryRevoked: results.filter((r) => r.kind === 'registry-project' && r.revoked).length,
    registrySkipped,
  };
}

// Online project search is opt-in and makes at most one request per source per
// call. There are no automatic retries, so a rate limit is reported, never
// hammered. TLS, redirects and response size are handled by httpsJson.
export const ONLINE_SOURCES = Object.freeze(['modrinth', 'curseforge']);
const ONLINE_DEFAULT_LIMIT = 10;
const ONLINE_MAX_LIMIT = 25;

function onlineLimitValue(limit) {
  if (limit === undefined) return ONLINE_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > ONLINE_MAX_LIMIT) {
    throw new Error(`online limit must be an integer from 1 to ${ONLINE_MAX_LIMIT}`);
  }
  return limit;
}

function modrinthUrl(query, limit) {
  const url = new URL('https://api.modrinth.com/v2/search');
  url.searchParams.set('query', query);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', '0');
  url.searchParams.set('index', 'relevance');
  return url.toString();
}

function curseforgeUrl(query, limit, { gameId = 432, classId = null } = {}) {
  const url = new URL('https://api.curseforge.com/v1/mods/search');
  url.searchParams.set('gameId', String(gameId));
  if (classId !== null) url.searchParams.set('classId', String(classId));
  url.searchParams.set('searchFilter', query);
  url.searchParams.set('sortField', '13');
  url.searchParams.set('sortOrder', 'desc');
  url.searchParams.set('index', '0');
  url.searchParams.set('pageSize', String(limit));
  return url.toString();
}

function modrinthHits(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.hits)) return null;
  return payload.hits;
}

function curseforgeMods(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) return null;
  return payload.data;
}

function modrinthResult(entry, query, tokens) {
  const projectId = textField(entry.project_id);
  const slug = textField(entry.slug);
  const title = textField(entry.title);
  const id = projectId ?? slug;
  if (!id) return null;
  const description = textField(entry.description);
  const author = textField(entry.author);
  const projectType = textField(entry.project_type);
  const license = textField(entry.license);
  const categories = Array.isArray(entry.categories) ? entry.categories.filter((v) => typeof v === 'string') : [];
  const versions = Array.isArray(entry.versions) ? entry.versions.filter((v) => typeof v === 'string') : [];
  const downloads = Number.isInteger(entry.downloads) ? entry.downloads : null;
  const fields = [id, slug, title, description, author, projectType, license, ...categories, ...versions];
  return {
    kind: 'online-mod',
    platform: 'modrinth',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      title ?? id,
      projectType ? `type=${projectType}` : null,
      downloads === null ? null : `downloads=${downloads}`,
      author ? `author=${author}` : null,
    ].filter(Boolean).join(' '),
    status: null,
    category: projectType ?? 'mod',
    blocking: false,
    source: 'modrinth',
    url: slug && projectType ? `https://modrinth.com/${projectType}/${slug}` : null,
    downloads,
    author,
    license,
  };
}

function curseforgeResult(entry, query, tokens) {
  const numericId = Number.isInteger(entry.id) ? String(entry.id) : null;
  const slug = textField(entry.slug);
  const name = textField(entry.name);
  const id = numericId ?? slug;
  if (!id) return null;
  const summaryText = textField(entry.summary);
  const authors = Array.isArray(entry.authors)
    ? entry.authors.map((author) => textField(author?.name)).filter(Boolean)
    : [];
  const categories = Array.isArray(entry.categories)
    ? entry.categories.map((category) => textField(category?.name)).filter(Boolean)
    : [];
  const website = textField(entry.links?.websiteUrl);
  const downloads = Number.isInteger(entry.downloadCount) ? entry.downloadCount : null;
  const classId = Number.isInteger(entry.classId) ? entry.classId : null;
  const fields = [id, slug, name, summaryText, ...authors, ...categories];
  return {
    kind: 'online-mod',
    platform: 'curseforge',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      name ?? id,
      classId === null ? null : `class=${classId}`,
      downloads === null ? null : `downloads=${downloads}`,
      authors.length ? `authors=${authors.join(',')}` : null,
    ].filter(Boolean).join(' '),
    status: null,
    category: 'mod',
    blocking: false,
    source: 'curseforge',
    url: website,
    downloads,
    author: authors[0] ?? null,
    license: textField(entry.licenseType),
  };
}

async function collectOnlineSource(source, query, tokens, {
  transport,
  timeout,
  limit,
  curseforgeApiKey,
  curseforgeGameId,
  curseforgeClassId,
}) {
  const info = { source, queried: false, error: null, entries: 0, skipped: 0, results: 0 };
  const headers = {};
  let url;
  if (source === 'modrinth') {
    url = modrinthUrl(query, limit);
  } else {
    if (!curseforgeApiKey) {
      info.error = 'CURSEFORGE_API_KEY is not set';
      return { info, items: [] };
    }
    url = curseforgeUrl(query, limit, { gameId: curseforgeGameId, classId: curseforgeClassId });
    headers['x-api-key'] = curseforgeApiKey;
  }
  const response = await transport(url, { headers, timeout });
  if (response.error) {
    info.error = response.error;
    return { info, items: [] };
  }
  if (response.status === 429) {
    info.error = `rate limited by ${source}${response.retryAfter ? ` (retry after ${response.retryAfter})` : ''}`;
    return { info, items: [] };
  }
  if (response.status !== 200) {
    info.error = `${source} returned HTTP ${response.status}`;
    return { info, items: [] };
  }
  let payload;
  try {
    payload = JSON.parse(response.body);
  } catch {
    info.error = `${source} returned invalid JSON`;
    return { info, items: [] };
  }
  const entries = source === 'modrinth' ? modrinthHits(payload) : curseforgeMods(payload);
  if (!entries) {
    info.error = `${source} returned an unrecognized JSON shape`;
    return { info, items: [] };
  }
  info.queried = true;
  info.entries = entries.length;
  const seen = new Set();
  const items = [];
  for (const entry of entries) {
    const item = source === 'modrinth'
      ? modrinthResult(entry, query, tokens)
      : curseforgeResult(entry, query, tokens);
    if (!item || seen.has(item.id)) {
      info.skipped += 1;
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  info.results = items.length;
  return { info, items };
}

export async function searchRegistryOnline(query, {
  sources = [],
  onlineTransport = httpsJson,
  onlineTimeout = ONLINE_TIMEOUT,
  onlineLimit,
  curseforgeApiKey = process.env.CURSEFORGE_API_KEY ?? null,
  curseforgeGameId = 432,
  curseforgeClassId = null,
  ...searchOptions
} = {}) {
  const requested = [...new Set((Array.isArray(sources) ? sources : [sources]).map(String))];
  const unknown = requested.filter((source) => !ONLINE_SOURCES.includes(source));
  if (unknown.length) throw new Error(`unknown online source: ${unknown.join(', ')}`);
  if (!requested.length) return searchRegistry(query, searchOptions);
  const limit = onlineLimitValue(onlineLimit);
  const rawQuery = String(query ?? '').trim();
  const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const sourceInfos = [];
  const items = [];
  for (const source of requested) {
    const collected = await collectOnlineSource(source, rawQuery, tokens, {
      transport: onlineTransport,
      timeout: onlineTimeout,
      limit,
      curseforgeApiKey,
      curseforgeGameId,
      curseforgeClassId,
    });
    sourceInfos.push(collected.info);
    items.push(...collected.items);
  }
  return searchRegistry(query, {
    ...searchOptions,
    online: { limit, sources: sourceInfos, items },
  });
}

export function searchRegistry(query, {
  roots = [],
  index = null,
  launcher = false,
  launcherPath = null,
  launcherTimeout,
  limit,
  env = process.env,
  online = null,
} = {}) {
  if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error('local mod limit must be a positive integer or null');
  }
  const rawQuery = String(query ?? '').trim();
  const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];

  for (const entry of listApiMappings()) {
    const fields = [entry.id, entry.category, entry.status, entry.java, entry.horizon, entry.notes, entry.requirement];
    const score = searchScore(rawQuery.toLowerCase(), tokens, fields, entry.id);
    if (score === null) continue;
    results.push({
      kind: 'api',
      score,
      id: entry.id,
      summary: `${entry.java} -> ${entry.horizon}`,
      status: entry.status,
      category: entry.category,
      blocking: entry.blocking,
      source: 'horizon-port-kit built-in API map',
    });
  }

  let localInfo = null;
  if (roots && roots.length) {
    const discovered = discoverLocalMods(roots, { limit });
    localInfo = {
      roots: roots.length,
      mods: discovered.mods.length,
      duplicates: discovered.duplicates,
      truncated: discovered.truncated,
      limit: discovered.limit,
    };
    for (const mod of discovered.mods) {
      const fields = [mod.id, mod.name, mod.version, mod.loader, mod.license, mod.source];
      const score = searchScore(rawQuery.toLowerCase(), tokens, fields, mod.id);
      if (score === null) continue;
      results.push({
        kind: 'mod',
        score,
        id: mod.id ?? mod.manifestPath,
        summary: `${mod.name ?? 'unknown'} ${mod.version ?? ''} (${mod.loader ?? 'unknown'}, license=${mod.license ?? 'unknown'})`.trim(),
        status: null,
        category: 'local-mod',
        blocking: false,
        source: mod.source,
        manifestHash: mod.manifestHash,
      });
    }
  }

  let indexInfo = null;
  let registrySkipped = 0;
  if (index) {
    const payload = typeof index === 'string' ? readJson(index) : index;
    const registry = readRegistryIndex(payload, typeof index === 'string' ? path.basename(index) : null);
    indexInfo = {
      schema: registry.schema,
      error: registry.error,
      projects: registry.projects.length,
      versions: registry.projects.reduce((count, entry) => count + entry.versions.length, 0),
      revoked: registry.revokedEntries,
      skippedProjects: registry.skippedProjects,
      skippedVersions: registry.skippedVersions,
      skippedRevoked: registry.skippedRevoked,
    };
    registrySkipped = registry.skippedProjects + registry.skippedVersions + registry.skippedRevoked;
    for (const { project, versions } of registry.projects) {
      const revocation = registryRevocationState(registry.revocations.get(project.id), versions);
      const fields = registryProjectFields(project, versions);
      const score = searchScore(rawQuery.toLowerCase(), tokens, fields, project.id);
      if (score === null) continue;
      const latest = versions[0] ?? {};
      const summaryParts = [
        project.kind ?? 'mod',
        `license=${project.license}`,
        `versions=${versions.length}`,
        `latest=${latest.version ?? 'unknown'}`,
        `latestGame=${latest.game ?? 'unknown'}`,
        `source=${project.source}`,
      ];
      if (revocation.all) summaryParts.push(`revoked=${revocation.reason ?? 'revoked'}`);
      else if (revocation.versions) summaryParts.push(`revokedVersions=${revocation.versions}`);
      results.push({
        kind: 'registry-project',
        score,
        id: project.id,
        summary: summaryParts.join(' '),
        status: revocation.all ? 'revoked' : null,
        category: project.kind ?? 'mod',
        blocking: false,
        source: typeof index === 'string' ? `registry index ${path.basename(index)}` : 'registry index',
        revoked: revocation.all,
        revokedVersions: revocation.versions,
        revokedReason: revocation.reason,
        latest: {
          version: latest.version ?? null,
          game: latest.game ?? null,
          api: latest.api ?? null,
          side: latest.side ?? null,
          published: latest.published ?? null,
        },
      });
    }
  }

  let launcherInfo = null;
  if (launcher) {
    const rawLauncher = launcherSearch(rawQuery, {
      launcherPath,
      env,
      timeout: launcherTimeout ?? LAUNCHER_SEARCH_TIMEOUT,
    });
    const seenLauncher = new Set();
    for (const entry of rawLauncher.items) {
      const item = launcherEntryResult(entry, rawQuery.toLowerCase(), tokens);
      if (!item) {
        rawLauncher.skipped += 1;
        continue;
      }
      const key = `${item.launcherSource ?? ''}:${item.id}`;
      if (seenLauncher.has(key)) {
        rawLauncher.skipped += 1;
        continue;
      }
      seenLauncher.add(key);
      results.push(item);
    }
    rawLauncher.results = results.filter((item) => item.kind === 'launcher-mod').length;
    launcherInfo = { ...rawLauncher };
    delete launcherInfo.items;
  }

  let onlineInfo = null;
  if (online) {
    for (const item of online.items ?? []) results.push(item);
    onlineInfo = {
      requested: true,
      limit: online.limit ?? null,
      sources: online.sources ?? [],
    };
  }

  results.sort(compareSearchResults);

  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: SEARCH_KIND,
    query: rawQuery,
    results: results.map(({ score, ...rest }) => rest),
    index: indexInfo,
    local: localInfo,
    launcher: launcherInfo,
    online: onlineInfo,
    summary: summarizeSearchResults(results, { registrySkipped }),
  };
}

export function searchRegistryToText(result) {
  const lines = [
    `# Registry Search: ${result.query || '(all)'}`,
    `Results: total=${result.summary.total} api=${result.summary.api} mod=${result.summary.mod} launcherMod=${result.summary.launcherMod} onlineMod=${result.summary.onlineMod} registryProject=${result.summary.registryProject} registryRevoked=${result.summary.registryRevoked} registrySkipped=${result.summary.registrySkipped}`,
  ];
  if (result.index?.error) lines.push(`Index: ${result.index.error}`);
  if (result.local?.truncated) {
    lines.push(`Local: truncated at ${result.local.limit} mods (${result.local.duplicates} duplicate root or manifest entries skipped)`);
  } else if (result.local?.duplicates) {
    lines.push(`Local: ${result.local.duplicates} duplicate root or manifest entries skipped`);
  }
  if (result.launcher?.error) lines.push(`Launcher: ${result.launcher.error}`);
  else if (result.launcher) lines.push(`Launcher: ${result.launcher.results} from ${result.launcher.command}`);
  if (result.online) {
    for (const source of result.online.sources) {
      if (source.error) lines.push(`Online ${source.source}: ${source.error}`);
      else lines.push(`Online ${source.source}: ${source.results} result(s)`);
    }
  }
  lines.push('');
  if (!result.results.length) {
    lines.push('No matches.');
  } else {
    for (const item of result.results) {
      lines.push(`- [${item.kind}] ${item.id}: ${item.summary}`);
      if (item.source) lines.push(`  source: ${item.source}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

function executableOnPath(name, env) {
  const pathValue = env.PATH ?? env.Path ?? '';
  const dirs = String(pathValue).split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32'
    ? String(env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, process.platform === 'win32' ? `${name}${ext}` : name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Keep looking.
      }
    }
  }
  return null;
}

function probeVersion(binary, args, env, timeout) {
  try {
    const res = spawnSync(binary, args, {
      encoding: 'utf8',
      timeout,
      env,
      maxBuffer: 256 * 1024,
    });
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
    const firstLine = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
    return {
      status: res.status,
      version: firstLine ? firstLine.slice(0, 160) : null,
    };
  } catch {
    return { status: null, version: null };
  }
}

function probeJsonCommand(binary, args, env, timeout) {
  try {
    const res = spawnSync(binary, args, {
      encoding: 'utf8',
      timeout,
      env,
      maxBuffer: 1024 * 1024,
    });
    const stdout = (res.stdout ?? '').trim();
    let json = null;
    if (stdout) {
      try {
        json = JSON.parse(stdout);
      } catch {
        json = null;
      }
    }
    const errText = (res.stderr ?? '').trim().split(/\r?\n/).find(Boolean) ?? null;
    if (res.error?.code === 'ETIMEDOUT') {
      return { status: null, json: null, error: `timed out after ${timeout} ms` };
    }
    if (res.error) {
      return { status: null, json: null, error: `failed (${res.error.code ?? 'spawn error'})` };
    }
    return {
      status: res.status,
      json,
      error: res.status !== 0
        ? (errText ?? `exit status ${res.status}`)
        : (json === null ? 'returned invalid JSON' : null),
    };
  } catch (err) {
    return { status: null, json: null, error: err.message };
  }
}

// Pick the per-user data directory for the Horizon home. Windows uses the
// local, non-roaming application data folder from the Known Folders API.
// macOS uses Application Support, the per-user location for app data files.
// Everywhere else follows the XDG base directory spec by convention, including
// the BSDs, where an empty or relative XDG_DATA_HOME is ignored.
export function resolveDataHome(env = process.env, home = env.HOME || env.USERPROFILE || os.homedir(), platform = process.platform) {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA;
    if (localAppData && path.win32.isAbsolute(localAppData)) return localAppData;
    return path.win32.join(home, 'AppData', 'Local');
  }
  if (platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support');
  }
  const xdg = env.XDG_DATA_HOME && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : null;
  return xdg || path.posix.join(home, '.local', 'share');
}

function directoryState(dir, exists) {
  let entries = null;
  if (exists) {
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
        .map((e) => e.name)
        .sort();
    } catch {
      entries = null;
    }
  }
  return {
    path: dir,
    exists: Boolean(exists),
    entryCount: entries ? entries.length : 0,
  };
}

// Launcher probes are read-only and opt-in. The launcher docs do not pin the
// JSON payloads, so each parser is tolerant and reports an explicit error
// instead of guessing. Machine paths are reduced to a label relative to a known
// root or to a bare file name, never echoed as an absolute path.
function launcherProbeRoots({ home, dataHome, horizonHome, gameDir }) {
  return [
    [gameDir, '<game>'],
    [horizonHome, '<horizon>'],
    [dataHome, '<data>'],
    [home, '<home>'],
  ].filter(([root]) => typeof root === 'string' && root.length > 1);
}

function redactMachineText(value, roots) {
  if (typeof value !== 'string' || !value) return value ?? null;
  let out = value;
  const ordered = [...roots].sort((a, b) => b[0].length - a[0].length);
  for (const [root, label] of ordered) {
    out = out.split(root).join(label);
    const normalized = root.replace(/\\/g, '/');
    if (normalized !== root) out = out.split(normalized).join(label);
  }
  return out;
}

function redactedLauncherPath(value, roots) {
  const text = textField(value);
  if (!text) return null;
  const normalized = text.replace(/\\/g, '/');
  if (!path.isAbsolute(text) && !/^[A-Za-z]:\//.test(normalized)) return normalized;
  const ordered = [...roots].sort((a, b) => b[0].length - a[0].length);
  for (const [root, label] of ordered) {
    const rel = path.relative(root, text);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return `${label}/${rel.split(path.sep).join('/')}`;
    }
  }
  return path.basename(text) || null;
}

function launcherInstanceInfo(payload) {
  const list = launcherList(payload, ['instances', 'results', 'entries', 'items']);
  if (!list) return null;
  const selectedRaw = textField(payload?.selected) ?? textField(payload?.default) ?? textField(payload?.current);
  const items = [];
  for (const entry of list) {
    if (typeof entry === 'string') {
      items.push({
        label: entry,
        selected: selectedRaw !== null && (entry === selectedRaw || entry === path.basename(selectedRaw)),
      });
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rawPath = textField(entry.path) ?? textField(entry.home)
      ?? textField(entry.dir) ?? textField(entry.directory);
    const label = textField(entry.name) ?? textField(entry.id) ?? textField(entry.label)
      ?? (rawPath ? path.basename(rawPath) : null);
    if (!label) continue;
    items.push({
      label,
      selected: entry.selected === true || entry.default === true
        || (rawPath !== null && selectedRaw === rawPath)
        || (selectedRaw !== null && label === selectedRaw),
    });
  }
  items.sort((a, b) => comparePaths(a.label, b.label));
  return {
    count: items.length,
    selected: items.find((item) => item.selected)?.label
      ?? (selectedRaw ? path.basename(selectedRaw) : null),
    labels: items.map((item) => item.label),
  };
}

function launcherModsInfo(payload, roots) {
  const entries = launcherEntries(payload);
  if (!entries) return null;
  const items = [];
  for (const entry of entries) {
    const file = redactedLauncherPath(entry.path ?? entry.file ?? entry.fileName ?? entry.filename, roots);
    const id = textField(entry.id) ?? textField(entry.slug) ?? textField(entry.name)
      ?? (file ? path.posix.basename(file) : null);
    if (!id) continue;
    const enabled = typeof entry.enabled === 'boolean'
      ? entry.enabled
      : typeof entry.disabled === 'boolean' ? !entry.disabled : null;
    items.push({
      id,
      title: textField(entry.title) ?? textField(entry.name) ?? null,
      version: textField(entry.version) ?? textField(entry.versionName) ?? null,
      number: textField(entry.number) ?? null,
      enabled,
      source: textField(entry.source) ?? textField(entry.origin) ?? null,
      kind: textField(entry.kind) ?? textField(entry.type) ?? null,
      file,
    });
  }
  items.sort((a, b) => comparePaths(a.id, b.id)
    || comparePaths(a.version ?? '', b.version ?? '')
    || comparePaths(a.file ?? '', b.file ?? ''));
  const sources = [...new Set(items.map((item) => item.source).filter(Boolean))]
    .sort(comparePaths)
    .map((source) => ({ source, count: items.filter((item) => item.source === source).length }));
  return {
    count: items.length,
    enabled: items.filter((item) => item.enabled === true).length,
    disabled: items.filter((item) => item.enabled === false).length,
    unknownEnabled: items.filter((item) => item.enabled === null).length,
    sources,
    items,
  };
}

// The environment probe JSON is a stable contract documented in
// docs/env-probe.md. Additive optional fields keep version 1; renaming,
// removing, retyping or changing the meaning of a field bumps it.
export const ENV_PROBE_SCHEMA_VERSION = 1;

export function probeHorizonEnv(options = {}) {
  const env = options.env ?? process.env;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const timeout = options.timeout ?? 2500;
  const runVersions = options.runVersions !== false;
  const toolDefs = [
    { name: 'horizon-launcher', args: ['--version'], purpose: 'launch instances and manage mods' },
    { name: 'horizon-ctl', args: ['--version'], purpose: 'optional Horizon control CLI' },
    { name: 'cargo', args: ['--version'], purpose: 'invoke cargo horizon-mod build/check/run' },
    { name: 'rustc', args: ['--version'], purpose: 'compile native Horizon mods' },
    { name: 'java', args: ['-version'], purpose: 'run an original mod Java oracle for parity checks' },
    { name: 'unzip', args: ['-v'], purpose: 'inspect .jar/.hmod/.zip archives' },
  ];
  const tools = toolDefs.map((def) => {
    const foundPath = executableOnPath(def.name, env);
    let version = null;
    let versionStatus = null;
    if (foundPath && runVersions) {
      const probe = probeVersion(foundPath, def.args, env, timeout);
      version = probe.version;
      versionStatus = probe.status;
    }
    return {
      name: def.name,
      found: Boolean(foundPath),
      path: foundPath,
      version,
      purpose: def.purpose,
    };
  });

  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  let cargoHorizonMod = {
    available: false,
    detail: 'cargo not found',
    firstLine: null,
  };
  if (byName.cargo?.found) {
    const probe = probeVersion(byName.cargo.path, ['horizon-mod', '--help'], env, timeout);
    const detail = probe.version
      ?? (probe.status === null ? 'probe timed out or failed' : `exit status ${probe.status}`);
    cargoHorizonMod = {
      available: probe.status === 0,
      detail,
      firstLine: probe.version,
    };
  }

  const dataHome = resolveDataHome(env, home);
  const horizonHomePath = env.HORIZON_HOME || path.join(dataHome, 'horizon');
  const horizonHomeSource = env.HORIZON_HOME ? 'HORIZON_HOME' : 'default';
  const gameDirPath = options.gameDir || env.HORIZON_GAME_DIR || horizonHomePath;
  const gameDirSource = options.gameDir ? 'option' : env.HORIZON_GAME_DIR ? 'HORIZON_GAME_DIR' : horizonHomeSource;
  const horizonHomeExists = exists(horizonHomePath);
  const gameDirExists = exists(gameDirPath);
  const optionsTxt = exists(path.join(gameDirPath, 'options.txt'));
  const contentModsDir = path.join(gameDirPath, 'horizon-mods');
  const nativeModsDir = path.join(gameDirPath, 'horizon-native-mods');
  const enabledFile = path.join(gameDirPath, 'horizon-mods.txt');
  const launcherRoots = launcherProbeRoots({
    home,
    dataHome,
    horizonHome: horizonHomePath,
    gameDir: gameDirPath,
  });

  const horizonLauncher = {
    queried: false,
    installedVersions: null,
    selectedVersion: null,
    instances: { queried: false, count: 0, selected: null, labels: [], error: null },
    mods: { queried: false, count: 0, enabled: 0, disabled: 0, unknownEnabled: 0, sources: [], items: [], error: null },
    error: null,
  };
  const horizonRust = {
    queried: false,
    available: false,
    pinned: null,
    host: null,
    version: null,
    installPath: null,
    error: null,
  };
  if (byName['horizon-launcher']?.found && runVersions) {
    const launcherBinary = byName['horizon-launcher'].path;
    horizonLauncher.queried = true;
    const versionsProbe = probeJsonCommand(launcherBinary, ['versions', '--installed', '--json'], env, timeout);
    if (versionsProbe.status === 0 && Array.isArray(versionsProbe.json?.installed)) {
      horizonLauncher.installedVersions = [...versionsProbe.json.installed].map(String).sort();
      horizonLauncher.selectedVersion = versionsProbe.json.selected ? String(versionsProbe.json.selected) : null;
    } else {
      horizonLauncher.error = redactMachineText(versionsProbe.error ?? 'unexpected versions JSON', launcherRoots);
    }

    horizonLauncher.instances.queried = true;
    const instanceProbe = probeJsonCommand(launcherBinary, ['instance', 'list', '--json'], env, timeout);
    const instanceInfo = instanceProbe.status === 0 && instanceProbe.json !== null
      ? launcherInstanceInfo(instanceProbe.json)
      : null;
    if (instanceInfo) {
      Object.assign(horizonLauncher.instances, instanceInfo);
    } else {
      horizonLauncher.instances.error = instanceProbe.error
        ? redactMachineText(instanceProbe.error, launcherRoots)
        : 'unexpected instance list JSON';
    }

    horizonLauncher.mods.queried = true;
    const modsProbe = probeJsonCommand(launcherBinary, ['mods', 'list', '--json'], env, timeout);
    const modsInfo = modsProbe.status === 0 && modsProbe.json !== null
      ? launcherModsInfo(modsProbe.json, launcherRoots)
      : null;
    if (modsInfo) {
      Object.assign(horizonLauncher.mods, modsInfo);
    } else {
      horizonLauncher.mods.error = modsProbe.error
        ? redactMachineText(modsProbe.error, launcherRoots)
        : 'unexpected mod list JSON';
    }

    horizonRust.queried = true;
    const rustProbe = probeJsonCommand(launcherBinary, ['rust', 'status', '--json'], env, timeout);
    if (rustProbe.status === 0 && rustProbe.json && typeof rustProbe.json === 'object') {
      horizonRust.available = Boolean(rustProbe.json.installed || rustProbe.json.version);
      horizonRust.pinned = rustProbe.json.pinned ? String(rustProbe.json.pinned) : null;
      horizonRust.host = rustProbe.json.host ? String(rustProbe.json.host) : null;
      horizonRust.version = rustProbe.json.version ? String(rustProbe.json.version) : null;
      horizonRust.installPath = rustProbe.json.installed ? String(rustProbe.json.installed) : null;
    } else {
      horizonRust.error = rustProbe.error ?? 'unexpected rust status JSON';
    }
  }

  const paths = {
    horizonHome: {
      path: horizonHomePath,
      source: horizonHomeSource,
      ...directoryState(horizonHomePath, horizonHomeExists),
    },
    gameDir: {
      path: gameDirPath,
      source: gameDirSource,
      ...directoryState(gameDirPath, gameDirExists),
      hasOptionsTxt: optionsTxt,
    },
    contentModsDir: {
      path: contentModsDir,
      ...directoryState(contentModsDir, exists(contentModsDir)),
    },
    nativeModsDir: {
      path: nativeModsDir,
      ...directoryState(nativeModsDir, exists(nativeModsDir)),
    },
    enabledModsFile: {
      path: enabledFile,
      exists: exists(enabledFile),
    },
    sdkBase: {
      configured: Boolean(env.HORIZON_SDK_BASE),
      path: env.HORIZON_SDK_BASE || null,
    },
  };

  const missingBuild = [];
  if (!byName.cargo?.found) missingBuild.push('cargo');
  if (!byName.rustc?.found) missingBuild.push('rustc');
  if (!cargoHorizonMod.available) missingBuild.push('cargo-horizon-mod');
  const missingLaunch = [];
  if (!byName['horizon-launcher']?.found) missingLaunch.push('horizon-launcher');
  const hasInstalledVersion = horizonLauncher.queried
    ? (horizonLauncher.installedVersions?.length ?? 0) > 0
    : (horizonHomeExists || gameDirExists);
  if (!hasInstalledVersion) {
    missingLaunch.push(horizonLauncher.queried ? 'Horizon installed version' : 'Horizon game directory');
  }
  const missingInspect = [];
  if (!byName.unzip?.found) missingInspect.push('unzip');

  const readiness = {
    inspect: { ready: missingInspect.length === 0, missing: missingInspect },
    build: { ready: missingBuild.length === 0, missing: missingBuild },
    launch: { ready: missingLaunch.length === 0, missing: missingLaunch },
  };

  return {
    schemaVersion: ENV_PROBE_SCHEMA_VERSION,
    kind: 'horizon-port-env-probe',
    platform: {
      os: process.platform,
      arch: process.arch,
      node: process.version,
    },
    tools,
    cargoHorizonMod,
    horizon: {
      launcher: horizonLauncher,
      rust: horizonRust,
    },
    paths,
    readiness,
    summary: {
      inspectReady: readiness.inspect.ready,
      buildReady: readiness.build.ready,
      launchReady: readiness.launch.ready,
      installedContentMods: paths.contentModsDir.entryCount,
      installedNativeMods: paths.nativeModsDir.entryCount,
    },
  };
}

export function probeHorizonEnvToText(probe) {
  const lines = [
    'Horizon environment probe',
    `Platform: ${probe.platform.os} ${probe.platform.arch}, Node ${probe.platform.node}`,
    '',
    'Tools:',
  ];
  for (const tool of probe.tools) {
    const location = tool.found ? tool.path : 'not found';
    const version = tool.version ? `; version=${tool.version}` : '';
    lines.push(`- ${tool.name}: ${tool.found ? 'found' : 'missing'} (${location}${version})`);
  }
  lines.push(
    `- cargo horizon-mod: ${probe.cargoHorizonMod.available ? 'available' : 'unavailable'} (${probe.cargoHorizonMod.detail ?? 'unknown'})`,
    '',
    'Horizon launcher:',
  );
  if (probe.horizon?.launcher?.queried) {
    if (probe.horizon.launcher.installedVersions) {
      lines.push(`- installed versions: ${probe.horizon.launcher.installedVersions.join(', ') || '(none)'}`);
      lines.push(`- selected version: ${probe.horizon.launcher.selectedVersion ?? 'none'}`);
    } else {
      lines.push(`- installed versions: unavailable (${probe.horizon.launcher.error ?? 'query failed'})`);
    }
    const instances = probe.horizon.launcher.instances;
    if (instances?.queried) {
      if (instances.error) {
        lines.push(`- instances: unavailable (${instances.error})`);
      } else {
        const selected = instances.selected ? `; selected=${instances.selected}` : '';
        const labels = instances.labels.length ? ` [${instances.labels.join(', ')}]` : '';
        lines.push(`- instances: ${instances.count}${selected}${labels}`);
      }
    }
    const mods = probe.horizon.launcher.mods;
    if (mods?.queried) {
      if (mods.error) {
        lines.push(`- mods: unavailable (${mods.error})`);
      } else {
        const sources = mods.sources.map((entry) => `${entry.source}:${entry.count}`).join(', ');
        lines.push(`- mods: total=${mods.count} enabled=${mods.enabled} disabled=${mods.disabled} unknown=${mods.unknownEnabled}${sources ? ` sources=${sources}` : ''}`);
      }
    }
  } else {
    lines.push('- installed versions: not queried (use without --no-versions when horizon-launcher is present)');
  }
  if (probe.horizon?.rust?.queried) {
    if (probe.horizon.rust.available) {
      lines.push(`- portable Rust: pinned=${probe.horizon.rust.pinned ?? 'unknown'}; version=${probe.horizon.rust.version ?? 'unknown'}; host=${probe.horizon.rust.host ?? 'unknown'}`);
    } else {
      lines.push(`- portable Rust: unavailable (${probe.horizon.rust.error ?? 'not installed'})`);
    }
  } else {
    lines.push('- portable Rust: not queried');
  }
  lines.push(
    '',
    'Paths:',
    `- horizonHome [${probe.paths.horizonHome.source}]: ${probe.paths.horizonHome.path} (${probe.paths.horizonHome.exists ? 'exists' : 'missing'}, entries=${probe.paths.horizonHome.entryCount})`,
    `- gameDir [${probe.paths.gameDir.source}]: ${probe.paths.gameDir.path} (${probe.paths.gameDir.exists ? 'exists' : 'missing'}, options.txt=${probe.paths.gameDir.hasOptionsTxt ? 'yes' : 'no'})`,
    `- contentModsDir: ${probe.paths.contentModsDir.path} (${probe.paths.contentModsDir.exists ? 'exists' : 'missing'}, entries=${probe.paths.contentModsDir.entryCount})`,
    `- nativeModsDir: ${probe.paths.nativeModsDir.path} (${probe.paths.nativeModsDir.exists ? 'exists' : 'missing'}, entries=${probe.paths.nativeModsDir.entryCount})`,
    `- enabledModsFile: ${probe.paths.enabledModsFile.path} (${probe.paths.enabledModsFile.exists ? 'exists' : 'missing'})`,
    `- sdkBase: ${probe.paths.sdkBase.configured ? probe.paths.sdkBase.path : 'not configured'}`,
    '',
    'Readiness:',
    `- inspect: ${probe.readiness.inspect.ready ? 'ready' : `missing ${probe.readiness.inspect.missing.join(', ')}`}`,
    `- build: ${probe.readiness.build.ready ? 'ready' : `missing ${probe.readiness.build.missing.join(', ')}`}`,
    `- launch: ${probe.readiness.launch.ready ? 'ready' : `missing ${probe.readiness.launch.missing.join(', ')}`}`,
    '',
  );
  return lines.join('\n');
}

// Build verification wraps `cargo horizon-mod build` and `check`. A missing
// subcommand is a blocked result, never a pass. Captured output is normalized
// (machine roots become labels, timestamps and durations are masked) and
// bounded so the same command on the same input produces the same evidence.
export const BUILD_EVIDENCE_SCHEMA_VERSION = 1;
export const BUILD_EVIDENCE_KIND = 'horizon-port-build-evidence';
export const BUILD_ACTIONS = Object.freeze(['build', 'check']);
export const BUILD_STATUSES = Object.freeze(['passed', 'failed', 'blocked', 'timeout']);
export const BUILD_OUTPUT_LIMITS = Object.freeze({ maxLines: 200, maxBytes: 64 * 1024, probeTimeout: 10000 });

function stripAnsiEscapes(text) {
  // CSI sequences cover colour, cursor moves and cargo's progress redraws.
  return String(text).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function normalizeBuildText(raw, { roots = [], maxLines = BUILD_OUTPUT_LIMITS.maxLines, maxBytes = BUILD_OUTPUT_LIMITS.maxBytes } = {}) {
  let text = stripAnsiEscapes(raw ?? '').replace(/\r\n?/g, '\n');
  const orderedRoots = roots
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].length > 1 && entry[1])
    .map(([root, label]) => [path.normalize(root), label])
    .sort((a, b) => b[0].length - a[0].length || comparePaths(a[0], b[0]));
  for (const [root, label] of orderedRoots) {
    text = text.split(root).join(label);
    const posixRoot = root.split(path.sep).join('/');
    if (posixRoot !== root) text = text.split(posixRoot).join(label);
  }
  text = text
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<timestamp>')
    .replace(/(\bin\s+)\d+(?:\.\d+)?s\b/g, '$1<duration>')
    .replace(/(\btimed out after\s+)\d+(?:\s*ms|\s*s)?/g, '$1<timeout>');
  const allLines = text.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  while (allLines.length && allLines[0] === '') allLines.shift();
  while (allLines.length && allLines[allLines.length - 1] === '') allLines.pop();
  let bounded = allLines;
  let omitted = 0;
  if (allLines.length > maxLines) {
    const head = Math.max(1, Math.floor(maxLines * 0.6));
    const tail = Math.max(0, maxLines - head - 1);
    omitted = allLines.length - head - tail;
    bounded = [
      ...allLines.slice(0, head),
      `... ${omitted} line(s) omitted ...`,
      ...allLines.slice(allLines.length - tail),
    ];
  }
  let textOut = bounded.join('\n');
  let truncated = omitted > 0;
  if (Buffer.byteLength(textOut) > maxBytes) {
    textOut = `${Buffer.from(textOut).subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, '')}\n... output truncated at ${maxBytes} bytes ...`;
    truncated = true;
  }
  return { text: textOut, lines: allLines.length, omitted, truncated };
}

function addRootWithRealpath(roots, target, label) {
  if (!target) return;
  roots.push([target, label]);
  try {
    const real = fs.realpathSync(target);
    if (real && real !== target) roots.push([real, label]);
  } catch {
    // Missing or inaccessible paths keep their literal form only.
  }
}

function buildEvidenceRoots({ cwd, env, cargoPath }) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const roots = [];
  addRootWithRealpath(roots, cwd, '<workspace>');
  addRootWithRealpath(roots, home, '<home>');
  addRootWithRealpath(roots, os.tmpdir(), '<tmp>');
  if (cargoPath) addRootWithRealpath(roots, path.dirname(cargoPath), '<bin>');
  if (env.HORIZON_SDK_BASE) addRootWithRealpath(roots, env.HORIZON_SDK_BASE, '<sdk>');
  return roots;
}

function buildDisplayPath(target, cwd) {
  const abs = path.resolve(cwd, String(target));
  const rel = path.relative(cwd, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return toPosix(rel);
  return path.basename(abs);
}

function buildEvidenceDigest(evidence) {
  const canonical = [
    evidence.action,
    evidence.status,
    evidence.blockedReason ?? '',
    evidence.exitCode === null ? '' : String(evidence.exitCode),
    evidence.output.text,
  ].join('\n');
  return `sha256:${crypto.createHash('sha256').update(canonical).digest('hex')}`;
}

export function runHorizonModCommand(options = {}) {
  const action = options.action ?? 'build';
  if (!BUILD_ACTIONS.includes(action)) {
    throw new Error(`unsupported build action: ${action} (expected ${BUILD_ACTIONS.join(' or ')})`);
  }
  const env = options.env ?? process.env;
  const cwd = options.cwd ? path.resolve(String(options.cwd)) : process.cwd();
  const timeout = options.timeout ?? 120000;
  const probeTimeout = options.probeTimeout ?? Math.min(timeout, BUILD_OUTPUT_LIMITS.probeTimeout);
  const cargoPath = options.cargoPath ? path.resolve(String(options.cargoPath)) : executableOnPath('cargo', env);
  const modPath = options.modPath ? path.resolve(cwd, String(options.modPath)) : null;
  if (action === 'check' && !modPath) throw new Error('check requires a .hmod path');

  const command = ['cargo', 'horizon-mod', action];
  if (action === 'build' && options.wasm) command.push('--wasm');
  if (action === 'check') {
    command.push(buildDisplayPath(modPath, cwd));
    if (options.kind) command.push('--kind', String(options.kind));
    if (options.json !== false) command.push('--json');
  }
  const evidence = {
    schemaVersion: BUILD_EVIDENCE_SCHEMA_VERSION,
    kind: BUILD_EVIDENCE_KIND,
    action,
    status: 'blocked',
    blockedReason: null,
    alternative: null,
    command: command.join(' '),
    exitCode: null,
    timedOut: false,
    output: { lines: 0, omitted: 0, truncated: false, text: '' },
    digest: null,
  };

  if (!cargoPath) {
    evidence.blockedReason = 'cargo not found on PATH';
  } else {
    const probe = probeVersion(cargoPath, ['horizon-mod', '--help'], env, probeTimeout);
    if (probe.status !== 0) {
      evidence.blockedReason = probe.status === null
        ? `cargo horizon-mod probe timed out or failed after ${probeTimeout} ms`
        : `cargo horizon-mod unavailable (exit status ${probe.status})`;
    } else {
      const args = ['horizon-mod', action];
      if (action === 'build' && options.wasm) args.push('--wasm');
      if (action === 'check') {
        args.push(modPath);
        if (options.kind) args.push('--kind', String(options.kind));
        if (options.json !== false) args.push('--json');
      }
      const startedAt = Date.now();
      const res = spawnSync(cargoPath, args, {
        cwd,
        encoding: 'utf8',
        timeout,
        env,
        maxBuffer: 8 * 1024 * 1024,
      });
      const elapsedMs = Date.now() - startedAt;
      const combined = [res.stdout ?? '', res.stderr ?? ''].filter((part) => part.trim()).join('\n');
      evidence.output = normalizeBuildText(combined, {
        roots: buildEvidenceRoots({ cwd, env, cargoPath }),
        maxLines: options.maxLines,
        maxBytes: options.maxBytes,
      });
      evidence.exitCode = typeof res.status === 'number' ? res.status : null;
      if (res.error?.code === 'ETIMEDOUT' || (evidence.exitCode === null && res.signal && elapsedMs >= timeout)) {
        evidence.status = 'timeout';
        evidence.timedOut = true;
      } else if (res.error) {
        evidence.status = 'failed';
        evidence.blockedReason = `cargo horizon-mod ${action} could not start (${res.error.code ?? 'spawn error'})`;
      } else {
        evidence.status = res.status === 0 ? 'passed' : 'failed';
      }
    }
  }

  if (evidence.status === 'blocked') {
    const launcherPath = executableOnPath('horizon-launcher', env);
    if (launcherPath) {
      evidence.alternative = 'horizon-launcher is on PATH; its native-build route is described in docs/horizon.md';
    }
  }
  evidence.digest = buildEvidenceDigest(evidence);
  return evidence;
}

export function buildEvidenceToText(evidence) {
  const lines = [
    `# Horizon build evidence: ${evidence.action}`,
    `Status: ${evidence.status}`,
    `Command: ${evidence.command}`,
  ];
  if (evidence.blockedReason) lines.push(`Reason: ${evidence.blockedReason}`);
  if (evidence.alternative) lines.push(`Alternative: ${evidence.alternative}`);
  lines.push(`Exit code: ${evidence.exitCode === null ? '-' : evidence.exitCode}`);
  lines.push(`Digest: ${evidence.digest}`);
  lines.push(`Output: ${evidence.output.lines} line(s)${evidence.output.omitted ? `, ${evidence.output.omitted} omitted` : ''}${evidence.output.truncated ? ', truncated' : ''}`);
  if (evidence.output.text) lines.push('', evidence.output.text);
  return `${lines.join('\n')}\n`;
}

// `.hmod` package layout checks. A package is a zip with `/`-separated paths,
// no symlinks and no `..` segments, a root horizon-mod.toml, content under
// assets/<id>/ and data/<id>/ and either native sources or a wasm binary
// [HORIZON-MANIFEST][HORIZON-CONTENT]. Validation is read-only. Install
// locations are returned relative to the game folder so reports stay
// reproducible [HORIZON-INSTALL][HORIZON-LAUNCHER].
export const HMOD_LAYOUT_SCHEMA_VERSION = 1;
export const HMOD_LAYOUT_KIND = 'horizon-port-hmod-layout';
export const HMOD_ID_PATTERN = /^[a-z0-9_]{1,64}$/;
export const HMOD_ICON_LIMITS = Object.freeze({ maxSide: 512, maxBytes: 256 * 1024 });
export const HMOD_LAYOUT_LIMITS = Object.freeze({ maxEntries: 20000 });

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

  const nativeTable = toml?.tables?.native ?? null;
  const wasmTable = toml?.tables?.wasm ?? null;
  const hasCargo = files.some((file) => file.rel === 'Cargo.toml');
  const srcPath = path.join(root, 'src');
  const hasSrc = exists(srcPath) && fs.statSync(srcPath).isDirectory();
  const hasWasm = files.some((file) => file.rel === 'mod.wasm');
  const native = Boolean(nativeTable) || hasCargo;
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

// Static wasm inventory for conversion planning. The binary is read as data:
// no module is instantiated or executed. Only the header, section table,
// imports, exports and memory limits are decoded, which is what decides
// native feasibility.
export const WASM_SECTION_NAMES = Object.freeze({
  0: 'custom',
  1: 'type',
  2: 'import',
  3: 'function',
  4: 'table',
  5: 'memory',
  6: 'global',
  7: 'export',
  8: 'start',
  9: 'element',
  10: 'code',
  11: 'data',
  12: 'dataCount',
  13: 'tag',
});

const WASM_EXTERNAL_KINDS = Object.freeze(['function', 'table', 'memory', 'global', 'tag']);
const WASM_VALUE_TYPES = Object.freeze({
  0x7f: 'i32',
  0x7e: 'i64',
  0x7d: 'f32',
  0x7c: 'f64',
  0x7b: 'v128',
  0x70: 'funcref',
  0x6f: 'externref',
});

export function readWasmSections(input) {
  const buffer = Buffer.isBuffer(input)
    ? input
    : typeof input === 'string'
      ? fs.readFileSync(input)
      : Buffer.from(input);
  if (buffer.length < 8) throw new Error('Not a wasm module: shorter than the 8 byte header');
  if (buffer.readUInt32BE(0) !== 0x0061736d || buffer.readUInt32LE(4) !== 1) {
    throw new Error('Not a wasm module: bad magic or unsupported version');
  }
  let offset = 8;
  const fail = (message) => {
    throw new Error(`Malformed wasm module: ${message}`);
  };
  const uleb = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (offset >= buffer.length) fail('truncated LEB128 value');
      const byte = buffer[offset++];
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if (!(byte & 0x80)) return result;
      if (shift > 35) fail('LEB128 value is too long');
    }
  };
  const name = () => {
    const length = uleb();
    if (offset + length > buffer.length) fail('truncated name');
    const value = buffer.toString('utf8', offset, offset + length);
    offset += length;
    return value;
  };
  const limits = () => {
    const flags = uleb();
    const min = uleb();
    const max = flags & 1 ? uleb() : null;
    return { min, max, shared: Boolean(flags & 2), memory64: Boolean(flags & 4) };
  };
  const sections = [];
  const imports = [];
  const exports = [];
  const memories = [];
  while (offset < buffer.length) {
    const id = buffer[offset++];
    const size = uleb();
    const end = offset + size;
    if (end > buffer.length) fail(`section ${id} is truncated`);
    const section = { id, name: WASM_SECTION_NAMES[id] ?? `unknown-${id}`, size };
    if (id === 0) {
      section.customName = name();
    } else if (id === 2) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) {
        const module = name();
        const field = name();
        const kindByte = buffer[offset++];
        const kind = WASM_EXTERNAL_KINDS[kindByte] ?? `unknown-${kindByte}`;
        const entry = { module, field, kind };
        if (kindByte === 0) {
          entry.typeIndex = uleb();
        } else if (kindByte === 1) {
          entry.elementType = WASM_VALUE_TYPES[buffer[offset++]] ?? 'unknown';
          entry.limits = limits();
        } else if (kindByte === 2) {
          entry.limits = limits();
          memories.push({ source: 'import', module, field, ...entry.limits });
        } else if (kindByte === 3) {
          entry.valueType = WASM_VALUE_TYPES[buffer[offset++]] ?? 'unknown';
          entry.mutable = Boolean(buffer[offset++]);
        } else if (kindByte === 4) {
          entry.attribute = buffer[offset++];
          entry.typeIndex = uleb();
        } else {
          fail(`unknown import kind ${kindByte}`);
        }
        imports.push(entry);
      }
    } else if (id === 5) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) memories.push({ source: 'defined', index: i, ...limits() });
    } else if (id === 7) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) {
        const field = name();
        const kindByte = buffer[offset++];
        exports.push({ field, kind: WASM_EXTERNAL_KINDS[kindByte] ?? `unknown-${kindByte}`, index: uleb() });
      }
    } else if (id === 8) {
      section.startFunction = uleb();
    }
    sections.push(section);
    offset = end;
  }
  return {
    schemaVersion: 1,
    kind: 'horizon-port-wasm-inventory',
    byteLength: buffer.length,
    sections,
    imports,
    exports,
    memories,
    summary: {
      sections: sections.length,
      imports: imports.length,
      exports: exports.length,
      memories: memories.length,
      hasStart: sections.some((section) => section.name === 'start'),
      customSections: sections.filter((section) => section.id === 0).map((section) => section.customName).sort(comparePaths),
      importModules: [...new Set(imports.map((entry) => entry.module))].sort(comparePaths),
    },
  };
}
