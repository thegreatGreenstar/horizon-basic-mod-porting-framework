// Archive reading and extraction. Zip entries are checked against limits before anything is written.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { formatBytes, relative } from './shared.mjs';

export const ARCHIVE_EXT = new Set(['.jar', '.zip', '.hmod', '.hpack']);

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

export function resolveArchiveLimits(overrides = {}) {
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

export function extractArchiveToTemp(abs, limits) {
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

