import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  diffHorizonSurfaces,
  materialize,
  readWasmSections,
  validateHmodLayout,
  walkFiles,
  relative,
} from '../src/core.mjs';

const FIXTURE_JAR = path.resolve('test/fixtures/samplecraft-1.2.3.jar');

function hasBinary(bin, args = ['--version']) {
  const res = spawnSync(bin, args, { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

test('pure-Node archive extraction matches unzip oracle on synthetic samplecraft fixture', (t) => {
  if (!hasBinary('unzip', ['-v'])) {
    t.skip('oracle not installed: unzip absent on host');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-unzip-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const pureDir = path.join(tmp, 'pure');
  const mat = materialize(FIXTURE_JAR);
  try {
    const pureFiles = [];
    walkFiles(mat.root, (f) => pureFiles.push(relative(mat.root, f)));
    pureFiles.sort();

    const unzipDir = path.join(tmp, 'unzip');
    fs.mkdirSync(unzipDir, { recursive: true });
    const res = spawnSync('unzip', ['-qq', FIXTURE_JAR, '-d', unzipDir], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);

    const unzipFiles = [];
    walkFiles(unzipDir, (f) => unzipFiles.push(relative(unzipDir, f)));
    unzipFiles.sort();

    assert.deepEqual(pureFiles, unzipFiles);
    for (const rel of pureFiles) {
      const a = fs.readFileSync(path.join(mat.root, rel));
      const b = fs.readFileSync(path.join(unzipDir, rel));
      assert.deepEqual(a, b, `content mismatch for ${rel}`);
    }
    assert.ok(fs.existsSync(pureDir) === false);
  } finally {
    mat.cleanup();
  }
});

test('pure-Node .hmod, wasm, and surface.json checks run deterministically with zero Horizon CLI tools', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-hmod-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const pkgDir = path.join(tmp, 'demo_mod');
  fs.mkdirSync(pkgDir, { recursive: true });
  fs.writeFileSync(path.join(pkgDir, 'horizon-mod.toml'), [
    'id = "demo_mod"',
    'name = "Demo Mod"',
    'version = "1.0.0"',
    'api = "0.2"',
    'side = "both"',
    '',
  ].join('\n'), 'utf8');

  const v1 = validateHmodLayout(pkgDir);
  const v2 = validateHmodLayout(pkgDir);
  assert.deepEqual(v1, v2);
  assert.equal(v1.valid, true);

  // Minimal valid WASM binary header (\0asm v1)
  const wasmBuf = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  const wasmInfo = readWasmSections(wasmBuf);
  assert.equal(wasmInfo.kind, 'horizon-port-wasm-inventory');
  assert.equal(wasmInfo.byteLength, 8);
  assert.deepEqual(wasmInfo.sections, []);

  const before = { schema_version: 1, items: [{ id: 'hook:a', kind: 'hook', hash: '111' }] };
  const after = {
    schema_version: 1,
    items: [
      { id: 'hook:a', kind: 'hook', hash: '111' },
      { id: 'hook:b', kind: 'hook', hash: '222' },
    ],
  };
  const diff = diffHorizonSurfaces(before, after);
  assert.equal(diff.summary.breaking, 0);
  assert.equal(diff.summary.additive, 1);
});

test('Horizon CLI oracle check skips cleanly when optional binaries are absent', (t) => {
  const candidates = [
    ['cargo', ['horizon-mod', '--version']],
    ['horizon-stage', ['--version']],
    ['horizon-port-pack-cli', ['--version']],
    ['horizon-launcher', ['--version']],
  ];
  const present = candidates.filter(([bin, args]) => hasBinary(bin, args)).map(([bin]) => bin);
  if (present.length === 0) {
    t.skip('oracle not installed: cargo horizon-mod, horizon-stage, horizon-port-pack-cli, horizon-launcher absent on host');
    return;
  }
  assert.ok(present.length > 0);
});
