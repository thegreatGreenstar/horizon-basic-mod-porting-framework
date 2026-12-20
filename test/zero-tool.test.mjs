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
import { decompileMod, decompileToText, probeHorizonEnv, probeHorizonEnvToText, remapModJar, runHorizonDatapackUpgrade, runHorizonLauncherCommand, runHorizonModCommand, runHorizonShaderCommand, runOptionalNagaBackend, runTreeSitterAdapter, searchRegistry, transpileMod, validateResourcePackBudgets } from '../src/core.mjs';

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

function makeMinimalClassBytes(internalName, superName = 'java/lang/Object') {
  const utf8 = (str) => {
    const b = Buffer.from(str, 'utf8');
    const out = Buffer.alloc(3 + b.length);
    out.writeUInt8(1, 0);
    out.writeUInt16BE(b.length, 1);
    b.copy(out, 3);
    return out;
  };
  const classRef = (index) => {
    const out = Buffer.alloc(3);
    out.writeUInt8(7, 0);
    out.writeUInt16BE(index, 1);
    return out;
  };
  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(65, 6);
  header.writeUInt16BE(5, 8); // 4 entries: 1=thisUtf8, 2=thisClass, 3=superUtf8, 4=superClass
  const trailer = Buffer.alloc(12);
  trailer.writeUInt16BE(0x0021, 0); // public super
  trailer.writeUInt16BE(2, 2); // this_class
  trailer.writeUInt16BE(4, 4); // super_class
  trailer.writeUInt16BE(0, 6); // interfaces_count
  trailer.writeUInt16BE(0, 8); // fields_count
  trailer.writeUInt16BE(0, 10); // methods_count
  const attrCount = Buffer.alloc(2);
  return Buffer.concat([header, utf8(internalName), classRef(1), utf8(superName), classRef(3), trailer, attrCount]);
}

function makeStoredJar(filePath, entries) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let crc = 0xffffffff;
    for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  fs.writeFileSync(filePath, Buffer.concat([...locals, ...centrals, eocd]));
}

test('decompileMod and transpileMod fall back cleanly to pure-JS classfile metadata without a JVM (#301)', (t) => {
  const home = tempDir(t);
  const outRoot = tempDir(t);
  const env = zeroToolEnv(home);
  const jarPath = path.join(outRoot, 'synth-bytecode.jar');
  makeStoredJar(jarPath, [
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({ schemaVersion: 1, id: 'synthbyte', version: '1.0.0', name: 'SynthByte', license: 'MIT' }),
    },
    {
      name: 'com/example/synth/Main.class',
      data: makeMinimalClassBytes('com/example/synth/Main'),
    },
  ]);

  // Default call preserves blocked status while attaching pure-JS metadata summary.
  const blockedRes = decompileMod(jarPath, path.join(outRoot, 'decomp-default'), { env, force: true });
  assert.equal(blockedRes.status, 'blocked');
  assert.equal(blockedRes.classfileFallback.mode, 'classfile-metadata');
  assert.equal(blockedRes.classfileFallback.coverage, 'metadata-only');
  assert.equal(blockedRes.classfileFallback.methodBodiesRecovered, false);
  assert.equal(blockedRes.classfileFallback.classCount, 1);
  assert.equal(blockedRes.classfileFallback.entries[0].thisClass, 'com/example/synth/Main');

  // Opt-in classfileFallback writes deterministic .classmeta.txt and classfile-summary.json.
  const out1 = path.join(outRoot, 'decomp-fb-1');
  const out2 = path.join(outRoot, 'decomp-fb-2');
  const fb1 = decompileMod(jarPath, out1, { env, classfileFallback: true, force: true });
  const fb2 = decompileMod(jarPath, out2, { env, classfileFallback: true, force: true });
  assert.equal(fb1.status, 'partial');
  assert.equal(fb1.backend, 'classfile-metadata');
  assert.equal(fb1.classfileFallback.methodBodiesRecovered, false);
  assert.deepEqual(fb1.digests, fb2.digests);
  assert.ok(fb1.files.includes('classfile-summary.json'));
  assert.ok(fb1.files.includes('com/example/synth/Main.classmeta.txt'));
  const text = decompileToText(fb1);
  assert.match(text, /Fallback: mode=classfile-metadata, coverage=metadata-only/);
  assert.match(text, /methodBodiesRecovered=no/);

  // transpileMod consumes the partial fallback and marks unrecovered method bodies unresolved.
  const tpRes = transpileMod(jarPath, path.join(outRoot, 'transpile-fb'), {
    decompile: true,
    env,
    force: true,
  });
  assert.equal(tpRes.decompilation.status, 'partial');
  assert.equal(tpRes.decompilation.classfileFallback.methodBodiesRecovered, false);
  assert.ok(tpRes.unresolvedItems.some((u) => u.kind === 'bytecode' && /methodBodiesRecovered=false/.test(u.reason)));
});

