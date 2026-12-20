import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  flattenTree,
  indexIssuesByTitle,
  parseRepoSlug,
  planIssueActions,
  renderBody,
  resolveLabels,
  resolveParentNumber,
  shouldWarnSubIssueLink,
} from '../scripts/sync-issues.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('issue title lookup is idempotent and skips pull requests', () => {
  const index = indexIssuesByTitle([
    { number: 10, title: 'Sector 1' },
    { number: 11, title: 'Sector 1' },
    { number: 12, title: 'A pull request', pull_request: {} },
  ]);
  assert.equal(index.get('Sector 1').number, 10, 'the first issue keeps the title');
  assert.equal(index.has('A pull request'), false);
  assert.equal(index.size, 1);
});

test('repo slug parsing accepts github.com and SSH alias remotes', () => {
  assert.equal(parseRepoSlug('git@github.com:owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoSlug('git@github-read:owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoSlug('git@github-write:owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoSlug('https://github.com/owner/repo.git'), 'owner/repo');
  assert.equal(parseRepoSlug('ssh://git@github.com/owner/repo'), 'owner/repo');
  assert.equal(parseRepoSlug('git@example.com:owner/repo.git'), null);
  assert.equal(parseRepoSlug(''), null);
});

test('a second sync plans updates instead of duplicate creations', () => {
  const nodes = [{ key: 'a', title: 'Alpha' }, { key: 'b', title: 'Beta' }];
  const first = planIssueActions(nodes, new Map());
  assert.deepEqual(first.map((action) => action.action), ['create', 'create']);
  assert.deepEqual(first.map((action) => action.existing), [null, null]);

  const existing = indexIssuesByTitle([{ number: 7, title: 'Alpha' }, { number: 8, title: 'Beta' }]);
  const second = planIssueActions(nodes, existing);
  assert.deepEqual(second.map((action) => action.action), ['update', 'update']);
  assert.deepEqual(second.map((action) => action.existing.number), [7, 8]);
});

test('label resolution keeps existing labels and reports creation failures', () => {
  const node = { labels: ['kind:leaf', 'area:core'] };

  const existing = new Set(['kind:leaf']);
  const created = [];
  const ok = resolveLabels(node, existing, {
    create: true,
    createLabel: (label) => { created.push(label); return { ok: true }; },
  });
  assert.deepEqual(ok.labels, ['kind:leaf', 'area:core']);
  assert.deepEqual(ok.warnings, []);
  assert.deepEqual(created, ['area:core']);
  assert.ok(existing.has('area:core'));

  const raced = resolveLabels({ labels: ['kind:sector'] }, new Set(), {
    create: true,
    createLabel: () => ({ ok: false, error: 'Validation Failed: already_exists' }),
  });
  assert.deepEqual(raced.labels, ['kind:sector'], 'an already-created label is accepted');
  assert.deepEqual(raced.warnings, []);

  const denied = resolveLabels({ labels: ['kind:sector'] }, new Set(), {
    create: true,
    createLabel: () => ({ ok: false, error: 'HTTP 403: Resource not accessible' }),
  });
  assert.deepEqual(denied.labels, []);
  assert.deepEqual(denied.warnings, ['could not create label kind:sector: HTTP 403: Resource not accessible']);

  const noCreate = resolveLabels(node, new Set(['kind:leaf']));
  assert.deepEqual(noCreate.labels, ['kind:leaf']);
  assert.deepEqual(noCreate.warnings, []);
});

test('a missing parent renders as not linked instead of a bogus number', () => {
  assert.equal(resolveParentNumber('sub-1-1', new Map()), null);
  assert.equal(resolveParentNumber(null, new Map([['sub-1-1', 5]])), null);
  assert.equal(resolveParentNumber('sub-1-1', new Map([['sub-1-1', 5]])), 5);

  const leaf = {
    kind: 'leaf', summary: 's', references: ['r'], research: 'r', onDeviceData: 'o',
    plan: 'p', proof: 'p', sourceChecks: 's', gaps: 'g',
  };
  assert.match(renderBody(leaf, null, []), /^Parent: not linked/m);
  assert.match(renderBody(leaf, 5, []), /^Parent: #5$/m);
  assert.match(renderBody({ ...leaf, kind: 'roadmap' }, null, []), /^Parent: none \(roadmap root\)$/m);
});

test('sub-issue link errors only warn when they are not expected', () => {
  for (const expected of ['already exists', 'duplicate', 'Validation Failed', 'may only have one parent']) {
    assert.equal(shouldWarnSubIssueLink(expected), false, expected);
  }
  assert.equal(shouldWarnSubIssueLink('HTTP 403: Resource not accessible'), true);
  assert.equal(shouldWarnSubIssueLink(''), true);
});

test('dry run renders every issue body deterministically without network access', () => {
  const run = () => spawnSync(process.execPath, ['scripts/sync-issues.mjs', '--dry-run'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const first = run();
  const second = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stderr, '');
  assert.equal(first.stdout, second.stdout, 'two dry runs must render the same text');

  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'roadmap.json'), 'utf8'));
  const nodes = flattenTree(data.root);
  const blocks = first.stdout.split('\n').filter((line) => line.startsWith('labels='));
  assert.equal(blocks.length, nodes.length);
  assert.match(first.stdout, /^# Roadmap dry run$/m);
  for (const node of nodes) assert.ok(first.stdout.includes(`## ${node.title}`), `missing ${node.title}`);
});
