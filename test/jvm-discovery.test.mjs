import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  discoverDecompilerJar,
  probeHorizonEnv,
  resolveJdkExecutable,
} from '../src/core.mjs';

test('resolveJdkExecutable and discoverDecompilerJar respect an explicitly empty PATH', () => {
  assert.equal(resolveJdkExecutable('java', { PATH: '' }), null);
  assert.equal(resolveJdkExecutable('javac', { PATH: '' }), null);
  assert.equal(resolveJdkExecutable('javap', { PATH: '' }), null);
  assert.equal(discoverDecompilerJar('vineflower', { PATH: '' }), null);
  assert.equal(discoverDecompilerJar('cfr', { PATH: '' }), null);
});

test('resolveJdkExecutable skips failing PATH stubs and selects working JAVA_HOME binary', { skip: process.platform === 'win32' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-jdk-discover-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const stubDir = path.join(tmp, 'stub-bin');
  const jdkBin = path.join(tmp, 'fake-jdk', 'bin');
  fs.mkdirSync(stubDir, { recursive: true });
  fs.mkdirSync(jdkBin, { recursive: true });

  const stubJava = path.join(stubDir, 'java');
  fs.writeFileSync(stubJava, '#!/bin/sh\necho "Unable to locate a Java Runtime." >&2\nexit 1\n', 'utf8');
  fs.chmodSync(stubJava, 0o755);

  const realJava = path.join(jdkBin, 'java');
  fs.writeFileSync(realJava, '#!/bin/sh\necho "openjdk version \\"21.0.1\\" 2026-01-01" >&2\nexit 0\n', 'utf8');
  fs.chmodSync(realJava, 0o755);

  const resolved = resolveJdkExecutable('java', {
    PATH: `${stubDir}${path.delimiter}/usr/bin`,
    JAVA_HOME: path.join(tmp, 'fake-jdk'),
  });
  assert.equal(resolved, realJava);
});

test('resolveJdkExecutable ignores inherited JAVA_HOME when PATH is hermetic', { skip: process.platform === 'win32' }, (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-jdk-hermetic-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const emptyBin = path.join(tmp, 'empty-bin');
  const jdkBin = path.join(tmp, 'fake-jdk', 'bin');
  fs.mkdirSync(emptyBin, { recursive: true });
  fs.mkdirSync(jdkBin, { recursive: true });

  const realJava = path.join(jdkBin, 'java');
  fs.writeFileSync(realJava, '#!/bin/sh\necho "openjdk version \\"21.0.1\\" 2026-01-01" >&2\nexit 0\n', 'utf8');
  fs.chmodSync(realJava, 0o755);

  assert.equal(resolveJdkExecutable('java', {
    PATH: emptyBin,
    JAVA_HOME: path.join(tmp, 'fake-jdk'),
  }), null);
});

test('probeHorizonEnv auto-discovers Homebrew OpenJDK and Vineflower when installed', (t) => {
  const hasBrewJdk = fs.existsSync('/opt/homebrew/opt/openjdk/bin/java') || fs.existsSync('/opt/homebrew/opt/openjdk@21/bin/java');
  const hasBrewVf = fs.existsSync('/opt/homebrew/opt/vineflower/libexec/vineflower.jar');
  if (!hasBrewJdk && !hasBrewVf) {
    t.skip('Homebrew OpenJDK and Vineflower not installed on this host');
    return;
  }

  const probe = probeHorizonEnv({ env: { PATH: '/usr/bin:/bin', HOME: os.homedir() } });
  if (hasBrewJdk) {
    const javaTool = probe.tools.find((tool) => tool.name === 'java');
    assert.equal(javaTool.found, true);
    assert.ok(probe.decompile.javaMajor >= 17);
    assert.equal(probe.decompile.vineflowerJavaOk, true);
  }
  if (hasBrewVf) {
    assert.equal(probe.decompile.jars.vineflower.configured, true);
    assert.equal(probe.decompile.jars.vineflower.exists, true);
    assert.ok(probe.decompile.availableBackends.includes('vineflower'));
  }
});
