import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('CLI inspect, classify and report run against the fixture', () => {
  const inspect = runCli(['inspect', FIXTURE]);
  assert.equal(inspect.status, 0, inspect.stderr);
  assert.ok(inspect.stdout.includes('Mod: SampleCraft (samplecraft) 1.2.3'));
  const inspectJson = runCli(['inspect', FIXTURE, '--json']);
  assert.equal(inspectJson.status, 0, inspectJson.stderr);
  assert.equal(JSON.parse(inspectJson.stdout).metadata.id, 'samplecraft');

  const classify = runCli(['classify', FIXTURE]);
  assert.equal(classify.status, 0, classify.stderr);
  assert.ok(classify.stdout.includes('Classification: Partly'));
  const classifyJson = runCli(['classify', FIXTURE, '--json']);
  assert.equal(JSON.parse(classifyJson.stdout).classification, 'Partly');

  const report = runCli(['report', FIXTURE]);
  assert.equal(report.status, 0, report.stderr);
  assert.ok(report.stdout.startsWith('# Horizon Port Report: SampleCraft'));
  const reportJson = runCli(['report', FIXTURE, '--json']);
  assert.equal(reportJson.status, 0, reportJson.stderr);
  assert.equal(JSON.parse(reportJson.stdout).plan.kind, 'horizon-port-parity-plan');
});

test('CLI extract and parity commands work end to end', (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, 'extracted');
  const extract = runCli(['extract', FIXTURE, '--out', out]);
  assert.equal(extract.status, 0, extract.stderr);
  assert.ok(extract.stdout.includes('# Horizon port kit extraction report'));
  assert.ok(fs.existsSync(path.join(out, 'resources', 'fabric.mod.json')));

  const inventoryOut = path.join(dir, 'inventory');
  const inventory = runCli(['extract', FIXTURE, '--out', inventoryOut, '--inventory', '--json']);
  assert.equal(inventory.status, 0, inventory.stderr);
  const inventoryJson = JSON.parse(inventory.stdout);
  assert.ok(inventoryJson.inventory.total > 0);
  assert.ok(inventoryJson.inventory.files.some((file) => file.path.endsWith('SampleCraft.java')));
  assert.ok(fs.existsSync(path.join(inventoryOut, 'inventory-report.txt')));

  const planPath = path.join(dir, 'plan.json');
  const plan = runCli(['parity', 'plan', FIXTURE, '--out', planPath]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(plan.stdout.startsWith('# Parity Plan:'));
  const planObject = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.equal(planObject.kind, 'horizon-port-parity-plan');

  const evidencePath = path.join(dir, 'evidence.txt');
  fs.writeFileSync(evidencePath, planObject.rows.map((row) => `PASS ${row.id} | cli test evidence`).join('\n'));
  const compare = runCli(['parity', 'compare', planPath, evidencePath]);
  assert.equal(compare.status, 0, compare.stderr);
  assert.ok(compare.stdout.includes('Result: PARITY ACHIEVED'));
  const compareJson = runCli(['parity', 'compare', planPath, evidencePath, '--json']);
  assert.equal(JSON.parse(compareJson.stdout).achieved, true);
});

test('CLI search and env commands work and usage errors exit 2', (t) => {
  const search = runCli(['search', 'registry', '--root', FIXTURE]);
  assert.equal(search.status, 0, search.stderr);
  assert.ok(search.stdout.includes('[api] registry'));
  const searchJson = runCli(['search', 'samplecraft', '--root', FIXTURE, '--json']);
  assert.ok(JSON.parse(searchJson.stdout).results.some((item) => item.kind === 'mod' && item.id === 'samplecraft'));

  const env = runCli(['env', '--no-versions', '--json']);
  assert.equal(env.status, 0, env.stderr);
  const envJson = JSON.parse(env.stdout);
  assert.equal(envJson.kind, 'horizon-port-env-probe');
  assert.ok(Array.isArray(envJson.tools));

  const unknown = runCli(['frobnicate']);
  assert.equal(unknown.status, 2);
  assert.ok(unknown.stderr.includes('unknown command'));
  const badOption = runCli(['inspect', FIXTURE, '--wat']);
  assert.equal(badOption.status, 2);
  assert.ok(badOption.stderr.includes('unknown option'));
  const missingOut = runCli(['extract', FIXTURE]);
  assert.equal(missingOut.status, 2);
  assert.ok(missingOut.stderr.includes('missing --out'));
});
