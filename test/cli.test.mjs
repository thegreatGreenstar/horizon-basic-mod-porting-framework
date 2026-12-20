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

function runCli(args, env = null, cwd = ROOT) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env: env ? { ...process.env, ...env } : undefined,
  });
}

function runJson(args, cwd = ROOT) {
  const result = runCli([...args, '--json'], null, cwd);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function tempDir(t, prefix = 'hzk-cli-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copyFixture(t, parent, name = 'sample-mod') {
  const dir = path.join(parent, name);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

// A valid 61 byte wasm module: one type, one env.log function import, one
// defined function, one memory (min 1, max 2), run and memory exports and a
// trivial code section. Synthetic, not a real mod.
const WASM_FIXTURE_HEX = '0061736d01000000010401600000020b0103656e76036c6f670000030201000504010101020710020372756e0001066d656d6f727902000a040102000b';

function listTree(root) {
  const entries = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else entries.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  walk(root);
  return entries.sort();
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
  assert.match(planObject.planDigest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(plan.stdout.includes(`- Plan digest: ${planObject.planDigest}`));

  const mechanicsPath = path.join(dir, 'mechanics.json');
  fs.writeFileSync(mechanicsPath, JSON.stringify([
    { name: 'hud_margin', group: 'render', value: 8, unit: 'px', source: 'fixture client source' },
  ]));
  const mechanicsPlanPath = path.join(dir, 'plan-mechanics.json');
  const mechanicsPlan = runCli(['parity', 'plan', FIXTURE, '--mechanics', mechanicsPath, '--out', mechanicsPlanPath]);
  assert.equal(mechanicsPlan.status, 0, mechanicsPlan.stderr);
  const mechanicsObject = JSON.parse(fs.readFileSync(mechanicsPlanPath, 'utf8'));
  assert.ok(mechanicsObject.rows.some((row) => row.category === 'mechanics' && row.mechanics.name === 'hud_margin'));

  const badMechanicsPath = path.join(dir, 'bad-mechanics.json');
  fs.writeFileSync(badMechanicsPath, JSON.stringify({ values: [] }));
  const badMechanics = runCli(['parity', 'plan', FIXTURE, '--mechanics', badMechanicsPath]);
  assert.equal(badMechanics.status, 1);
  assert.match(badMechanics.stderr, /Mechanics JSON/);

  const evidencePath = path.join(dir, 'evidence.txt');
  fs.writeFileSync(evidencePath, planObject.rows.map((row) => `PASS ${row.id} | cli test evidence`).join('\n'));
  const compare = runCli(['parity', 'compare', planPath, evidencePath]);
  assert.equal(compare.status, 0, compare.stderr);
  assert.ok(compare.stdout.includes('Result: PARITY ACHIEVED'));
  assert.ok(compare.stdout.includes(`Plan digest: ${planObject.planDigest}`));
  const compareJson = runCli(['parity', 'compare', planPath, evidencePath, '--json']);
  assert.equal(JSON.parse(compareJson.stdout).achieved, true);
  assert.equal(JSON.parse(compareJson.stdout).planDigest, planObject.planDigest);
  assert.deepEqual(JSON.parse(compareJson.stdout).planErrors, []);

  const staleObject = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  staleObject.rows[0].requirement = `${staleObject.rows[0].requirement} changed`;
  const stalePath = path.join(dir, 'stale-plan.json');
  fs.writeFileSync(stalePath, JSON.stringify(staleObject, null, 2));
  const stale = runCli(['parity', 'compare', stalePath, evidencePath]);
  assert.equal(stale.status, 0, stale.stderr);
  assert.ok(stale.stdout.includes('Result: NOT ACHIEVED'));
  assert.ok(stale.stdout.includes('Plan validation errors:'));
  assert.ok(stale.stdout.includes('stale or modified plan'));
});

test('CLI parity compare reports weak evidence and file errors', (t) => {
  const dir = tempDir(t);
  const planPath = path.join(dir, 'plan.json');
  const plan = runCli(['parity', 'plan', FIXTURE, '--out', planPath]);
  assert.equal(plan.status, 0, plan.stderr);
  const planObject = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const [first, second] = planObject.rows.map((row) => row.id);

  // Not achieved: one failure, one block and the rest missing.
  const weakPath = path.join(dir, 'weak.txt');
  fs.writeFileSync(weakPath, `FAIL ${first} | regression observed\nBLOCKED ${second} | waiting on pinned build\n`);
  const weak = runCli(['parity', 'compare', planPath, weakPath]);
  assert.equal(weak.status, 0, weak.stderr);
  assert.ok(weak.stdout.includes('Result: NOT ACHIEVED'));
  assert.ok(weak.stdout.includes('fail=1'));
  assert.ok(weak.stdout.includes('blocked=1'));
  assert.ok(weak.stdout.includes(`missing=${planObject.rows.length - 2}`));
  const weakJson = JSON.parse(runCli(['parity', 'compare', planPath, weakPath, '--json']).stdout);
  assert.equal(weakJson.achieved, false);
  assert.equal(weakJson.result, 'NOT ACHIEVED');
  assert.equal(weakJson.summary.fail, 1);
  assert.equal(weakJson.summary.blocked, 1);

  // Malformed evidence is a parse error, not a crash or a pass.
  const malformedPath = path.join(dir, 'malformed.txt');
  fs.writeFileSync(malformedPath, 'this is not evidence\n');
  const malformed = runCli(['parity', 'compare', planPath, malformedPath]);
  assert.equal(malformed.status, 0, malformed.stderr);
  assert.ok(malformed.stdout.includes('Result: NOT ACHIEVED'));
  assert.ok(malformed.stdout.includes('Evidence parse errors:'));
  assert.ok(malformed.stdout.includes('expected "<PASS|FAIL|BLOCKED|PENDING> <row-id>'));

  // An empty PASS note is invalid.
  const emptyPath = path.join(dir, 'empty.txt');
  fs.writeFileSync(emptyPath, `PASS ${first} | \n`);
  const empty = JSON.parse(runCli(['parity', 'compare', planPath, emptyPath, '--json']).stdout);
  assert.equal(empty.rows[0].status, 'invalid');
  assert.equal(empty.achieved, false);

  // Unreadable files and an invalid plan are errors with exit code 1.
  const missingPlan = runCli(['parity', 'compare', path.join(dir, 'absent.json'), weakPath]);
  assert.equal(missingPlan.status, 1);
  assert.match(missingPlan.stderr, /Could not read plan .*absent\.json/);
  const missingEvidence = runCli(['parity', 'compare', planPath, path.join(dir, 'absent.txt')]);
  assert.equal(missingEvidence.status, 1);
  assert.match(missingEvidence.stderr, /Could not read evidence .*absent\.txt/);
  const badPlanPath = path.join(dir, 'bad-plan.json');
  fs.writeFileSync(badPlanPath, '{not json');
  const badPlan = runCli(['parity', 'compare', badPlanPath, weakPath]);
  assert.equal(badPlan.status, 1);
  assert.match(badPlan.stderr, /Invalid plan JSON/);

  // Missing operands are a usage error.
  const usage = runCli(['parity', 'compare', planPath]);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /expected <plan\.json> <evidence\.txt>/);
});

test('CLI search and env commands work and usage errors exit 2', (t) => {
  const search = runCli(['search', 'registry', '--root', FIXTURE]);
  assert.equal(search.status, 0, search.stderr);
  assert.ok(search.stdout.includes('[api] registry'));
  const searchJson = runCli(['search', 'samplecraft', '--root', FIXTURE, '--json']);
  assert.ok(JSON.parse(searchJson.stdout).results.some((item) => item.kind === 'mod' && item.id === 'samplecraft'));

  if (process.platform !== 'win32') {
    const launcherDir = tempDir(t);
    const launcher = path.join(launcherDir, 'horizon-launcher');
    fs.writeFileSync(
      launcher,
      `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ results: [{ id: 'launchermod', name: 'Launcher Mod', source: 'modrinth' }] }));\n`,
      { mode: 0o755 },
    );
    const launcherSearch = runCli(['search', 'launchermod', '--launcher', '--json'], { PATH: launcherDir });
    assert.equal(launcherSearch.status, 0, launcherSearch.stderr);
    const launcherJson = JSON.parse(launcherSearch.stdout);
    assert.equal(launcherJson.launcher.queried, true);
    assert.equal(launcherJson.results.find((item) => item.kind === 'launcher-mod').source, 'modrinth');

    const missingLauncher = runCli(['search', 'launchermod', '--launcher'], { PATH: path.join(launcherDir, 'missing') });
    assert.equal(missingLauncher.status, 1);
    assert.match(missingLauncher.stdout, /Launcher: horizon-launcher not found on PATH/);
  }

  const noOnlineKey = runCli(['search', 'x', '--curseforge', '--json'], { CURSEFORGE_API_KEY: '' });
  assert.equal(noOnlineKey.status, 1);
  assert.equal(JSON.parse(noOnlineKey.stdout).online.sources[0].error, 'CURSEFORGE_API_KEY is not set');

  const badOnlineLimit = runCli(['search', 'x', '--modrinth', '--online-limit', '0']);
  assert.equal(badOnlineLimit.status, 2);
  assert.match(badOnlineLimit.stderr, /--online-limit must be an integer from 1 to 25/);

  const env = runCli(['env', '--no-versions', '--json']);
  assert.equal(env.status, 0, env.stderr);
  const envJson = JSON.parse(env.stdout);
  assert.equal(envJson.kind, 'horizon-port-env-probe');
  assert.ok(Array.isArray(envJson.tools));

  const envGame = runCli(['env', '--no-versions', '--json', '--game', FIXTURE]);
  assert.equal(envGame.status, 0, envGame.stderr);
  const envGameJson = JSON.parse(envGame.stdout);
  assert.equal(envGameJson.paths.gameDir.path, FIXTURE);
  assert.equal(envGameJson.paths.gameDir.source, 'option');
  assert.equal(envGameJson.paths.contentModsDir.path, path.join(FIXTURE, 'horizon-mods'));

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

test('CLI build command returns blocked evidence and usage errors', (t) => {
  const dir = tempDir(t);
  const missingCargo = path.join(dir, 'missing-cargo');
  const blocked = runCli(['build', '--cargo', missingCargo, '--json']);
  assert.equal(blocked.status, 0, blocked.stderr);
  const json = JSON.parse(blocked.stdout);
  assert.equal(json.kind, 'horizon-port-build-evidence');
  assert.equal(json.status, 'blocked');
  assert.match(json.blockedReason, /probe timed out or failed/);
  assert.match(json.digest, /^sha256:/);

  const text = runCli(['build', '--cargo', missingCargo]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Status: blocked/);

  const missingMod = runCli(['build', 'check']);
  assert.equal(missingMod.status, 2);
  assert.match(missingMod.stderr, /missing --mod/);
  const missingQuery = runCli(['build', 'hooks']);
  assert.equal(missingQuery.status, 2);
  assert.match(missingQuery.stderr, /missing --query/);
  const missingDiff = runCli(['build', 'sdk-diff', '--from', 'a']);
  assert.equal(missingDiff.status, 2);
  assert.match(missingDiff.stderr, /missing --from/);
  const missingJar = runCli(['build', 'use-jar']);
  assert.equal(missingJar.status, 2);
  assert.match(missingJar.stderr, /missing --jar/);
  const badAction = runCli(['build', 'publish']);
  assert.equal(badAction.status, 2);
  assert.match(badAction.stderr, /unknown action/);

  const missingLauncher = path.join(dir, 'missing-launcher');
  const blockedLauncher = runCli(['launcher', 'mods-list', '--launcher', missingLauncher, '--json']);
  assert.equal(blockedLauncher.status, 0, blockedLauncher.stderr);
  const launcherJson = JSON.parse(blockedLauncher.stdout);
  assert.equal(launcherJson.kind, 'horizon-port-launcher-evidence');
  assert.equal(launcherJson.status, 'blocked');
  const badLauncher = runCli(['launcher', 'native-build']);
  assert.equal(badLauncher.status, 2);
  assert.match(badLauncher.stderr, /unknown action/);
});

test('CLI validate-layout reports valid and invalid packages with exit codes', (t) => {
  const dir = tempDir(t);

  const good = path.join(dir, 'good');
  writeFile(good, 'horizon-mod.toml', 'id = "sample_port"\nname = "Sample Port"\nversion = "1.0.0"\n');
  writeFile(good, 'assets/sample_port/lang/en_us.json', '{}');
  const goodJson = runJson(['validate-layout', good]);
  assert.equal(goodJson.kind, 'horizon-port-hmod-layout');
  assert.equal(goodJson.schemaVersion, 1);
  assert.equal(goodJson.valid, true);
  assert.deepEqual(goodJson.errors, []);
  assert.equal(goodJson.install.enableLine, 'mod.sample_port:true');
  const goodText = runCli(['validate-layout', good]);
  assert.equal(goodText.status, 0, goodText.stderr);
  assert.match(goodText.stdout, /Valid: yes/);
  assert.equal(runCli(['validate-layout', good]).stdout, goodText.stdout, 'text output must be deterministic');

  // A package with no manifest is invalid, not a crash: the document is still
  // printed and the exit code reports the failed validation.
  const empty = path.join(dir, 'empty');
  fs.mkdirSync(empty);
  const emptyRun = runCli(['validate-layout', empty, '--json']);
  assert.equal(emptyRun.status, 1, emptyRun.stderr);
  const emptyJson = JSON.parse(emptyRun.stdout);
  assert.equal(emptyJson.kind, 'horizon-port-hmod-layout');
  assert.equal(emptyJson.valid, false);
  assert.ok(emptyJson.errors.some((issue) => issue.code === 'HMOD_MANIFEST_MISSING'));
  assert.ok(!emptyRun.stdout.includes(dir), 'the layout document must not leak the temp path');
  const emptyText = runCli(['validate-layout', empty]);
  assert.equal(emptyText.status, 1);
  assert.match(emptyText.stdout, /Valid: no/);
  assert.match(emptyText.stdout, /HMOD_MANIFEST_MISSING/);
  assert.equal(runCli(['validate-layout', empty]).stdout, emptyText.stdout);

  // [[native.state]] is refused even when the rest of the native package looks fine.
  const refused = path.join(dir, 'refused');
  writeFile(refused, 'horizon-mod.toml', `id = "sample_port"\n[native]\nhorizon = "${'a'.repeat(40)}"\nmixins = "${'b'.repeat(40)}"\n[[native.state]]\nkey = "x"\n`);
  writeFile(refused, 'Cargo.toml', '');
  writeFile(refused, 'src/lib.rs', '');
  const refusedRun = runCli(['validate-layout', refused, '--json']);
  assert.equal(refusedRun.status, 1);
  assert.ok(JSON.parse(refusedRun.stdout).errors.some((issue) => issue.code === 'HMOD_NATIVE_STATE_REFUSED'));
});

test('CLI inspect-wasm inventories a module and rejects corrupt input', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'sample.wasm');
  fs.writeFileSync(file, Buffer.from(WASM_FIXTURE_HEX, 'hex'));

  const json = runJson(['inspect-wasm', file]);
  assert.equal(json.kind, 'horizon-port-wasm-inventory');
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.byteLength, 61);
  assert.deepEqual(json.sections.map((section) => section.name), ['type', 'import', 'function', 'memory', 'export', 'code']);
  assert.deepEqual(json.summary.importModules, ['env']);

  const text = runCli(['inspect-wasm', file]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /Sections: 6/);
  assert.match(text.stdout, /env\.log/);
  assert.ok(!text.stdout.includes(dir), 'the inventory must not contain the temp path');
  assert.equal(runCli(['inspect-wasm', file]).stdout, text.stdout, 'text output must be deterministic');

  const corrupt = path.join(dir, 'corrupt.wasm');
  fs.writeFileSync(corrupt, 'not wasm');
  const corruptRun = runCli(['inspect-wasm', corrupt]);
  assert.equal(corruptRun.status, 1);
  assert.equal(corruptRun.stdout, '');
  assert.match(corruptRun.stderr, /^horizon-port: Not a wasm module/);
});

