#!/usr/bin/env node
// Dependency-free PR sign-off checker.
// Reads the checklist in .github/PULL_REQUEST_TEMPLATE.md and the PR body from
// PR_BODY. Every template item must be checked or carry a concrete
// "N/A: <reason>". .github/workflows/pr-signoff.yml runs this from the base
// commit, so a pull request cannot edit its own validator.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECKBOX = /^- \[( |x|X)\] (.+)$/;
const CONTINUATION = /^\s{2,}(\S.*)$/;
const PLACEHOLDER_REASONS = new Set(['n/a', 'na', 'none', 'not applicable', 'no reason', 'nothing']);

export function parseChecklist(text) {
  const items = [];
  let current = null;
  for (const raw of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      current = null;
      continue;
    }
    const checkbox = line.match(CHECKBOX);
    if (checkbox) {
      current = { checked: checkbox[1].toLowerCase() === 'x', text: checkbox[2].trim() };
      items.push(current);
      continue;
    }
    const continuation = line.match(CONTINUATION);
    if (current && continuation) {
      current.text = `${current.text} ${continuation[1].trim()}`;
      continue;
    }
    current = null;
  }
  return items;
}

export function normalizeItem(text) {
  return String(text)
    .toLowerCase()
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.:;,\s]+$/, '')
    .trim();
}

export function naReason(text) {
  const match = String(text).match(/\bN\/A\b(?:\s*[:,-])?\s*(.*)$/i);
  return match ? match[1].replace(/[`*_]/g, '').trim() : null;
}

export function isConcreteReason(reason) {
  if (!reason) return false;
  const cleaned = reason
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 5 && !PLACEHOLDER_REASONS.has(cleaned);
}

export function signoffProblems(body, template) {
  const items = parseChecklist(template);
  if (!items.length) return ['no checklist items found in the pull request template'];
  const entries = parseChecklist(body);
  const problems = [];
  for (const item of items) {
    const key = normalizeItem(item.text);
    const entry = entries.find((candidate) => normalizeItem(candidate.text).startsWith(key));
    if (!entry) {
      problems.push(`missing checklist item: ${item.text}`);
      continue;
    }
    if (entry.checked) continue;
    if (!isConcreteReason(naReason(entry.text))) {
      problems.push(`unchecked without a concrete "N/A: <reason>": ${item.text}`);
    }
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const templatePath = process.env.PR_TEMPLATE || path.join(ROOT, '.github', 'PULL_REQUEST_TEMPLATE.md');
  const template = fs.readFileSync(templatePath, 'utf8');
  const problems = signoffProblems(process.env.PR_BODY ?? '', template);
  if (problems.length) {
    process.stderr.write(`PR sign-off check failed (${problems.length}):\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`PR sign-off check passed: ${parseChecklist(template).length} checklist items satisfied.\n`);
}
