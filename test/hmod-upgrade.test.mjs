import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  HMOD_CODE_UPGRADE_KIND,
  HMOD_MANIFEST_UPGRADE_KIND,
  HMOD_UPGRADE_AUDIT_KIND,
  HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
  HMOD_UPGRADE_HANDOFF_KIND,
  LOCAL_SDK_API_PATH,
  MODERNIZE_RULES_KIND,
  MODERNIZE_RULE_CATALOG,
  MODPROFILE_COMPARE_KIND,
  SURFACE_DIFF_KIND,
  VERIFY_UPGRADED_HMOD_KIND,
  analyzeHmodModernization,
  auditHmodUpgrade,
  buildHmodModernizeHandoff,
  compareModProfiles,
  compareParity,
  diffHorizonSurfaces,
  evaluateHmodModernizeProgress,
  generateUpgradeParityPlan,
  modProfileCompareToText,
  parseModProfile,
  rewriteHorizonRustSource,
  runHorizonSurfaceCommand,
  upgradeHmodCrate,
  upgradeHmodManifestLayout,
  validateParityPlan,
  verifyUpgradedHmod,
} from '../src/core.mjs';

function makeTempDir(prefix = 'hmod-upgrade-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(dir, rel, content) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

const OLD_SURFACE = {
  schema: 1,
  horizon_version: '26.2',
  commit: 'a'.repeat(40),
  items: [
    { id: 'hook:old_removed', kind: 'hook', hash: 'h1', replacement: 'hook:new_hook' },
    { id: 'hook:changed_sig', kind: 'hook', hash: 'h2' },
    { id: 'wire:MyPayload', kind: 'wire', wire_hash: 'w1' },
    { id: 'mod_api::OldCfg', kind: 'struct', hash: 'h3', fields_hash: 'f1' },
    { id: 'hook:deprecated_hook', kind: 'hook', hash: 'h4' },
    { id: 'hook:stable_hook', kind: 'hook', hash: 'h5' },
  ],
};

const NEW_SURFACE = {
  schema: 1,
  horizon_version: '26.3',
  commit: 'b'.repeat(40),
  items: [
    { id: 'hook:changed_sig', kind: 'hook', hash: 'h2-new' },
    { id: 'wire:MyPayload', kind: 'wire', wire_hash: 'w2' },
    { id: 'mod_api::OldCfg', kind: 'struct', hash: 'h3', fields_hash: 'f2' },
    { id: 'hook:deprecated_hook', kind: 'hook', hash: 'h4', deprecated: true, replacement: 'hook:new_hook' },
    { id: 'hook:stable_hook', kind: 'hook', hash: 'h5' },
    { id: 'hook:new_hook', kind: 'hook', hash: 'h6' },
  ],
};

test('diffHorizonSurfaces classifies Breaking, Conditional, Additive, and deprecated items', () => {
  const diff = diffHorizonSurfaces(OLD_SURFACE, NEW_SURFACE);
  assert.equal(diff.kind, SURFACE_DIFF_KIND);
  assert.equal(diff.schemaVersion, HMOD_UPGRADE_AUDIT_SCHEMA_VERSION);
  assert.equal(diff.summary.breaking, 3);
  assert.equal(diff.summary.conditional, 1);
  assert.equal(diff.summary.additive, 1);
  assert.equal(diff.summary.deprecated, 1);
  assert.deepEqual(
    diff.breaking.map((e) => [e.id, e.reason]),
    [
      ['hook:changed_sig', 'signature-changed'],
      ['hook:old_removed', 'removed'],
      ['wire:MyPayload', 'wire-layout-changed'],
    ],
  );
  assert.equal(diff.conditional[0].id, 'mod_api::OldCfg');
  assert.equal(diff.conditional[0].reason, 'fields-hash-changed');
  assert.equal(diff.additive[0].id, 'hook:new_hook');
  assert.equal(diff.deprecated[0].id, 'hook:deprecated_hook');
  assert.equal(diff.deprecated[0].newlyDeprecated, true);
});

test('diffHorizonSurfaces fails closed on unknown schema version', () => {
  assert.throws(
    () => diffHorizonSurfaces({ schema: 99, items: [] }, NEW_SURFACE),
    /Unsupported oldSurface schema version/,
  );
  assert.throws(
    () => diffHorizonSurfaces(OLD_SURFACE, { schema: 2, items: [] }),
    /Unsupported newSurface schema version/,
  );
});

test('auditHmodUpgrade detects retired native layouts and stale pins deterministically', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'horizon-mod.toml', [
      'id = "legacy_mod"',
      'name = "Legacy Mod"',
      'version = "1.0.0"',
      'api = "0.1"',
      'side = "both"',
      '',
      '[native]',
      'game = "26.2"',
      `horizon = "${'a'.repeat(40)}"`,
      `mixins = "${'a'.repeat(40)}"`,
      '',
      '[[inject]]',
      'target = "foo"',
      '',
      '[[native.state]]',
      'name = "bar"',
    ].join('\n'));
    writeFile(dir, 'horizon-mixin.toml', 'version = 1\n');
    writeFile(dir, 'horizon-native.json', '{}\n');
    writeFile(dir, 'Cargo.toml', '[package]\nname = "legacy_mod"\n');
    writeFile(dir, 'src/lib.rs', [
      'use mod_api::OldCfg;',
      'macro_rules! my_hidden { () => {} }',
      'impl Hooks for LegacyMod {',
      '  fn old_removed(&self) {}',
      '  fn changed_sig(&self) {}',
      '  fn deprecated_hook(&self) {}',
      '  fn stable_hook(&self) {}',
      '}',
    ].join('\n'));

    const first = auditHmodUpgrade(dir, {
      oldSurface: OLD_SURFACE,
      newSurface: NEW_SURFACE,
      horizonSupportedVersions: ['26.2', '26.3'],
    });
    const second = auditHmodUpgrade(dir, {
      oldSurface: OLD_SURFACE,
      newSurface: NEW_SURFACE,
      horizonSupportedVersions: ['26.2', '26.3'],
    });

    assert.equal(first.kind, HMOD_UPGRADE_AUDIT_KIND);
    assert.deepEqual(first, second);
    const serialized = JSON.stringify(first);
    assert.equal(serialized.includes(dir), false);

    const retiredCodes = first.retiredFindings.map((f) => f.code);
    for (const expected of [
      'REFUSED_NATIVE_STATE',
      'RETIRED_API_VERSION',
      'RETIRED_INJECT_TABLE',
      'RETIRED_MIXIN_TOML',
      'RETIRED_NATIVE_JSON',
      'STALE_NATIVE_PIN',
    ]) {
      assert.ok(retiredCodes.includes(expected), `expected retired finding ${expected}`);
    }
    assert.ok(first.warnings.some((w) => w.code === 'AUDIT_MACRO_HIDDEN_USAGE'));
    assert.equal(first.summary.breakingRemoved, 1);
    assert.equal(first.summary.breakingChanged, 1);
    assert.equal(first.summary.deprecatedEol, 1);
    assert.equal(first.summary.conditionalStructLiteral, 1);
    assert.equal(first.summary.compatible, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('auditHmodUpgrade resolves target versions (explicit, shared overlap, latest stable fallback)', () => {
  const dir = makeTempDir();
  try {
    writeFile(dir, 'horizon-mod.toml', [
      'id = "wasm_mod"',
      'version = "0.5.0"',
      'api = "0.2"',
      '',
      '[wasm]',
      'toolchain = "old-tc"',
      'built_with = "0.1"',
    ].join('\n'));
    writeFile(dir, 'mod.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));

    const explicit = auditHmodUpgrade(dir, {
      targetHorizon: '26.4',
      horizonSupportedVersions: ['26.2', '26.3', '26.4'],
      targetToolchain: 'new-tc',
    });
    assert.equal(explicit.target.target, '26.4');
    assert.equal(explicit.target.reason, 'explicit');
    assert.ok(explicit.retiredFindings.some((f) => f.code === 'OBSOLETE_WASM_TOOLCHAIN'));
    assert.ok(explicit.warnings.some((w) => w.code === 'WASM_BINARY_ONLY'));

    const shared = auditHmodUpgrade(dir, {
      modSupportedVersions: ['26.1', '26.2'],
      horizonSupportedVersions: ['26.2', '26.3'],
    });
    assert.equal(shared.target.target, '26.2');
    assert.equal(shared.target.reason, 'latest-shared');

    const fallback = auditHmodUpgrade(dir, {
      modSupportedVersions: ['1.20.4'],
      horizonSupportedVersions: ['26.2', '26.3', '26.4-nightly'],
    });
    assert.equal(fallback.target.target, '26.3');
    assert.equal(fallback.target.reason, 'latest-stable-horizon');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runHorizonSurfaceCommand preserves fits exit codes 0, 1, 2 and blocks when unavailable', () => {
  const ok = runHorizonSurfaceCommand('fits', { target: 'pkg.hmod' }, {
    spawnSyncImpl: () => ({ status: 0, stdout: 'fits\n', stderr: '' }),
  });
  assert.equal(ok.status, 'passed');
  assert.equal(ok.verdict, 'fits');
  assert.equal(ok.exitCode, 0);

  const fail = runHorizonSurfaceCommand('fits', { target: 'pkg.hmod' }, {
    spawnSyncImpl: () => ({ status: 1, stdout: '', stderr: 'mismatch\n' }),
  });
  assert.equal(fail.status, 'failed');
  assert.equal(fail.verdict, 'does-not-fit');
  assert.equal(fail.exitCode, 1);

  const unknown = runHorizonSurfaceCommand('fits', { target: 'pkg.hmod' }, {
    spawnSyncImpl: () => ({ status: 2, stdout: '', stderr: 'cannot judge\n' }),
  });
  assert.equal(unknown.status, 'blocked');
  assert.equal(unknown.verdict, 'cannot-judge');
  assert.equal(unknown.exitCode, 2);

  const missingSub = runHorizonSurfaceCommand('sdk-diff', { oldSurface: 'a.json', newSurface: 'b.json' }, {
    spawnSyncImpl: () => ({ status: 101, stdout: '', stderr: 'error: no such subcommand: horizon-mod\n' }),
  });
  assert.equal(missingSub.status, 'blocked');
  assert.equal(missingSub.verdict, 'subcommand-unavailable');

  const enoent = runHorizonSurfaceCommand('fits', { target: 'pkg.hmod' }, {
    spawnSyncImpl: () => ({ error: Object.assign(new Error('not found'), { code: 'ENOENT' }) }),
  });
  assert.equal(enoent.status, 'blocked');
  assert.equal(enoent.verdict, 'command-not-found');
});

test('parseModProfile parses Firefox Profiler Marker Table JSON and fails closed on malformed input', () => {
  const profile = parseModProfile({
    threads: [
      {
        stringArray: ['server_tick', 'client_tick'],
        markers: {
          startTime: [0, 10],
          endTime: [5, 12],
          name: [0, 1],
          data: [{ mod: 'demo', durationNs: 5000000, calls: 20 }, { mod: 'demo', durationNs: 1000000, calls: 5 }],
        },
      },
    ],
  });
  assert.equal(profile.totalMarkers, 2);
  assert.equal(profile.hooks[0].hook, 'server_tick');
  assert.equal(profile.hooks[0].totalNs, 5000000);
  assert.equal(profile.hooks[1].hook, 'client_tick');

  assert.throws(() => parseModProfile({}), /threads array/);
  assert.throws(() => parseModProfile({ threads: [{}] }), /markers table object/);
  assert.throws(() => parseModProfile({
    threads: [{ stringArray: [], markers: { startTime: [0], endTime: [], name: [0] } }],
  }), /equal length/);
});

test('analyzeHmodModernization detects all rule categories and ranks by modprofile cost', () => {
  const dir = makeTempDir('hmod-modernize-');
  try {
    writeFile(dir, 'horizon-mod.toml', [
      'id = "demo"',
      'version = "1.0.0"',
      'api = "0.2"',
      '',
      '[native]',
      'game = "26.2"',
      `horizon = "${'a'.repeat(40)}"`,
      `mixins = "${'a'.repeat(40)}"`,
      '',
      '[[native.mixin]]',
      'id = "old_mx"',
      'target = "Block.analogOutput"',
      'kind = "HEAD"',
      'helper = "on_analog"',
    ].join('\n'));
    writeFile(dir, 'Cargo.toml', '[package]\nname = "demo"\n');
    writeFile(dir, 'src/lib.rs', [
      'fn server_tick(&mut self) {',
      '  self.tick_counter -= 1;',
      '  let id = Identifier::parse("demo:item");',
      '  let s = format!("{}", id.clone());',
      '  for pos in positions {',
      '    world.set_block(pos, block);',
      '  }',
      '  deprecated_hook();',
      '  register_block_properties("demo:stone");',
      '}',
    ].join('\n'));

    const surface = {
      schema: 1,
      items: [
        { id: 'hook:analog_output', kind: 'hook', counterparts: ['Block.analogOutput'] },
        { id: 'hook:deprecated_hook', kind: 'hook', deprecated: true, replacement: 'hook:modern_hook' },
      ],
    };
    const modProfile = {
      threads: [{
        stringArray: ['server_tick'],
        markers: {
          startTime: [0],
          endTime: [8],
          name: [0],
          data: [{ mod: 'demo', durationNs: 8000000, calls: 40 }],
        },
      }],
    };

    const first = analyzeHmodModernization(dir, { targetSurface: surface, modProfile });
    const second = analyzeHmodModernization(dir, { targetSurface: surface, modProfile });
    assert.equal(first.kind, MODERNIZE_RULES_KIND);
    assert.deepEqual(first, second);
    assert.equal(first.profileLoaded, true);
    assert.ok(MODERNIZE_RULE_CATALOG.length >= 6);

    const ruleIds = new Set(first.findings.map((f) => f.ruleId));
    for (const expected of [
      'mixin-to-hook-or-part',
      'tick-polling-to-event-or-delayed-task',
      'loop-set-block-to-bulk-edit',
      'hot-hook-identifier-parse',
      'hot-hook-format-or-clone',
      'deprecated-eol-surface-call',
      'pure-data-rust-to-content-json',
    ]) {
      assert.ok(ruleIds.has(expected), `missing rule ${expected}`);
    }
    assert.equal(first.findings[0].profileCost.totalNs, 8000000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('analyzeHmodModernization flags Wasm Wire batching candidates', () => {
  const dir = makeTempDir('hmod-modernize-wasm-');
  try {
    writeFile(dir, 'horizon-mod.toml', 'id = "wmod"\nversion = "1.0.0"\napi = "0.2"\n[wasm]\ntoolchain = "tc"\n');
    writeFile(dir, 'src/lib.rs', [
      'fn server_tick(&mut self) {',
      '  for e in list { host.query(e); }',
      '}',
    ].join('\n'));
    const report = analyzeHmodModernization(dir);
    assert.equal(report.isWasm, true);
    assert.ok(report.findings.some((f) => f.ruleId === 'wasm-wire-batching'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upgradeHmodManifestLayout scraps retired files, updates pins, normalizes Cargo.toml, and validates', () => {
  const dir = makeTempDir('hmod-manifest-in-');
  const out = makeTempDir('hmod-manifest-out-');
  const targetCommit = 'c'.repeat(40);
  try {
    writeFile(dir, 'horizon-mod.toml', [
      'id = "demo_native"',
      'name = "Demo Native"',
      'version = "1.0.0"',
      'api = "0.1"',
      'side = "both"',
      '',
      '[ported_from]',
      'id = "demo_java"',
      'version = "1.0.0"',
      'license = "MIT"',
      'url = "https://example.invalid/demo"',
      '',
      '[native]',
      'game = "26.2"',
      `horizon = "${'a'.repeat(40)}"`,
      `mixins = "${'a'.repeat(40)}"`,
      '',
      '[[inject]]',
      'target = "old"',
      '',
      '[[native.state]]',
      'name = "old_state"',
    ].join('\n'));
    writeFile(dir, 'horizon-mixin.toml', 'version = 1\n');
    writeFile(dir, 'horizon-native.json', '{}\n');
    writeFile(dir, 'Cargo.toml', '[package]\nname = "demo_native"\nversion = "1.0.0"\n[dependencies]\nhorizon-mod-api = { git = "https://example.invalid/sdk" }\n');
    writeFile(dir, 'src/lib.rs', 'pub fn ok() {}\n');

    // Overwrite guard refuses non-empty dir without force
    writeFile(out, 'keep.txt', 'x');
    assert.throws(() => upgradeHmodManifestLayout(dir, out), /not empty/);
    // Containment guard refuses outDir inside input
    assert.throws(() => upgradeHmodManifestLayout(dir, path.join(dir, 'nested')), /must not be inside/);

    const result = upgradeHmodManifestLayout(dir, out, {
      force: true,
      targetHorizon: '26.3',
      targetHorizonCommit: targetCommit,
      targetMixinsCommit: targetCommit,
      targetSdkPin: '0.2.5',
    });

    assert.equal(result.kind, HMOD_MANIFEST_UPGRADE_KIND);
    assert.equal(result.validation.valid, true);
    assert.deepEqual(result.scrappedFiles, ['horizon-mixin.toml', 'horizon-native.json']);
    assert.equal(fs.existsSync(path.join(out, 'horizon-mixin.toml')), false);
    assert.equal(fs.existsSync(path.join(out, 'horizon-native.json')), false);
    assert.equal(fs.existsSync(path.join(out, 'UPGRADE_CHANGES.md')), true);

    const nextManifest = fs.readFileSync(path.join(out, 'horizon-mod.toml'), 'utf8');
    assert.ok(nextManifest.includes('api = "0.2"'));
    assert.ok(nextManifest.includes(`horizon = "${targetCommit}"`));
    assert.ok(nextManifest.includes('[ported_from]'));
    assert.equal(nextManifest.includes('[[inject]]'), false);
    assert.equal(nextManifest.includes('[[native.state]]'), false);

    const nextCargo = fs.readFileSync(path.join(out, 'Cargo.toml'), 'utf8');
    assert.ok(nextCargo.includes(LOCAL_SDK_API_PATH));
    assert.ok(nextCargo.includes('sdk = "0.2.5"'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('upgradeHmodManifestLayout clears stale wasm stamps only for source-backed crates', () => {
  const srcDir = makeTempDir('hmod-wasm-src-');
  const srcOut = makeTempDir('hmod-wasm-src-out-');
  const binDir = makeTempDir('hmod-wasm-bin-');
  const binOut = makeTempDir('hmod-wasm-bin-out-');
  const digest = '0'.repeat(128);
  try {
    writeFile(srcDir, 'horizon-mod.toml', `id = "wsrc"\nversion = "1.0.0"\napi = "0.1"\n[wasm]\nsha512 = "${digest}"\ntoolchain = "old"\nbuilt_with = "0.1"\n`);
    writeFile(srcDir, 'src/lib.rs', 'pub fn x() {}\n');
    const srcRes = upgradeHmodManifestLayout(srcDir, srcOut, { force: true });
    const srcManifest = fs.readFileSync(path.join(srcOut, 'horizon-mod.toml'), 'utf8');
    assert.equal(srcManifest.includes(digest), false);
    assert.ok(srcRes.changes.some((c) => c.includes('Cleared stale [wasm].sha512')));

    writeFile(binDir, 'horizon-mod.toml', `id = "wbin"\nversion = "1.0.0"\napi = "0.2"\n[wasm]\nsha512 = "${digest}"\ntoolchain = "old"\nbuilt_with = "0.1"\n`);
    writeFile(binDir, 'mod.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    const binRes = upgradeHmodManifestLayout(binDir, binOut, { force: true });
    const binManifest = fs.readFileSync(path.join(binOut, 'horizon-mod.toml'), 'utf8');
    assert.ok(binManifest.includes(digest));
    assert.ok(binRes.changes.some((c) => c.includes('Preserved [wasm] hashes')));
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
    fs.rmSync(srcOut, { recursive: true, force: true });
    fs.rmSync(binDir, { recursive: true, force: true });
    fs.rmSync(binOut, { recursive: true, force: true });
  }
});

test('rewriteHorizonRustSource defaults to replace-eol and supports keep-deprecated and macro skip', () => {
  const src = [
    '#[derive(WireCodec)]',
    'pub struct Payload { old_field: u32 }',
    '#[deprecated]',
    'pub fn old_shim() { old_hook(); }',
    'pub fn run() {',
    '  let id = Identifier::parse("demo:item");',
    '  old_hook();',
    '}',
  ].join('\n');
  const plan = {
    renames: [{ from: 'old_hook', to: 'new_hook' }],
    fieldUpdates: [{ from: 'old_field', to: 'new_field' }],
    removeShims: ['old_shim'],
  };

  const replaced = rewriteHorizonRustSource(src, plan);
  assert.equal(replaced.mode, 'replace-eol');
  assert.equal(replaced.changed, true);
  assert.ok(replaced.code.includes('derive(mod_api::Wire)'));
  assert.ok(replaced.code.includes('new_field:'));
  assert.ok(replaced.code.includes('new_hook();'));
  assert.equal(replaced.code.includes('fn old_shim'), false);
  assert.ok(replaced.code.includes('const ID_DEMO_ITEM_1: &str = "demo:item";'));
  assert.equal(replaced.handoffItems.length, 0);

  const kept = rewriteHorizonRustSource(src, plan, { keepDeprecated: true });
  assert.equal(kept.mode, 'keep-deprecated');
  assert.equal(kept.changed, false);
  assert.ok(kept.handoffItems.some((h) => h.id === 'deprecated-kept:old_hook'));

  const macro = rewriteHorizonRustSource('macro_rules! foo { () => { old_hook(); } }', plan);
  assert.equal(macro.changed, false);
  assert.ok(macro.handoffItems.some((h) => h.id === 'macro-rules-manual-review'));
});

test('upgradeHmodCrate enforces licence gate and emits deterministic HANDOFF.json', () => {
  const arrDir = makeTempDir('hmod-code-arr-');
  const arrOut = makeTempDir('hmod-code-arr-out-');
  const mitDir = makeTempDir('hmod-code-mit-');
  const mitOut = makeTempDir('hmod-code-mit-out-');
  try {
    writeFile(arrDir, 'horizon-mod.toml', 'id = "arr_mod"\nversion = "1.0.0"\nlicense = "All Rights Reserved"\napi = "0.2"\n');
    writeFile(arrDir, 'src/lib.rs', 'pub fn f() { old_hook(); }\n');
    const blocked = upgradeHmodCrate(arrDir, arrOut, { force: true });
    assert.equal(blocked.conversionStatus, 'blocked');
    assert.equal(blocked.gate.allowed, false);

    writeFile(mitDir, 'horizon-mod.toml', 'id = "mit_mod"\nversion = "1.0.0"\nlicense = "MIT"\napi = "0.1"\n');
    writeFile(mitDir, 'src/lib.rs', 'pub fn f() { old_hook(); }\n');
    const res = upgradeHmodCrate(mitDir, mitOut, {
      force: true,
      targetHorizon: '26.3',
      upgradePlan: { renames: [{ from: 'old_hook', to: 'modern_hook' }] },
    });
    assert.equal(res.kind, HMOD_CODE_UPGRADE_KIND);
    assert.equal(res.conversionStatus, 'automatic');
    assert.deepEqual(res.filesRewritten, ['src/lib.rs']);
    assert.ok(fs.readFileSync(path.join(mitOut, 'src/lib.rs'), 'utf8').includes('modern_hook()'));
    assert.equal(fs.existsSync(path.join(mitOut, 'HANDOFF.json')), true);
    assert.equal(fs.existsSync(path.join(mitOut, 'UPGRADE_CHANGES.md')), true);
  } finally {
    fs.rmSync(arrDir, { recursive: true, force: true });
    fs.rmSync(arrOut, { recursive: true, force: true });
    fs.rmSync(mitDir, { recursive: true, force: true });
    fs.rmSync(mitOut, { recursive: true, force: true });
  }
});

test('compareModProfiles computes deterministic speedup, regression, added/removed deltas, and threshold checks', () => {
  const before = {
    threads: [{
      stringArray: ['tick', 'old_mixin'],
      markers: {
        startTime: [0, 10],
        endTime: [10, 14],
        name: [0, 1],
        data: [{ mod: 'm', durationNs: 10000, calls: 10 }, { mod: 'm', durationNs: 4000, calls: 4 }],
      },
    }],
  };
  const after = {
    threads: [{
      stringArray: ['tick', 'new_hook'],
      markers: {
        startTime: [0, 5],
        endTime: [5, 7],
        name: [0, 1],
        data: [{ mod: 'm', durationNs: 5000, calls: 10 }, { mod: 'm', durationNs: 1000, calls: 2 }],
      },
    }],
  };

  const cmp = compareModProfiles(before, after, { regressionThresholdPct: 10 });
  assert.equal(cmp.kind, MODPROFILE_COMPARE_KIND);
  assert.equal(cmp.summary.improved, 1);
  assert.equal(cmp.summary.removed, 1);
  assert.equal(cmp.summary.added, 1);
  assert.equal(cmp.summary.withinThreshold, true);
  const text = modProfileCompareToText(cmp);
  assert.ok(text.includes('14000ns -> 6000ns'));
  assert.ok(text.includes('PASS'));

  const regressed = compareModProfiles(after, before, { regressionThresholdPct: 10 });
  assert.equal(regressed.summary.withinThreshold, false);
  assert.ok(regressed.summary.regressedOverThreshold.includes('m::tick'));
});

test('verifyUpgradedHmod reports blocked tools honestly and passes valid layout with mock fits', () => {
  const dir = makeTempDir('hmod-verify-');
  try {
    writeFile(dir, 'horizon-mod.toml', 'id = "vmod"\nname = "VMod"\nversion = "1.0.0"\napi = "0.2"\n');
    const blocked = verifyUpgradedHmod(dir, {
      runFits: true,
      commandOptions: {
        spawnSyncImpl: () => ({ error: Object.assign(new Error('missing'), { code: 'ENOENT' }) }),
      },
    });
    assert.equal(blocked.kind, VERIFY_UPGRADED_HMOD_KIND);
    assert.equal(blocked.overallStatus, 'blocked');
    assert.equal(blocked.checks.fits.status, 'blocked');

    const ok = verifyUpgradedHmod(dir, {
      runFits: true,
      commandOptions: {
        spawnSyncImpl: () => ({ status: 0, stdout: 'fits\n', stderr: '' }),
      },
    });
    assert.equal(ok.overallStatus, 'passed');
    assert.equal(ok.checks.layout.status, 'passed');
    assert.equal(ok.checks.fits.status, 'passed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function callMcpTool(name, args) {
  const req = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }),
  ].join('\n') + '\n';
  const res = spawnSync(process.execPath, ['src/mcp.mjs'], { input: req, encoding: 'utf8', cwd: process.cwd() });
  assert.equal(res.status, 0, res.stderr);
  const lines = res.stdout.trim().split('\n').map((l) => JSON.parse(l));
  const toolResp = lines.find((m) => m.id === 2);
  assert.ok(toolResp?.result?.content?.[0]?.text, `unexpected MCP response: ${res.stdout}`);
  return JSON.parse(toolResp.result.content[0].text);
}

test('CLI and MCP parity for audit-hmod-upgrade, upgrade-hmod, compare-modprofile, and upgrade parity plan', () => {
  const dir = makeTempDir('hmod-cli-in-');
  const cliOut = makeTempDir('hmod-cli-out-');
  const mcpOut = makeTempDir('hmod-mcp-out-');
  const profDir = makeTempDir('hmod-prof-');
  try {
    writeFile(dir, 'horizon-mod.toml', 'id = "pmod"\nversion = "1.0.0"\nlicense = "MIT"\napi = "0.1"\n');
    writeFile(dir, 'horizon-mixin.toml', 'version = 1\n');
    writeFile(dir, 'src/lib.rs', 'pub fn f() { let _ = Identifier::parse("pmod:x"); }\n');

    // audit-hmod-upgrade parity
    const cliAudit = spawnSync(process.execPath, ['src/cli.mjs', 'audit-hmod-upgrade', dir, '--target-horizon', '26.3', '--json'], { encoding: 'utf8' });
    assert.equal(cliAudit.status, 0, cliAudit.stderr);
    const mcpAudit = callMcpTool('audit_hmod_upgrade', { input: dir, targetHorizon: '26.3' });
    assert.deepEqual(JSON.parse(cliAudit.stdout), mcpAudit);

    // upgrade-hmod parity
    const cliUpg = spawnSync(process.execPath, ['src/cli.mjs', 'upgrade-hmod', dir, '--out', cliOut, '--target-horizon', '26.3', '--force', '--json'], { encoding: 'utf8' });
    assert.equal(cliUpg.status, 0, cliUpg.stderr);
    const mcpUpg = callMcpTool('upgrade_hmod', { input: dir, out: mcpOut, targetHorizon: '26.3', force: true });
    assert.deepEqual(JSON.parse(cliUpg.stdout), mcpUpg);

    // compare-modprofile parity
    const beforePath = writeFile(profDir, 'before.json', JSON.stringify({
      threads: [{ stringArray: ['tick'], markers: { startTime: [0], endTime: [4], name: [0], data: [{ mod: 'pmod', durationNs: 4000, calls: 4 }] } }],
    }));
    const afterPath = writeFile(profDir, 'after.json', JSON.stringify({
      threads: [{ stringArray: ['tick'], markers: { startTime: [0], endTime: [2], name: [0], data: [{ mod: 'pmod', durationNs: 2000, calls: 4 }] } }],
    }));
    const cliCmp = spawnSync(process.execPath, ['src/cli.mjs', 'compare-modprofile', beforePath, afterPath, '--threshold', '5', '--json'], { encoding: 'utf8' });
    assert.equal(cliCmp.status, 0, cliCmp.stderr);
    const mcpCmp = callMcpTool('compare_modprofile', { before: beforePath, after: afterPath, threshold: 5 });
    assert.deepEqual(JSON.parse(cliCmp.stdout), mcpCmp);

    // generateUpgradeParityPlan schema validity and fail-closed compare
    const plan = generateUpgradeParityPlan({ manifest: { id: 'pmod' } }, mcpUpg);
    assert.deepEqual(validateParityPlan(plan), []);
    const weak = compareParity(plan, '');
    assert.equal(weak.achieved, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(cliOut, { recursive: true, force: true });
    fs.rmSync(mcpOut, { recursive: true, force: true });
    fs.rmSync(profDir, { recursive: true, force: true });
  }
});

test('buildHmodModernizeHandoff, evaluateHmodModernizeProgress, and CLI/MCP handoff parity (#263)', () => {
  const ws = makeTempDir('hmod-handoff-ws-');
  const hDir = makeTempDir('hmod-handoff-json-');
  try {
    writeFile(ws, 'horizon-mod.toml', 'id = "hmod"\nname = "HMod"\nversion = "1.0.0"\napi = "0.2"\n[wasm]\ntoolchain = "tc"\n');
    writeFile(ws, 'mod.wasm', Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));

    const audit = auditHmodUpgrade(ws, { targetHorizon: '26.3' });
    const bundle = buildHmodModernizeHandoff(audit, {
      conversionStatus: 'partial',
      filesRewritten: ['src/skipped_by_count.rs'],
      handoffItems: [{ id: 'wrap-op-mixin', path: 'src/mixin.rs', ruleId: 'mixin-review', reason: 'WRAP_OPERATION requires manual review' }],
    }, { hotspots: [{ hook: 'server_tick', totalNs: 9000 }] });

    assert.equal(bundle.kind, HMOD_UPGRADE_HANDOFF_KIND);
    assert.equal(bundle.wasmOnlyCleanRoomRequired, true);
    assert.equal(bundle.omittedDeterministicFiles, 1);
    assert.equal(bundle.truncated, false);
    assert.ok(bundle.items.some((i) => i.kind === 'wasm-clean-room'));
    assert.ok(bundle.items.some((i) => i.id === 'wrap-op-mixin'));

    const truncated = buildHmodModernizeHandoff(audit, {
      handoffItems: [{ id: 'a', reason: 'x'.repeat(200) }, { id: 'b', reason: 'y'.repeat(200) }],
    }, { byteBudget: 350 });
    assert.equal(truncated.truncated, true);

    const handoffPath = writeFile(hDir, 'MODERNIZE_HANDOFF.json', JSON.stringify(bundle));
    const progress = evaluateHmodModernizeProgress(handoffPath, ws);
    assert.equal(progress.parityAchieved, false);
    assert.equal(progress.layoutValid, true);
    assert.ok(progress.remainingItemsCount >= 2);

    const cliStatus = spawnSync(process.execPath, ['src/cli.mjs', 'modernize-handoff-status', handoffPath, ws, '--json'], { encoding: 'utf8' });
    assert.equal(cliStatus.status, 0, cliStatus.stderr);
    const mcpStatus = callMcpTool('modernize_handoff_status', { handoffPath, workspaceDir: ws });
    assert.deepEqual(JSON.parse(cliStatus.stdout), mcpStatus);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(hDir, { recursive: true, force: true });
  }
});