test('CLI triage-modpack reports deterministic JSON and Markdown offline', (t) => {
  const dir = tempDir(t);
  const manifestPath = path.join(dir, 'modrinth.index.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    formatVersion: 1,
    game: 'minecraft',
    versionId: '1.0.0',
    name: 'CLI Pack',
    files: [
      { path: 'mods/remote.jar', downloads: ['https://example.invalid/remote.jar'] },
    ],
  }), 'utf8');

  const json = runJson(['triage-modpack', manifestPath]);
  assert.equal(json.kind, 'horizon-port-modpack-triage');
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.format, 'mrpack');
  assert.equal(json.summary.uninspected, 1);
  assert.equal(json.entries[0].classification, 'uninspected');

  const text = runCli(['triage-modpack', manifestPath]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^# Modpack triage/);
  assert.match(text.stdout, /uninspected/);
  assert.ok(!text.stdout.includes(dir), 'markdown output must not contain the temp path');
  assert.equal(runCli(['triage-modpack', manifestPath]).stdout, text.stdout, 'markdown output must be deterministic');
});

test('CLI scaffold generates validated content and native scaffolds deterministically', (t) => {
  const dir = tempDir(t);
  const outA = path.join(dir, 'scaffold-a');
  const outB = path.join(dir, 'scaffold-b');
  const json = runJson(['scaffold', FIXTURE, '--out', outA, '--kind', 'native']);
  assert.equal(json.kind, 'horizon-port-scaffold');
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.target, 'native');
  assert.equal(json.outDir, outA);
  assert.equal(json.layout.valid, true);
  assert.ok(fs.existsSync(path.join(outA, 'horizon-mod.toml')));
  assert.ok(fs.existsSync(path.join(outA, 'Cargo.toml')));
  assert.ok(fs.existsSync(path.join(outA, 'src', 'lib.rs')));

  const text = runCli(['scaffold', FIXTURE, '--out', outB, '--kind', 'native']);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^# Horizon port scaffold:/);
  assert.ok(!text.stdout.includes(dir), 'scaffold text output must not contain temp paths');

  const refused = runCli(['scaffold', FIXTURE, '--out', outA]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /already exists/);

  const forced = runJson(['scaffold', FIXTURE, '--out', outA, '--kind', 'content', '--force']);
  assert.equal(forced.target, 'content');
  assert.ok(!fs.existsSync(path.join(outA, 'Cargo.toml')));
});

