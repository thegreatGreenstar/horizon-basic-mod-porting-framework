import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  probeHorizonEnv,
  resolveHorizonLauncher,
  resolveToolExecutable,
} from '../src/core.mjs';

test('resolveHorizonLauncher and resolveToolExecutable respect empty and hermetic PATH', () => {
  assert.equal(resolveHorizonLauncher({ PATH: '' }), null);
  assert.equal(resolveHorizonLauncher({ PATH: '/tmp/nonexistent-mock-bin' }), null);
  assert.equal(resolveToolExecutable('cargo', { PATH: '' }), null);
});

test('resolveHorizonLauncher prefers explicit executable on PATH over bundle fallback', { skip: process.platform === 'win32' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-horizon-path-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const fakeBin = path.join(tmp, 'horizon-launcher');
  fs.writeFileSync(fakeBin, '#!/bin/sh\necho "horizon-launcher 0.0.0-test"\n', 'utf8');
  fs.chmodSync(fakeBin, 0o755);

  assert.equal(resolveHorizonLauncher({ PATH: tmp }), fakeBin);
});

test('probeHorizonEnv auto-discovers macOS Horizon.app launcher when installed', (t) => {
  const bundleBin = '/Applications/Horizon.app/Contents/MacOS/horizon-launcher';
  if (!fs.existsSync(bundleBin)) {
    t.skip('Horizon.app bundle not installed on this host');
    return;
  }

  const probe = probeHorizonEnv({ env: { PATH: '/usr/bin:/bin', HOME: os.homedir() }, runVersions: false });
  const launcher = probe.tools.find((tool) => tool.name === 'horizon-launcher');
  assert.equal(launcher.found, true);
  assert.equal(launcher.path, bundleBin);
  assert.equal(probe.readiness.launch.ready, true);
});
