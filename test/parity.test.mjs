import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectMod, mapJavaToHorizon, createParityPlan, planToJson } from '../src/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const SERVER = path.join(ROOT, 'src', 'mcp.mjs');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
}

// Drive the MCP server over stdio and return the parsed parity compare result.
function mcpCompare(plan, evidence) {
  const request = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
  const input = [
    request(1, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'parity-test', version: '0.1.0' },
    }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
    request(2, 'tools/call', { name: 'parity', arguments: { action: 'compare', plan, evidence } }),
  ].join('\n') + '\n';
  const result = spawnSync(process.execPath, [SERVER], { cwd: ROOT, encoding: 'utf8', input });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const messages = result.stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const response = messages.find((message) => message.id === 2);
  assert.ok(response?.result, `missing tools/call response: ${result.stdout}`);
  assert.equal(response.result.isError, false);
  assert.equal(response.result.content[0].type, 'text');
  return JSON.parse(response.result.content[0].text);
}

test('CLI and MCP parity compare agree for achieved and every weak evidence case', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const inspection = inspectMod(FIXTURE);
  const plan = createParityPlan(inspection, mapJavaToHorizon(inspection));
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, planToJson(plan), 'utf8');
  const ids = plan.rows.map((row) => row.id);
  const allPass = ids.map((id) => `PASS ${id} | evidence for ${id}`).join('\n');
  const passRest = ids.slice(1).map((id) => `PASS ${id} | ok`).join('\n');
  const objectEvidence = JSON.stringify(Object.fromEntries(ids.map((id) => [id, { status: 'pass', evidence: 'object evidence' }])));
  const cases = [
    ['all pass', allPass, true],
    ['object evidence', objectEvidence, true],
    ['missing', allPass.split('\n').slice(1).join('\n'), false],
    ['failed', `FAIL ${ids[0]} | regression observed\n${passRest}`, false],
    ['blocked', `BLOCKED ${ids[0]} | waiting on pinned build\n${passRest}`, false],
    ['pending', `PENDING ${ids[0]} | scenario not written\n${passRest}`, false],
    ['malformed', `${allPass}\nthis is not evidence`, false],
    ['duplicate', `${allPass}\nPASS ${ids[0]} | duplicate`, false],
    ['empty note', `PASS ${ids[0]} | \n${passRest}`, false],
    ['unplanned', `${allPass}\nPASS PAR-999 | unplanned`, false],
  ];

  for (const [name, evidence, achieved] of cases) {
    const evidencePath = path.join(dir, `${name.replace(/ /g, '-')}.txt`);
    fs.writeFileSync(evidencePath, `${evidence}\n`, 'utf8');

    const cli = runCli(['parity', 'compare', planPath, evidencePath, '--json']);
    assert.equal(cli.status, 0, `${name}: ${cli.stderr}`);
    const cliResult = JSON.parse(cli.stdout);
    assert.deepEqual(mcpCompare(plan, evidence), cliResult, name);
    assert.equal(cliResult.achieved, achieved, name);
    assert.equal(cliResult.result, achieved ? 'PARITY ACHIEVED' : 'NOT ACHIEVED', name);

    const text = runCli(['parity', 'compare', planPath, evidencePath]);
    assert.equal(text.status, 0, `${name}: ${text.stderr}`);
    assert.ok(text.stdout.includes(`Result: ${achieved ? 'PARITY ACHIEVED' : 'NOT ACHIEVED'}`), name);
  }
});