test('CLI migrate-data migrates deterministically, hides temp paths in text output and guards overwrites', (t) => {
  const dir = tempDir(t);
  const outA = path.join(dir, 'mig-a');
  const outB = path.join(dir, 'mig-b');
  const json = runJson(['migrate-data', FIXTURE, '--out', outA]);
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.kind, 'horizon-port-data-migration');
  assert.ok(json.summary.migrated >= 1);
  assert.ok(fs.existsSync(path.join(outA, 'migration-report.json')));
  assert.ok(fs.existsSync(path.join(outA, 'migration-report.txt')));

  const text = runCli(['migrate-data', FIXTURE, '--out', outB]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^# Horizon port kit data migration report/);
  assert.ok(!text.stdout.includes(dir), 'migrate-data text output must not contain temp paths');
  assert.equal(
    fs.readFileSync(path.join(outA, 'migration-report.json'), 'utf8'),
    fs.readFileSync(path.join(outB, 'migration-report.json'), 'utf8'),
  );

  const refused = runCli(['migrate-data', FIXTURE, '--out', outA]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /already exists/);

  const forced = runJson(['migrate-data', FIXTURE, '--out', outA, '--force']);
  assert.equal(forced.kind, 'horizon-port-data-migration');
});

test('CLI help forms exit 0 and print usage', () => {
  for (const args of [[], ['help'], ['--help'], ['-h']]) {
    const result = runCli(args);
    assert.equal(result.status, 0, `${args.join(' ') || '(no args)'}: ${result.stderr}`);
    assert.match(result.stdout, /Usage:/);
    assert.match(result.stdout, /horizon-port <command> \[options\]/);
    assert.equal(result.stderr, '');
  }
});

