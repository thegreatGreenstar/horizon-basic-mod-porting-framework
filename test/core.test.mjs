import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  materialize,
  inspectMod,
  readModMetadata,
  classifyMod,
  classifyInspection,
  mapJavaToHorizon,
  createParityPlan,
  planToJson,
  parityPlanToText,
  compareParity,
  compareParityToText,
  parseEvidenceText,
  extractMod,
  buildReport,
  renderReport,
  reportMod,
  searchRegistry,
  searchRegistryToText,
  listApiMappings,
  probeHorizonEnv,
  probeHorizonEnvToText,
} from '../src/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');
const JAR = path.join(ROOT, 'test', 'fixtures', 'samplecraft-1.2.3.jar');
const LOADERS = path.join(ROOT, 'test', 'fixtures', 'loaders');

function tempDir(t, prefix = 'hzk-test-') {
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

function makeFabricManifest(id, name = id) {
  return JSON.stringify({
    schemaVersion: 1,
    id,
    version: '1.0.0',
    name,
    license: 'MIT',
    environment: '*',
    entrypoints: {},
  }, null, 2);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Minimal stored-entry zip writer, so malicious entries can be built without
// checking real archives into the repository.
function makeZip(file, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data ?? '');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, directory, eocd]));
  return file;
}

// Point os.tmpdir() at a scratch directory so cleanup after a failure can be
// asserted without racing other test files over the shared system temp dir.
function useScratchTmp(t) {
  const scratch = path.join(tempDir(t), 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const keys = ['TMPDIR', 'TMP', 'TEMP'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) process.env[key] = scratch;
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  return scratch;
}

function withPath(t, value) {
  const saved = process.env.PATH;
  process.env.PATH = value;
  t.after(() => {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  });
}

test('inspectMod reads a Java fixture directory deterministically', () => {
  const first = inspectMod(FIXTURE);
  const second = inspectMod(FIXTURE);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.sourceType, 'directory');
  assert.equal(first.metadata.loader, 'fabric');
  assert.equal(first.metadata.id, 'samplecraft');
  assert.equal(first.metadata.name, 'SampleCraft');
  assert.equal(first.metadata.license, 'MIT');
  assert.equal(first.metadata.manifestPath, 'fabric.mod.json');
  assert.equal(first.resourceRoot, 'src/main/resources');
  assert.equal(first.mixins.length, 1);
  assert.equal(first.mixins[0].mixins.length, 2);
  assert.equal(first.content.assets.total, 2);
  assert.equal(first.content.data.total, 2);
  assert.equal(first.source.javaFiles, 6);
  assert.equal(first.source.kotlinFiles, 0);
  assert.ok(first.source.events.some((event) => event.kind === 'entrypoint'));
  assert.ok(first.source.events.some((event) => event.kind === 'fabric-event'));
  assert.ok(first.source.events.some((event) => event.kind === 'registry'));
  assert.ok(first.source.events.some((event) => event.kind === 'command'));
  assert.ok(first.source.events.some((event) => event.kind === 'network'));
  assert.ok(first.source.events.some((event) => event.kind === 'render'));
});

test('inspectMod reads a jar archive without leaking temp paths', () => {
  const result = inspectMod(JAR);
  assert.equal(result.sourceType, 'archive');
  assert.equal(result.metadata.loader, 'fabric');
  assert.equal(result.metadata.id, 'samplecraft');
  assert.equal(result.metadata.manifestPath, 'fabric.mod.json');
  assert.equal(result.source.javaFiles, 0);
  assert.equal(result.classes.total, 1);
  assert.equal(result.content.assets.total, 2);
  assert.equal(result.content.data.total, 2);
  assert.ok(!JSON.stringify(result).includes(path.join(os.tmpdir(), 'horizon-port-')));
});

