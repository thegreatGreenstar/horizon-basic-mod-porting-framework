import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'src', 'mcp.mjs');
const CLI = path.join(ROOT, 'src', 'cli.mjs');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');

// A valid 61 byte wasm module: one type, one env.log function import, one
// defined function, one memory (min 1, max 2), run and memory exports and a
// trivial code section. Synthetic, not a real mod.
const WASM_FIXTURE_HEX = '0061736d01000000010401600000020b0103656e76036c6f670000030201000504010101020710020372756e0001066d656d6f727902000a040102000b';

function frameMessage(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'utf8'), body]);
}

// `framing` selects how requests are written: 'line' (default) or
// 'content-length'. Responses are parsed by auto-detecting each message, so a
// test can assert which framing the server used for each reply.
function startServer(t, { framing = 'line', serverPath = SERVER } = {}) {
  if (!t || typeof t.after !== 'function') {
    throw new TypeError('startServer(t) requires the node:test context t so child cleanup is registered');
  }
  const child = spawn(process.execPath, [serverPath], {
    cwd: ROOT,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  const messages = [];
  const framings = [];
  const waiters = [];
  const stdoutChunks = [];
  let outBuffer = Buffer.alloc(0);
  let stderr = '';
  let exitError = null;

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.stdin.on('error', () => {});

  function accept(message, messageFraming) {
    messages.push(message);
    framings.push(messageFraming);
    if (message.id !== undefined && message.id !== null && pending.has(message.id)) {
      pending.get(message.id).resolve(message);
      pending.delete(message.id);
    }
    for (const waiter of [...waiters]) waiter.check();
  }

  function rejectPending(error) {
    for (const [id, entry] of pending) {
      pending.delete(id);
      entry.reject(error);
    }
  }

  function rejectWaiters(error) {
    for (const waiter of [...waiters]) waiter.reject(error);
  }

  child.once('close', (code, signal) => {
    const err = new Error(`MCP server exited early (code=${code}, signal=${signal}); stderr=${stderr.trim()}`);
    exitError = err;
    rejectPending(err);
    rejectWaiters(err);
  });

  function parseStdout() {
    for (;;) {
      if (outBuffer.length === 0) return;
      if (outBuffer[0] === 0x7b) { // '{': newline-delimited JSON
        const newline = outBuffer.indexOf(0x0a);
        if (newline === -1) return;
        const line = outBuffer.subarray(0, newline).toString('utf8');
        outBuffer = outBuffer.subarray(newline + 1);
        if (!line.trim()) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch (err) {
          rejectWaiters(new Error(`non-JSON stdout line: ${line} (${err.message})`));
          continue;
        }
        accept(message, 'line');
        continue;
      }
      const headerEnd = outBuffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) {
        const head = outBuffer.subarray(0, Math.min(outBuffer.length, 32)).toString('utf8');
        if (head.length >= 16 && !/^Content-Length:/i.test(head)) {
          rejectWaiters(new Error(`unexpected stdout framing: ${head}`));
        }
        return;
      }
      const header = outBuffer.subarray(0, headerEnd).toString('utf8');
      const lengthMatch = /(?:^|\r\n)content-length\s*:\s*(\d+)\s*$/i.exec(header);
      if (!lengthMatch) {
        outBuffer = outBuffer.subarray(headerEnd + 4);
        rejectWaiters(new Error(`stdout frame without Content-Length: ${header}`));
        continue;
      }
      const length = Number(lengthMatch[1]);
      if (outBuffer.length < headerEnd + 4 + length) return;
      const body = outBuffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8');
      outBuffer = outBuffer.subarray(headerEnd + 4 + length);
      let message;
      try {
        message = JSON.parse(body);
      } catch (err) {
        rejectWaiters(new Error(`non-JSON stdout frame body: ${body} (${err.message})`));
        continue;
      }
      accept(message, 'content-length');
    }
  }

  child.stdout.on('data', (chunk) => {
    stdoutChunks.push(chunk);
    outBuffer = Buffer.concat([outBuffer, chunk]);
    parseStdout();
  });

  function writeRaw(data) {
    child.stdin.write(data);
  }

  function writeMessage(payload) {
    if (framing === 'content-length') writeRaw(frameMessage(payload));
    else writeRaw(`${JSON.stringify(payload)}\n`);
  }

  let nextId = 0;
  const session = {
    child,
    messages,
    framings,
    get stderr() { return stderr; },
    get stdoutRaw() { return Buffer.concat(stdoutChunks).toString('utf8'); },
    writeRaw,
    request(method, params) {
      if (exitError) return Promise.reject(exitError);
      const id = nextId += 1;
      const promise = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      writeMessage({ jsonrpc: '2.0', id, method, params });
      return promise;
    },
    notify(method, params) {
      writeMessage({ jsonrpc: '2.0', method, params });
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
        child.once('close', (code) => {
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

// Runs the CLI with an argv array (no shell) and returns its parsed --json
// document. A failed command fails the test with the captured stderr.
function runCliJson(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, `CLI ${args.join(' ')} failed (${result.status}): ${result.stderr}`);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

// Some commands print their JSON document and still exit non-zero to report a
// verdict, such as an invalid layout.
function runCliJsonWithStatus(args, status) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, status, `CLI ${args.join(' ')} exited ${result.status}: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

function assertJsonRpcOnly(session) {
  for (const line of session.stdoutRaw.trim().split(/\r?\n/)) {
    assert.doesNotThrow(() => JSON.parse(line));
  }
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
  assert.deepEqual(names, ['inspect', 'classify', 'report', 'extract', 'parity', 'search', 'env', 'build', 'launcher', 'validate-layout', 'inspect-wasm', 'triage-modpack', 'scaffold', 'migrate-data', 'decompile', 'transpile', 'auto_port', 'shader', 'resourcepack', 'datapack', 'upgrade_mc', 'audit_hmod_upgrade', 'upgrade_hmod', 'compare_modprofile', 'modernize_handoff_status', 'legacy_loader_handoff_status', 'shader_handoff_status', 'pack_handoff_status', 'upgrade_legacy_pack']);
  for (const tool of listed.result.tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(tool.description.length > 10);
  }
  for (const name of ['validate-layout', 'inspect-wasm', 'triage-modpack']) {
    const tool = listed.result.tools.find((entry) => entry.name === name);
    assert.deepEqual(tool.inputSchema.required, ['path']);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }

  const layoutParent = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-mcp-layout-'));
  t.after(() => fs.rmSync(layoutParent, { recursive: true, force: true }));
  const layoutDir = path.join(layoutParent, 'good');
  fs.mkdirSync(layoutDir);
  fs.writeFileSync(path.join(layoutDir, 'horizon-mod.toml'), 'id = "sample_port"\nname = "Sample Port"\nversion = "1.0.0"\n');
  const layout = await server.request('tools/call', { name: 'validate-layout', arguments: { path: layoutDir } });
  const layoutData = JSON.parse(parseToolText(layout));
  assert.equal(layoutData.kind, 'horizon-port-hmod-layout');
  assert.equal(layoutData.valid, true);
  const emptyLayoutDir = path.join(layoutParent, 'empty');
  fs.mkdirSync(emptyLayoutDir);
  const invalidLayout = await server.request('tools/call', { name: 'validate-layout', arguments: { path: emptyLayoutDir } });
  const invalidLayoutData = JSON.parse(parseToolText(invalidLayout));
  assert.equal(invalidLayoutData.valid, false);
  assert.ok(invalidLayoutData.errors.some((issue) => issue.code === 'HMOD_MANIFEST_MISSING'));

  const wasmFile = path.join(layoutParent, 'sample.wasm');
  fs.writeFileSync(wasmFile, Buffer.from(WASM_FIXTURE_HEX, 'hex'));
  const wasm = await server.request('tools/call', { name: 'inspect-wasm', arguments: { path: wasmFile } });
  const wasmData = JSON.parse(parseToolText(wasm));
  assert.equal(wasmData.kind, 'horizon-port-wasm-inventory');
  assert.deepEqual(wasmData.summary.importModules, ['env']);
  const corruptWasm = path.join(layoutParent, 'corrupt.wasm');
  fs.writeFileSync(corruptWasm, 'not wasm');
  const corrupt = await server.request('tools/call', { name: 'inspect-wasm', arguments: { path: corruptWasm } });
  assert.equal(corrupt.result.isError, true);
  assert.match(corrupt.result.content[0].text, /Not a wasm module/);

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

test('Content-Length framed initialize, tools/list and tool call', async (t) => {
  const server = startServer(t, { framing: 'content-length' });

  const initialize = await server.request('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'horizon-port-kit-test', version: '0.1.0' },
  });
  assert.equal(initialize.jsonrpc, '2.0');
  assert.equal(initialize.result.protocolVersion, '2025-06-18');
  assert.equal(initialize.result.serverInfo.name, 'horizon-port-kit');
  assert.ok(initialize.result.capabilities.tools);
  assert.equal(initialize.error, undefined);

  server.notify('notifications/initialized', {});

  const listed = await server.request('tools/list', {});
  assert.ok(listed.result.tools.some((tool) => tool.name === 'inspect'));
  for (const tool of listed.result.tools) {
    assert.equal(tool.inputSchema.type, 'object');
  }

  const inspect = await server.request('tools/call', { name: 'inspect', arguments: { input: FIXTURE } });
  const inspectData = JSON.parse(parseToolText(inspect));
  assert.equal(inspectData.metadata.id, 'samplecraft');
  assert.equal(inspectData.metadata.loader, 'fabric');

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assert.ok(server.messages.length >= 3);
  assert.deepEqual([...new Set(server.framings)], ['content-length']);
  assert.match(server.stdoutRaw, /^Content-Length: \d+\r\n\r\n\{/);
});

test('Content-Length framing parses coalesced, split and multi-byte messages', async (t) => {
  const server = startServer(t, { framing: 'content-length' });

  // Two frames in one write.
  server.writeRaw(Buffer.concat([
    frameMessage({ jsonrpc: '2.0', id: 701, method: 'tools/list', params: {} }),
    frameMessage({ jsonrpc: '2.0', id: 702, method: 'ping', params: {} }),
  ]));
  const listed = await server.waitFor((message) => message.id === 701);
  assert.ok(listed.result.tools.length > 0);
  const ping = await server.waitFor((message) => message.id === 702);
  assert.deepEqual(ping.result, {});

  // One frame split across writes, with a multi-byte UTF-8 body in the reply.
  const raw = frameMessage({
    jsonrpc: '2.0',
    id: 703,
    method: 'tools/call',
    params: { name: 'missing-é', arguments: {} },
  });
  server.writeRaw(raw.subarray(0, 12));
  await new Promise((resolve) => setImmediate(resolve));
  server.writeRaw(raw.subarray(12));
  const failed = await server.waitFor((message) => message.id === 703);
  assert.equal(failed.error.code, -32602);
  assert.match(failed.error.message, /missing-é/);

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.deepEqual([...new Set(server.framings)], ['content-length']);
});

test('framing is detected per message', async (t) => {
  const server = startServer(t);

  const initialize = await server.request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
  });
  assert.equal(initialize.result.protocolVersion, '2024-11-05');

  server.writeRaw(frameMessage({ jsonrpc: '2.0', id: 901, method: 'ping', params: {} }));
  const ping = await server.waitFor((message) => message.id === 901);
  assert.deepEqual(ping.result, {});

  assert.deepEqual(server.framings, ['line', 'content-length']);
  const exitCode = await server.close();
  assert.equal(exitCode, 0);
});

test('malformed Content-Length framing returns protocol errors without crashing', async (t) => {
  const server = startServer(t, { framing: 'content-length' });

  server.writeRaw('Content-Length: nope\r\n\r\n');
  const badHeader = await server.waitFor((message) => message.error?.code === -32700);
  assert.equal(badHeader.id, null);
  assert.match(badHeader.error.message, /invalid Content-Length header/);

  server.writeRaw('Content-Length: 4\r\n\r\nnope');
  const badBody = await server.waitFor((message) => message.error?.message.includes('invalid JSON body'));
  assert.equal(badBody.id, null);

  server.writeRaw('Content-Type: application/json\r\n\r\n');
  const missingLength = await server.waitFor((message) => message.error?.message.includes('missing Content-Length'));
  assert.equal(missingLength.id, null);

  server.writeRaw('Content-Length: 40\r\n\r\n{"jsonrpc":"2.0"');
  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  const truncated = await server.waitFor((message) => message.error?.message.includes('truncated'));
  assert.equal(truncated.id, null);
  assert.deepEqual([...new Set(server.framings)], ['content-length']);
});

test('initialize echoes supported protocol versions and falls back to the default', async (t) => {
  const server = startServer(t);

  const unknown = await server.request('initialize', { protocolVersion: '1999-01-01', capabilities: {} });
  assert.equal(unknown.result.protocolVersion, '2025-06-18');

  const older = await server.request('initialize', { protocolVersion: '2024-11-05', capabilities: {} });
  assert.equal(older.result.protocolVersion, '2024-11-05');

  const missing = await server.request('initialize', { capabilities: {} });
  assert.equal(missing.result.protocolVersion, '2025-06-18');

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});

test('unknown methods return -32601 and notifications produce no response', async (t) => {
  const server = startServer(t);

  const initialize = await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  assert.equal(initialize.error, undefined);

  server.notify('notifications/initialized', {});
  server.notify('notifications/unknown-method', {});
  const ping = await server.request('ping', {});
  assert.deepEqual(ping.result, {});
  // Both notifications were silent: only the initialize and ping replies exist.
  assert.equal(server.messages.length, 2);
  assert.ok(server.messages.every((message) => !('method' in message)));

  const unknownMethod = await server.request('resources/subscribe', { uri: 'horizon://x' });
  assert.equal(unknownMethod.error.code, -32601);
  assert.match(unknownMethod.error.message, /Method not found/);
  assert.equal(unknownMethod.jsonrpc, '2.0');

  server.notify('notifications/another-unknown', {});
  const pingAgain = await server.request('ping', {});
  assert.deepEqual(pingAgain.result, {});
  assert.equal(server.messages.filter((message) => message.id === undefined || message.id === null).length, 0);

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});

test('tool argument validation fails cleanly and unknown tools return -32602', async (t) => {
  const server = startServer(t);
  await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });

  const call = (name, args) => server.request('tools/call', { name, arguments: args });

  const unknownTool = await call('nope', {});
  assert.equal(unknownTool.error.code, -32602);
  assert.match(unknownTool.error.message, /Unknown tool/);

  for (const name of ['inspect', 'classify', 'report']) {
    const response = await call(name, {});
    assert.equal(response.result.isError, true, `${name} should reject missing input`);
    assert.match(response.result.content[0].text, /Missing required string argument: input/);
  }

  for (const name of ['validate-layout', 'inspect-wasm', 'triage-modpack']) {
    const response = await call(name, {});
    assert.equal(response.result.isError, true, `${name} should reject missing path`);
    assert.match(response.result.content[0].text, /Missing required string argument: path/);
  }

  const extractNoInput = await call('extract', {});
  assert.equal(extractNoInput.result.isError, true);
  assert.match(extractNoInput.result.content[0].text, /Missing required string argument: input/);

  const extractNoOut = await call('extract', { input: FIXTURE });
  assert.equal(extractNoOut.result.isError, true);
  assert.match(extractNoOut.result.content[0].text, /Missing required string argument: out/);

  const parityNoAction = await call('parity', {});
  assert.equal(parityNoAction.result.isError, true);
  assert.match(parityNoAction.result.content[0].text, /parity action must be "plan" or "compare"/);

  const parityBadAction = await call('parity', { action: 'check', input: FIXTURE });
  assert.equal(parityBadAction.result.isError, true);
  assert.match(parityBadAction.result.content[0].text, /parity action must be "plan" or "compare"/);

  const parityPlanNoInput = await call('parity', { action: 'plan' });
  assert.equal(parityPlanNoInput.result.isError, true);
  assert.match(parityPlanNoInput.result.content[0].text, /Missing required string argument: input/);

  const compareNoPlan = await call('parity', { action: 'compare' });
  assert.equal(compareNoPlan.result.isError, true);
  assert.match(compareNoPlan.result.content[0].text, /requires plan or planPath/);

  const compareNoEvidence = await call('parity', { action: 'compare', plan: { rows: [] } });
  assert.equal(compareNoEvidence.result.isError, true);
  assert.match(compareNoEvidence.result.content[0].text, /requires evidence or evidencePath/);

  const invalidLimit = await call('search', { query: 'registry', limit: 0 });
  assert.equal(invalidLimit.result.isError, true);
  assert.match(invalidLimit.result.content[0].text, /local mod limit must be a positive integer or null/);

  // search declares query required but accepts an empty string, which matches
  // every entry. Non-integer or out-of-range options are rejected, not ignored.
  const searchNoQuery = await call('search', {});
  assert.equal(searchNoQuery.result.isError, true);
  assert.match(searchNoQuery.result.content[0].text, /Missing required string argument: query/);
  const searchEmpty = await call('search', { query: '' });
  assert.equal(searchEmpty.result.isError, false);
  assert.equal(JSON.parse(parseToolText(searchEmpty)).kind, 'horizon-port-search');
  for (const args of [
    { query: 'x', limit: 'many' },
    { query: 'x', launcherTimeout: 0 },
    { query: 'x', onlineLimit: 26 },
  ]) {
    const response = await call('search', args);
    assert.equal(response.result.isError, true, `search should reject ${JSON.stringify(args)}`);
  }
  const envNoVersions = await call('env', { runVersions: false });
  assert.equal(envNoVersions.result.isError, false);
  assert.equal(JSON.parse(parseToolText(envNoVersions)).kind, 'horizon-port-env-probe');

  for (const args of [
    { action: 'publish' },
    { action: 'hooks' },
    { action: 'sdk-diff', fromBuild: 'b1' },
    { action: 'use-jar' },
  ]) {
    const response = await call('build', args);
    assert.equal(response.result.isError, true, `build should reject ${JSON.stringify(args)}`);
  }
  const badLauncher = await call('launcher', { action: 'native-build' });
  assert.equal(badLauncher.result.isError, true);

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});

test('CLI --json and MCP tool results are deep-equal', async (t) => {
  const server = startServer(t);
  await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  server.notify('notifications/initialized', {});

  const mcpJson = async (name, args) => JSON.parse(parseToolText(await server.request('tools/call', { name, arguments: args })));

  assert.deepEqual(await mcpJson('inspect', { input: FIXTURE }), runCliJson(['inspect', FIXTURE, '--json']));
  assert.deepEqual(await mcpJson('classify', { input: FIXTURE }), runCliJson(['classify', FIXTURE, '--json']));

  const cliPlan = runCliJson(['parity', 'plan', FIXTURE, '--json']);
  assert.deepEqual(await mcpJson('parity', { action: 'plan', input: FIXTURE }), cliPlan);

  // parity compare through file paths: the plan and evidence are written once
  // and read by both the CLI and the MCP server.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-mcp-parity-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const planPath = path.join(temp, 'plan.json');
  fs.writeFileSync(planPath, `${JSON.stringify(cliPlan, null, 2)}\n`, 'utf8');
  const evidencePath = path.join(temp, 'evidence.txt');
  fs.writeFileSync(evidencePath, `${cliPlan.rows.map((row) => `PASS ${row.id} | cli mcp parity`).join('\n')}\n`, 'utf8');
  const cliCompare = runCliJson(['parity', 'compare', planPath, evidencePath, '--json']);
  const mcpCompare = await mcpJson('parity', { action: 'compare', planPath, evidencePath });
  assert.deepEqual(mcpCompare, cliCompare);
  assert.equal(mcpCompare.achieved, true);
  assert.equal(mcpCompare.result, 'PARITY ACHIEVED');

  assert.deepEqual(
    await mcpJson('search', { query: 'registry', roots: [FIXTURE] }),
    runCliJson(['search', 'registry', '--root', FIXTURE, '--json']),
  );
  assert.deepEqual(await mcpJson('env', { runVersions: false }), runCliJson(['env', '--no-versions', '--json']));

  const missingCargo = path.join(temp, 'missing-cargo');
  assert.deepEqual(
    await mcpJson('build', { action: 'build', cargoPath: missingCargo }),
    runCliJson(['build', '--cargo', missingCargo, '--json']),
  );
  assert.deepEqual(
    await mcpJson('build', { action: 'hooks', query: 'PlayerTick', all: true, cargoPath: missingCargo }),
    runCliJson(['build', 'hooks', '--query', 'PlayerTick', '--all', '--cargo', missingCargo, '--json']),
  );
  assert.deepEqual(
    await mcpJson('build', { action: 'fits', modPath: 'sample.hmod', builds: ['n1', 'n2'], cargoPath: missingCargo }),
    runCliJson(['build', 'fits', '--mod', 'sample.hmod', '--build', 'n1', '--build', 'n2', '--cargo', missingCargo, '--json']),
  );
  assert.deepEqual(
    await mcpJson('build', { action: 'sdk-diff', fromBuild: 'b1', toBuild: 'b2', cargoPath: missingCargo }),
    runCliJson(['build', 'sdk-diff', '--from', 'b1', '--to', 'b2', '--cargo', missingCargo, '--json']),
  );
  assert.deepEqual(
    await mcpJson('build', { action: 'use-jar', jarPath: 'sample.jar', take: ['assets/sample'], cargoPath: missingCargo }),
    runCliJson(['build', 'use-jar', '--jar', 'sample.jar', '--take', 'assets/sample', '--cargo', missingCargo, '--json']),
  );
  const missingLauncher = path.join(temp, 'missing-launcher');
  assert.deepEqual(
    await mcpJson('launcher', { action: 'versions', installed: true, launcherPath: missingLauncher }),
    runCliJson(['launcher', 'versions', '--installed', '--launcher', missingLauncher, '--json']),
  );

  // Layout and wasm tools return the same documents as the CLI --json modes,
  // including the invalid layout that the CLI prints with exit code 1.
  const goodLayout = path.join(temp, 'good-layout');
  fs.mkdirSync(goodLayout);
  fs.writeFileSync(path.join(goodLayout, 'horizon-mod.toml'), 'id = "sample_port"\nname = "Sample Port"\nversion = "1.0.0"\n');
  assert.deepEqual(
    await mcpJson('validate-layout', { path: goodLayout }),
    runCliJson(['validate-layout', goodLayout, '--json']),
  );
  const badLayout = path.join(temp, 'bad-layout');
  fs.mkdirSync(badLayout);
  assert.deepEqual(
    await mcpJson('validate-layout', { path: badLayout }),
    runCliJsonWithStatus(['validate-layout', badLayout, '--json'], 1),
  );

  const wasmPath = path.join(temp, 'sample.wasm');
  fs.writeFileSync(wasmPath, Buffer.from(WASM_FIXTURE_HEX, 'hex'));
  assert.deepEqual(await mcpJson('inspect-wasm', { path: wasmPath }), runCliJson(['inspect-wasm', wasmPath, '--json']));

  const packManifest = path.join(temp, 'modrinth.index.json');
  fs.writeFileSync(packManifest, JSON.stringify({
    formatVersion: 1,
    game: 'minecraft',
    versionId: '1.0.0',
    name: 'Parity Pack',
    files: [
      { path: 'mods/remote.jar', downloads: ['https://example.invalid/remote.jar'] },
    ],
  }), 'utf8');
  assert.deepEqual(
    await mcpJson('triage-modpack', { path: packManifest }),
    runCliJson(['triage-modpack', packManifest, '--json']),
  );

  const scaffoldMcpOut = path.join(temp, 'scaffold-out');
  const scaffoldCliOut = path.join(temp, 'scaffold-out');
  const mcpScaffold = await mcpJson('scaffold', { input: FIXTURE, out: scaffoldMcpOut, kind: 'native' });
  const cliScaffold = runCliJson(['scaffold', FIXTURE, '--out', scaffoldCliOut, '--kind', 'native', '--force', '--json']);
  assert.deepEqual(mcpScaffold, cliScaffold);

  const migrateOut = path.join(temp, 'migrate-out');
  const mcpMigrate = await mcpJson('migrate-data', { input: FIXTURE, out: migrateOut });
  const cliMigrate = runCliJson(['migrate-data', FIXTURE, '--out', migrateOut, '--force', '--json']);
  assert.deepEqual(mcpMigrate, cliMigrate);

  const transpileOut = path.join(temp, 'transpile-out');
  const mcpTranspile = await mcpJson('transpile', { input: FIXTURE, out: transpileOut });
  const cliTranspile = runCliJson(['transpile', FIXTURE, '--out', transpileOut, '--force', '--json']);
  assert.deepEqual(mcpTranspile, cliTranspile);

  // decompile parity: gate-refused restrictive mod and allowed MIT mod
  const arrMod = path.join(temp, 'arr-decomp');
  fs.mkdirSync(arrMod, { recursive: true });
  fs.writeFileSync(path.join(arrMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'arrdecomp',
    version: '1.0.0',
    license: 'All Rights Reserved',
  }));
  const arrOut = path.join(temp, 'arr-decomp-out');
  const mcpDecompBlocked = await mcpJson('decompile', { input: arrMod, out: arrOut });
  const cliDecompBlocked = runCliJsonWithStatus(['decompile', arrMod, '--out', arrOut, '--json'], 1);
  assert.deepEqual(mcpDecompBlocked, cliDecompBlocked);
  assert.equal(mcpDecompBlocked.gate.requiresUsagePrompt, true);

  const mitMod = path.join(temp, 'mit-decomp');
  fs.mkdirSync(mitMod, { recursive: true });
  fs.writeFileSync(path.join(mitMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'mitdecomp',
    version: '1.0.0',
    license: 'MIT',
  }));
  const mitOut = path.join(temp, 'mit-decomp-out');
  const mcpDecompOk = await mcpJson('decompile', { input: mitMod, out: mitOut });
  const cliDecompOk = runCliJson(['decompile', mitMod, '--out', mitOut, '--force', '--json']);
  assert.deepEqual(mcpDecompOk, cliDecompOk);

  const transpileDecompOut = path.join(temp, 'transpile-decomp-out');
  const mcpTranspileDecomp = await mcpJson('transpile', { input: mitMod, out: transpileDecompOut, decompile: true });
  const cliTranspileDecomp = runCliJson(['transpile', mitMod, '--out', transpileDecompOut, '--decompile', '--force', '--json']);
  assert.deepEqual(mcpTranspileDecomp, cliTranspileDecomp);

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});

test('mcp shader tool matches CLI --json output across all actions', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-mcp-shader-'));
  const irisFixture = path.join(ROOT, 'test', 'fixtures', 'shaders', 'iris-sample');
  const hshaderFixture = path.join(ROOT, 'test', 'fixtures', 'shaders', 'hshader-sample');
  const server = startServer(t);
  try {
    await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const mcpJson = async (args) => {
      const res = await server.request('tools/call', { name: 'shader', arguments: args });
      assert.equal(res.error, undefined);
      assert.equal(res.result.isError, false);
      return JSON.parse(res.result.content[0].text);
    };

    assert.deepEqual(
      await mcpJson({ action: 'inspect', input: irisFixture }),
      runCliJson(['shader', 'inspect', irisFixture, '--json']),
    );
    assert.deepEqual(
      await mcpJson({ action: 'validate', input: hshaderFixture }),
      runCliJson(['shader', 'validate', hshaderFixture, '--json']),
    );
    assert.deepEqual(
      await mcpJson({ action: 'parity', input: irisFixture }),
      runCliJson(['shader', 'parity', irisFixture, '--json']),
    );

    const outMcp = path.join(temp, 'out-mcp');
    const outCli = path.join(temp, 'out-cli');
    assert.deepEqual(
      await mcpJson({ action: 'convert', input: irisFixture, out: outMcp, id: 'iris_sample' }),
      runCliJson(['shader', 'convert', irisFixture, '--out', outCli, '--id', 'iris_sample', '--json']),
    );

    const exitCode = await server.close();
    assert.equal(exitCode, 0);
    assert.equal(server.stderr, '');
    assertJsonRpcOnly(server);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('MCP resourcepack tool deep-equals CLI --json output across inspect, validate, migrate and parity (#213)', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-rp-mcp-'));
  const legacyFixture = path.join(ROOT, 'test', 'fixtures', 'resourcepacks', 'legacy-1-21');
  const sampleFixture = path.join(ROOT, 'test', 'fixtures', 'resourcepacks', 'sample-26-3');
  const server = startServer(t);
  try {
    await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    const mcpJson = async (args) => {
      const res = await server.request('tools/call', { name: 'resourcepack', arguments: args });
      assert.equal(res.error, undefined);
      assert.equal(res.result.isError, false);
      return JSON.parse(res.result.content[0].text);
    };

    assert.deepEqual(
      await mcpJson({ action: 'inspect', input: sampleFixture }),
      runCliJson(['resourcepack', 'inspect', sampleFixture, '--json']),
    );
    assert.deepEqual(
      await mcpJson({ action: 'validate', input: sampleFixture }),
      runCliJson(['resourcepack', 'validate', sampleFixture, '--json']),
    );
    assert.deepEqual(
      await mcpJson({ action: 'parity', input: sampleFixture }),
      runCliJson(['resourcepack', 'parity', sampleFixture, '--json']),
    );

    const outMcp = path.join(temp, 'out-mcp');
    const outCli = path.join(temp, 'out-cli');
    assert.deepEqual(
      await mcpJson({ action: 'migrate', input: legacyFixture, out: outMcp, targetFormat: 75 }),
      runCliJson(['resourcepack', 'migrate', legacyFixture, '--out', outCli, '--target-format', '75', '--json']),
    );

    const exitCode = await server.close();
    assert.equal(exitCode, 0);
    assert.equal(server.stderr, '');
    assertJsonRpcOnly(server);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('startServer fails fast when test context t is omitted', () => {
  assert.throws(() => startServer(), TypeError);
  assert.throws(() => startServer(null), TypeError);
});

test('MCP datapack tool matches CLI JSON output for inspect, upgrade, package, and parity (#221)', async (t) => {
  const server = startServer(t);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-dp-mcp-'));
  try {
    const dpFixture = path.join(ROOT, 'test', 'fixtures', 'datapacks', 'legacy-26-2');
    const mcpJson = async (args) => {
      const resp = await server.request('tools/call', { name: 'datapack', arguments: args });
      assert.ok(!resp.result.isError, resp.result.content[0].text);
      return JSON.parse(resp.result.content[0].text);
    };

    assert.deepEqual(
      await mcpJson({ action: 'inspect', input: dpFixture }),
      runCliJson(['datapack', 'inspect', dpFixture, '--json']),
    );
    assert.deepEqual(
      await mcpJson({ action: 'parity', input: dpFixture }),
      runCliJson(['datapack', 'parity', dpFixture, '--json']),
    );

    const outMcp = path.join(temp, 'up-mcp');
    const outCli = path.join(temp, 'up-cli');
    assert.deepEqual(
      await mcpJson({ action: 'upgrade', input: dpFixture, out: outMcp }),
      runCliJson(['datapack', 'upgrade', dpFixture, '--out', outCli, '--json']),
    );

    const pkgMcp = path.join(temp, 'pkg-mcp');
    const pkgCli = path.join(temp, 'pkg-cli');
    assert.deepEqual(
      await mcpJson({ action: 'package', input: outMcp, out: pkgMcp }),
      runCliJson(['datapack', 'package', outCli, '--out', pkgCli, '--json']),
    );

    const exitCode = await server.close();
    assert.equal(exitCode, 0);
    assert.equal(server.stderr, '');
    assertJsonRpcOnly(server);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('MCP upgrade_mc tool deep-equals CLI --json output (#232)', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-mv-mcp-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const legacyMod = path.join(temp, 'legacy-1-12-2');
  fs.mkdirSync(legacyMod, { recursive: true });
  fs.writeFileSync(path.join(legacyMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'legacymcp',
    version: '1.0.0',
    license: 'MIT',
    depends: { minecraft: '1.12.2' },
  }));
  fs.writeFileSync(path.join(legacyMod, 'Legacy.java'), 'import net.minecraft.world.World;\n');

  const server = startServer(t);
  await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  const res = await server.request('tools/call', {
    name: 'upgrade_mc',
    arguments: { input: legacyMod, targetHorizon: '26.3' },
  });
  assert.equal(res.error, undefined);
  assert.equal(res.result.isError, false);
  const mcpDoc = JSON.parse(res.result.content[0].text);
  const cliDoc = runCliJson(['upgrade-mc', legacyMod, '--target-horizon', '26.3', '--json']);
  assert.deepEqual(mcpDoc, cliDoc);

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});

test('startServer fails fast when MCP server exits early with a syntax error', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-mcp-failfast-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const broken = path.join(temp, 'broken-mcp.mjs');
  fs.writeFileSync(broken, 'function oops( {');

  const server = startServer(t, { serverPath: broken });
  await assert.rejects(
    () => server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} }),
    /MCP server exited early \(code=1, signal=null\); stderr=.*SyntaxError/s,
  );
  // Subsequent requests after early exit also reject immediately.
  await assert.rejects(
    () => server.request('tools/list', {}),
    /MCP server exited early/,
  );
});

test('CLI and MCP return deep-equal results across legacy-loader fixtures (#251)', async (t) => {
  const server = startServer(t);
  await server.request('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  server.notify('notifications/initialized', {});
  const mcpJson = async (name, args) => JSON.parse(parseToolText(await server.request('tools/call', { name, arguments: args })));

  const fixturePath = path.join(ROOT, 'test', 'fixtures', 'legacy-loaders', 'forge-legacy-1.12');
  assert.deepEqual(await mcpJson('inspect', { input: fixturePath }), runCliJson(['inspect', fixturePath, '--json']));
  assert.deepEqual(await mcpJson('classify', { input: fixturePath }), runCliJson(['classify', fixturePath, '--json']));

  const paperPath = path.join(ROOT, 'test', 'fixtures', 'legacy-loaders', 'paper-1.21');
  assert.deepEqual(await mcpJson('inspect', { input: paperPath }), runCliJson(['inspect', paperPath, '--json']));
  assert.deepEqual(await mcpJson('classify', { input: paperPath }), runCliJson(['classify', paperPath, '--json']));

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-legacy-handoff-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const handoffPath = path.join(temp, 'LEGACY_LOADER_HANDOFF.json');
  fs.writeFileSync(handoffPath, JSON.stringify({
    schemaVersion: 1,
    kind: 'horizon-port-legacy-loader-handoff',
    items: [{ id: 'coremod:test', bucket: 'coremod-asm' }],
  }));
  assert.deepEqual(
    await mcpJson('legacy_loader_handoff_status', { handoffPath, workspaceDir: temp }),
    runCliJson(['legacy-loader-handoff-status', handoffPath, temp, '--json']),
  );

  const exitCode = await server.close();
  assert.equal(exitCode, 0);
  assert.equal(server.stderr, '');
  assertJsonRpcOnly(server);
});