test('CLI usage errors exit 2 with a message and no stdout', () => {
  const cases = [
    [['frobnicate'], /unknown command/],
    [['inspect'], /inspect: missing <path>/],
    [['classify'], /classify: missing <path>/],
    [['report'], /report: missing <path>/],
    [['extract', FIXTURE], /extract: missing --out <dir>/],
    [['extract', FIXTURE, '--out'], /missing value for --out/],
    [['inspect', FIXTURE, 'extra'], /inspect: expected one input path/],
    [['inspect', FIXTURE, '--wat'], /unknown option/],
    [['parity'], /parity: expected subcommand/],
    [['parity', 'plan'], /parity plan: missing <path>/],
    [['parity', 'compare', 'only-one'], /parity compare: expected <plan\.json> <evidence\.txt>/],
    [['search'], /search: missing <query>/],
    [['search', 'x', '--limit', '0'], /search: --limit must be a positive integer/],
    [['search', 'x', '--launcher-timeout', 'nope'], /search: --launcher-timeout must be a positive integer/],
    [['search', 'x', '--online-limit', '26'], /search: --online-limit must be an integer from 1 to 25/],
    [['env', 'extra'], /env: unexpected positional arguments/],
    [['validate-layout'], /validate-layout: missing <path>/],
    [['validate-layout', FIXTURE, 'extra'], /validate-layout: expected one input path/],
    [['inspect-wasm'], /inspect-wasm: missing <path>/],
    [['inspect-wasm', 'a.wasm', 'b.wasm'], /inspect-wasm: expected one input path/],
    [['triage-modpack'], /triage-modpack: missing <path>/],
    [['triage-modpack', 'a', 'b'], /triage-modpack: expected one input path/],
    [['scaffold'], /scaffold: missing <path>/],
    [['scaffold', FIXTURE], /scaffold: missing --out <dir>/],
    [['scaffold', FIXTURE, '--out'], /missing value for --out/],
    [['scaffold', FIXTURE, '--out', '/tmp/x', '--kind', 'bogus'], /scaffold: --kind must be content, native or wasm/],
    [['scaffold', FIXTURE, 'extra', '--out', '/tmp/x'], /scaffold: expected one input path/],
    [['migrate-data'], /migrate-data: missing <path>/],
    [['migrate-data', FIXTURE], /migrate-data: missing --out <dir>/],
    [['migrate-data', FIXTURE, '--out'], /missing value for --out/],
    [['migrate-data', FIXTURE, 'extra', '--out', '/tmp/x'], /migrate-data: expected one input path/],
  ];
  for (const [args, pattern] of cases) {
    const result = runCli(args);
    const label = args.join(' ');
    assert.equal(result.status, 2, `${label}: ${result.stderr}`);
    assert.equal(result.stdout, '', label);
    assert.match(result.stderr, /^horizon-port: /, label);
    assert.match(result.stderr, pattern, label);
  }
});

