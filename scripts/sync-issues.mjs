#!/usr/bin/env node
// Dependency-free roadmap issue sync helper.
// Reads docs/roadmap.json, creates missing issues through `gh api`, updates
// bodies with parent/child links, attempts native sub-issue links and writes
// docs/roadmap-links.json. Use --dry-run to render without calling gh.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_PATH = path.join(ROOT, 'docs', 'roadmap.json');
const LINKS_PATH = path.join(ROOT, 'docs', 'roadmap-links.json');

process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
});

export function flattenTree(root) {
  const nodes = [];
  const visit = (node, parentKey) => {
    nodes.push({ ...node, parentKey });
    for (const child of node.children ?? []) visit(child, node.key);
  };
  visit(root, null);
  return nodes;
}

export function validateRoadmap(data) {
  const errors = [];
  if (!data || data.schemaVersion !== 1 || !data.root) return ['roadmap must have schemaVersion 1 and root'];
  const keys = new Set();
  const titles = new Set();
  const visit = (node, parentKey, depth) => {
    if (!node.key || !node.title || !node.kind) errors.push(`node at depth ${depth} missing key, title or kind`);
    if (keys.has(node.key)) errors.push(`duplicate key: ${node.key}`);
    keys.add(node.key);
    if (titles.has(node.title)) errors.push(`duplicate title: ${node.title}`);
    titles.add(node.title);
    if (node.kind === 'leaf') {
      for (const field of ['summary', 'references', 'research', 'onDeviceData', 'plan', 'proof', 'sourceChecks']) {
        if (!node[field] || (Array.isArray(node[field]) && !node[field].length)) {
          errors.push(`leaf ${node.key} missing ${field}`);
        }
      }
      if ((node.children ?? []).length) errors.push(`leaf ${node.key} must not have children`);
    } else if (!(node.children ?? []).length) {
      errors.push(`tracker ${node.key} has no children`);
    }
    for (const child of node.children ?? []) visit(child, node.key, depth + 1);
  };
  visit(data.root, null, 0);
  return errors;
}

function bullets(values) {
  const list = Array.isArray(values) ? values : [values];
  return list.filter(Boolean).map((item) => {
    const text = String(item).trim();
    return text.startsWith('- ') ? text : `- ${text}`;
  }).join('\n');
}

export function renderBody(node, parentNumber, childLinks) {
  const parentLine = parentNumber
    ? `Parent: #${parentNumber}`
    : node.kind === 'roadmap'
      ? 'Parent: none (roadmap root)'
      : 'Parent: not linked (parent issue missing from sync state)';
  const childrenText = node.kind === 'leaf'
    ? 'No child issues. This leaf is sized for one session.'
    : `${childLinks.length ? childLinks.map((child) => `- [ ] #${child.number} ${child.title}`).join('\n') : '- Child issues will be linked by the sync script.'}`;
  return [
    `## Summary\n${node.summary}`,
    `## Parent\n${parentLine}`,
    `## References\n${bullets(node.references)}`,
    `## Research\n${node.research}`,
    `## On-device data\n${node.onDeviceData}`,
    `## Plan\n${node.plan}`,
    `## How to prove it\n${node.proof}`,
    `## Source checks\n${node.sourceChecks}`,
    `## Gaps and open questions\n${node.gaps || 'No extra gaps recorded. If something needed here cannot be obtained, record it in this issue and docs/research-notes.md instead of omitting it.'}`,
    `## Children\n${childrenText}`,
  ].join('\n\n');
}

