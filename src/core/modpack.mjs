// Offline batch triage for mod directories, Modrinth .mrpack archives and CurseForge manifests.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { extractArchiveToTemp, resolveArchiveLimits } from './archive.mjs';
import { inspectMod } from './inspect.mjs';
import { classifyInspection } from './mapping.mjs';
import { classifyResourcePack, inspectResourcePack } from './resourcepack.mjs';
import { classifyDataPack, inspectDataPack } from './datapack.mjs';
import { comparePaths, exists, readJson, relative, toPosix } from './shared.mjs';
import { detectMinecraftEra, resolveTargetVersion } from './mc-version.mjs';

export const MODPACK_TRIAGE_SCHEMA_VERSION = 1;
export const MODPACK_TRIAGE_KIND = 'horizon-port-modpack-triage';

const MOD_ARCHIVE_EXT = new Set(['.jar', '.hmod', '.zip', '.litemod']);

const CLASSIFICATION_ORDER = Object.freeze({
  Works: 0,
  Partly: 1,
  "Doesn't-run": 2,
  uninspected: 3,
});

function compareEntries(a, b) {
  const rankA = CLASSIFICATION_ORDER[a.classification] ?? 99;
  const rankB = CLASSIFICATION_ORDER[b.classification] ?? 99;
  if (rankA !== rankB) return rankA - rankB;
  const scoreA = typeof a.score === 'number' ? a.score : -1;
  const scoreB = typeof b.score === 'number' ? b.score : -1;
  if (scoreA !== scoreB) return scoreB - scoreA;
  return comparePaths(String(a.id ?? ''), String(b.id ?? ''))
    || comparePaths(String(a.path ?? ''), String(b.path ?? ''));
}