test('CLI runtime errors exit 1 with an actionable message and no stdout', (t) => {
  const dir = tempDir(t);
  const missing = path.join(dir, 'missing mod.jar');
  const missingHmod = path.join(dir, 'missing mod.hmod');
  const planPath = path.join(dir, 'plan.json');
  const evidencePath = path.join(dir, 'evidence.txt');
  const plan = runCli(['parity', 'plan', FIXTURE, '--out', planPath]);
  assert.equal(plan.status, 0, plan.stderr);
  fs.writeFileSync(evidencePath, 'PASS PAR-001 | cli test\n');
  const badPlanPath = path.join(dir, 'bad-plan.json');
  fs.writeFileSync(badPlanPath, '{not json');
  const badMechanicsPath = path.join(dir, 'bad-mechanics.json');
  fs.writeFileSync(badMechanicsPath, '{not json');
  const textInput = path.join(dir, 'notes.txt');
  fs.writeFileSync(textInput, 'not a mod');
  const neverPlan = path.join(dir, 'never.json');

  const cases = [
    [['inspect', missing], /Not found:/],
    [['inspect', missingHmod], /Not found:/],
    [['classify', missing], /Not found:/],
    [['report', missing], /Not found:/],
    [['extract', missing, '--out', path.join(dir, 'out-missing')], /Not found:/],
    [['inspect', textInput], /Expected a directory or one of/],
    [['parity', 'plan', missing, '--out', neverPlan], /Not found:/],
    [['parity', 'compare', path.join(dir, 'no-plan.json'), evidencePath], /Could not read plan/],
    [['parity', 'compare', planPath, path.join(dir, 'no-evidence.txt')], /Could not read evidence/],
    [['parity', 'compare', badPlanPath, evidencePath], /Invalid plan JSON/],
    [['parity', 'plan', FIXTURE, '--mechanics', badMechanicsPath], /Invalid mechanics JSON/],
    [['validate-layout', missing], /Not found:/],
    [['inspect-wasm', path.join(dir, 'missing.wasm')], /Not found:/],
    [['triage-modpack', path.join(dir, 'missing-pack')], /Not found:/],
    [['scaffold', missing, '--out', path.join(dir, 'scaffold-missing')], /Not found:/],
    [['scaffold', FIXTURE, '--out', path.join(dir, 'scaffold-one-pin'), '--kind', 'native', '--horizon-commit', 'a'.repeat(40)], /Both horizonCommit and mixinsCommit/],
    [['migrate-data', missing, '--out', path.join(dir, 'migrate-missing')], /Not found:/],
  ];
  for (const [args, pattern] of cases) {
    const result = runCli(args);
    const label = args.join(' ');
    assert.equal(result.status, 1, `${label}: ${result.stderr}`);
    assert.equal(result.stdout, '', label);
    assert.match(result.stderr, /^horizon-port: /, label);
    assert.match(result.stderr, pattern, label);
  }
  assert.ok(!fs.existsSync(neverPlan), 'a failed parity plan must not write its output file');
  assert.ok(!fs.existsSync(path.join(dir, 'out-missing')), 'a failed extract must not create its output');
});

test('CLI JSON documents parse with their documented kind and schemaVersion', (t) => {
  const dir = tempDir(t);
  const inspect = runJson(['inspect', FIXTURE]);
  assert.equal(inspect.kind, 'horizon-port-inspection');
  assert.equal(inspect.schemaVersion, 1);
  assert.equal(inspect.input, path.resolve(FIXTURE));
  assert.equal(inspect.metadata.id, 'samplecraft');

  const classify = runJson(['classify', FIXTURE]);
  assert.equal(classify.kind, 'horizon-port-classification');
  assert.equal(classify.schemaVersion, 1);
  assert.equal(classify.classification, 'Partly');

  const report = runJson(['report', FIXTURE]);
  assert.ok(report.report.startsWith('# Horizon Port Report:'));
  assert.equal(report.inspection.kind, 'horizon-port-inspection');
  assert.equal(report.classification.kind, 'horizon-port-classification');
  assert.equal(report.plan.kind, 'horizon-port-parity-plan');
  assert.ok(Array.isArray(report.mapping.mappings));

  const out = path.join(dir, 'extracted');
  const extract = runJson(['extract', FIXTURE, '--out', out, '--inventory']);
  assert.equal(extract.kind, 'horizon-port-extraction');
  assert.equal(extract.schemaVersion, 1);
  assert.equal(extract.outDir, out);
  assert.equal(extract.reportPath, path.join(out, 'extraction-report.txt'));
  assert.deepEqual(extract.files, [...extract.files].sort());
  assert.deepEqual(Object.keys(extract.digests).sort(), [...extract.files].sort());
  assert.ok(!extract.report.includes(dir));
  assert.equal(extract.inventory.total, extract.inventory.files.length);
  assert.equal(
    extract.inventory.counts.java + extract.inventory.counts.kotlin + extract.inventory.counts.class,
    extract.inventory.total,
  );
  assert.ok(!extract.inventory.report.includes(dir));
  assert.ok(extract.inventory.files.every((file) => file.path && file.kind && file.sha256 && file.bytes >= 0));

  const planPath = path.join(dir, 'plan.json');
  const plan = runJson(['parity', 'plan', FIXTURE, '--out', planPath]);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.equal(plan.schemaVersion, 1);
  assert.match(plan.planDigest, /^sha256:[0-9a-f]{64}$/);
  const evidencePath = path.join(dir, 'evidence.txt');
  fs.writeFileSync(evidencePath, plan.rows.map((row) => `PASS ${row.id} | cli contract test`).join('\n'));
  const compare = runJson(['parity', 'compare', planPath, evidencePath]);
  assert.equal(compare.kind, 'horizon-port-parity-comparison');
  assert.equal(compare.schemaVersion, 1);
  assert.equal(compare.achieved, true);

  const search = runJson(['search', 'registry']);
  assert.equal(search.kind, 'horizon-port-search');
  assert.equal(search.schemaVersion, 1);
  assert.equal(search.summary.total, search.results.length);

  const env = runJson(['env', '--no-versions']);
  assert.equal(env.kind, 'horizon-port-env-probe');
  assert.equal(env.schemaVersion, 1);
});

