// Zero-external-tool audit harness (Task 5.1.1 / #300).
// Exercises CLI commands and MCP tools with an empty PATH and all HORIZON_*
// tool env vars unset to verify deterministic native/partial/blocked degradation.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { probeHorizonEnv, probeHorizonEnvToText } from '../src/core.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(REPO_ROOT, 'src', 'cli.mjs');
const MCP_PATH = path.join(REPO_ROOT, 'src', 'mcp.mjs');
const SAMPLE_MOD = path.join(REPO_ROOT, 'test', 'fixtures', 'sample-mod');
const SAMPLE_JAR = path.join(REPO_ROOT, 'test', 'fixtures', 'samplecraft-1.2.3.jar');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-zero-tool-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function zeroToolEnv(home) {
  return {
    PATH: '',
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: path.join(home, 'data'),
    NODE_NO_WARNINGS: '1',
  };
}

function runCli(args, env) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

function runMcpCalls(calls, env) {
  const messages = [
    {
      jsonrpc: '2.0',
      id: 0,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'zero-tool-test', version: '1.0.0' } },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    ...calls.map((call, idx) => ({
      jsonrpc: '2.0',
      id: idx + 1,
      method: 'tools/call',
      params: call,
    })),
  ];
  const input = `${messages.map((m) => JSON.stringify(m)).join('\n')}\n`;
  const res = spawnSync(process.execPath, [MCP_PATH], {
    cwd: REPO_ROOT,
    env,
    input,
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(res.status, 0, `MCP server exited ${res.status}: ${res.stderr}`);
  const lines = res.stdout.trim().split('\n').filter(Boolean);
  return lines.map((line) => JSON.parse(line));
}

test('zero-tool env probe reports exact native/partial/blocked readiness matrix and text section', (t) => {
  const home = tempDir(t);
  const env = zeroToolEnv(home);
  const probe = probeHorizonEnv({ env, runVersions: false });
  assert.equal(probe.readiness.inspect.ready, true);
  assert.equal(probe.readiness.build.ready, false);
  assert.equal(probe.readiness.launch.ready, false);
  assert.equal(probe.fallbackReadiness.archive.mode, 'native');
  assert.equal(probe.fallbackReadiness.inspect.mode, 'native');
  assert.equal(probe.fallbackReadiness.search.mode, 'native');
  assert.equal(probe.fallbackReadiness.decompile.mode, 'partial');
  assert.equal(probe.fallbackReadiness.decompile.activeBackend, 'classfile-metadata');
  assert.equal(probe.fallbackReadiness.remap.mode, 'partial');
  assert.equal(probe.fallbackReadiness.ast.mode, 'partial');
  assert.equal(probe.fallbackReadiness.shader.mode, 'partial');
  assert.equal(probe.fallbackReadiness.datapack.mode, 'partial');
  assert.equal(probe.fallbackReadiness.resourcepack.mode, 'partial');
  assert.equal(probe.fallbackReadiness.build.mode, 'blocked');
  assert.equal(probe.fallbackReadiness.launch.mode, 'blocked');

  const text = probeHorizonEnvToText(probe);
  assert.match(text, /Fallback readiness:/);
  assert.match(text, /- archive: native; backend=node:zlib/);
  assert.match(text, /- decompile: partial; backend=classfile-metadata/);
  assert.match(text, /- build: blocked; optional=cargo, rustc, cargo-horizon-mod/);
  assert.match(text, /- launch: blocked; optional=horizon-launcher/);
});

test('offline CLI commands succeed or report blocked cleanly with empty PATH', (t) => {
  const home = tempDir(t);
  const outRoot = tempDir(t);
  const env = zeroToolEnv(home);

  const planPath = path.join(outRoot, 'plan.json');
  const evidencePath = path.join(outRoot, 'evidence.txt');
  fs.writeFileSync(evidencePath, 'PAR-001: PENDING not run on zero-tool host\n', 'utf8');

  const nativeAndPartial = [
    ['inspect', SAMPLE_JAR, '--json'],
    ['classify', SAMPLE_MOD, '--json'],
    ['report', SAMPLE_MOD, '--json'],
    ['extract', SAMPLE_JAR, '--out', path.join(outRoot, 'extract'), '--json'],
    ['parity', 'plan', SAMPLE_MOD, '--out', planPath, '--json'],
    ['parity', 'compare', planPath, evidencePath, '--json'],
    ['search', 'block', '--root', SAMPLE_MOD, '--json'],
    ['env', '--no-versions', '--json'],
    ['scaffold', SAMPLE_MOD, '--out', path.join(outRoot, 'scaffold'), '--kind', 'content', '--json'],
    ['validate-layout', path.join(outRoot, 'scaffold'), '--json'],
    ['migrate-data', SAMPLE_MOD, '--out', path.join(outRoot, 'migrate'), '--json'],
    ['triage-modpack', SAMPLE_MOD, '--json'],
    ['transpile', SAMPLE_MOD, '--out', path.join(outRoot, 'transpile'), '--json'],
    ['auto-port', SAMPLE_MOD, '--out', path.join(outRoot, 'autoport'), '--skip-compile-fix', '--json'],
  ];

  for (const args of nativeAndPartial) {
    const res = runCli(args, env);
    assert.equal(res.status, 0, `CLI ${args[0]} failed with empty PATH: ${res.stderr}\n${res.stdout}`);
    const parsed = JSON.parse(res.stdout);
    assert.equal(typeof parsed, 'object');
    assert.ok(parsed !== null);
  }

  // Blocked external-toolchain commands must report status=blocked, never pass.
  const buildRes = runCli(['build', 'check', '--mod', path.join(outRoot, 'scaffold'), '--json'], env);
  const buildJson = JSON.parse(buildRes.stdout);
  assert.equal(buildJson.status, 'blocked');

  const launcherRes = runCli(['launcher', 'versions', '--json'], env);
  const launcherJson = JSON.parse(launcherRes.stdout);
  assert.equal(launcherJson.status, 'blocked');

  // Decompile without JVM/decompiler must degrade cleanly or report explicit blocker, never crash uncaught.
  const decompRes = runCli(['decompile', SAMPLE_JAR, '--out', path.join(outRoot, 'decomp'), '--json'], env);
  assert.equal(decompRes.stderr.includes('ReferenceError'), false);
  assert.equal(decompRes.stderr.includes('TypeError'), false);
  assert.ok(decompRes.stdout.trim().length > 0, `decompile produced empty stdout: ${decompRes.stderr}`);
  const decompJson = JSON.parse(decompRes.stdout);
  assert.ok(['partial', 'blocked', 'ok', 'completed', 'skipped'].includes(decompJson.status) || typeof decompJson.kind === 'string');
});

test('MCP zero-tool calls match CLI readiness with empty PATH', (t) => {
  const home = tempDir(t);
  const env = zeroToolEnv(home);
  const responses = runMcpCalls([
    { name: 'env', arguments: { runVersions: false } },
    { name: 'inspect', arguments: { path: SAMPLE_JAR } },
    { name: 'classify', arguments: { path: SAMPLE_MOD } },
    { name: 'search', arguments: { query: 'block', roots: [SAMPLE_MOD] } },
    { name: 'build', arguments: { action: 'check', modPath: SAMPLE_MOD } },
    { name: 'launcher', arguments: { action: 'versions' } },
  ], env);

  const byId = new Map(responses.map((r) => [r.id, r]));
  const envData = JSON.parse(byId.get(1).result.content[0].text);
  const cliEnv = JSON.parse(runCli(['env', '--no-versions', '--json'], env).stdout);
  assert.deepEqual(envData.fallbackReadiness, cliEnv.fallbackReadiness);

  const buildData = JSON.parse(byId.get(5).result.content[0].text);
  assert.equal(buildData.status, 'blocked');

  const launcherData = JSON.parse(byId.get(6).result.content[0].text);
  assert.equal(launcherData.status, 'blocked');
});