test('readModMetadata reads legacy Forge and LiteLoader manifests', (t) => {
  const legacyForge = inspectMod(path.join(LOADERS, 'legacy-forge-mod')).metadata;
  assert.equal(legacyForge.loader, 'forge-legacy');
  assert.equal(legacyForge.manifestPath, 'mcmod.info');
  assert.equal(legacyForge.id, 'legacyforge');
  assert.equal(legacyForge.name, 'Legacy Forge Sample');
  assert.equal(legacyForge.version, '2.0.0');
  assert.equal(legacyForge.license, 'MIT');
  assert.equal(legacyForge.loaderVersion, '1.12.2');
  assert.equal(legacyForge.depends.forge, '*');
  assert.equal(legacyForge.depends.minecraft, '*');

  const liteLoader = inspectMod(path.join(LOADERS, 'liteloader-mod')).metadata;
  assert.equal(liteLoader.loader, 'liteloader');
  assert.equal(liteLoader.manifestPath, 'litemod.json');
  assert.equal(liteLoader.id, 'liteloadersample');
  assert.equal(liteLoader.name, 'LiteLoader Sample');
  assert.equal(liteLoader.version, '1.2.0');
  assert.equal(liteLoader.license, 'MIT');
  assert.equal(liteLoader.loaderVersion, '1.12.2');
  assert.deepEqual(liteLoader.mixinConfigs, ['liteloadersample.mixins.json']);
  assert.equal(liteLoader.accessWidener, 'liteloadersample.accesswidener');

  const broken = tempDir(t);
  writeFile(broken, 'mcmod.info', '{ not json');
  const brokenMeta = readModMetadata(broken);
  assert.equal(brokenMeta.loader, 'forge-legacy');
  assert.equal(brokenMeta.id, null);
  assert.equal(brokenMeta.name, null);
});

test('materialize extracts a valid synthetic archive and cleans up', (t) => {
  const dir = tempDir(t);
  const jar = makeZip(path.join(dir, 'valid.jar'), [
    { name: 'nested/file.txt', data: 'hello' },
    { name: 'top.txt', data: 'world' },
  ]);
  const mat = materialize(jar);
  assert.equal(mat.sourceType, 'archive');
  assert.equal(fs.readFileSync(path.join(mat.root, 'nested', 'file.txt'), 'utf8'), 'hello');
  const root = mat.root;
  mat.cleanup();
  assert.equal(fs.existsSync(root), false);
});