test('CLI accepts paths with spaces without shell quoting', (t) => {
  const dir = tempDir(t, 'hzk cli ');
  const input = copyFixture(t, dir, 'sample mod');
  const out = path.join(dir, 'extract out');

  const inspect = runJson(['inspect', input]);
  assert.equal(inspect.metadata.id, 'samplecraft');

  const extract = runCli(['extract', input, '--inventory', `--out=${out}`]);
  assert.equal(extract.status, 0, extract.stderr);
  assert.ok(fs.existsSync(path.join(out, 'resources', 'fabric.mod.json')));
  assert.ok(fs.existsSync(path.join(out, 'inventory-report.txt')));
  for (const reportName of ['extraction-report.txt', 'inventory-report.txt']) {
    const text = fs.readFileSync(path.join(out, reportName), 'utf8');
    assert.ok(!text.includes(dir), `${reportName} leaked a temporary path`);
    assert.ok(!text.includes(out), `${reportName} leaked the output path`);
  }

  const planPath = path.join(dir, 'plan file.json');
  const plan = runCli(['parity', 'plan', input, '--out', planPath]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(!plan.stdout.includes(dir));
  const planObject = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const evidencePath = path.join(dir, 'evidence file.txt');
  fs.writeFileSync(evidencePath, planObject.rows.map((row) => `PASS ${row.id} | spaces`).join('\n'));
  const compare = runCli(['parity', 'compare', planPath, evidencePath]);
  assert.equal(compare.status, 0, compare.stderr);
  assert.ok(compare.stdout.includes('Result: PARITY ACHIEVED'));

  const report = runCli(['report', input]);
  assert.equal(report.status, 0, report.stderr);
  assert.ok(!report.stdout.includes(dir));

  const search = runJson(['search', 'samplecraft', '--root', input]);
  assert.ok(search.results.some((item) => item.kind === 'mod' && item.id === 'samplecraft'));

  const gameDir = path.join(dir, 'game dir');
  fs.mkdirSync(gameDir);
  const env = runJson(['env', '--no-versions', '--game', gameDir]);
  assert.equal(env.paths.gameDir.path, gameDir);
  assert.equal(env.paths.gameDir.source, 'option');
});

test('CLI resolves relative input and output paths against the working directory', (t) => {
  const dir = fs.realpathSync(tempDir(t));
  copyFixture(t, dir, 'mod');

  const inspect = runJson(['inspect', 'mod'], dir);
  assert.equal(inspect.input, path.join(dir, 'mod'));

  const extract = runJson(['extract', './mod', '--out', 'out dir'], dir);
  assert.equal(extract.outDir, path.resolve(dir, 'out dir'));
  assert.ok(fs.existsSync(path.join(dir, 'out dir', 'extraction-report.txt')));

  const plan = runCli(['parity', 'plan', 'mod', '--out', 'plan.json'], null, dir);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'plan.json')));

  const search = runJson(['search', 'samplecraft', '--root', 'mod'], dir);
  assert.ok(search.results.some((item) => item.kind === 'mod' && item.id === 'samplecraft'));
});

test('CLI extract refuses to overwrite without --force and keeps the old output', (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, 'extracted');
  const first = runCli(['extract', FIXTURE, '--out', out]);
  assert.equal(first.status, 0, first.stderr);
  const reportPath = path.join(out, 'extraction-report.txt');
  const reportBefore = fs.readFileSync(reportPath, 'utf8');
  const sentinel = path.join(out, 'sentinel.txt');
  fs.writeFileSync(sentinel, 'keep me');

  const refused = runCli(['extract', FIXTURE, '--out', out]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /Output already exists/);
  assert.ok(refused.stderr.includes(out));
  assert.match(refused.stderr, /--force/);
  assert.equal(fs.readFileSync(reportPath, 'utf8'), reportBefore);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep me');

  const forced = runCli(['extract', FIXTURE, '--out', out, '--force']);
  assert.equal(forced.status, 0, forced.stderr);
  assert.ok(!fs.existsSync(sentinel), '--force must replace the previous output');

  const input = copyFixture(t, dir, 'input mod');
  const inside = runCli(['extract', input, '--out', path.join(input, 'inside')]);
  assert.equal(inside.status, 1);
  assert.match(inside.stderr, /inside the input/);
  assert.ok(!fs.existsSync(path.join(input, 'inside')));

  const contains = runCli(['extract', input, '--out', dir]);
  assert.equal(contains.status, 1);
  assert.match(contains.stderr, /contains the input/);
});

test('CLI failures leave no partial output, staging directory or changed input tree', (t) => {
  const dir = tempDir(t);
  const input = copyFixture(t, dir, 'sample mod');
  const treeBefore = listTree(input);
  const missing = path.join(dir, 'missing.jar');

  const out = path.join(dir, 'failed out');
  const failed = runCli(['extract', missing, '--out', out]);
  assert.equal(failed.status, 1);
  assert.ok(!fs.existsSync(out));
  assert.deepEqual(
    fs.readdirSync(dir).filter((name) => name.startsWith(`.${path.basename(out)}.tmp-`)),
    [],
  );

  const planPath = path.join(dir, 'never.json');
  const failedPlan = runCli(['parity', 'plan', missing, '--out', planPath]);
  assert.equal(failedPlan.status, 1);
  assert.ok(!fs.existsSync(planPath));

  const indexMissing = runJson(['search', 'registry', '--index', path.join(dir, 'no-index.json')]);
  assert.match(indexMissing.index.error, /missing or not valid JSON/);
  assert.ok(!fs.existsSync(path.join(dir, 'no-index.json')));
  const indexMissingText = runCli(['search', 'registry', '--index', path.join(dir, 'no-index.json')]);
  assert.equal(indexMissingText.status, 0);
  assert.match(indexMissingText.stdout, /^Index: .*missing or not valid JSON/m);

  assert.equal(runCli(['extract', input, '--out', path.join(dir, 'ok out')]).status, 0);
  assert.equal(runCli(['report', input]).status, 0);
  assert.equal(runCli(['parity', 'plan', input, '--out', path.join(dir, 'ok plan.json')]).status, 0);
  assert.deepEqual(listTree(input), treeBefore, 'commands must not write into the input tree');
});

