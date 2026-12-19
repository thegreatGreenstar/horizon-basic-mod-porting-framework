import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARCHIVE_LIMITS,
  COMPILE_FIX_KIND,
  COMPILE_FIX_SCHEMA_VERSION,
  EVIDENCE_AUTHORITIES,
  EXCLUDED_AUTOFIX_CODES,
  HANDOFF_KIND,
  HANDOFF_SCHEMA_VERSION,
  KNOWN_EXTERNAL_TYPES,
  NESTED_ARCHIVE_MAX_DEPTH,
  ONLINE_SOURCES,
  SYMBOL_TABLE_SCHEMA_VERSION,
  comparePaths,
  copyTree,
  readJson,
  readMixinConfigs,
  readText,
  relative,
  scanClasses,
  scanContent,
  toPosix,
  walkFiles,
} from '../src/core.mjs';

function tempDir(t, prefix = 'hzk-exports-') {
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

test('exported constants keep their documented values and immutability', () => {
  assert.ok(Object.isFrozen(ARCHIVE_LIMITS));
  assert.deepEqual(ARCHIVE_LIMITS, {
    maxEntries: 20000,
    maxEntryBytes: 256 * 1024 * 1024,
    maxTotalBytes: 1024 * 1024 * 1024,
  });
  assert.equal(NESTED_ARCHIVE_MAX_DEPTH, 2);
  assert.deepEqual(EVIDENCE_AUTHORITIES, ['shipped-artifact', 'controlled-replay', 'live-observation', 'external']);
  assert.ok(Object.isFrozen(ONLINE_SOURCES));
  assert.deepEqual(ONLINE_SOURCES, ['modrinth', 'curseforge']);
  assert.equal(SYMBOL_TABLE_SCHEMA_VERSION, 1);
  assert.ok(Object.isFrozen(KNOWN_EXTERNAL_TYPES));
  assert.equal(KNOWN_EXTERNAL_TYPES.Block.horizonPart, 'BlockPart');
  assert.equal(COMPILE_FIX_SCHEMA_VERSION, 1);
  assert.equal(COMPILE_FIX_KIND, 'horizon-port-compile-fix');
  assert.equal(HANDOFF_SCHEMA_VERSION, 1);
  assert.equal(HANDOFF_KIND, 'horizon-port-agent-handoff');
  assert.ok(Object.isFrozen(EXCLUDED_AUTOFIX_CODES));
});

test('readText, readJson and comparePaths handle missing and invalid input', (t) => {
  const dir = tempDir(t);
  const json = writeFile(dir, 'ok.json', '{"a":1}');
  const bad = writeFile(dir, 'bad.json', '{');
  assert.equal(readText(json), '{"a":1}');
  assert.equal(readText(path.join(dir, 'missing.txt')), null);
  assert.deepEqual(readJson(json), { a: 1 });
  assert.equal(readJson(bad), null);
  assert.equal(readJson(path.join(dir, 'missing.json')), null);

  const unsorted = ['b', 'a', 'c'];
  assert.deepEqual([...unsorted].sort(comparePaths), ['a', 'b', 'c']);
  assert.equal(comparePaths('a', 'a'), 0);
  assert.ok(comparePaths('a', 'b') < 0);
  assert.ok(comparePaths('b', 'a') > 0);
});

test('toPosix and walkFiles visit files in order and honour skipDirs', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'b/second.txt', 'second');
  writeFile(dir, 'a/first.txt', 'first');
  writeFile(dir, 'skip/ignored.txt', 'ignored');
  assert.equal(toPosix(path.join('a', 'b')), 'a/b');

  const visited = [];
  const count = walkFiles(dir, (file) => visited.push(relative(dir, file)));
  assert.equal(count, 3);
  assert.deepEqual(visited.sort(), ['a/first.txt', 'b/second.txt', 'skip/ignored.txt']);

  const withSkip = [];
  walkFiles(dir, (file) => withSkip.push(relative(dir, file)), { skipDirs: ['skip'] });
  assert.deepEqual(withSkip.sort(), ['a/first.txt', 'b/second.txt']);

  const stopped = [];
  assert.equal(walkFiles(dir, (file) => { stopped.push(file); return false; }), 1);
  assert.equal(stopped.length, 1);
  assert.equal(walkFiles(path.join(dir, 'missing'), () => {}), 0);
});