test('materialize rejects archive entries that escape the extraction directory', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const traversal = makeZip(path.join(dir, 'traversal.jar'), [
    { name: 'ok.txt', data: 'ok' },
    { name: '../escape.txt', data: 'owned' },
  ]);
  assert.throws(() => materialize(traversal), /escapes the extraction directory/);
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(fs.existsSync(path.join(dir, 'escape.txt')), false);

  const absolute = makeZip(path.join(dir, 'absolute.jar'), [{ name: '/abs.txt', data: 'x' }]);
  assert.throws(() => materialize(absolute), /absolute path/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize rejects symlink entries', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'symlink.jar'), [
    { name: 'link', data: '/etc/passwd', mode: 0o120777 },
  ]);
  assert.throws(() => materialize(jar), /symlink/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize enforces entry, per-entry and total size limits', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'limits.jar'), [
    { name: 'a.bin', data: Buffer.alloc(800) },
    { name: 'b.bin', data: Buffer.alloc(800) },
  ]);
  assert.throws(() => materialize(jar, { maxEntries: 1 }), /entry limit/);
  assert.throws(() => materialize(jar, { maxEntryBytes: 512 }), /per-entry limit/);
  assert.throws(() => materialize(jar, { maxTotalBytes: 1200 }), /total limit/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize reports a missing unzip binary and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const emptyBin = path.join(dir, 'empty-bin');
  fs.mkdirSync(emptyBin);
  withPath(t, emptyBin);
  assert.throws(() => materialize(JAR), /unzip is required/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('classifyMod identifies Partly, Works and Doesnt-run fixtures', (t) => {
  const partly = classifyMod(FIXTURE);
  assert.equal(partly.classification, 'Partly');
  assert.ok(partly.partial.includes('mixin'));
  assert.deepEqual(partly.blockers, []);

  const contentOnly = tempDir(t);
  writeFile(contentOnly, 'fabric.mod.json', makeFabricManifest('contentonly', 'Content Only'));
  writeFile(contentOnly, 'assets/contentonly/lang/en_us.json', '{"item.contentonly.ruby":"Ruby"}\n');
  writeFile(contentOnly, 'data/contentonly/recipes/ruby.json', '{"type":"minecraft:crafting_shapeless"}\n');
  const works = classifyMod(contentOnly);
  assert.equal(works.classification, 'Works');
  assert.equal(works.counts.partial, 0);
  assert.equal(works.counts.unsupported, 0);

  const blocked = tempDir(t);
  writeFile(blocked, 'fabric.mod.json', makeFabricManifest('blocked', 'Blocked'));
  writeFile(blocked, 'src/main/java/dev/example/Blocked.java', 'package dev.example;\npublic class Blocked { static { System.loadLibrary("blocked_native"); } }\n');
  const doesNotRun = classifyMod(blocked);
  assert.equal(doesNotRun.classification, "Doesn't-run");
  assert.deepEqual(doesNotRun.blockers, ['jni-native']);

  const missing = tempDir(t);
  writeFile(missing, 'Thing.java', 'public class Thing {}\n');
  const noManifest = classifyMod(missing);
  assert.equal(noManifest.classification, "Doesn't-run");
  assert.ok(noManifest.reasons.some((reason) => reason.includes('manifest')));
});

test('mapJavaToHorizon maps Java, mixin and content features to Horizon targets', () => {
  const inspection = inspectMod(FIXTURE);
  const mapping = mapJavaToHorizon(inspection);
  const ids = mapping.mappings.map((entry) => entry.id);
  for (const expected of [
    'loader-manifest',
    'java-source',
    'entrypoint',
    'registry',
    'fabric-events',
    'commands',
    'networking',
    'config',
    'keybind',
    'render',
    'mixin',
    'content-assets',
    'content-data',
  ]) {
    assert.ok(ids.includes(expected), `missing mapping ${expected}`);
  }
  const mixin = mapping.mappings.find((entry) => entry.id === 'mixin');
  assert.equal(mixin.status, 'partial');
  assert.ok(mixin.evidence.some((line) => line.includes('MixinPlayer')));
  assert.ok(mixin.evidence.some((line) => line.includes('samplecraft.mixins.json')));
  assert.equal(mapping.summary.blocking, 0);
  assert.equal(mapping.mod.id, 'samplecraft');
  const descriptors = listApiMappings();
  assert.ok(descriptors.length >= 10);
  assert.ok(descriptors.every((entry) => typeof entry.detect === 'undefined'));
});

test('extractMod writes deterministic resources, digests and report', (t) => {
  const outA = path.join(tempDir(t), 'a');
  const outB = path.join(tempDir(t), 'b');
  const first = extractMod(FIXTURE, outA);
  const second = extractMod(FIXTURE, outB);
  assert.deepEqual(first.files, second.files);
  assert.deepEqual(first.digests, second.digests);
  assert.equal(first.report, second.report);
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'assets', 'samplecraft', 'lang', 'en_us.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'data', 'samplecraft', 'recipes', 'ruby_block.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'fabric.mod.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'samplecraft.mixins.json')));
  const report = fs.readFileSync(path.join(outA, 'extraction-report.txt'), 'utf8');
  assert.equal(report, first.report);
  assert.match(report, /^sha256 [0-9a-f]{64}  assets\/samplecraft\/lang\/en_us\.json$/m);
  assert.ok(!report.includes(outA));
  assert.ok(!report.includes(ROOT));
  assert.throws(() => extractMod(FIXTURE, outA), /already exists/);
  const forced = extractMod(FIXTURE, outA, { force: true });
  assert.equal(forced.report, first.report);

  const jarOut = path.join(tempDir(t), 'jar');
  const jarExtract = extractMod(JAR, jarOut);
  assert.ok(jarExtract.files.includes('assets/samplecraft/lang/en_us.json'));
  assert.ok(jarExtract.files.includes('fabric.mod.json'));
});

test('createParityPlan and compareParity prove parity only with complete evidence', () => {
  const inspection = inspectMod(FIXTURE);
  const mapping = mapJavaToHorizon(inspection);
  const plan = createParityPlan(inspection, mapping);
  const again = createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.equal(planToJson(plan), planToJson(again));
  assert.equal(plan.schemaVersion, 1);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.equal(plan.mod.id, 'samplecraft');
  assert.ok(plan.rows.length >= 10);
  assert.equal(plan.rows[0].id, 'PAR-001');
  assert.equal(plan.summary.total, plan.rows.length);
  assert.ok(plan.rows.some((row) => row.category === 'assets'));
  assert.ok(plan.rows.some((row) => row.category === 'data'));
  assert.ok(plan.rows.some((row) => row.mappingId === 'mixin'));
  assert.ok(parityPlanToText(plan).includes('| PAR-001 |'));

  const allPass = plan.rows.map((row) => `PASS ${row.id} | scenario evidence for ${row.id}`).join('\n');
  const achieved = compareParity(plan, allPass);
  assert.equal(achieved.achieved, true);
  assert.equal(achieved.result, 'PARITY ACHIEVED');
  assert.equal(achieved.summary.pass, plan.rows.length);
  assert.equal(achieved.summary.missing, 0);
  assert.ok(compareParityToText(achieved).includes('PARITY ACHIEVED'));

  const missingOne = plan.rows.slice(1).map((row) => `PASS ${row.id} | ok`).join('\n');
  const missing = compareParity(plan, missingOne);
  assert.equal(missing.achieved, false);
  assert.equal(missing.summary.missing, 1);

  const failed = compareParity(plan, [
    `FAIL ${plan.rows[0].id} | regression observed`,
    `BLOCKED ${plan.rows[1].id} | waiting on build`,
  ].join('\n'));
  assert.equal(failed.achieved, false);
  assert.equal(failed.summary.fail, 1);
  assert.equal(failed.summary.blocked, 1);

  const emptyNote = compareParity(plan, `PASS ${plan.rows[0].id} | `);
  assert.equal(emptyNote.rows[0].status, 'invalid');
  assert.equal(emptyNote.achieved, false);

  const malformed = compareParity(plan, `${allPass}\nthis is not evidence`);
  assert.equal(malformed.achieved, false);
  assert.equal(malformed.parseErrors.length, 1);

  const duplicate = compareParity(plan, `${allPass}\nPASS ${plan.rows[0].id} | duplicate`);
  assert.equal(duplicate.achieved, false);
  assert.ok(duplicate.parseErrors.some((line) => line.includes('duplicate')));

  const extra = compareParity(plan, `${allPass}\nPASS PAR-999 | unplanned`);
  assert.equal(extra.achieved, false);
  assert.deepEqual(extra.unplanned, ['PAR-999']);

  const objectEvidence = Object.fromEntries(plan.rows.map((row) => [row.id, { status: 'pass', evidence: 'object evidence' }]));
  assert.equal(compareParity(plan, objectEvidence).achieved, true);

  const parsed = parseEvidenceText('# comment\nPASS PAR-001 | good\nFAIL PAR-002 | bad\n');
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.get('PAR-001').status, 'pass');
  assert.equal(parsed.entries.get('PAR-002').status, 'fail');

  const emptyPlan = compareParity({ rows: [] }, '');
  assert.equal(emptyPlan.achieved, false);
});

test('buildReport, renderReport and reportMod are deterministic text without timestamps', () => {
  const parts = buildReport(FIXTURE);
  const report = renderReport(parts);
  assert.equal(report, reportMod(FIXTURE));
  assert.ok(report.startsWith('# Horizon Port Report: SampleCraft (samplecraft) 1.2.3'));
  assert.ok(report.includes('## Classification'));
  assert.ok(report.includes('## API Mapping'));
  assert.ok(report.includes('## Parity Plan'));
  assert.ok(!report.includes(ROOT));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(report));
  const classification = classifyInspection(parts.inspection, parts.mapping);
  assert.equal(classification.classification, 'Partly');
});

