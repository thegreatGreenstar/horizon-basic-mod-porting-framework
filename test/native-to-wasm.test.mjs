import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  compareParity,
  createParityPlan,
  planDigest,
  planToJson,
  readWasmSections,
  runHorizonModCommand,
  validateHmodLayout,
} from '../src/core.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'cli.mjs');

function makeTempDir(t, prefix = 'hpk-n2w-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(root, rel, content) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return target;
}

function sha512Hex(data) {
  return crypto.createHash('sha512').update(data).digest('hex');
}

// Minimal valid WebAssembly module: magic (\0asm) + version (1).
const MINIMAL_WASM = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const HEX_40_A = 'a'.repeat(40);
const HEX_40_B = 'b'.repeat(40);

test('validateHmodLayout verifies [wasm] fields and mod.wasm SHA-512 digest', (t) => {
  const validDir = makeTempDir(t);
  const digest = sha512Hex(MINIMAL_WASM);
  writeFile(validDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    validDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      'license = "MIT"',
      'api = "0.2"',
      'side = "both"',
      'capabilities = ["registries"]',
      '',
      '[wasm]',
      `sha512 = "${digest}"`,
      'toolchain = "synthetic-wasm-std"',
      `linked = { "horizon-wasm-std" = "${digest}" }`,
      'built_with = "synthetic-test"',
      '',
    ].join('\n'),
  );
  const valid = validateHmodLayout(validDir);
  assert.equal(valid.valid, true);
  assert.equal(valid.errors.length, 0);
  assert.equal(valid.warnings.length, 0);
  assert.deepEqual(valid.markers, { content: false, native: false, wasm: true });
  assert.equal(valid.install.directory, 'horizon-mods');
  assert.equal(valid.install.trustNativeCode, false);

  const emptyLinkedDir = makeTempDir(t);
  writeFile(emptyLinkedDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    emptyLinkedDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      'capabilities = ["registries"]',
      '[wasm]',
      `sha512 = "${digest}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const emptyLinked = validateHmodLayout(emptyLinkedDir);
  assert.equal(emptyLinked.valid, true);
  assert.equal(emptyLinked.errors.length, 0);
  assert.equal(emptyLinked.warnings.length, 0);

  const mismatchDir = makeTempDir(t);
  const wrongDigest = '0'.repeat(128);
  writeFile(mismatchDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    mismatchDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      `sha512 = "${wrongDigest}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const mismatch = validateHmodLayout(mismatchDir);
  assert.equal(mismatch.valid, false);
  assert.deepEqual(
    mismatch.errors.map((e) => e.code),
    ['HMOD_WASM_SHA512_MISMATCH'],
  );

  const missingFieldsDir = makeTempDir(t);
  writeFile(missingFieldsDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    missingFieldsDir,
    'horizon-mod.toml',
    'id = "sample_wasm"\nname = "Sample Wasm"\nversion = "0.1.0"\n[wasm]\n',
  );
  const missingFields = validateHmodLayout(missingFieldsDir);
  assert.equal(missingFields.valid, true);
  assert.deepEqual(
    missingFields.warnings.map((w) => w.code),
    [
      'HMOD_WASM_BUILT_WITH_MISSING',
      'HMOD_WASM_SHA512_MISSING',
      'HMOD_WASM_TOOLCHAIN_MISSING',
    ],
  );

  const invalidHexDir = makeTempDir(t);
  writeFile(invalidHexDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    invalidHexDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      'sha512 = "00"',
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const invalidHex = validateHmodLayout(invalidHexDir);
  assert.equal(invalidHex.valid, false);
  assert.deepEqual(
    invalidHex.errors.map((e) => e.code),
    ['HMOD_WASM_SHA512_INVALID'],
  );

  const upperHexDir = makeTempDir(t);
  writeFile(upperHexDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    upperHexDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      `sha512 = "${digest.toUpperCase()}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const upperHex = validateHmodLayout(upperHexDir);
  assert.equal(upperHex.valid, false);
  assert.deepEqual(
    upperHex.errors.map((e) => e.code),
    ['HMOD_WASM_SHA512_INVALID'],
  );

  const badLinkedScalarDir = makeTempDir(t);
  writeFile(badLinkedScalarDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    badLinkedScalarDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      `sha512 = "${digest}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = "no"',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const badLinkedScalar = validateHmodLayout(badLinkedScalarDir);
  assert.equal(badLinkedScalar.valid, false);
  assert.deepEqual(
    badLinkedScalar.errors.map((e) => e.code),
    ['HMOD_WASM_LINKED_INVALID'],
  );

  const badLinkedValueDir = makeTempDir(t);
  writeFile(badLinkedValueDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    badLinkedValueDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      `sha512 = "${digest}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = { "horizon-wasm-std" = "0.1.0" }',
      'built_with = "synthetic-test"',
    ].join('\n'),
  );
  const badLinkedValue = validateHmodLayout(badLinkedValueDir);
  assert.equal(badLinkedValue.valid, false);
  assert.deepEqual(
    badLinkedValue.errors.map((e) => e.code),
    ['HMOD_WASM_LINKED_INVALID'],
  );

  const inlineWasmDir = makeTempDir(t);
  writeFile(inlineWasmDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    inlineWasmDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      `wasm = { sha512 = "${wrongDigest}", toolchain = "synthetic-wasm-std", built_with = "synthetic-test" }`,
    ].join('\n'),
  );
  const inlineWasm = validateHmodLayout(inlineWasmDir);
  assert.equal(inlineWasm.valid, false);
  assert.deepEqual(
    inlineWasm.errors.map((e) => e.code),
    ['HMOD_WASM_SHA512_MISMATCH'],
  );
});

test('validateHmodLayout rejects native.* arrays and inline native tables inside a wasm package', (t) => {
  const dir = makeTempDir(t);
  writeFile(dir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    dir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      '[wasm]',
      `sha512 = "${sha512Hex(MINIMAL_WASM)}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-test"',
      '',
      '[[native.mixin]]',
      'id = "level_tick"',
      'target = "net.minecraft.world.level.Level"',
      'kind = "HEAD"',
      'helper = "on_tick"',
    ].join('\n'),
  );
  const result = validateHmodLayout(dir);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === 'HMOD_MARKER_CONFLICT'));

  const inlineDir = makeTempDir(t);
  writeFile(inlineDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    inlineDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      `wasm = { sha512 = "${sha512Hex(MINIMAL_WASM)}", toolchain = "synthetic-wasm-std", built_with = "synthetic-test" }`,
      `native = { horizon = "${HEX_40_A}", mixins = "${HEX_40_B}" }`,
    ].join('\n'),
  );
  const inlineResult = validateHmodLayout(inlineDir);
  assert.equal(inlineResult.valid, false);
  assert.ok(inlineResult.errors.some((e) => e.code === 'HMOD_MARKER_CONFLICT'));
});

