// Shared schema constants and small filesystem helpers used across core modules.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const RESULT_SCHEMA_VERSION = 1;
export const INSPECTION_KIND = 'horizon-port-inspection';
export const CLASSIFICATION_KIND = 'horizon-port-classification';
export const EXTRACTION_KIND = 'horizon-port-extraction';
export const PARITY_COMPARISON_KIND = 'horizon-port-parity-comparison';
export const SEARCH_KIND = 'horizon-port-search';

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

// Reads the zip central directory without extracting anything, so entry names,
// declared sizes and Unix modes can be checked first.
export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

// Locale-independent ordering, so reports are identical on every host.
export function comparePaths(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function textField(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function walkFiles(root, visit, { skipDirs = ['.git', 'build', 'target', '.gradle', 'node_modules'] } = {}) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => comparePaths(a.name, b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.includes(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        count += 1;
        if (visit(full) === false) return count;
      }
    }
  }
  return count;
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function relative(root, p) {
  return toPosix(path.relative(root, p)) || '.';
}

export function copyTree(from, to, onFile) {
  const copied = [];
  walkFiles(from, (file) => {
    const rel = relative(from, file);
    const dest = path.join(to, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    copied.push(rel);
    if (onFile) onFile(rel, dest);
  });
  return copied;
}

// ---------------------------------------------------------------------------
// Horizon API mapping, classification, parity plans, extraction and reports
// ---------------------------------------------------------------------------

export function sortedObjectEntries(obj) {
  return Object.entries(obj ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

export function categorySummary(byCategory) {
  return sortedObjectEntries(byCategory).map(([cat, count]) => `${cat}=${count}`).join(', ');
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function launcherList(payload, wrapperKeys = ['mods', 'results', 'entries', 'items']) {
  const lists = [];
  const collect = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const key of wrapperKeys) {
      if (Array.isArray(value[key])) {
        lists.push(value[key]);
        return;
      }
    }
  };
  if (Array.isArray(payload)) lists.push(payload);
  else if (payload && typeof payload === 'object') {
    collect(payload);
    collect(payload.data);
    collect(payload.payload);
  }
  if (!lists.length) return null;
  return lists[0];
}

export function launcherEntries(payload) {
  const list = launcherList(payload);
  if (!list) return null;
  return list.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
}

export function executableOnPath(name, env) {
  const pathValue = env.PATH ?? env.Path ?? '';
  const dirs = String(pathValue).split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32'
    ? String(env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, process.platform === 'win32' ? `${name}${ext}` : name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Keep looking.
      }
    }
  }
  return null;
}

export function probeVersion(binary, args, env, timeout) {
  try {
    const res = spawnSync(binary, args, {
      encoding: 'utf8',
      timeout,
      env,
      maxBuffer: 256 * 1024,
    });
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
    const firstLine = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
    return {
      status: res.status,
      version: firstLine ? firstLine.slice(0, 160) : null,
    };
  } catch {
    return { status: null, version: null };
  }
}

