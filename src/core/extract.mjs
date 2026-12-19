// Source extraction into a portable inventory.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { materialize, resolveArchiveLimits } from './archive.mjs';
import { readMixinConfigs, readModMetadata, resourceRoot, scanContent } from './inspect.mjs';
import { EXTRACTION_KIND, RESULT_SCHEMA_VERSION, comparePaths, exists, formatBytes, relative, sha256File, walkFiles } from './shared.mjs';

function safeRelativeInside(root, file) {
  const rel = relative(root, file);
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
  return rel;
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// Reject names that cannot be represented on common filesystems. A mod may be
// extracted on Linux and copied to Windows or macOS later, so the check does
// not depend on the current platform.
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function portablePathProblem(rel) {
  if (typeof rel !== 'string' || rel === '') return 'path is empty';
  if (rel.includes('\0')) return 'path contains a NUL byte';
  if (rel.includes('\\')) return 'path contains a backslash separator';
  if (path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) return 'path is absolute';
  if (Buffer.byteLength(rel) > 1024) return 'path is longer than 1024 bytes';
  for (const segment of rel.split('/')) {
    if (!segment || segment === '.' || segment === '..') return `path segment ${JSON.stringify(segment)} is not allowed`;
    if (/[\u0000-\u001f<>:"|?*]/.test(segment)) return 'path contains a character that is not portable across filesystems';
    if (/[. ]$/.test(segment)) return 'path segment ends with a dot or space';
    if (WINDOWS_RESERVED_NAME.test(segment)) return `path segment ${JSON.stringify(segment)} is reserved on Windows`;
    if (Buffer.byteLength(segment) > 255) return 'path segment is longer than 255 bytes';
  }
  return null;
}

function assertPortablePath(rel, label) {
  const problem = portablePathProblem(rel);
  if (problem) throw new Error(`${label} ${JSON.stringify(rel)} is not portable: ${problem}`);
}

// Case-insensitive and Unicode-normalized collision detection, because two
// paths that differ only by case or normalization are one file on Windows or
// macOS.
function createPathClaims() {
  const exact = new Set();
  const folded = new Map();
  return {
    add(rel) {
      if (exact.has(rel)) return false;
      const key = rel.normalize('NFC').toLowerCase();
      const previous = folded.get(key);
      if (previous !== undefined && previous !== rel) {
        throw new Error(`Output paths collide on case-insensitive filesystems: ${JSON.stringify(previous)} and ${JSON.stringify(rel)}`);
      }
      exact.add(rel);
      folded.set(key, rel);
      return true;
    },
  };
}

function createExtractionBudget(limits) {
  let entries = 0;
  let total = 0;
  return {
    add(bytes, rel) {
      entries += 1;
      if (entries > limits.maxEntries) {
        throw new Error(`Extraction has more than ${limits.maxEntries} files at ${JSON.stringify(rel)}`);
      }
      if (bytes > limits.maxEntryBytes) {
        throw new Error(`Extraction file ${JSON.stringify(rel)} is ${formatBytes(bytes)}, over the ${formatBytes(limits.maxEntryBytes)} per-file limit`);
      }
      total += bytes;
      if (total > limits.maxTotalBytes) {
        throw new Error(`Extraction expands to more than the ${formatBytes(limits.maxTotalBytes)} total limit at ${JSON.stringify(rel)}`);
      }
    },
  };
}

function resolveOutputPath(root, ...parts) {
  const full = path.resolve(root, ...parts);
  const rel = path.relative(root, full);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`Refusing to write outside the extraction directory: ${JSON.stringify(parts.join('/'))}`);
  }
  return full;
}

function copyFileTracked(from, to, rel, records, budget) {
  const stat = fs.statSync(from);
  budget.add(stat.size, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  records.push({ path: rel, bytes: stat.size, sha256: sha256File(to) });
}

const INVENTORY_KINDS = new Map([
  ['.java', 'java'],
  ['.kt', 'kotlin'],
  ['.kts', 'kotlin'],
  ['.class', 'class'],
]);

// Opt-in clean-room inventory: file identity, size and digest only. Bodies are
// never copied into the output or embedded in the report.
export function buildSourceInventory(root, { limits = {} } = {}) {
  const resolved = resolveArchiveLimits(limits);
  const budget = createExtractionBudget(resolved);
  const files = [];
  walkFiles(root, (file) => {
    const kind = INVENTORY_KINDS.get(path.extname(file).toLowerCase());
    if (!kind) return;
    const rel = relative(root, file);
    assertPortablePath(rel, 'Inventory path');
    const stat = fs.statSync(file);
    budget.add(stat.size, rel);
    files.push({ path: rel, kind, bytes: stat.size, sha256: sha256File(file) });
  });
  files.sort((a, b) => comparePaths(a.path, b.path));
  const counts = { java: 0, kotlin: 0, class: 0 };
  let bytes = 0;
  for (const entry of files) {
    counts[entry.kind] += 1;
    bytes += entry.bytes;
  }
  return { files, counts, total: files.length, bytes };
}

function reportValue(value) {
  const text = String(value ?? 'unknown').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return text || 'unknown';
}

function inventoryReport(metadata, sourceType, inventory) {
  return [
    '# Horizon port kit source/class inventory',
    '# Deterministic output: sorted relative paths, sizes and SHA-256 digests. File bodies are not copied.',
    `mod: ${reportValue(metadata.id)} (${reportValue(metadata.name)}) version=${reportValue(metadata.version)} loader=${reportValue(metadata.loader)}`,
    `source-type: ${sourceType}`,
    `java: ${inventory.counts.java}`,
    `kotlin: ${inventory.counts.kotlin}`,
    `class: ${inventory.counts.class}`,
    `files: ${inventory.total}`,
    `bytes: ${inventory.bytes}`,
    ...inventory.files.map((entry) => `sha256 ${entry.sha256}  ${entry.bytes}  ${entry.path}`),
    '',
  ].join('\n');
}

export function extractMod(input, outDir, { force = false, inventory = false, limits = {} } = {}) {
  if (!outDir) throw new Error('extractMod requires an output directory');
  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) throw new Error('Refusing to use a filesystem root as the output directory');
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to extract into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to extract into a directory inside the input');
  }
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const resolvedLimits = resolveArchiveLimits(limits);
  const mat = materialize(inputAbs, resolvedLimits);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  // Write into a sibling staging directory first, so a failure never leaves a
  // half-written output or destroys an existing one that --force would replace.
  const staging = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
  let staged = true;
  try {
    const resRoot = resourceRoot(mat.root);
    const metadata = readModMetadata(resRoot);
    const mixins = readMixinConfigs(resRoot, metadata);
    const content = scanContent(resRoot);
    const records = [];
    const claims = createPathClaims();
    const budget = createExtractionBudget(resolvedLimits);

    const copyResource = (srcFile, rel) => {
      assertPortablePath(rel, 'Resource path');
      if (!claims.add(rel)) return;
      copyFileTracked(srcFile, resolveOutputPath(staging, 'resources', rel), rel, records, budget);
    };

    const addPath = (srcFile) => {
      if (!srcFile || !exists(srcFile)) return;
      const rel = safeRelativeInside(resRoot, srcFile);
      if (!rel || rel === '.') return;
      copyResource(srcFile, rel);
    };

    const copyDir = (relDir) => {
      const srcDir = path.join(resRoot, relDir);
      if (!exists(srcDir)) return;
      walkFiles(srcDir, (file) => {
        copyResource(file, `${relDir}/${relative(srcDir, file)}`);
      });
    };

    copyDir('assets');
    copyDir('data');

    addPath(metadata.manifestPath);
    for (const config of mixins) {
      const rel = String(config.path).replace(/^\/+/, '');
      if (!rel) continue;
      const problem = portablePathProblem(rel);
      if (problem) throw new Error(`Mixin config path ${JSON.stringify(rel)} is not safe: ${problem}`);
      addPath(path.join(resRoot, rel));
    }
    addPath(path.join(resRoot, 'pack.mcmeta'));
    if (exists(resRoot)) {
      let rootEntries = [];
      try {
        rootEntries = fs.readdirSync(resRoot, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
      } catch {
        rootEntries = [];
      }
      for (const entry of rootEntries) {
        if (!entry.isFile() || !/\.accesswidener$/i.test(entry.name)) continue;
        addPath(path.join(resRoot, entry.name));
      }
    }

    records.sort((a, b) => comparePaths(a.path, b.path));
    const manifestRel = metadata.manifestPath ? safeRelativeInside(resRoot, metadata.manifestPath) : null;
    const reportLines = [
      '# Horizon port kit extraction report',
      '# Deterministic output: sorted relative paths and SHA-256 digests, no timestamps.',
      `mod: ${reportValue(metadata.id)} (${reportValue(metadata.name)}) version=${reportValue(metadata.version)} loader=${reportValue(metadata.loader)}`,
      `manifest: ${manifestRel ?? 'none'}`,
      `assets: ${content.assets.total}`,
      `data: ${content.data.total}`,
      `files: ${records.length}`,
      ...records.map((record) => `sha256 ${record.sha256}  ${record.path}`),
      '',
    ];
    const report = reportLines.join('\n');
    fs.writeFileSync(resolveOutputPath(staging, 'extraction-report.txt'), report, 'utf8');

    let inventoryResult;
    if (inventory) {
      const sourceInventory = buildSourceInventory(mat.root, { limits: resolvedLimits });
      const invReport = inventoryReport(metadata, mat.sourceType, sourceInventory);
      fs.writeFileSync(resolveOutputPath(staging, 'inventory-report.txt'), invReport, 'utf8');
      inventoryResult = {
        reportPath: path.join(outAbs, 'inventory-report.txt'),
        report: invReport,
        ...sourceInventory,
      };
    }

    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(staging, outAbs);
    staged = false;

    const result = {
      schemaVersion: RESULT_SCHEMA_VERSION,
      kind: EXTRACTION_KIND,
      outDir: outAbs,
      reportPath: path.join(outAbs, 'extraction-report.txt'),
      files: records.map((record) => record.path),
      digests: Object.fromEntries(records.map((record) => [record.path, record.sha256])),
      mod: {
        id: metadata.id ?? null,
        name: metadata.name ?? null,
        version: metadata.version ?? null,
        loader: metadata.loader ?? null,
      },
      report,
    };
    if (inventoryResult) result.inventory = inventoryResult;
    return result;
  } finally {
    if (staged) fs.rmSync(staging, { recursive: true, force: true });
    mat.cleanup();
  }
}

