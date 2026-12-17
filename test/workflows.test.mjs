import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
const TEMPLATE_PATH = path.join(ROOT, '.github', 'PULL_REQUEST_TEMPLATE.md');
const TEMPLATE = fs.readFileSync(TEMPLATE_PATH, 'utf8');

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
  const workflow = fs.readFileSync(workflowPath, 'utf8');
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