test('copyTree copies every file and reports each destination', (t) => {
  const dir = tempDir(t);
  const from = path.join(dir, 'from');
  const to = path.join(dir, 'to');
  writeFile(from, 'a.txt', 'a');
  writeFile(from, 'nested/b.txt', 'b');
  const seen = [];
  const copied = copyTree(from, to, (rel, dest) => seen.push({ rel, dest }));
  assert.deepEqual(copied.sort(), ['a.txt', 'nested/b.txt']);
  assert.deepEqual(seen.map((entry) => entry.rel).sort(), copied);
  assert.equal(fs.readFileSync(path.join(to, 'a.txt'), 'utf8'), 'a');
  assert.equal(fs.readFileSync(path.join(to, 'nested', 'b.txt'), 'utf8'), 'b');
  for (const entry of seen) assert.equal(entry.dest, path.join(to, entry.rel));
});

test('scanContent summarises fixture resources by kind, category and namespace', () => {
  const res = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sample-mod', 'src', 'main', 'resources');
  const content = scanContent(res);
  assert.deepEqual(content.assets.namespaces, ['samplecraft']);
  assert.deepEqual(content.data.namespaces, ['samplecraft']);
  assert.equal(content.assets.byCategory.lang, 1);
  assert.equal(content.assets.byCategory.models, 1);
  assert.ok(content.data.byCategory.recipes >= 1);
  assert.equal(content.assets.total, Object.values(content.assets.byCategory).reduce((sum, n) => sum + n, 0));
  assert.ok(content.files.includes('assets/samplecraft/lang/en_us.json'));
  assert.ok(content.files.includes('data/samplecraft/recipes/ruby_block.json'));
  assert.deepEqual(scanContent(path.join(res, 'missing')), {
    assets: { total: 0, byCategory: {}, namespaces: [] },
    data: { total: 0, byCategory: {}, namespaces: [] },
    files: [],
  });
});

test('scanClasses counts by package and keeps nested origins separate', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'com/example/A.java', 'class A {}');
  writeFile(dir, 'com/example/B.kt', 'class B');
  writeFile(dir, 'com/example/notes.txt', 'not a class');
  const source = scanClasses(dir, 'directory');
  assert.equal(source.total, 2);
  assert.deepEqual(source.byPackage, { 'com.example': 2 });
  assert.deepEqual(source.origins, []);

  assert.equal(scanClasses(dir, 'archive').total, 0, 'source files are not classes in an archive');

  const nestedRoot = path.join(dir, 'nested');
  writeFile(nestedRoot, 'com/embedded/C.class', 'c');
  const withNested = scanClasses(dir, 'directory', [{ root: nestedRoot, origin: 'nested.jar' }]);
  assert.equal(withNested.total, 3);
  assert.deepEqual(withNested.origins, [{ origin: 'nested.jar', total: 1, byPackage: { 'com.embedded': 1 } }]);
});

test('readMixinConfigs reads manifest entries once and discovers unlisted configs', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'mixins.manifest.json', JSON.stringify({
    package: 'com.example.mixin',
    required: true,
    compatibilityLevel: 'JAVA_17',
    mixins: ['A'],
    client: ['B'],
    server: [],
  }));
  writeFile(dir, 'extra.mixins.json', JSON.stringify({ package: 'com.example.extra', mixins: ['C'] }));
  writeFile(dir, 'not-a-config.json', '{"mixins":["D"]}');

  const configs = readMixinConfigs(dir, { mixinConfigs: ['mixins.manifest.json'] });
  assert.deepEqual(configs.map((entry) => [entry.path, entry.source]), [
    ['mixins.manifest.json', 'manifest'],
    ['extra.mixins.json', 'discovered'],
  ]);
  const manifest = configs[0];
  assert.equal(manifest.package, 'com.example.mixin');
  assert.equal(manifest.required, true);
  assert.equal(manifest.compatibilityLevel, 'JAVA_17');
  assert.deepEqual(manifest.mixins, [{ name: 'A', env: 'mixins' }, { name: 'B', env: 'client' }]);
  assert.deepEqual(configs[1].mixins, [{ name: 'C', env: 'mixins' }]);

  const deduped = readMixinConfigs(dir, { mixinConfigs: ['missing.json', 'mixins.manifest.json', 'mixins.manifest.json'] });
  assert.deepEqual(deduped.map((entry) => entry.path), ['mixins.manifest.json', 'extra.mixins.json']);
});