test('synthetic native-to-wasm conversion proof stays fail-closed without toolchain or runtime', (t) => {
  const workspace = makeTempDir(t);
  const nativeDir = path.join(workspace, 'sample_native');
  writeFile(
    nativeDir,
    'horizon-mod.toml',
    [
      'id = "sample_native"',
      'name = "Sample Native"',
      'version = "0.1.0"',
      'license = "MIT"',
      'api = "0.2"',
      'side = "both"',
      '',
      '[native]',
      'game = "26.3"',
      `horizon = "${HEX_40_A}"`,
      `mixins = "${HEX_40_B}"`,
      'http = true',
      'world_control = true',
      '',
      '[[native.mixin]]',
      'id = "level_head"',
      'target = "net.minecraft.world.level.Level"',
      'kind = "HEAD"',
      'helper = "on_level_head"',
      '',
      '[[native.loop]]',
      'id = "tick_loop"',
    ].join('\n'),
  );
  writeFile(nativeDir, 'Cargo.toml', '[package]\nname = "sample_native"\nversion = "0.1.0"\n');
  writeFile(nativeDir, 'src/lib.rs', '// synthetic native fixture\n');
  writeFile(nativeDir, 'assets/sample_native/lang/en_us.json', '{"sample":"ok"}\n');

  const nativeLayout = validateHmodLayout(nativeDir);
  assert.equal(nativeLayout.valid, true);
  assert.equal(nativeLayout.markers.native, true);
  assert.equal(nativeLayout.install.trustNativeCode, true);

  const wasmDir = path.join(workspace, 'sample_wasm');
  const digest = sha512Hex(MINIMAL_WASM);
  writeFile(wasmDir, 'mod.wasm', MINIMAL_WASM);
  writeFile(
    wasmDir,
    'horizon-mod.toml',
    [
      'id = "sample_wasm"',
      'name = "Sample Wasm"',
      'version = "0.1.0"',
      'license = "MIT"',
      'api = "0.2"',
      'side = "both"',
      'capabilities = ["registries"]',
      '',
      '[wasm]',
      `sha512 = "${digest}"`,
      'toolchain = "synthetic-wasm-std"',
      'linked = {}',
      'built_with = "synthetic-proof"',
    ].join('\n'),
  );
  writeFile(wasmDir, 'assets/sample_wasm/lang/en_us.json', '{"sample":"ok"}\n');

  const wasmLayout = validateHmodLayout(wasmDir);
  assert.equal(wasmLayout.valid, true);
  assert.equal(wasmLayout.errors.length, 0);
  assert.equal(wasmLayout.warnings.length, 0);
  assert.equal(wasmLayout.markers.wasm, true);
  assert.equal(wasmLayout.install.directory, 'horizon-mods');
  assert.equal(wasmLayout.install.trustNativeCode, false);

  const inventory = readWasmSections(path.join(wasmDir, 'mod.wasm'));
  assert.equal(inventory.byteLength, MINIMAL_WASM.length);
  assert.equal(inventory.summary.sections, 0);

  // Without cargo horizon-mod, build check stays blocked (never passed).
  const blockedCheck = runHorizonModCommand({
    action: 'check',
    modPath: wasmDir,
    cwd: workspace,
    env: { PATH: '' },
  });
  assert.equal(blockedCheck.status, 'blocked');
  assert.match(blockedCheck.blockedReason, /cargo/);

  // Parity plan + fail-closed evidence: blocked rows prevent PARITY ACHIEVED.
  const plan = createParityPlan(wasmDir);
  const currentDigest = planDigest(plan);
  assert.ok(plan.rows.length > 0);
  const evidenceLines = plan.rows.map((row) =>
    `BLOCKED ${row.id} authority=live-observation plan=${currentDigest} | blocked: cargo horizon-mod check and Horizon client/server runtime unavailable`,
  );
  const evidenceText = `${evidenceLines.join('\n')}\n`;
  const comparison = compareParity(plan, evidenceText);
  assert.equal(comparison.result, 'NOT ACHIEVED');
  assert.equal(comparison.planErrors.length, 0);
  assert.equal(comparison.parseErrors.length, 0);
  assert.equal(comparison.summary.blocked, plan.rows.length);
  assert.equal(comparison.summary.pass, 0);

  // Verify CLI parity compare returns the exact same result object.
  const planPath = writeFile(workspace, 'parity-plan.json', planToJson(plan));
  const evidencePath = writeFile(workspace, 'parity-evidence.txt', evidenceText);
  const cli = spawnSync(process.execPath, [CLI_PATH, 'parity', 'compare', planPath, evidencePath, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(cli.status, 0);
  assert.deepEqual(JSON.parse(cli.stdout), comparison);
});
