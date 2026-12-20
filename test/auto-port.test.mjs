import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  AUTO_PORT_KIND,
  AUTO_PORT_MODPACK_KIND,
  AUTO_PORT_SCHEMA_VERSION,
  autoPortMod,
  autoPortModpack,
} from '../src/core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, '..', 'src', 'cli.mjs');
const MCP = path.join(HERE, '..', 'src', 'mcp.mjs');
const SAMPLE_MOD = path.join(HERE, 'fixtures', 'sample-mod');

function tempDir(t, prefix = 'hzk-auto-port-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function runMcp(messages) {
  const input = messages.map((m) => `${JSON.stringify(m)}\n`).join('');
  const res = spawnSync(process.execPath, [MCP], { input, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('auto-port constants are exported', () => {
  assert.equal(AUTO_PORT_SCHEMA_VERSION, 1);
  assert.equal(AUTO_PORT_KIND, 'horizon-port-auto-port');
  assert.equal(AUTO_PORT_MODPACK_KIND, 'horizon-port-auto-port-modpack');
});

test('autoPortMod fails closed on restrictive licence without opt-in', (t) => {
  const dir = tempDir(t);
  const modDir = path.join(dir, 'closed-mod');
  writeFile(modDir, 'fabric.mod.json', JSON.stringify({
    schemaVersion: 1,
    id: 'closedmod',
    version: '1.0.0',
    name: 'ClosedMod',
    license: 'All Rights Reserved',
  }));
  const out = path.join(dir, 'out');
  const res = autoPortMod(modDir, out);
  assert.equal(res.kind, AUTO_PORT_KIND);
  assert.equal(res.schemaVersion, AUTO_PORT_SCHEMA_VERSION);
  assert.equal(res.status, 'blocked');
  assert.equal(res.gate.allowed, false);
  assert.equal(fs.existsSync(out), false, 'blocked auto-port must not write output');
});

test('autoPortMod runs full pipeline deterministically on permissive fixture and keeps runtime rows PENDING', (t) => {
  const dir = tempDir(t);
  const out1 = path.join(dir, 'out1');
  const out2 = path.join(dir, 'out2');
  const r1 = autoPortMod(SAMPLE_MOD, out1, { force: true, skipCompileFix: true });
  const r2 = autoPortMod(SAMPLE_MOD, out2, { force: true, skipCompileFix: true });

  assert.equal(r1.status, 'converted');
  assert.equal(r1.kind, AUTO_PORT_KIND);
  assert.equal(r1.schemaVersion, AUTO_PORT_SCHEMA_VERSION);
  assert.ok(fs.existsSync(path.join(out1, 'HANDOFF.json')));
  assert.ok(fs.existsSync(path.join(out1, 'parity-plan.json')));
  assert.ok(fs.existsSync(path.join(out1, 'evidence-initial.json')));
  assert.ok(r1.telemetry.rawBytes >= r1.telemetry.handoffBytes);
  assert.equal(typeof r1.telemetry.mechanicalCoveragePct, 'number');
  assert.ok(r1.telemetry.estimatedTokensSaved >= 0);

  // Verify initial evidence is fail-closed: no runtime/code row is marked PASS.
  const evidence = JSON.parse(fs.readFileSync(path.join(out1, 'evidence-initial.json'), 'utf8'));
  assert.equal(evidence.comparison.result, 'NOT ACHIEVED');
  assert.ok(evidence.rows.every((row) => row.status === 'PENDING' || row.verifiedBy === 'mechanical'));

  // Byte-identical handoff and evidence across repeated runs.
  assert.equal(
    fs.readFileSync(path.join(out1, 'HANDOFF.json'), 'utf8'),
    fs.readFileSync(path.join(out2, 'HANDOFF.json'), 'utf8'),
  );
  assert.equal(
    fs.readFileSync(path.join(out1, 'evidence-initial.json'), 'utf8'),
    fs.readFileSync(path.join(out2, 'evidence-initial.json'), 'utf8'),
  );
  assert.deepEqual(r1.telemetry, r2.telemetry);
});

test('autoPortModpack skips remote-only and library-only mods and ports valid synthetic entries', (t) => {
  const dir = tempDir(t);
  const packDir = path.join(dir, 'pack');
  const modsDir = path.join(packDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  // Copy synthetic sample jar as a valid mod fixture.
  fs.copyFileSync(
    path.join(HERE, 'fixtures', 'samplecraft-1.2.3.jar'),
    path.join(modsDir, 'samplecraft-1.2.3.jar'),
  );

  // Create a synthetic modpack directory using Modrinth index.
  const index = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: '1.0.0',
    name: 'SyntheticPack',
    files: [
      { path: 'mods/samplecraft-1.2.3.jar', hashes: { sha1: '1'.repeat(40), sha512: '1'.repeat(128) }, downloads: ['https://example.invalid/s.jar'], fileSize: 10 },
      { path: 'mods/remote-only-mod.jar', hashes: { sha1: '0'.repeat(40), sha512: '0'.repeat(128) }, downloads: ['https://example.invalid/r.jar'], fileSize: 10 },
    ],
  };
  writeFile(packDir, 'modrinth.index.json', JSON.stringify(index));

  const out = path.join(dir, 'pack-out');
  const res = autoPortModpack(packDir, out, { force: true, skipCompileFix: true });
  assert.equal(res.kind, AUTO_PORT_MODPACK_KIND);
  assert.equal(res.schemaVersion, AUTO_PORT_SCHEMA_VERSION);
  assert.ok(fs.existsSync(path.join(out, 'auto-port-modpack.json')));
  assert.equal(res.counts.skipped, 1);
  assert.equal(res.counts.ported, 1);
  assert.equal(res.results.find((e) => e.id === 'samplecraft')?.status, 'converted');
  assert.equal(res.results.find((e) => e.id === 'remote-only-mod')?.status, 'skipped');
});

test('CLI auto-port --json deep-equals MCP auto_port tool result', (t) => {
  const dir = tempDir(t);
  const cliOut = path.join(dir, 'cli-out');
  const mcpOut = path.join(dir, 'mcp-out');

  const cliRes = spawnSync(
    process.execPath,
    [CLI, 'auto-port', SAMPLE_MOD, '--out', cliOut, '--force', '--skip-compile-fix', '--json'],
    { encoding: 'utf8' },
  );
  assert.equal(cliRes.status, 0, cliRes.stderr);
  const cliJson = JSON.parse(cliRes.stdout);

  const replies = runMcp([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'auto_port', arguments: { input: SAMPLE_MOD, out: mcpOut, force: true, skipCompileFix: true } } },
  ]);
  const callReply = replies.find((r) => r.id === 2);
  assert.ok(callReply && !callReply.error, JSON.stringify(callReply));
  const mcpJson = JSON.parse(callReply.result.content[0].text);

  // Normalize outDir for comparison since each call wrote to its own folder.
  const norm = (obj) => {
    const copy = JSON.parse(JSON.stringify(obj));
    if (copy.transpile) copy.transpile.outDir = '<out>';
    return copy;
  };
  assert.deepEqual(norm(cliJson), norm(mcpJson));
});