function normalizeEntryPath(value) {
  return toPosix(String(value ?? '')).replace(/^\.?\//, '');
}

function baseIdFromPath(entryPath) {
  const base = path.posix.basename(normalizeEntryPath(entryPath));
  const ext = path.posix.extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

function isModArchive(filePath) {
  return MOD_ARCHIVE_EXT.has(path.extname(filePath).toLowerCase());
}

function listModArchivesInDir(dir) {
  if (!exists(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && isModArchive(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .sort((a, b) => comparePaths(path.basename(a), path.basename(b)));
}

function inspectAndClassifyMod(filePath, displayPath, limitOverrides) {
  const inspection = inspectMod(filePath, limitOverrides);
  const classification = classifyInspection(inspection);
  const eraInfo = detectMinecraftEra(inspection);
  const id = inspection.metadata?.id ?? baseIdFromPath(displayPath);
  const nestedIds = (inspection.nestedJars ?? [])
    .filter((nested) => !nested.skipped && nested.metadata?.id)
    .map((nested) => nested.metadata.id);
  return {
    entry: {
      id,
      version: inspection.metadata?.version ?? null,
      loader: inspection.metadata?.loader ?? null,
      era: eraInfo.era ?? null,
      minecraftVersion: inspection.metadata?.depends?.minecraft ?? null,
      classification: classification.classification,
      score: classification.score,
      status: 'inspected',
      path: normalizeEntryPath(displayPath),
      classes: {
        total: inspection.classes.total,
        modOwned: inspection.classes.modOwned,
        nestedOrLibrary: inspection.classes.nestedOrLibrary,
      },
      reason: null,
    },
    nestedIds,
  };
}

function remoteEntry({ id, displayPath, reason }) {
  return {
    id,
    version: null,
    loader: null,
    classification: 'uninspected',
    score: null,
    status: 'remote-only',
    path: normalizeEntryPath(displayPath),
    classes: null,
    reason,
  };
}

function findLocalFile(root, relPath, overrideDirs = []) {
  const clean = normalizeEntryPath(relPath);
  if (!clean || clean.startsWith('/') || clean.split('/').includes('..')) return null;
  const candidates = [path.join(root, clean)];
  for (const dir of overrideDirs) candidates.push(path.join(root, dir, clean));
  for (const candidate of candidates) {
    if (exists(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function collectFromModrinth(root, index, limitOverrides) {
  const rawEntries = [];
  const nestedIds = [];
  const seenPaths = new Set();
  const overrideDirs = ['overrides', 'client-overrides', 'server-overrides'];

  for (const file of Array.isArray(index.files) ? index.files : []) {
    if (!file || typeof file !== 'object' || !file.path) continue;
    const rel = normalizeEntryPath(file.path);
    seenPaths.add(rel);
    const local = findLocalFile(root, rel, overrideDirs);
    if (local && isModArchive(local)) {
      const result = inspectAndClassifyMod(local, rel, limitOverrides);
      rawEntries.push(result.entry);
      nestedIds.push(...result.nestedIds);
    } else {
      rawEntries.push(remoteEntry({
        id: baseIdFromPath(rel),
        displayPath: rel,
        reason: 'Remote-only Modrinth entry (no local JAR present; offline triage does not download files)',
      }));
    }
  }

  for (const dir of ['mods', ...overrideDirs.map((d) => `${d}/mods`)]) {
    for (const filePath of listModArchivesInDir(path.join(root, dir))) {
      const rel = relative(root, filePath);
      const canonical = rel.replace(/^(?:overrides|client-overrides|server-overrides)\//, '');
      if (seenPaths.has(rel) || seenPaths.has(canonical)) continue;
      seenPaths.add(rel);
      const result = inspectAndClassifyMod(filePath, canonical, limitOverrides);
      rawEntries.push(result.entry);
      nestedIds.push(...result.nestedIds);
    }
  }

  return {
    format: 'mrpack',
    name: typeof index.name === 'string' ? index.name : null,
    version: typeof index.versionId === 'string' ? index.versionId : null,
    rawEntries,
    nestedIds,
  };
}

function collectFromCurseForge(root, manifest, limitOverrides) {
  const rawEntries = [];
  const nestedIds = [];
  const overridesDir = typeof manifest.overrides === 'string' && manifest.overrides.trim()
    ? manifest.overrides.trim()
    : 'overrides';

  for (const file of Array.isArray(manifest.files) ? manifest.files : []) {
    if (!file || typeof file !== 'object') continue;
    const projectID = file.projectID ?? null;
    const fileID = file.fileID ?? null;
    if (projectID == null && fileID == null) continue;
    const id = fileID != null ? `curseforge-${projectID}-${fileID}` : `curseforge-${projectID}`;
    rawEntries.push(remoteEntry({
      id,
      displayPath: `${id}.jar`,
      reason: 'Remote-only CurseForge entry (projectID/fileID only; offline triage does not download files)',
    }));
  }

  for (const dir of [path.join(overridesDir, 'mods'), 'mods']) {
    for (const filePath of listModArchivesInDir(path.join(root, dir))) {
      const rel = relative(root, filePath);
      const result = inspectAndClassifyMod(filePath, rel, limitOverrides);
      rawEntries.push(result.entry);
      nestedIds.push(...result.nestedIds);
    }
  }

  return {
    format: 'curseforge',
    name: typeof manifest.name === 'string' ? manifest.name : null,
    version: typeof manifest.version === 'string' ? manifest.version : null,
    rawEntries,
    nestedIds,
  };
}

function collectFromDirectory(root, limitOverrides) {
  const rawEntries = [];
  const nestedIds = [];
  const seen = new Set();
  const dirs = [root, path.join(root, 'mods'), path.join(root, 'minecraft/mods'), path.join(root, 'coremods')];
  for (const dir of dirs) {
    for (const filePath of listModArchivesInDir(dir)) {
      const abs = path.resolve(filePath);
      if (seen.has(abs)) continue;
      seen.add(abs);
      const rel = relative(root, filePath);
      const result = inspectAndClassifyMod(filePath, rel, limitOverrides);
      rawEntries.push(result.entry);
      nestedIds.push(...result.nestedIds);
    }
  }
  return {
    format: 'directory',
    name: path.basename(root),
    version: null,
    rawEntries,
    nestedIds,
  };
}

function deduplicateEntries(rawEntries) {
  const sorted = [...rawEntries].sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.id, b.id));
  const keptById = new Map();
  const droppedById = new Map();
  const entries = [];

  for (const entry of sorted) {
    const key = entry.id;
    if (!key) {
      entries.push(entry);
      continue;
    }
    if (!keptById.has(key)) {
      keptById.set(key, entry);
      entries.push(entry);
    } else {
      const existing = keptById.get(key);
      // Prefer an inspected local JAR over a remote-only entry with the same ID.
      if (existing.status !== 'inspected' && entry.status === 'inspected') {
        const idx = entries.indexOf(existing);
        if (idx >= 0) entries[idx] = entry;
        keptById.set(key, entry);
        if (!droppedById.has(key)) droppedById.set(key, []);
        droppedById.get(key).push(existing.path);
      } else {
        if (!droppedById.has(key)) droppedById.set(key, []);
        droppedById.get(key).push(entry.path);
      }
    }
  }

  const deduplicated = [...droppedById.entries()]
    .sort(([a], [b]) => comparePaths(a, b))
    .map(([id, duplicatePaths]) => ({
      id,
      keptPath: keptById.get(id).path,
      duplicatePaths: [...new Set(duplicatePaths)].sort(comparePaths),
    }));

  return { entries, deduplicated };
}

function isCurseForgeManifest(json) {
  return Boolean(
    json
    && typeof json === 'object'
    && (json.manifestType === 'minecraftModpack' || (Array.isArray(json.files) && json.minecraft)),
  );
}

function collectModpack(root, limitOverrides) {
  const modrinthPath = path.join(root, 'modrinth.index.json');
  if (exists(modrinthPath)) {
    const index = readJson(modrinthPath);
    if (!index || typeof index !== 'object') {
      throw new Error(`Invalid Modrinth index JSON: modrinth.index.json`);
    }
    return collectFromModrinth(root, index, limitOverrides);
  }
  const manifestPath = path.join(root, 'manifest.json');
  if (exists(manifestPath)) {
    const manifest = readJson(manifestPath);
    if (isCurseForgeManifest(manifest)) {
      return collectFromCurseForge(root, manifest, limitOverrides);
    }
  }
  return collectFromDirectory(root, limitOverrides);
}

/**
 * Triage a directory of mods, a Modrinth .mrpack archive or a CurseForge
 * modpack manifest offline. Never downloads remote files.
 */
export function triageModpack(input, limitOverrides = {}) {
  const abs = path.resolve(String(input));
  if (!exists(abs)) throw new Error(`Not found: ${abs}`);
  const stat = fs.statSync(abs);
  const sourceName = path.basename(abs);
  let root = abs;
  let cleanup = () => {};

  if (!stat.isDirectory()) {
    const ext = path.extname(abs).toLowerCase();
    if (ext === '.json') {
      const json = readJson(abs);
      if (!json || typeof json !== 'object') {
        throw new Error(`Invalid modpack manifest JSON: ${sourceName}`);
      }
      const collected = path.basename(abs) === 'modrinth.index.json'
        ? collectFromModrinth(path.dirname(abs), json, limitOverrides)
        : isCurseForgeManifest(json)
          ? collectFromCurseForge(path.dirname(abs), json, limitOverrides)
          : (() => { throw new Error(`Unrecognized modpack manifest: ${sourceName}`); })();
      return buildModpackResult(
        sourceName,
        collected,
        scanBundledResourcePacks(path.dirname(abs), limitOverrides),
        scanBundledDataPacks(path.dirname(abs), limitOverrides),
      );
    }
    const limits = resolveArchiveLimits(limitOverrides);
    root = extractArchiveToTemp(abs, limits);
    cleanup = () => fs.rmSync(root, { recursive: true, force: true });
  }

  try {
    const collected = collectModpack(root, limitOverrides);
    return buildModpackResult(
      sourceName,
      collected,
      scanBundledResourcePacks(root, limitOverrides),
      scanBundledDataPacks(root, limitOverrides),
    );
  } finally {
    cleanup();
  }
}

function scanBundledResourcePacks(root, limitOverrides) {
  const results = [];
  for (const candidateRel of ['resourcepacks', 'overrides/resourcepacks']) {
    const dir = path.join(root, candidateRel);
    if (!exists(dir)) continue;
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
    } catch {
      continue;
    }
    for (const item of items) {
      const full = path.join(dir, item.name);
      const rel = `${candidateRel}/${item.name}`;
      if ((item.isDirectory() && exists(path.join(full, 'pack.mcmeta'))) || (item.isFile() && item.name.toLowerCase().endsWith('.zip'))) {
        const sourceType = item.isDirectory() ? 'directory' : 'archive';
        try {
          const inspection = inspectResourcePack(full, { limits: limitOverrides });
          const classification = classifyResourcePack(inspection);
          results.push({
            path: rel,
            name: item.name,
            sourceType,
            status: 'inspected',
            packFormat: inspection.mcmeta.packFormat,
            verdict: classification.verdict,
            score: classification.score,
            error: null,
          });
        } catch (error) {
          results.push({ path: rel, name: item.name, sourceType, status: 'error', packFormat: null, verdict: "Doesn't-run", score: 0, error: error.message });
        }
      }
    }
  }
  return results.sort((a, b) => comparePaths(a.path, b.path));
}

function scanBundledDataPacks(root, limitOverrides) {
  const results = [];
  for (const candidateRel of ['datapacks', 'overrides/datapacks']) {
    const dir = path.join(root, candidateRel);
    if (!exists(dir)) continue;
    let items = [];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
    } catch {
      continue;
    }
    for (const item of items) {
      const full = path.join(dir, item.name);
      const rel = `${candidateRel}/${item.name}`;
      if ((item.isDirectory() && exists(path.join(full, 'pack.mcmeta'))) || (item.isFile() && item.name.toLowerCase().endsWith('.zip'))) {
        const sourceType = item.isDirectory() ? 'directory' : 'archive';
        try {
          const inspection = inspectDataPack(full, { limits: limitOverrides });
          const classification = classifyDataPack(inspection);
          results.push({
            path: rel,
            name: item.name,
            sourceType,
            status: 'inspected',
            packFormat: inspection.packMcmeta.packFormat,
            schemaEra: inspection.schemaEra,
            needsWorldgenUpgrade: inspection.needsWorldgenUpgrade,
            verdict: classification.label,
            score: classification.score,
            error: null,
          });
        } catch (error) {
          results.push({
            path: rel,
            name: item.name,
            sourceType,
            status: 'error',
            packFormat: null,
            schemaEra: 'unknown',
            needsWorldgenUpgrade: false,
            verdict: "Doesn't-run",
            score: 0,
            error: error.message,
          });
        }
      }
    }
  }
  return results.sort((a, b) => comparePaths(a.path, b.path));
}

function buildModpackResult(sourceName, collected, resourcepacks = [], datapacks = []) {
  const { entries, deduplicated } = deduplicateEntries(collected.rawEntries);
  entries.sort(compareEntries);

  const byClassification = {
    Works: 0,
    Partly: 0,
    "Doesn't-run": 0,
    uninspected: 0,
  };
  let inspected = 0;
  let uninspected = 0;
  const loaderCounts = new Map();
  const eraCounts = new Map();
  const modVersions = [];
  for (const entry of entries) {
    byClassification[entry.classification] = (byClassification[entry.classification] ?? 0) + 1;
    if (entry.status === 'inspected') inspected += 1;
    else uninspected += 1;
    if (entry.loader) loaderCounts.set(entry.loader, (loaderCounts.get(entry.loader) ?? 0) + 1);
    if (entry.era) eraCounts.set(entry.era, (eraCounts.get(entry.era) ?? 0) + 1);
    if (entry.minecraftVersion) modVersions.push(String(entry.minecraftVersion));
  }
  const byLoader = Object.fromEntries([...loaderCounts.entries()].sort(([a], [b]) => comparePaths(a, b)));
  const byEra = Object.fromEntries([...eraCounts.entries()].sort(([a], [b]) => comparePaths(a, b)));
  const targetResolution = resolveTargetVersion(modVersions, []);

  const droppedCount = deduplicated.reduce((sum, item) => sum + item.duplicatePaths.length, 0);
  const nestedLibraryIds = [...new Set(collected.nestedIds)].sort(comparePaths);

  return {
    schemaVersion: MODPACK_TRIAGE_SCHEMA_VERSION,
    kind: MODPACK_TRIAGE_KIND,
    format: collected.format,
    source: sourceName,
    name: collected.name,
    version: collected.version,
    targetVersion: targetResolution.target,
    byLoader,
    byEra,
    summary: {
      total: entries.length,
      inspected,
      uninspected,
      deduplicated: droppedCount,
      byClassification,
    },
    entries,
    deduplicated,
    nestedLibraryIds,
    resourcepacks,
    datapacks,
  };
}

export function modpackTriageToMarkdown(result) {
  const lines = [
    '# Modpack triage',
    '',
    `Format: \`${result.format}\``,
    `Source: \`${result.source}\``,
  ];
  if (result.name) lines.push(`Name: ${result.name}`);
  if (result.version) lines.push(`Version: \`${result.version}\``);
  lines.push(
    '',
    '## Summary',
    '',
    `- Total entries: ${result.summary.total}`,
    `- Inspected: ${result.summary.inspected}`,
    `- Uninspected: ${result.summary.uninspected}`,
    `- Deduplicated: ${result.summary.deduplicated}`,
    `- Works: ${result.summary.byClassification.Works}`,
    `- Partly: ${result.summary.byClassification.Partly}`,
    `- Doesn't-run: ${result.summary.byClassification["Doesn't-run"]}`,
    `- uninspected: ${result.summary.byClassification.uninspected}`,
    '',
    '## Entries',
    '',
    '| ID | Classification | Score | Mod classes | Nested/lib classes | Status | Path |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  );
  for (const entry of result.entries) {
    const score = entry.score == null ? '-' : String(entry.score);
    const modOwned = entry.classes ? String(entry.classes.modOwned) : '-';
    const nestedOrLib = entry.classes ? String(entry.classes.nestedOrLibrary) : '-';
    lines.push(`| ${entry.id} | ${entry.classification} | ${score} | ${modOwned} | ${nestedOrLib} | ${entry.status} | ${entry.path} |`);
  }
  return `${lines.join('\n')}\n`;
}