test('searchRegistry searches API map, local mod roots and registry index', (t) => {
  const api = searchRegistry('registry');
  assert.ok(api.results.some((item) => item.kind === 'api' && item.id === 'registry'));
  assert.equal(api.summary.api, api.results.filter((item) => item.kind === 'api').length);

  const local = searchRegistry('samplecraft', { roots: [FIXTURE] });
  const mod = local.results.find((item) => item.kind === 'mod');
  assert.equal(mod.id, 'samplecraft');
  assert.equal(mod.source, 'local src/main/resources/fabric.mod.json');
  assert.match(searchRegistryToText(local), /\[mod\] samplecraft/);

  const indexPath = path.join(tempDir(t), 'index.json');
  fs.writeFileSync(indexPath, JSON.stringify({
    schema: 1,
    projects: [{
      id: 'samplelib',
      kind: 'native-mod',
      license: 'MIT',
      source: 'https://example.invalid/samplelib',
      versions: [{ api: '0.2', side: 'server', game: '26.3', capabilities: ['registries'] }],
    }],
  }));
  const indexed = searchRegistry('samplelib', { index: indexPath });
  assert.ok(indexed.results.some((item) => item.kind === 'registry-project' && item.id === 'samplelib'));
  assert.equal(indexed.summary.registryProject, 1);
});