function gh(args, { allowFail = false, input } = {}) {
  const res = spawnSync('gh', args, {
    cwd: ROOT,
    encoding: 'utf8',
    input,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (res.error) {
    if (allowFail) return { ok: false, error: res.error.message };
    throw res.error;
  }
  if (res.status !== 0) {
    const message = (res.stderr || res.stdout || '').trim();
    if (allowFail) return { ok: false, error: message, status: res.status };
    throw new Error(`gh ${args.join(' ')} failed: ${message}`);
  }
  return { ok: true, stdout: res.stdout, status: res.status };
}

export function parseRepoSlug(url) {
  const match = String(url || '').trim().match(/(?:github\.com|github-read|github-write)[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

function repoSlug() {
  const res = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' });
  const url = (res.stdout || '').trim();
  const slug = parseRepoSlug(url);
  if (!slug) throw new Error(`Could not derive owner/repo from remote: ${url}`);
  return slug;
}

function parsePagedJson(text) {
  const chunks = String(text || '').trim();
  if (!chunks) return [];
  // `gh api --paginate` emits concatenated JSON arrays. Split top-level arrays.
  const items = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < chunks.length; i += 1) {
    const ch = chunks[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const parsed = JSON.parse(chunks.slice(start, i + 1));
        if (Array.isArray(parsed)) items.push(...parsed);
        start = -1;
      }
    }
  }
  return items;
}

function createLabelViaGh(label) {
  const colors = { 'kind:roadmap': '5319e7', 'kind:sector': '1d76db', 'kind:subsector': '0e8a16', 'kind:leaf': 'fbca04' };
  const color = colors[label] ?? (label.startsWith('area:') ? 'c5def5' : 'ededed');
  return gh(['api', `repos/${repoSlug()}/labels`, '-X', 'POST', '-f', `name=${label}`, '-f', `color=${color}`, '-f', `description=Roadmap label ${label}`], { allowFail: true });
}

export function resolveLabels(node, existingLabels, { create = false, createLabel } = {}) {
  const labels = [];
  const warnings = [];
  for (const label of node.labels ?? []) {
    if (existingLabels.has(label)) {
      labels.push(label);
      continue;
    }
    if (!create) continue;
    const result = createLabel ? createLabel(label) : { ok: false, error: 'no label creator configured' };
    if (result.ok) {
      existingLabels.add(label);
      labels.push(label);
    } else if (/already_exists/i.test(result.error ?? '')) {
      // Another process may have created it between the list and the create.
      existingLabels.add(label);
      labels.push(label);
    } else {
      warnings.push(`could not create label ${label}: ${result.error}`);
    }
  }
  return { labels, warnings };
}

export function indexIssuesByTitle(issues) {
  const byTitle = new Map();
  for (const issue of issues) {
    if (issue.pull_request) continue;
    if (!byTitle.has(issue.title)) byTitle.set(issue.title, issue);
  }
  return byTitle;
}

export function planIssueActions(nodes, byTitle) {
  return nodes.map((node) => {
    const existing = byTitle.get(node.title) ?? null;
    return { node, existing, action: existing ? 'update' : 'create' };
  });
}

export function resolveParentNumber(parentKey, numberByKey) {
  if (!parentKey || !numberByKey.has(parentKey)) return null;
  return numberByKey.get(parentKey);
}

export function shouldWarnSubIssueLink(error) {
  return !/already|exists|validation|duplicate|may only have one parent/i.test(String(error ?? ''));
}

export function isDryRun(argv) {
  return argv.includes('--dry-run');
}

export function main(argv = process.argv.slice(2)) {
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const errors = validateRoadmap(data);
  if (errors.length) {
    process.stderr.write(`roadmap validation failed:\n${errors.map((e) => `- ${e}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  const nodes = flattenTree(data.root);
  const dryRun = isDryRun(argv);

  if (dryRun) {
    const lines = ['# Roadmap dry run', ''];
    for (const node of nodes) {
      const children = (node.children ?? []).map((child) => ({ number: 'pending', title: child.title }));
      lines.push(`## ${node.title}`, `labels=${(node.labels ?? []).join(',')}`, '', renderBody(node, 'pending', children), '');
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  const slug = repoSlug();
  const existingIssues = parsePagedJson(gh(['api', '--paginate', `repos/${slug}/issues?state=all&per_page=100`]).stdout);
  const byTitle = indexIssuesByTitle(existingIssues);
  const existingLabels = new Set(
    JSON.parse(gh(['api', `repos/${slug}/labels?per_page=100`]).stdout).map((label) => label.name),
  );

  const state = new Map();
  const createdOrFound = [];
  for (const { node, existing } of planIssueActions(nodes, byTitle)) {
    let issue = existing;
    if (!issue) {
      const { labels, warnings } = resolveLabels(node, existingLabels, { create: true, createLabel: createLabelViaGh });
      for (const warning of warnings) process.stderr.write(`warning: ${warning}\n`);
      const args = ['api', `repos/${slug}/issues`, '-X', 'POST', '-f', `title=${node.title}`, '-f', `body=${renderBody(node, null, [])}`];
      for (const label of labels) args.push('-f', `labels[]=${label}`);
      const res = gh(args);
      issue = JSON.parse(res.stdout);
      process.stderr.write(`created #${issue.number} ${node.title}\n`);
    } else {
      process.stderr.write(`exists #${issue.number} ${node.title}\n`);
    }
    state.set(node.key, { node, number: issue.number, nodeId: issue.node_id, databaseId: issue.id, title: node.title, url: issue.html_url });
    createdOrFound.push(state.get(node.key));
  }

  const numberByKey = new Map([...state.values()].map((entry) => [entry.node.key, entry.number]));
  const numberByTitle = new Map([...state.values()].map((entry) => [entry.title, entry.number]));

  for (const entry of [...state.values()].sort((a, b) => a.number - b.number)) {
    const node = entry.node;
    const parentKey = nodes.find((n) => n.key === node.key)?.parentKey;
    const parentNumber = resolveParentNumber(parentKey, numberByKey);
    const childLinks = (node.children ?? []).map((child) => ({
      number: numberByKey.get(child.key),
      title: child.title,
    }));
    const body = renderBody(node, parentNumber, childLinks);
    gh(['api', `repos/${slug}/issues/${entry.number}`, '-X', 'PATCH', '-f', `body=${body}`], { allowFail: true });
    for (const child of node.children ?? []) {
      const childEntry = state.get(child.key);
      if (!childEntry) continue;
      const link = gh(['api', `repos/${slug}/issues/${entry.number}/sub_issues`, '-X', 'POST', '-F', `sub_issue_id=${childEntry.databaseId}`], { allowFail: true });
      if (!link.ok && shouldWarnSubIssueLink(link.error)) {
        process.stderr.write(`warning: sub-issue link #${entry.number} -> #${childEntry.number} failed: ${link.error}\n`);
      }
    }
  }

  const links = {};
  for (const entry of [...state.values()].sort((a, b) => a.number - b.number)) {
    links[entry.node.key] = {
      number: entry.number,
      url: entry.url,
      title: entry.title,
      kind: entry.node.kind,
      parentKey: nodes.find((n) => n.key === entry.node.key)?.parentKey ?? null,
      children: (entry.node.children ?? []).map((child) => numberByTitle.get(child.title)),
    };
  }
  fs.writeFileSync(LINKS_PATH, `${JSON.stringify({ schemaVersion: 1, generatedFrom: 'docs/roadmap.json', issues: links }, null, 2)}\n`);
  process.stderr.write(`wrote ${path.relative(ROOT, LINKS_PATH)} with ${Object.keys(links).length} issues\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