test('CLI transpile runs by default on open source, blocks restrictive licences without opt-in, and guards usage errors', (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, 'transpiled');

  const jsonRes = runJson(['transpile', FIXTURE, '--out', out, '--json']);
  assert.equal(jsonRes.kind, 'horizon-port-transpile');
  assert.equal(jsonRes.status, 'converted');
  assert.equal(jsonRes.gate.defaultEnabled, true);
  assert.ok(jsonRes.metrics.estimatedTokensSaved > 0);
  assert.equal(jsonRes.layout.valid, true);

  const textRes = runCli(['transpile', FIXTURE, '--out', out, '--force']);
  assert.equal(textRes.status, 0, textRes.stderr);
  assert.match(textRes.stdout, /Automation coverage:/);
  assert.match(textRes.stdout, /Estimated tokens vs\. no transpilation:/);
  assert.ok(!textRes.stdout.includes(out), 'text output must not leak temporary output directory');

  const optOutRes = runJson(['transpile', FIXTURE, '--opt-out', '--json']);
  assert.equal(optOutRes.status, 'opted-out');
  assert.equal(optOutRes.gate.optedOut, true);

  const arrMod = path.join(dir, 'arr-mod');
  fs.mkdirSync(arrMod, { recursive: true });
  fs.writeFileSync(path.join(arrMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'arrmod',
    version: '1.0.0',
    license: 'All Rights Reserved',
  }));
  const arrOut = path.join(dir, 'arr-out');
  const blocked = runCli(['transpile', arrMod, '--out', arrOut, '--json']);
  assert.equal(blocked.status, 1);
  const blockedDoc = JSON.parse(blocked.stdout);
  assert.equal(blockedDoc.status, 'blocked');
  assert.equal(blockedDoc.gate.requiresUsagePrompt, true);
  assert.equal(fs.existsSync(arrOut), false);

  const allowedPersonal = runJson(['transpile', arrMod, '--out', arrOut, '--usage', 'personal', '--accept-responsibility', '--json']);
  assert.equal(allowedPersonal.status, 'converted');
  assert.equal(allowedPersonal.gate.redistributable, false);

  assert.equal(runCli(['transpile', FIXTURE]).status, 2);
  assert.equal(runCli(['transpile', FIXTURE, '--out', out, '--target', 'bogus']).status, 2);
  assert.equal(runCli(['transpile', FIXTURE, '--out', out, '--usage', 'bogus']).status, 2);
  assert.equal(runCli(['transpile', FIXTURE, '--out', out, '--backend', 'bogus']).status, 2);
});

test('CLI decompile enforces fail-closed gate, runs cleanly on MIT fixtures, and guards usage errors', (t) => {
  const dir = tempDir(t);
  const arrMod = path.join(dir, 'arr-decomp');
  fs.mkdirSync(arrMod, { recursive: true });
  fs.writeFileSync(path.join(arrMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'arrdecomp',
    version: '1.0.0',
    license: 'All Rights Reserved',
  }));
  const arrOut = path.join(dir, 'arr-decomp-out');
  const blocked = runCli(['decompile', arrMod, '--out', arrOut, '--json']);
  assert.equal(blocked.status, 1);
  const blockedDoc = JSON.parse(blocked.stdout);
  assert.equal(blockedDoc.kind, 'horizon-port-decompile');
  assert.equal(blockedDoc.status, 'blocked');
  assert.equal(blockedDoc.gate.requiresUsagePrompt, true);
  assert.equal(fs.existsSync(arrOut), false);

  const mitMod = path.join(dir, 'mit-decomp');
  fs.mkdirSync(mitMod, { recursive: true });
  fs.writeFileSync(path.join(mitMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'mitdecomp',
    version: '1.0.0',
    license: 'MIT',
  }));
  const mitOut = path.join(dir, 'mit-decomp-out');
  const mitJson = runJson(['decompile', mitMod, '--out', mitOut, '--json']);
  assert.equal(mitJson.kind, 'horizon-port-decompile');
  assert.equal(mitJson.status, 'decompiled');
  assert.equal(mitJson.classes.total, 0);

  const mitText = runCli(['decompile', mitMod, '--out', mitOut, '--force']);
  assert.equal(mitText.status, 0, mitText.stderr);
  assert.match(mitText.stdout, /# Horizon bytecode decompilation: mitdecomp \[decompiled\]/);

  const transpileDecompOut = path.join(dir, 'transpile-decomp-out');
  const transpileDecomp = runJson(['transpile', mitMod, '--out', transpileDecompOut, '--decompile', '--json']);
  assert.equal(transpileDecomp.status, 'converted');

  assert.equal(runCli(['decompile', mitMod]).status, 2);
  assert.equal(runCli(['decompile', mitMod, '--out', mitOut, '--backend', 'bogus']).status, 2);
  assert.equal(runCli(['decompile', mitMod, '--out', mitOut, '--usage', 'bogus']).status, 2);
});

test('cli shader subcommands inspect, validate, convert, check, and plan parity', (t) => {
  const dir = tempDir(t);
  const irisFixture = path.join(ROOT, 'test', 'fixtures', 'shaders', 'iris-sample');
  const hshaderFixture = path.join(ROOT, 'test', 'fixtures', 'shaders', 'hshader-sample');

  const ins = runJson(['shader', 'inspect', irisFixture, '--json']);
  assert.equal(ins.inspection.format, 'iris-optifine');
  assert.equal(ins.classification.label, 'Partly');

  const val = runJson(['shader', 'validate', hshaderFixture, '--json']);
  assert.equal(val.valid, true);
  assert.equal(val.api, '0.2');

  const outDir = path.join(dir, 'converted');
  const conv = runJson(['shader', 'convert', irisFixture, '--out', outDir, '--id', 'iris_sample', '--json']);
  assert.equal(conv.status, 'converted');
  assert.equal(conv.layout.valid, true);

  const plan = runJson(['shader', 'parity', irisFixture, '--json']);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.ok(plan.rows.some((r) => r.id === 'SHADER-VIS-001'));
  assert.ok(plan.rows.some((r) => r.id === 'SHADER-CHK-001'));

  const blockedCheck = runCli(['shader', 'check', hshaderFixture, '--json'], { env: { ...process.env, PATH: '' } });
  assert.equal(blockedCheck.status, 1);
  assert.equal(JSON.parse(blockedCheck.stdout).status, 'blocked');

  assert.equal(runCli(['shader']).status, 2);
  assert.equal(runCli(['shader', 'bogus', irisFixture]).status, 2);
  assert.equal(runCli(['shader', 'convert', irisFixture]).status, 2);
});

