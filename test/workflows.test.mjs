import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseChecklist,
  signoffProblems,
  naReason,
  isConcreteReason,
} from '../scripts/check-pr-signoff.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Read text files with LF endings. A Windows checkout can hand us CRLF, and
// the workflow checks below match on exact line boundaries.
function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

const TEMPLATE_PATH = path.join(ROOT, '.github', 'PULL_REQUEST_TEMPLATE.md');
const TEMPLATE = readText(TEMPLATE_PATH);
const TEST_WORKFLOW_PATH = path.join(ROOT, '.github', 'workflows', 'test.yml');
const TEST_WORKFLOW = readText(TEST_WORKFLOW_PATH);

const ALLOWED_ACTIONS = ['actions/checkout', 'actions/setup-node'];

// Returns every way the test workflow is weaker than the CI contract. Kept as
// a pure function so the guard itself is tested against mutated copies.
function ciWorkflowProblems(text) {
  const workflow = text.replace(/\r\n/g, '\n');
  const problems = [];
  if (!/^on:\s*$/m.test(workflow)) problems.push('missing on block');
  if (!/^\s{2}push:\s*$/m.test(workflow) || !/^\s{4}branches: \[main\]\s*$/m.test(workflow)) {
    problems.push('push trigger must be limited to main');
  }
  if (!/^\s{2}pull_request:\s*$/m.test(workflow)) problems.push('missing pull_request trigger');
  if (/pull_request_target/.test(workflow)) problems.push('test workflow must not use pull_request_target');
  if (!/^permissions:\s*$/m.test(workflow) || !/^\s{2}contents: read\s*$/m.test(workflow)) {
    problems.push('missing read-only contents permission');
  }
  if (/^\s{2}[a-z-]+: write\s*$/m.test(workflow)) problems.push('workflow requests a write permission');

  const matrix = workflow.match(/node-version: \[([^\]]+)\]/);
  if (!matrix) {
    problems.push('missing node-version matrix');
  } else {
    const versions = matrix[1].split(',').map((value) => value.trim()).filter(Boolean);
    for (const version of ['20', '22', '24']) {
      if (!versions.includes(version)) problems.push(`matrix missing Node ${version}`);
    }
    if (new Set(versions).size !== versions.length) problems.push('matrix repeats a Node version');
  }

  const osMatrix = workflow.match(/^\s+os: \[([^\]]+)\]/m);
  if (!osMatrix) {
    problems.push('missing os matrix');
  } else {
    const runners = osMatrix[1].split(',').map((value) => value.trim()).filter(Boolean);
    for (const runner of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
      if (!runners.includes(runner)) problems.push(`matrix missing ${runner} runner`);
    }
    if (new Set(runners).size !== runners.length) problems.push('matrix repeats an OS runner');
  }
  if (!/^\s+runs-on: \$\{\{ matrix\.os \}\}\s*$/m.test(workflow)) {
    problems.push('test job must run on matrix.os');
  }

  if (!/^\s*run: node test\/run-tests\.mjs\s*$/m.test(workflow)) problems.push('missing test command');
  if (/\b(?:npm (?:install|ci)|yarn(?: install)?|pnpm install)\b/.test(workflow)) {
    problems.push('workflow installs dependencies');
  }
  const actions = [...workflow.matchAll(/uses:\s*([^\s@]+)@/g)].map((match) => match[1]);
  for (const action of actions) {
    if (!ALLOWED_ACTIONS.includes(action)) problems.push(`third-party action ${action}`);
  }
  for (const action of ALLOWED_ACTIONS) {
    if (!actions.includes(action)) problems.push(`missing ${action}`);
  }
  if (!/persist-credentials: false/.test(workflow)) problems.push('checkout must not persist credentials');
  return problems;
}

function mutateWorkflow(from, to) {
  assert.ok(TEST_WORKFLOW.includes(from), `test workflow no longer contains ${from}`);
  return TEST_WORKFLOW.replace(from, to);
}

function bodyWith(mutate = () => {}) {
  const items = parseChecklist(TEMPLATE).map((item) => ({ ...item }));
  mutate(items);
  return items.map((item) => `- [${item.checked ? 'x' : ' '}] ${item.text}`).join('\n');
}

test('PR template checklist is parsed with continuation lines joined', () => {
  const items = parseChecklist(TEMPLATE);
  assert.equal(items.length, 8);
  assert.ok(items.every((item) => item.checked === false));
  assert.ok(items.some((item) => item.text.includes('the roadmap notes.')));
  assert.ok(items.some((item) => item.text.startsWith('No third-party runtime dependencies added')));
});

