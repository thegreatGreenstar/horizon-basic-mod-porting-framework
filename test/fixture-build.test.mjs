import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixtureJar, fixtureEntries, readZipEntries, sameFixtureEntries, FIXTURE_JAR } from '../scripts/build-fixture-jar.mjs';
import { inspectMod } from '../src/core.mjs';

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

test('fixture jar entries are the sample resources plus the synthetic class', () => {
  assert.deepEqual(fixtureEntries().map((entry) => entry.name), [
    'assets/samplecraft/lang/en_us.json',
    'assets/samplecraft/models/item/ruby.json',
    'data/samplecraft/loot_tables/blocks/ruby_ore.json',
    'data/samplecraft/recipes/ruby_block.json',
    'fabric.mod.json',
    'samplecraft.mixins.json',
    'dev/example/samplecraft/SampleCraft.class',
  ]);
});

test('fixture jar build is deterministic', () => {
  const first = buildFixtureJar();
  const second = buildFixtureJar();
  assert.ok(first.equals(second), 'two builds must produce identical bytes');
  assert.equal(digest(first), digest(second));
});

test('the committed fixture jar matches a fresh build entry for entry', () => {
  const committed = readZipEntries(fs.readFileSync(FIXTURE_JAR));
  const fresh = readZipEntries(buildFixtureJar());
  assert.deepEqual(fresh.map((entry) => entry.name), fixtureEntries().map((entry) => entry.name));
  assert.ok(sameFixtureEntries(fresh, committed), 'rebuild with node scripts/build-fixture-jar.mjs');
});

test('a freshly built jar inspects like the committed fixture', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-fixture-jar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const built = path.join(dir, 'samplecraft.jar');
  fs.writeFileSync(built, buildFixtureJar());

  const fresh = inspectMod(built);
  const committed = inspectMod(FIXTURE_JAR);
  assert.deepEqual(fresh.metadata, committed.metadata);
  assert.deepEqual(fresh.content, committed.content);
  assert.deepEqual(fresh.classes, committed.classes);
  assert.equal(fresh.metadata.id, 'samplecraft');
  assert.equal(fresh.classes.total, 1);
});