test('resourcepack CLI subcommands inspect, validate, migrate and build parity plans (#213)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-port-rp-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const legacyFixture = path.join(ROOT, 'test', 'fixtures', 'resourcepacks', 'legacy-1-21');
  const sampleFixture = path.join(ROOT, 'test', 'fixtures', 'resourcepacks', 'sample-26-3');

  const ins = runJson(['resourcepack', 'inspect', sampleFixture, '--json']);
  assert.equal(ins.inspection.mcmeta.valid, true);
  assert.equal(ins.classification.verdict, 'Works');

  const val = runJson(['resourcepack', 'validate', sampleFixture, '--json']);
  assert.equal(val.budget.valid, true);
  assert.equal(val.shaders.status, 'passed');

  const outDir = path.join(dir, 'migrated');
  const mig = runJson(['resourcepack', 'migrate', legacyFixture, '--out', outDir, '--target-format', '75', '--json']);
  assert.equal(mig.status, 'migrated');
  assert.equal(mig.summary.migratedItemDefinitions, 1);

  const plan = runJson(['resourcepack', 'parity', sampleFixture, '--json']);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.ok(plan.rows.some((r) => r.id === 'RP-RUNTIME-001'));

  assert.equal(runCli(['resourcepack']).status, 2);
  assert.equal(runCli(['resourcepack', 'bogus', sampleFixture]).status, 2);
  assert.equal(runCli(['resourcepack', 'migrate', sampleFixture]).status, 2);
});

test('datapack CLI subcommands inspect, upgrade, package and build parity plans (#221)', (t) => {
  const dir = tempDir(t);
  const dpFixture = path.join(ROOT, 'test', 'fixtures', 'datapacks', 'legacy-26-2');

  const ins = runJson(['datapack', 'inspect', dpFixture, '--json']);
  assert.equal(ins.inspection.isStandaloneDataPack, true);
  assert.equal(ins.classification.label, 'Partly');

  const upDir = path.join(dir, 'upgraded');
  const up = runJson(['datapack', 'upgrade', dpFixture, '--out', upDir, '--json']);
  assert.equal(up.status, 'upgraded');
  assert.ok(fs.existsSync(path.join(upDir, 'DATAPACK_UPGRADE.md')));
  assert.ok(fs.existsSync(path.join(upDir, 'data', 'sample_dp', 'function', 'tick.mcfunction')));
  assert.ok(fs.existsSync(path.join(upDir, 'data', 'sample_dp', 'recipe', 'stick.json')));

  const pkgDir = path.join(dir, 'packaged');
  const pkg = runJson(['datapack', 'package', upDir, '--out', pkgDir, '--json']);
  assert.equal(pkg.status, 'packaged');
  assert.equal(pkg.layout.valid, true);
  assert.ok(fs.existsSync(path.join(pkgDir, 'horizon-mod.toml')));

  const plan = runJson(['datapack', 'parity', dpFixture, '--json']);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.ok(plan.rows.some((r) => r.id === 'dp-server-fidelity'));

  const cliBlocked = runCli(['datapack', 'upgrade', dpFixture, '--out', path.join(dir, 'cli-out'), '--backend', 'horizon-cli', '--json'], {
    env: { ...process.env, PATH: '' },
  });
  assert.equal(cliBlocked.status, 1);
  assert.equal(JSON.parse(cliBlocked.stdout).status, 'blocked');

  assert.equal(runCli(['datapack']).status, 2);
  assert.equal(runCli(['datapack', 'bogus', dpFixture]).status, 2);
  assert.equal(runCli(['datapack', 'upgrade', dpFixture]).status, 2);
  assert.equal(runCli(['datapack', 'package', upDir]).status, 2);
});

test('upgrade-mc CLI upgrades synthetic legacy mod, emits era-delta parity rows, and blocks restrictive licences (#232)', (t) => {
  const dir = tempDir(t);
  const legacyMod = path.join(dir, 'legacy-1-12-2');
  const outDir = path.join(dir, 'upgraded-out');
  fs.mkdirSync(path.join(legacyMod, 'assets', 'legacy', 'lang'), { recursive: true });
  fs.mkdirSync(path.join(legacyMod, 'data', 'legacy', 'recipes'), { recursive: true });
  fs.writeFileSync(path.join(legacyMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'legacy',
    version: '1.0.0',
    license: 'MIT',
    depends: { minecraft: '1.12.2' },
  }));
  fs.writeFileSync(path.join(legacyMod, 'assets', 'legacy', 'lang', 'en_US.lang'), 'item.gem.name=Gem\n');
  fs.writeFileSync(path.join(legacyMod, 'data', 'legacy', 'recipes', 'gem.json'), JSON.stringify({ result: { item: 'minecraft:scute' } }));
  fs.writeFileSync(path.join(legacyMod, 'Legacy.java'), 'public class Legacy { void f() { GL11.glBegin(7); } }\n');

  const res = runJson(['upgrade-mc', legacyMod, '--out', outDir, '--target-horizon', '26.3', '--json']);
  assert.equal(res.status, 'partial');
  assert.equal(res.era.era, '1.6-1.12.2');
  assert.equal(res.target.target, '26.3');
  assert.equal(res.target.reason, 'explicit');
  assert.ok(res.parityPlan.rows.some((r) => r.category === 'era-delta' && r.id === 'era-delta-flattening-1.13'));
  assert.ok(fs.existsSync(path.join(outDir, 'UPGRADE_REPORT.md')));
  assert.ok(fs.existsSync(path.join(outDir, 'assets', 'legacy', 'lang', 'en_us.json')));

  const arrMod = path.join(dir, 'arr-legacy');
  fs.mkdirSync(arrMod, { recursive: true });
  fs.writeFileSync(path.join(arrMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'arrlegacy',
    version: '1.0.0',
    license: 'All Rights Reserved',
    depends: { minecraft: '1.12.2' },
  }));
  const blocked = runCli(['upgrade-mc', arrMod, '--json']);
  assert.equal(blocked.status, 1);
  assert.equal(JSON.parse(blocked.stdout).status, 'blocked');
});
