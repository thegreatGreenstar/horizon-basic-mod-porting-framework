// Archive reading and extraction. Zip entries are checked against limits before anything is written.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { formatBytes, relative } from './shared.mjs';

export const ARCHIVE_EXT = new Set(['.jar', '.zip', '.litemod', '.hmod', '.hpack', '.hshader']);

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
const ZIP_LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_EXTRA_ID = 0x0001;
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_FLAG_ENCRYPTED = 0x0001;
const ZIP_FLAG_STRONG_ENCRYPTION = 0x0040;
const ZIP_UNKNOWN_SIZE = 0xffffffff;
const ZIP_UNKNOWN_COUNT = 0xffff;
const ZIP_UNIX_HOSTS = new Set([3, 19]); // Unix and OS X
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

// CRC-32 (IEEE 802.3), the checksum ZIP entries carry (APPNOTE section 4.4.7
// [ZIP-APPNOTE]). The table is built once here rather than using zlib.crc32,
// which older supported Node.js releases do not provide.
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readFully(fd, buffer, position) {
  let read = 0;
  while (read < buffer.length) {
    const n = fs.readSync(fd, buffer, read, buffer.length - read, position + read);
    if (n === 0) break;
    read += n;
  }
  return read;
}

function zip64Error(file) {
  return new Error(`Archive uses ZIP64 or exceeds the supported size limits: ${file}`);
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
    const diskNumber = tail.readUInt16LE(eocd + 4);
    const directoryDisk = tail.readUInt16LE(eocd + 6);
    const diskEntryCount = tail.readUInt16LE(eocd + 8);
    const entryCount = tail.readUInt16LE(eocd + 10);
    const directorySize = tail.readUInt32LE(eocd + 12);
    const directoryOffset = tail.readUInt32LE(eocd + 16);
    // A single-disk archive has disk 0 for both the entries and the central
    // directory, and the same entry count on the disk and in the archive.
    if (diskNumber !== 0 || directoryDisk !== 0 || diskEntryCount !== entryCount) {
      throw new Error(`Multi-disk zip archives are not supported: ${file}`);
    }
    if (entryCount === ZIP_UNKNOWN_COUNT || directorySize === ZIP_UNKNOWN_SIZE || directoryOffset === ZIP_UNKNOWN_SIZE) {
      throw zip64Error(file);
    }
    if (directoryOffset + directorySize > size) {
      throw new Error(`Corrupt zip central directory: ${file}`);
    }
    const directory = Buffer.alloc(directorySize);
    if (readFully(fd, directory, directoryOffset) !== directorySize) {
      throw new Error(`Truncated zip central directory: ${file}`);
    }
    const entries = [];
    const seenNames = new Set();
    let offset = 0;
    for (let i = 0; i < entryCount; i += 1) {
      if (offset + 46 > directory.length || directory.readUInt32LE(offset) !== ZIP_CENTRAL_SIGNATURE) {
        throw new Error(`Corrupt zip central directory: ${file}`);
      }
      const madeBy = directory.readUInt16LE(offset + 4);
      const flags = directory.readUInt16LE(offset + 8);
      const method = directory.readUInt16LE(offset + 10);
      const crc = directory.readUInt32LE(offset + 16);
      const compressedSize = directory.readUInt32LE(offset + 20);
      const uncompressedSize = directory.readUInt32LE(offset + 24);
      const nameLength = directory.readUInt16LE(offset + 28);
      const extraLength = directory.readUInt16LE(offset + 30);
      const commentLength = directory.readUInt16LE(offset + 32);
      const diskStart = directory.readUInt16LE(offset + 34);
      const externalAttrs = directory.readUInt32LE(offset + 38);
      const localOffset = directory.readUInt32LE(offset + 42);
      const nameStart = offset + 46;
      const nameEnd = nameStart + nameLength;
      if (nameEnd + extraLength + commentLength > directory.length) {
        throw new Error(`Corrupt zip central directory: ${file}`);
      }
      const nameBytes = directory.subarray(nameStart, nameEnd);
      const name = nameBytes.toString('utf8');
      if (seenNames.has(name)) {
        throw new Error(`Archive contains a duplicate entry name: ${JSON.stringify(name)} in ${file}`);
      }
      seenNames.add(name);
      // General purpose bit 0 marks traditional encryption and bit 6 marks
      // strong encryption (APPNOTE section 4.4.4 [ZIP-APPNOTE]).
      if (flags & (ZIP_FLAG_ENCRYPTED | ZIP_FLAG_STRONG_ENCRYPTION)) {
        throw new Error(`Encrypted archive entries are not supported: ${JSON.stringify(name)} in ${file}`);
      }
      if (method !== ZIP_METHOD_STORED && method !== ZIP_METHOD_DEFLATE) {
        throw new Error(`Unsupported zip compression method ${method} for ${JSON.stringify(name)} in ${file}`);
      }
      if (diskStart === ZIP_UNKNOWN_COUNT || localOffset === ZIP_UNKNOWN_SIZE
        || compressedSize === ZIP_UNKNOWN_SIZE || uncompressedSize === ZIP_UNKNOWN_SIZE) {
        throw zip64Error(file);
      }
      let extra = nameEnd;
      const extraEnd = extra + extraLength;
      while (extra + 4 <= extraEnd) {
        const id = directory.readUInt16LE(extra);
        const fieldSize = directory.readUInt16LE(extra + 2);
        if (id === ZIP64_EXTRA_ID) throw zip64Error(file);
        extra += 4 + fieldSize;
      }
      // The local header repeats the name and adds its own extra field before
      // the entry data. Its size and CRC fields may be zero when general
      // purpose bit 3 is set, because a data descriptor follows the data in
      // that case (APPNOTE sections 4.3.9 and 4.4.4 [ZIP-APPNOTE]), so the
      // sizes used below always come from the central directory.
      if (localOffset + 30 > size) {
        throw new Error(`Corrupt zip local header for ${JSON.stringify(name)}: ${file}`);
      }
      const localHeader = Buffer.alloc(30);
      if (readFully(fd, localHeader, localOffset) !== 30 || localHeader.readUInt32LE(0) !== ZIP_LOCAL_SIGNATURE) {
        throw new Error(`Corrupt zip local header for ${JSON.stringify(name)}: ${file}`);
      }
      const localNameLength = localHeader.readUInt16LE(26);
      const localExtraLength = localHeader.readUInt16LE(28);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      if (dataStart + compressedSize > size) {
        throw new Error(`Truncated zip entry data for ${JSON.stringify(name)}: ${file}`);
      }
      const localName = Buffer.alloc(localNameLength);
      if (readFully(fd, localName, localOffset + 30) !== localNameLength || !localName.equals(nameBytes)) {
        throw new Error(`Zip local header name does not match the central directory for ${JSON.stringify(name)}: ${file}`);
      }
      const hostSystem = madeBy >>> 8;
      const unixMode = ZIP_UNIX_HOSTS.has(hostSystem) ? (externalAttrs >>> 16) : 0;
      entries.push({ name, method, crc32: crc, compressedSize, uncompressedSize, dataStart, unixMode });
      offset = nameEnd + extraLength + commentLength;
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
  const entries = readArchiveEntries(abs);
  validateArchiveEntries(entries, abs, limits);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-'));
  const root = path.resolve(tmp);
  let fd;
  try {
    fd = fs.openSync(abs, 'r');
    let remaining = limits.maxTotalBytes;
    for (const entry of entries) {
      // The cap keeps an entry that lies about its size from inflating past
      // the archive limits. validateArchiveEntries already proved that the
      // declared size fits both the per-entry limit and the remaining total.
      // maxOutputLength must be at least 1, and a zero-byte entry at the exact
      // total limit still has to inflate, so the cap never drops below 1.
      const cap = Math.max(1, Math.min(limits.maxEntryBytes, remaining));
      const compressed = Buffer.alloc(entry.compressedSize);
      if (readFully(fd, compressed, entry.dataStart) !== entry.compressedSize) {
        throw new Error(`Truncated zip entry data for ${JSON.stringify(entry.name)}: ${abs}`);
      }
      const target = path.resolve(tmp, entry.name);
      if (target !== root && !target.startsWith(root + path.sep)) {
        throw new Error(`Archive entry escapes the extraction directory: ${JSON.stringify(entry.name)} in ${abs}`);
      }
      if (entry.name.endsWith('/')) {
        fs.mkdirSync(target, { recursive: true });
        remaining -= entry.uncompressedSize;
        continue;
      }
      let output = compressed;
      if (entry.method === ZIP_METHOD_DEFLATE) {
        try {
          output = zlib.inflateRawSync(compressed, { maxOutputLength: cap });
        } catch (error) {
          throw new Error(`Failed to inflate ${JSON.stringify(entry.name)} in ${abs}: ${error.message}`);
        }
      }
      if (output.length !== entry.uncompressedSize) {
        throw new Error(`Archive entry ${JSON.stringify(entry.name)} has ${output.length} bytes but the central directory declares ${entry.uncompressedSize}: ${abs}`);
      }
      if (crc32(output) !== entry.crc32) {
        throw new Error(`Archive entry ${JSON.stringify(entry.name)} failed its CRC-32 check: ${abs}`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, output);
      remaining -= entry.uncompressedSize;
    }
    validateExtractedTree(tmp, abs);
  } catch (error) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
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
