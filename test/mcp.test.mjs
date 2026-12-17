import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'src', 'mcp.mjs');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');

function startServer(t) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  const messages = [];
  const waiters = [];
  let buffer = '';
  let stdoutRaw = '';
  let stderr = '';

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutRaw += chunk;
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch (err) {
        for (const waiter of waiters) waiter.reject(new Error(`non-JSON stdout line: ${line} (${err.message})`));
        continue;
      }
      messages.push(message);
      if (message.id !== undefined && message.id !== null && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      }
      for (const waiter of [...waiters]) waiter.check();
    }
  });

  let nextId = 0;
  const session = {
    child,
    messages,
    get stderr() { return stderr; },
    get stdoutRaw() { return stdoutRaw; },
    request(method, params) {
      const id = nextId += 1;
      const promise = new Promise((resolve) => pending.set(id, resolve));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return promise;
    },
    notify(method, params) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
    },
    waitFor(predicate, timeoutMs = 5000) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout waiting for message; stderr=${stderr}`)), timeoutMs);
        const waiter = {
          check() {
            const found = messages.find(predicate);
            if (!found) return;
            clearTimeout(timer);
            waiters.splice(waiters.indexOf(waiter), 1);
            resolve(found);
          },
          reject(err) {
            clearTimeout(timer);
            reject(err);
          },
        };
        waiters.push(waiter);
      });
    },
    async close() {
      if (child.exitCode !== null) return child.exitCode;
      child.stdin.end();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve(null);
        }, 5000);
        child.once('exit', (code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
    },
  };
  t.after(async () => {
    if (child.exitCode === null) {
      child.stdin.end();
      child.kill('SIGTERM');
    }
  });
  return session;
}

function parseToolText(response) {
  assert.ok(response.result, `expected result, got ${JSON.stringify(response)}`);
  assert.equal(response.result.isError, false);
  assert.equal(response.result.content[0].type, 'text');
  return response.result.content[0].text;
}

test('scripted MCP handshake, tool discovery and tool calls', async (t) => {
  const server = startServer(t);

  const initialize = await server.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'horizon-port-kit-test', version: '0.1.0' },
  });
  assert.equal(initialize.jsonrpc, '2.0');
  assert.equal(initialize.result.protocolVersion, '2024-11-05');
  assert.equal(initialize.result.serverInfo.name, 'horizon-port-kit');
  assert.ok(initialize.result.capabilities.tools);
  assert.equal(initialize.error, undefined);

  server.notify('notifications/initialized', {});
  const ping = await server.request('ping', {});
  assert.deepEqual(ping.result, {});

  const listed = await server.request('tools/list', {});
  const names = listed.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, ['inspect', 'classify', 'report', 'extract', 'parity', 'search', 'env']);
  for (const tool of listed.result.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.description.length > 10);
  }

  const inspect = await server.request('tools/call', { name: 'inspect', arguments: { input: FIXTURE } });
  const inspectData = JSON.parse(parseToolText(inspect));
  assert.equal(inspectData.metadata.id, 'samplecraft');
  assert.equal(inspectData.metadata.loader, 'fabric');

  const classify = await server.request('tools/call', { name: 'classify', arguments: { input: FIXTURE } });
  assert.equal(JSON.parse(parseToolText(classify)).classification, 'Partly');

  const report = await server.request('tools/call', { name: 'report', arguments: { input: FIXTURE } });
  assert.ok(parseToolText(report).startsWith('# Horizon Port Report: SampleCraft'));

  const extractParent = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-mcp-'));
  const extractDir = path.join(extractParent, 'extracted');
  t.after(() => fs.rmSync(extractParent, { recursive: true, force: true }));
  const extract = await server.request('tools/call', {
    name: 'extract',
    arguments: { input: FIXTURE, out: extractDir, inventory: true },
  });
  const extracted = JSON.parse(parseToolText(extract));
  assert.ok(extracted.inventory.total > 0);
  assert.ok(fs.existsSync(path.join(extractDir, 'inventory-report.txt')));
  assert.ok(!extracted.inventory.report.includes(extractDir));

  const planResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: {
      action: 'plan',
      input: FIXTURE,
      mechanics: [{ name: 'hud_margin', group: 'render', value: 8, unit: 'px', source: 'fixture client source' }],
    },
  });
  const plan = JSON.parse(parseToolText(planResponse));
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.match(plan.planDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(plan.rows.length > 0);
  assert.ok(plan.rows.some((row) => row.category === 'mechanics' && row.mechanics.name === 'hud_margin'));

  const evidence = plan.rows.map((row) => `PASS ${row.id} | scripted mcp evidence`).join('\n');
  const compareResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', plan, evidence },
  });
  const compared = JSON.parse(parseToolText(compareResponse));
  assert.equal(compared.achieved, true);
  assert.equal(compared.result, 'PARITY ACHIEVED');
  assert.equal(compared.planDigest, plan.planDigest);
  assert.deepEqual(compared.planErrors, []);

  const search = await server.request('tools/call', {
    name: 'search',
    arguments: { query: 'registry' },
  });
  assert.ok(JSON.parse(parseToolText(search)).results.some((item) => item.id === 'registry'));

  const limitedSearch = await server.request('tools/call', {
    name: 'search',
    arguments: { query: 'samplecraft', roots: [FIXTURE], limit: 1 },
  });
  const limitedJson = JSON.parse(parseToolText(limitedSearch));
  assert.equal(limitedJson.local.limit, 1);
  assert.equal(limitedJson.local.mods, 1);
  assert.equal(limitedJson.launcher, null);
  assert.equal(limitedJson.online, null);

  const env = await server.request('tools/call', {
    name: 'env',
    arguments: { runVersions: false },
  });
  assert.equal(JSON.parse(parseToolText(env)).kind, 'horizon-port-env-probe');

  const unknownTool = await server.request('tools/call', { name: 'nope', arguments: {} });
  assert.equal(unknownTool.error.code, -32602);

  const badArgs = await server.request('tools/call', { name: 'report', arguments: {} });
  assert.equal(badArgs.result.isError, true);
  assert.ok(badArgs.result.content[0].text.includes('Missing required string argument'));

  server.child.stdin.write('{not valid json}\n');
  const parseError = await server.waitFor((message) => message.error?.code === -32700);
  assert.equal(parseError.id, null);
  assert.equal(parseError.jsonrpc, '2.0');

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  for (const line of server.stdoutRaw.trim().split(/\r?\n/)) {
    assert.doesNotThrow(() => JSON.parse(line));
  }
});

test('MCP parity compare fails closed and reads planPath and evidencePath', async (t) => {
  const server = startServer(t);
  await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'horizon-port-kit-test', version: '0.1.0' },
  });
  server.notify('notifications/initialized', {});

  const planResponse = await server.request('tools/call', { name: 'parity', arguments: { action: 'plan', input: FIXTURE } });
  const plan = JSON.parse(parseToolText(planResponse));
  const [first, second] = plan.rows.map((row) => row.id);

  // Blocked evidence can never achieve parity.
  const blockedResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', plan, evidence: `BLOCKED ${first} | waiting on pinned build\nPASS ${second} | ok` },
  });
  const blocked = JSON.parse(parseToolText(blockedResponse));
  assert.equal(blocked.achieved, false);
  assert.equal(blocked.result, 'NOT ACHIEVED');
  assert.equal(blocked.summary.blocked, 1);

  // An empty PASS note is invalid rather than passing.
  const emptyResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', plan, evidence: `PASS ${first} | ` },
  });
  const empty = JSON.parse(parseToolText(emptyResponse));
  assert.equal(empty.rows[0].status, 'invalid');
  assert.equal(empty.achieved, false);

  // planPath and evidencePath give the same result as inline arguments.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-mcp-parity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planPath = path.join(dir, 'plan.json');
  const evidencePath = path.join(dir, 'evidence.txt');
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2));
  const evidence = plan.rows.map((row) => `PASS ${row.id} | path evidence`).join('\n');
  fs.writeFileSync(evidencePath, `${evidence}\n`);
  const viaPathsResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', planPath, evidencePath },
  });
  const viaPaths = JSON.parse(parseToolText(viaPathsResponse));
  const inlineResponse = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', plan, evidence },
  });
  assert.deepEqual(viaPaths, JSON.parse(parseToolText(inlineResponse)));
  assert.equal(viaPaths.achieved, true);

  // Missing operands and missing files surface as tool errors.
  const noEvidence = await server.request('tools/call', { name: 'parity', arguments: { action: 'compare', plan } });
  assert.equal(noEvidence.result.isError, true);
  assert.ok(noEvidence.result.content[0].text.includes('requires evidence or evidencePath'));
  const missingPlanFile = await server.request('tools/call', {
    name: 'parity',
    arguments: { action: 'compare', planPath: path.join(dir, 'absent.json'), evidence },
  });
  assert.equal(missingPlanFile.result.isError, true);
  assert.ok(missingPlanFile.result.content[0].text.includes('absent.json'));

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
});
