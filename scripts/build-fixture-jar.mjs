#!/usr/bin/env node
// Rebuild the synthetic samplecraft fixture jar deterministically.
//
// The archive is written with fixed entry order, fixed DOS timestamps, fixed
// Unix modes and deflate level 6, using Node.js built-in modules only. Run
// `node scripts/build-fixture-jar.mjs` to rewrite the committed fixture or
// `node scripts/build-fixture-jar.mjs --check` to verify it is current.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURE_JAR = path.join(ROOT, 'test', 'fixtures', 'samplecraft-1.2.3.jar');
export const FIXTURE_SOURCES = path.join(ROOT, 'test', 'fixtures', 'sample-mod', 'src', 'main', 'resources');

// 2020-01-01 00:00:00 in DOS date/time, so archive bytes never depend on when
// the fixture is rebuilt.
const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;
const FILE_MODE = 0o644;
// A synthetic class stub, not real Java bytecode: the magic plus ASCII text.
const SYNTHETIC_CLASS = Buffer.concat([
  Buffer.from('cafebabe', 'hex'),
  Buffer.from('HORIZON_PORT_KIT_TEST_FIXTURE_CLASS'),
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Git can check text resources out with CRLF on Windows. Normalize them so the
// fixture archive is byte-identical on every platform. Binary data (a NUL byte
// or bytes that are not valid UTF-8) is left untouched.
export function normalizeFixtureData(data) {
  if (data.includes(0)) return data;
  const text = data.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(data)) return data;
  return Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
}

function collectEntries(dir, prefix = '') {
  const entries = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) entries.push(...collectEntries(full, rel));
    else entries.push({ name: rel, data: normalizeFixtureData(fs.readFileSync(full)) });
  }
  return entries;
}

export function fixtureEntries() {
  return [
    ...collectEntries(FIXTURE_SOURCES),
    { name: 'dev/example/samplecraft/SampleCraft.class', data: SYNTHETIC_CLASS },
  ];
}

function localHeader(entry, compressed) {
  const name = Buffer.from(entry.name, 'utf8');
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4); // version needed
  header.writeUInt16LE(0, 6); // flags
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt16LE(DOS_TIME, 10);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt32LE(crc32(entry.data), 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(entry.data.length, 22);
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28); // extra length
  return Buffer.concat([header, name, compressed]);
}

function centralHeader(entry, compressed, offset) {
  const name = Buffer.from(entry.name, 'utf8');
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, version 2.0
  header.writeUInt16LE(20, 6); // version needed
  header.writeUInt16LE(0, 8); // flags
  header.writeUInt16LE(8, 10); // deflate
  header.writeUInt16LE(DOS_TIME, 12);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(crc32(entry.data), 16);
  header.writeUInt32LE(compressed.length, 20);
  header.writeUInt32LE(entry.data.length, 24);
  header.writeUInt16LE(name.length, 28);
  header.writeUInt16LE(0, 30); // extra length
  header.writeUInt16LE(0, 32); // comment length
  header.writeUInt16LE(0, 34); // disk start
  header.writeUInt16LE(0, 36); // internal attributes
  header.writeUInt32LE(FILE_MODE << 16, 38); // external attributes
  header.writeUInt32LE(offset, 42);
  return Buffer.concat([header, name]);
}

export function buildFixtureJar(entries = fixtureEntries()) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const compressed = zlib.deflateRawSync(entry.data, { level: 6 });
    const local = localHeader(entry, compressed);
    centrals.push(centralHeader(entry, compressed, offset));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); // disk number
  end.writeUInt16LE(0, 6); // central directory disk
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20); // comment length
  return Buffer.concat([...locals, directory, end]);
}

// Reads a zip written without data descriptors back into its entries. Used to
// compare a fresh build with the committed fixture: deflate output can differ
// between the zlib versions bundled with Node releases, so whole-file bytes are
// only stable within one runtime, while entries are stable everywhere.
export function readZipEntries(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50 && i + 22 + bytes.readUInt16LE(i + 20) === bytes.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip: no end of central directory');
  const count = bytes.readUInt16LE(eocd + 10);
  let offset = bytes.readUInt32LE(eocd + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error(`not a zip: bad central header at ${offset}`);
    const method = bytes.readUInt16LE(offset + 10);
    const time = bytes.readUInt16LE(offset + 12);
    const date = bytes.readUInt16LE(offset + 14);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const externalAttr = bytes.readUInt32LE(offset + 38);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const localExtra = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + localExtra;
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    entries.push({
      name,
      method,
      time,
      date,
      externalAttr,
      data: method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function sameFixtureEntries(actual, expected) {
  if (actual.length !== expected.length) return false;
  return actual.every((entry, index) => {
    const other = expected[index];
    return entry.name === other.name
      && entry.method === other.method
      && entry.time === other.time
      && entry.date === other.date
      && entry.externalAttr === other.externalAttr
      && entry.data.equals(other.data);
  });
}

function main(argv) {
  const check = argv.includes('--check');
  const outIndex = argv.indexOf('--out');
  const out = outIndex >= 0 ? path.resolve(argv[outIndex + 1]) : FIXTURE_JAR;
  const bytes = buildFixtureJar();
  if (check) {
    const current = fs.existsSync(FIXTURE_JAR) ? fs.readFileSync(FIXTURE_JAR) : null;
    const currentEntries = current ? readZipEntries(current) : [];
    if (!sameFixtureEntries(readZipEntries(bytes), currentEntries)) {
      process.stderr.write(`fixture jar is stale: rebuild with node scripts/build-fixture-jar.mjs\n`);
      process.exit(1);
    }
    process.stdout.write(`fixture jar is current: ${path.relative(ROOT, FIXTURE_JAR)} (${currentEntries.length} entries)\n`);
    return;
  }
  fs.writeFileSync(out, bytes);
  process.stdout.write(`wrote ${out} (${bytes.length} bytes)\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
