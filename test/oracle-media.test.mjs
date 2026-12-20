import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  encodePngRgba,
  readOggVorbisInfo,
  readPngDimensions,
  readPngInfo,
} from '../src/core.mjs';

function buildOggPage({ body, granule, serial, headerType = 0x00, seq = 0 }) {
  const segCount = Math.ceil(body.length / 255) || 1;
  const segs = Buffer.alloc(segCount);
  let rem = body.length;
  for (let i = 0; i < segCount; i += 1) {
    const chunk = Math.min(255, rem);
    segs[i] = chunk;
    rem -= chunk;
  }
  const header = Buffer.alloc(27);
  header.write('OggS', 0, 'ascii');
  header[4] = 0;
  header[5] = headerType;
  header.writeBigInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(serial, 14);
  header.writeUInt32LE(seq, 18);
  header.writeUInt32LE(0, 22);
  header[26] = segCount;
  return Buffer.concat([header, segs, body]);
}

function buildSyntheticOgg({ sampleRate = 48000, channels = 2, durationSamples = 24000, serial = 42 } = {}) {
  const idHeader = Buffer.alloc(30);
  idHeader[0] = 0x01;
  idHeader.write('vorbis', 1, 'ascii');
  idHeader.writeUInt32LE(0, 7);
  idHeader[11] = channels;
  idHeader.writeUInt32LE(sampleRate, 12);

  const page1 = buildOggPage({ body: idHeader, granule: 0, serial, headerType: 0x02, seq: 0 });
  const page2 = buildOggPage({ body: Buffer.from([0x00]), granule: durationSamples, serial, headerType: 0x04, seq: 1 });
  return Buffer.concat([page1, page2]);
}

function hasTool(cmd, args = ['-version']) {
  const res = spawnSync(cmd, args, { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

test('readPngInfo and readPngDimensions decode synthetic PNG IHDR metadata deterministically', () => {
  const rgba = Buffer.alloc(4 * 3 * 4, 0xff);
  const png = encodePngRgba(4, 3, rgba);

  const d1 = readPngDimensions(png);
  assert.deepEqual(d1, { ok: true, error: null, width: 4, height: 3 });

  const info = readPngInfo(png);
  assert.equal(info.ok, true);
  assert.equal(info.width, 4);
  assert.equal(info.height, 3);
  assert.equal(info.bitDepth, 8);
  assert.equal(info.colorType, 6);
  assert.equal(info.colorTypeName, 'rgba');
  assert.equal(info.interlace, 0);
  assert.equal(info.source, 'pure-js');

  assert.equal(readPngInfo(Buffer.from('not-a-png-buffer-at-all-12345678')).ok, false);
  assert.equal(readPngInfo(Buffer.alloc(10)).ok, false);
});

test('readOggVorbisInfo decodes sample rate, channels, and duration deterministically and fails closed on invalid input', () => {
  const ogg = buildSyntheticOgg({ sampleRate: 48000, channels: 2, durationSamples: 24000 });
  const info = readOggVorbisInfo(ogg);
  assert.equal(info.ok, true);
  assert.equal(info.channels, 2);
  assert.equal(info.sampleRate, 48000);
  assert.equal(info.durationSeconds, 0.5);
  assert.equal(info.source, 'pure-js');

  const chained = Buffer.concat([ogg, buildSyntheticOgg({ serial: 99 })]);
  const chainedInfo = readOggVorbisInfo(chained);
  assert.equal(chainedInfo.ok, true);
  assert.equal(chainedInfo.durationSeconds, 'unknown');

  assert.equal(readOggVorbisInfo(Buffer.from('not-an-ogg-capture-pattern-at-all')).ok, false);
});

test('ffprobe oracle agrees with pure-Node readPngInfo on generated PNG', (t) => {
  if (!hasTool('ffprobe')) {
    t.skip('oracle not installed: ffprobe absent on host');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-png-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const pngPath = path.join(tmp, 'sample.png');
  const png = encodePngRgba(8, 4, Buffer.alloc(8 * 4 * 4, 0xaa));
  fs.writeFileSync(pngPath, png);

  const pure = readPngInfo(png);
  const probe = spawnSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=width,height',
    '-of', 'json',
    pngPath,
  ], { encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  const parsed = JSON.parse(probe.stdout);
  assert.equal(parsed.streams[0].width, pure.width);
  assert.equal(parsed.streams[0].height, pure.height);
});

test('ffprobe oracle agrees with pure-Node readOggVorbisInfo on generated Ogg Vorbis', (t) => {
  if (!hasTool('ffprobe') || !hasTool('ffmpeg')) {
    t.skip('oracle not installed: ffprobe/ffmpeg absent on host');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-ogg-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const oggPath = path.join(tmp, 'tone.ogg');

  const gen = spawnSync('ffmpeg', [
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.25:sample_rate=44100',
    '-c:a', 'libvorbis',
    oggPath,
  ], { encoding: 'utf8' });
  if (gen.status !== 0) {
    t.skip(`oracle skipped: ffmpeg libvorbis unavailable (${gen.stderr.trim()})`);
    return;
  }

  const pure = readOggVorbisInfo(fs.readFileSync(oggPath));
  const probe = spawnSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=channels,sample_rate,duration',
    '-of', 'json',
    oggPath,
  ], { encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  const stream = JSON.parse(probe.stdout).streams[0];
  assert.equal(pure.ok, true);
  assert.equal(pure.channels, stream.channels);
  assert.equal(pure.sampleRate, Number(stream.sample_rate));
  assert.ok(Math.abs(pure.durationSeconds - Number(stream.duration)) < 0.05);
});