test('shader parity plan validates and fails closed when visual evidence is missing or blocked', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-shader-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const irisFixture = path.join(ROOT, 'test', 'fixtures', 'shaders', 'iris-sample');
  const planCli = runCli(['shader', 'parity', irisFixture, '--json']);
  assert.equal(planCli.status, 0, planCli.stderr);
  const plan = JSON.parse(planCli.stdout);
  const planPath = path.join(dir, 'shader-plan.json');
  fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');

  const ids = plan.rows.map((r) => r.id);
  const allPass = ids.map((id) => `PASS ${id} | verified`).join('\n');
  const visualBlocked = ids.map((id) => (id === 'SHADER-VIS-001' ? `BLOCKED ${id} | no GPU in CI` : `PASS ${id} | verified`)).join('\n');

  const passPath = path.join(dir, 'pass.txt');
  fs.writeFileSync(passPath, `${allPass}\n`, 'utf8');
  const passRes = JSON.parse(runCli(['parity', 'compare', planPath, passPath, '--json']).stdout);
  assert.equal(passRes.achieved, true);
  assert.equal(passRes.result, 'PARITY ACHIEVED');

  const blockPath = path.join(dir, 'blocked.txt');
  fs.writeFileSync(blockPath, `${visualBlocked}\n`, 'utf8');
  const blockRes = JSON.parse(runCli(['parity', 'compare', planPath, blockPath, '--json']).stdout);
  assert.equal(blockRes.achieved, false);
  assert.equal(blockRes.result, 'NOT ACHIEVED');
});

test('resourcepack parity plan validates and fails closed when runtime evidence is blocked (#213)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-rp-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sampleFixture = path.join(ROOT, 'test', 'fixtures', 'resourcepacks', 'sample-26-3');
  const planCli = runCli(['resourcepack', 'parity', sampleFixture, '--json']);
  assert.equal(planCli.status, 0, planCli.stderr);
  const plan = JSON.parse(planCli.stdout);
  const planPath = path.join(dir, 'rp-plan.json');
  fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');

  const ids = plan.rows.map((r) => r.id);
  const allPass = ids.map((id) => `PASS ${id} | verified`).join('\n');
  const runtimeBlocked = ids.map((id) => (id === 'RP-RUNTIME-001' ? `BLOCKED ${id} | no Horizon client in CI` : `PASS ${id} | verified`)).join('\n');

  const passPath = path.join(dir, 'pass.txt');
  fs.writeFileSync(passPath, `${allPass}\n`, 'utf8');
  const passRes = JSON.parse(runCli(['parity', 'compare', planPath, passPath, '--json']).stdout);
  assert.equal(passRes.achieved, true);
  assert.equal(passRes.result, 'PARITY ACHIEVED');

  const blockPath = path.join(dir, 'blocked.txt');
  fs.writeFileSync(blockPath, `${runtimeBlocked}\n`, 'utf8');
  const blockRes = JSON.parse(runCli(['parity', 'compare', planPath, blockPath, '--json']).stdout);
  assert.equal(blockRes.achieved, false);
  assert.equal(blockRes.result, 'NOT ACHIEVED');
});

test('datapack parity plan validates and fails closed when server fidelity is blocked (#221)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-dp-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dpFixture = path.join(ROOT, 'test', 'fixtures', 'datapacks', 'legacy-26-2');
  const planCli = runCli(['datapack', 'parity', dpFixture, '--json']);
  assert.equal(planCli.status, 0, planCli.stderr);
  const plan = JSON.parse(planCli.stdout);
  const planPath = path.join(dir, 'dp-plan.json');
  fs.writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');

  const ids = plan.rows.map((r) => r.id);
  const allPass = ids.map((id) => `PASS ${id} | verified`).join('\n');
  const fidelityBlocked = ids.map((id) => (id === 'dp-server-fidelity' ? `BLOCKED ${id} | vanilla servers not available in CI` : `PASS ${id} | verified`)).join('\n');

  const passPath = path.join(dir, 'pass.txt');
  fs.writeFileSync(passPath, `${allPass}\n`, 'utf8');
  const passRes = JSON.parse(runCli(['parity', 'compare', planPath, passPath, '--json']).stdout);
  assert.equal(passRes.achieved, true);
  assert.equal(passRes.result, 'PARITY ACHIEVED');

  const blockPath = path.join(dir, 'blocked.txt');
  fs.writeFileSync(blockPath, `${fidelityBlocked}\n`, 'utf8');
  const blockRes = JSON.parse(runCli(['parity', 'compare', planPath, blockPath, '--json']).stdout);
  assert.equal(blockRes.achieved, false);
  assert.equal(blockRes.result, 'NOT ACHIEVED');
});