test('sign-off passes only for checked items or concrete N/A reasons', () => {
  const allChecked = () => bodyWith((items) => items.forEach((item) => { item.checked = true; }));
  const oneProblem = (mutate) => signoffProblems(bodyWith((items) => {
    items.forEach((item) => { item.checked = true; });
    mutate(items);
  }), TEMPLATE);

  assert.deepEqual(signoffProblems(allChecked(), TEMPLATE), []);
  assert.deepEqual(oneProblem((items) => {
    items[0].checked = false;
    items[0].text += ' - N/A: no code changed';
  }), []);

  const bare = oneProblem((items) => { items[0].checked = false; items[0].text += ' - N/A'; });
  assert.equal(bare.length, 1);
  assert.match(bare[0], /unchecked without a concrete/);

  assert.equal(oneProblem((items) => { items[0].checked = false; items[0].text += ' - N/A: none'; }).length, 1);
  assert.equal(oneProblem((items) => { items[0].checked = false; }).length, 1);

  const missing = oneProblem((items) => items.splice(1, 1));
  assert.equal(missing.length, 1);
  assert.match(missing[0], /missing checklist item/);
});

test('N/A reasons are extracted and must be concrete', () => {
  assert.equal(naReason('Docs updated - N/A: no facts changed'), 'no facts changed');
  assert.equal(naReason('Docs updated - N/A'), '');
  assert.equal(naReason('Docs updated'), null);
  assert.ok(isConcreteReason('no facts changed'));
  assert.ok(!isConcreteReason(''));
  assert.ok(!isConcreteReason('none'));
  assert.ok(!isConcreteReason('N/A'));
});

test('sign-off CLI passes valid bodies and fails invalid ones', () => {
  const run = (body) => spawnSync(process.execPath, ['scripts/check-pr-signoff.mjs'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, PR_BODY: body, PR_TEMPLATE: TEMPLATE_PATH },
  });
  const valid = run(bodyWith((items) => items.forEach((item) => { item.checked = true; })));
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /PR sign-off check passed: 8 checklist items satisfied/);

  const invalid = run(bodyWith((items) => {
    items.forEach((item) => { item.checked = true; });
    items[2].checked = false;
    items[2].text += ' - N/A';
  }));
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /PR sign-off check failed \(1\)/);

  const empty = run('');
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /missing checklist item/);
});

test('PR sign-off workflow judges the base commit and keeps read-only permissions', () => {
  const workflowPath = path.join(ROOT, '.github', 'workflows', 'pr-signoff.yml');
  const scriptPath = path.join(ROOT, 'scripts', 'check-pr-signoff.mjs');
  assert.ok(fs.existsSync(workflowPath), 'missing .github/workflows/pr-signoff.yml');
  assert.ok(fs.existsSync(scriptPath), 'missing scripts/check-pr-signoff.mjs');
  const workflow = readText(workflowPath);
  // Public repositories block pull_request_target by default since 2026-12-02,
  // so the sign-off job must stay on the read-only pull_request event.
  assert.match(workflow, /^on:\n  pull_request:\n/m);
  assert.ok(!/^\s*pull_request_target:/m.test(workflow), 'pull_request_target is blocked by default in public repositories');
  assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}/);
  assert.ok(!workflow.includes('head.sha'));
  assert.ok(!workflow.includes('head.ref'));
  assert.match(workflow, /permissions:\s*\n\s*contents: read\s*\n/);
  assert.ok(!/pull-requests:\s*write/.test(workflow), 'sign-off must not request a write permission');
  assert.match(workflow, /PR_BODY: \$\{\{ github\.event\.pull_request\.body \}\}/);
  assert.match(workflow, /run: node scripts\/check-pr-signoff\.mjs/);
  assert.match(workflow, /persist-credentials: false/);
});

test('workflow reads normalize a CRLF checkout', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-workflow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'pr-signoff.yml');
  fs.writeFileSync(file, 'name: PR sign-off\r\non:\r\n  pull_request:\r\n');
  assert.match(readText(file), /^on:\n  pull_request:\n/m);
});

test('test workflow runs the suite on the Node matrix with read-only permissions', () => {
  assert.deepEqual(ciWorkflowProblems(TEST_WORKFLOW), []);
});

test('test workflow guard rejects every weakened variant', () => {
  const cases = [
    ['node-version: [20, 22, 24]', 'node-version: [20, 22]', /matrix missing Node 24/],
    ['os: [ubuntu-latest, macos-latest, windows-latest]', 'os: [ubuntu-latest, macos-latest]', /matrix missing windows-latest runner/],
    ['os: [ubuntu-latest, macos-latest, windows-latest]', 'os: [ubuntu-latest, windows-latest]', /matrix missing macos-latest runner/],
    ['runs-on: ${{ matrix.os }}', 'runs-on: ubuntu-latest', /test job must run on matrix\.os/],
    ['run: node test/run-tests.mjs', 'run: npm ci && node test/run-tests.mjs', /installs dependencies/],
    ['contents: read', 'contents: write', /write permission/],
    ['actions/checkout@v4', 'evil/action@v1', /third-party action evil\/action/],
    ['pull_request:', 'pull_request_target:', /pull_request_target/],
    ['persist-credentials: false', 'persist-credentials: true', /persist credentials/],
  ];
  for (const [from, to, expected] of cases) {
    const problems = ciWorkflowProblems(mutateWorkflow(from, to));
    assert.ok(problems.some((problem) => expected.test(problem)), `${from} -> ${to} was not rejected: ${problems}`);
  }
});