test('probeHorizonEnv reports missing tools cleanly and probes fake toolchains', (t) => {
  const emptyHome = path.join(tempDir(t), 'missing-home');
  const empty = probeHorizonEnv({ env: { PATH: '', HOME: emptyHome }, runVersions: false });
  assert.equal(empty.kind, 'horizon-port-env-probe');
  assert.ok(empty.tools.every((tool) => tool.found === false));
  assert.equal(empty.cargoHorizonMod.available, false);
  assert.equal(empty.horizon.launcher.queried, false);
  assert.equal(empty.horizon.rust.queried, false);
  assert.equal(empty.readiness.inspect.ready, false);
  assert.equal(empty.readiness.build.ready, false);
  assert.equal(empty.readiness.launch.ready, false);
  const emptyText = probeHorizonEnvToText(empty);
  assert.ok(emptyText.includes('horizon-launcher: missing'));
  assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(emptyText));

  if (process.platform === 'win32') return;
  const bin = path.join(tempDir(t), 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const script = (name, body) => {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, 0o755);
  };
  script('cargo', 'if [ "$1" = "--version" ]; then echo "cargo 1.99.0"; exit 0; fi\nif [ "$1" = "horizon-mod" ]; then echo "cargo-horizon-mod 0.2.0"; exit 0; fi\nexit 1');
  script('rustc', 'echo "rustc 1.99.0"');
  script('horizon-launcher', 'case "$1" in\n  --version) echo "horizon-launcher 0.9.0" ;;\n  versions) echo \'{"installed":["nightly-test-2","nightly-test-1"],"selected":"nightly-test-2"}\' ;;\n  rust) echo \'{"pinned":"1.99.1","host":"x86_64-unknown-linux-gnu","installed":"/fake/rust","version":"rustc 1.99.1"}\' ;;\n  *) exit 1 ;;\nesac');
  script('java', 'echo "openjdk 21" >&2');
  script('unzip', 'echo "UnZip 6.00"');
  const home = path.join(tempDir(t), 'home');
  const game = path.join(home, '.local', 'share', 'horizon');
  fs.mkdirSync(path.join(game, 'horizon-mods'), { recursive: true });
  fs.writeFileSync(path.join(game, 'options.txt'), '');
  fs.writeFileSync(path.join(game, 'horizon-mods', 'sample.hmod'), 'fixture');
  const env = { PATH: bin, HOME: home };
  const probe = probeHorizonEnv({ env });
  assert.equal(probe.readiness.inspect.ready, true);
  assert.equal(probe.readiness.build.ready, true);
  assert.equal(probe.readiness.launch.ready, true);
  assert.equal(probe.cargoHorizonMod.available, true);
  assert.match(probe.cargoHorizonMod.firstLine, /cargo-horizon-mod/);
  assert.deepEqual(probe.horizon.launcher.installedVersions, ['nightly-test-1', 'nightly-test-2']);
  assert.equal(probe.horizon.launcher.selectedVersion, 'nightly-test-2');
  assert.equal(probe.horizon.rust.available, true);
  assert.equal(probe.horizon.rust.pinned, '1.99.1');
  assert.match(probe.horizon.rust.version, /rustc 1\.99/);
  assert.equal(probe.paths.gameDir.hasOptionsTxt, true);
  assert.equal(probe.paths.contentModsDir.entryCount, 1);
  assert.match(probe.tools.find((tool) => tool.name === 'java').version, /openjdk 21/);
  const probeText = probeHorizonEnvToText(probe);
  assert.ok(probeText.includes('build: ready'));
  assert.ok(probeText.includes('installed versions: nightly-test-1, nightly-test-2'));
  assert.ok(probeText.includes('portable Rust: pinned=1.99.1'));
});
