import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  HMOD_UPGRADE_AUDIT_KIND,
  HMOD_UPGRADE_AUDIT_SCHEMA_VERSION,
  MODERNIZE_RULES_KIND,
  MODERNIZE_RULE_CATALOG,
  SURFACE_DIFF_KIND,
  analyzeHmodModernization,
  auditHmodUpgrade,
  diffHorizonSurfaces,
  parseModProfile,
  runHorizonSurfaceCommand,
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
