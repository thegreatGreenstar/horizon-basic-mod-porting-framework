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

function runCli(args, env = null) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: env ? { ...process.env, ...env } : undefined,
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