test('remapModJar emits structured unremapped fallback for missing mappings, remapper JAR, and JVM (#302)', (t) => {
  const home = tempDir(t);
  const outRoot = tempDir(t);
  const env = zeroToolEnv(home);
  const jarPath = path.join(outRoot, 'synth-obf.jar');
  makeStoredJar(jarPath, [
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({
        schemaVersion: 1,
        id: 'synthobf',
        version: '1.0.0',
        name: 'SynthObf',
        license: 'MIT',
        depends: { minecraft: '1.20.4' },
      }),
    },
    {
      name: 'net/minecraft/class_1234.class',
      data: makeMinimalClassBytes('net/minecraft/class_1234'),
    },
  ]);

  const outJar = path.join(outRoot, 'remapped.jar');
  const noMappings = remapModJar(jarPath, outJar, { env });
  assert.equal(noMappings.status, 'skipped');
  assert.equal(noMappings.reason, 'missing-mappings');
  assert.equal(noMappings.fallback.mode, 'unremapped-passthrough');
  assert.equal(noMappings.fallback.symbolsVerified, false);
  assert.equal(noMappings.fallback.missingTool, 'mappings-file');
  assert.equal(noMappings.fallback.preservedClasses, 1);

  const mappingsFile = path.join(outRoot, 'mappings.tiny');
  fs.writeFileSync(mappingsFile, 'tiny\t2\t0\tintermediary\tnamed\n', 'utf8');
  const noRemapper = remapModJar(jarPath, outJar, { env, mappings: mappingsFile });
  assert.equal(noRemapper.status, 'skipped');
  assert.equal(noRemapper.reason, 'missing-remapper');
  assert.equal(noRemapper.fallback.missingTool, 'remapper-jar');
  assert.equal(noRemapper.fallback.symbolsVerified, false);

  const remapperJar = path.join(outRoot, 'tiny-remapper.jar');
  fs.writeFileSync(remapperJar, 'placeholder', 'utf8');
  const noJava1 = remapModJar(jarPath, outJar, { env, mappings: mappingsFile, remapperJar });
  const noJava2 = remapModJar(jarPath, outJar, { env, mappings: mappingsFile, remapperJar });
  assert.equal(noJava1.status, 'skipped');
  assert.equal(noJava1.reason, 'missing-java');
  assert.equal(noJava1.fallback.missingTool, 'java');
  assert.equal(noJava1.fallback.symbolsVerified, false);
  assert.equal(noJava1.report, noJava2.report);
});

test('AST and shader helpers return structured static-only fallbacks when optional tools are absent (#303)', (t) => {
  const home = tempDir(t);
  const env = zeroToolEnv(home);

  const ts = runTreeSitterAdapter('public class Foo {}', 'Foo.java', { env });
  assert.equal(ts.ok, false);
  assert.equal(ts.backend, 'builtin');
  assert.equal(ts.fallback.mode, 'java-ast');
  assert.equal(ts.fallback.missingTool, 'tree-sitter');

  const naga = runOptionalNagaBackend(path.join(home, 'shader.wgsl'), { env });
  assert.equal(naga.status, 'blocked');
  assert.equal(naga.backend, 'builtin');
  assert.equal(naga.fallback.mode, 'pure-js-static');
  assert.equal(naga.fallback.compilerVerified, false);
  assert.equal(naga.fallback.missingTool, 'naga');
  assert.deepEqual(naga.fallback.skippedChecks, ['naga-compile', 'wgsl-typecheck']);

  const hshader = runHorizonShaderCommand('check', home, { env });
  assert.equal(hshader.status, 'blocked');
  assert.equal(hshader.fallback.mode, 'pure-js-static');
  assert.equal(hshader.fallback.compilerVerified, false);
  assert.equal(hshader.fallback.missingTool, 'horizon-shader');
  assert.deepEqual(hshader.fallback.skippedChecks, ['horizon-shader-check']);

  // CLI and MCP shader check agree with empty PATH.
  const cliRes = runCli(['shader', 'check', home, '--json'], env);
  const cliJson = JSON.parse(cliRes.stdout);
  assert.equal(cliJson.status, 'blocked');
  assert.deepEqual(cliJson.fallback, hshader.fallback);

  const mcpRes = runMcpCalls([{ name: 'shader', arguments: { action: 'check', input: home } }], env);
  const mcpJson = JSON.parse(mcpRes.find((m) => m.id === 1).result.content[0].text);
  assert.deepEqual(mcpJson, cliJson);
});

test('pack, build, launcher, and search degrade cleanly without Horizon toolchain, ffprobe, or network (#304)', (t) => {
  const home = tempDir(t);
  const outRoot = tempDir(t);
  const env = zeroToolEnv(home);

  const dpRes = runHorizonDatapackUpgrade(SAMPLE_MOD, path.join(outRoot, 'dp-out'), { env });
  assert.equal(dpRes.status, 'blocked');
  assert.equal(dpRes.fallback.mode, 'builtin-upgrader');
  assert.equal(dpRes.fallback.missingTool, 'horizon-port-pack-cli');

  const buildRes = runHorizonModCommand({ action: 'check', env, modPath: SAMPLE_MOD });
  assert.equal(buildRes.status, 'blocked');
  assert.match(buildRes.blockedReason, /cargo/);

  const launchRes = runHorizonLauncherCommand({ action: 'versions', env });
  assert.equal(launchRes.status, 'blocked');
  assert.match(launchRes.blockedReason, /horizon-launcher/);

  const searchRes = searchRegistry('block', { roots: [SAMPLE_MOD], env });
  assert.equal(searchRes.launcher, null);
  assert.equal(searchRes.online, null);
  assert.ok(searchRes.summary.total > 0);

  // Minimal synthetic resource pack dir validates budgets without ffprobe.
  const rpDir = path.join(outRoot, 'rp');
  fs.mkdirSync(path.join(rpDir, 'assets', 'sample', 'textures'), { recursive: true });
  fs.writeFileSync(
    path.join(rpDir, 'pack.mcmeta'),
    JSON.stringify({ pack: { pack_format: 34, description: 'Synthetic test pack' } }),
    'utf8',
  );
  const budget = validateResourcePackBudgets(rpDir, { env, useFfprobe: true });
  assert.equal(typeof budget.summary, 'object');
});
