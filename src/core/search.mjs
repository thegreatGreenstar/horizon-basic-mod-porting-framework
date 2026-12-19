// Local and online mod registry search.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawnSync } from 'node:child_process';
import { ARCHIVE_EXT, materialize } from './archive.mjs';
import { MANIFEST_FILES, readModMetadata, resourceRoot } from './inspect.mjs';
import { hookMappingSource, listApiMappings, listHookCatalog } from './mapping.mjs';
import { RESULT_SCHEMA_VERSION, SEARCH_KIND, comparePaths, executableOnPath, launcherEntries, readJson, readText, relative, textField, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

function hashManifestFile(file) {
  try {
    // Manifests are text. Hash them with LF endings so a manifest checked out
    // with CRLF on Windows dedupes with the same manifest inside an archive.
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
  } catch {
    return null;
  }
}

function metadataFromManifestFile(file) {
  const base = path.basename(file);
  const meta = {
    id: null,
    name: null,
    version: null,
    loader: null,
    license: null,
    manifestPath: file,
    manifestHash: hashManifestFile(file),
  };
  if (base === 'horizon-mod.toml') {
    const toml = parseTomlLite(readText(file) || '');
    meta.loader = 'horizon';
    meta.id = toml.top.id ?? null;
    meta.name = toml.top.name ?? null;
    meta.version = toml.top.version ?? null;
    meta.license = toml.top.license ?? null;
  } else if (base === 'fabric.mod.json') {
    const json = readJson(file) || {};
    meta.loader = 'fabric';
    meta.id = json.id ?? null;
    meta.name = json.name ?? null;
    meta.version = json.version ?? null;
    meta.license = json.license ?? null;
  } else if (base === 'quilt.mod.json') {
    const json = readJson(file) || {};
    const loader = json.quilt_loader ?? {};
    meta.loader = 'quilt';
    meta.id = loader.id ?? null;
    meta.name = loader.metadata?.name ?? null;
    meta.version = loader.version ?? null;
    meta.license = loader.metadata?.license ?? null;
  } else if (base === 'mods.toml' || base === 'neoforge.mods.toml') {
    const toml = parseTomlLite(readText(file) || '');
    const first = toml.mods[0] ?? {};
    meta.loader = base === 'neoforge.mods.toml' || file.includes('neoforge') ? 'neoforge' : 'forge';
    meta.id = first.modId ?? null;
    meta.name = first.displayName ?? null;
    meta.version = first.version ?? null;
    meta.license = toml.top.license ?? null;
  }
  return meta;
}

// A local root can hold many mods, so discovery stops at a cap instead of
// walking an unbounded tree. Duplicate roots and copies of the same manifest
// collapse to one entry, keyed by manifest hash and falling back to a path.
const LOCAL_MOD_LIMIT = 500;
const MANIFEST_BASENAMES = new Set(MANIFEST_FILES.map((entry) => path.posix.basename(entry.path)));

function localModKey(metadata, manifestPath, archivePath = null) {
  if (metadata.manifestHash) return `hash:${metadata.manifestHash}`;
  if (archivePath) return `archive:${path.resolve(archivePath)}:${manifestPath ?? ''}`;
  return `path:${path.resolve(manifestPath)}`;
}

function discoverLocalMods(roots, { limit = LOCAL_MOD_LIMIT } = {}) {
  const cap = limit === null ? Infinity : limit;
  if (!(cap === Infinity || (Number.isInteger(cap) && cap > 0))) {
    throw new Error('local mod limit must be a positive integer or null');
  }
  const mods = [];
  const seen = new Set();
  let duplicates = 0;
  let truncated = false;

  const add = (metadata, { manifestPath, root, source, key }) => {
    if (mods.length >= cap) {
      truncated = true;
      return false;
    }
    if (seen.has(key)) {
      duplicates += 1;
      return true;
    }
    seen.add(key);
    mods.push({ ...metadata, manifestPath, root, source });
    return true;
  };

  for (const rawRoot of roots) {
    if (truncated) break;
    const rootAbs = path.resolve(String(rawRoot));
    if (!fs.existsSync(rootAbs)) continue;
    const stat = fs.statSync(rootAbs);
    if (stat.isFile()) {
      const ext = path.extname(rootAbs).toLowerCase();
      if (!ARCHIVE_EXT.has(ext)) continue;
      const mat = materialize(rootAbs);
      try {
        const resRoot = resourceRoot(mat.root);
        const metadata = readModMetadata(resRoot);
        if (metadata.loader) {
          const manifestPath = metadata.manifestPath ? relative(resRoot, metadata.manifestPath) : null;
          const manifestHash = metadata.manifestHash
            ?? (metadata.manifestPath ? hashManifestFile(metadata.manifestPath) : null);
          add({ ...metadata, manifestHash }, {
            manifestPath,
            root: path.basename(rootAbs),
            source: `local ${ext.slice(1)} archive ${path.basename(rootAbs)}`,
            key: localModKey({ ...metadata, manifestHash }, manifestPath, rootAbs),
          });
        }
      } finally {
        mat.cleanup();
      }
      continue;
    }
    walkFiles(rootAbs, (file) => {
      if (truncated) return false;
      if (!MANIFEST_BASENAMES.has(path.basename(file))) return;
      const metadata = metadataFromManifestFile(file);
      if (!metadata.loader) return;
      add(metadata, {
        manifestPath: relative(rootAbs, file),
        root: rootAbs,
        source: `local ${relative(rootAbs, file)}`,
        key: localModKey(metadata, file),
      });
      return !truncated;
    });
  }
  return { mods, duplicates, truncated, limit: cap === Infinity ? null : cap };
}

function searchScore(query, tokens, fields, id) {
  const haystack = fields.filter(Boolean).join(' ').toLowerCase();
  for (const token of tokens) {
    if (!haystack.includes(token)) return null;
  }
  if (!query) return 1;
  let score = 1;
  const idLower = String(id ?? '').toLowerCase();
  if (idLower === query) score += 100;
  else if (idLower.startsWith(query)) score += 50;
  for (const token of tokens) {
    if (idLower.includes(token)) score += 10;
    const matches = haystack.split(token).length - 1;
    score += Math.min(matches, 8);
  }
  return score;
}

// Registry index schema 1 [HORIZON-REGISTRY-INDEX]. The registry's CI is the
// authority on the full schema; search type-checks the fields it reads, skips
// entries it cannot interpret deterministically and never estimates the rest.
const REGISTRY_INDEX_SCHEMA = 1;
const REGISTRY_PROJECT_ID = /^[a-z0-9_]{1,64}$/;

function readRegistryVersion(raw, stats) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    stats.skippedVersions += 1;
    return null;
  }
  for (const key of ['version', 'published', 'changelog', 'api', 'side', 'game']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') {
      stats.skippedVersions += 1;
      return null;
    }
  }
  if (raw.capabilities !== undefined
    && (!Array.isArray(raw.capabilities) || raw.capabilities.some((value) => typeof value !== 'string'))) {
    stats.skippedVersions += 1;
    return null;
  }
  if (raw.file !== undefined) {
    if (!raw.file || typeof raw.file !== 'object' || Array.isArray(raw.file)) {
      stats.skippedVersions += 1;
      return null;
    }
    for (const key of ['name', 'url', 'sha256', 'signature']) {
      if (raw.file[key] !== undefined && typeof raw.file[key] !== 'string') {
        stats.skippedVersions += 1;
        return null;
      }
    }
    if (raw.file.size !== undefined && (!Number.isInteger(raw.file.size) || raw.file.size < 0)) {
      stats.skippedVersions += 1;
      return null;
    }
  }
  return { ...raw, capabilities: raw.capabilities ?? [] };
}

function readRegistryProject(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.id !== 'string' || !REGISTRY_PROJECT_ID.test(raw.id)) return null;
  // license and source are required strings in schema 1.
  if (typeof raw.license !== 'string' || !raw.license.trim()) return null;
  if (typeof raw.source !== 'string' || !raw.source.trim()) return null;
  for (const key of ['kind', 'name', 'summary', 'description', 'icon', 'key', 'companion_of', 'updated']) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return null;
  }
  for (const key of ['authors', 'owners', 'categories', 'tags', 'screenshots']) {
    if (raw[key] !== undefined
      && (!Array.isArray(raw[key]) || raw[key].some((value) => typeof value !== 'string'))) return null;
  }
  for (const key of ['downloads', 'stars']) {
    if (raw[key] !== undefined && (!Number.isInteger(raw[key]) || raw[key] < 0)) return null;
  }
  if (raw.versions !== undefined && !Array.isArray(raw.versions)) return null;
  return raw;
}

function readRegistryRevocations(rawRevoked, stats) {
  const byId = new Map();
  let entries = 0;
  if (rawRevoked === undefined) return { byId, entries };
  if (!Array.isArray(rawRevoked)) {
    stats.skippedRevoked += 1;
    return { byId, entries };
  }
  for (const raw of rawRevoked) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
      || typeof raw.id !== 'string' || !raw.id) {
      stats.skippedRevoked += 1;
      continue;
    }
    if ((raw.sha256 !== undefined && typeof raw.sha256 !== 'string')
      || (raw.reason !== undefined && typeof raw.reason !== 'string')
      || (raw.date !== undefined && typeof raw.date !== 'string')) {
      stats.skippedRevoked += 1;
      continue;
    }
    const reason = typeof raw.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : 'revoked';
    const record = byId.get(raw.id) ?? { all: null, hashes: new Map() };
    if (typeof raw.sha256 === 'string' && raw.sha256) {
      const hash = raw.sha256.toLowerCase();
      if (!record.hashes.has(hash)) record.hashes.set(hash, reason);
    } else if (!record.all) {
      record.all = reason;
    }
    byId.set(raw.id, record);
    entries += 1;
  }
  return { byId, entries };
}

function readRegistryIndex(payload, label = null) {
  const stats = {
    schema: null,
    error: null,
    projects: [],
    revocations: new Map(),
    revokedEntries: 0,
    skippedProjects: 0,
    skippedVersions: 0,
    skippedRevoked: 0,
  };
  let rawProjects = [];
  let rawRevoked;
  if (Array.isArray(payload)) {
    rawProjects = payload;
  } else if (payload && typeof payload === 'object') {
    const schema = payload.schema === undefined ? REGISTRY_INDEX_SCHEMA : payload.schema;
    if (!Number.isInteger(schema) || schema < 1) {
      stats.error = `invalid registry index schema ${JSON.stringify(payload.schema)}`;
      return stats;
    }
    if (schema > REGISTRY_INDEX_SCHEMA) {
      stats.error = `unsupported registry index schema ${schema}: update Horizon`;
      return stats;
    }
    stats.schema = schema;
    if (payload.projects !== undefined && !Array.isArray(payload.projects)) {
      stats.error = 'registry index projects is not an array';
      return stats;
    }
    rawProjects = payload.projects ?? [];
    rawRevoked = payload.revoked;
  } else {
    stats.error = label
      ? `registry index ${label} is missing or not valid JSON`
      : 'registry index is not an object';
    return stats;
  }

  const revocations = readRegistryRevocations(rawRevoked, stats);
  stats.revocations = revocations.byId;
  stats.revokedEntries = revocations.entries;

  const candidates = [];
  for (const raw of rawProjects) {
    const project = readRegistryProject(raw);
    if (!project) {
      stats.skippedProjects += 1;
      continue;
    }
    candidates.push(project);
  }
  // Schema 1 rule: an id listed twice leaves out every project with that id.
  const idCounts = new Map();
  for (const project of candidates) idCounts.set(project.id, (idCounts.get(project.id) ?? 0) + 1);
  for (const project of candidates) {
    if (idCounts.get(project.id) > 1) {
      stats.skippedProjects += 1;
      continue;
    }
    const versions = [];
    for (const rawVersion of project.versions ?? []) {
      const version = readRegistryVersion(rawVersion, stats);
      if (version) versions.push(version);
    }
    if (!versions.length) {
      stats.skippedProjects += 1;
      continue;
    }
    stats.projects.push({ project, versions });
  }
  return stats;
}

function registryRevocationState(record, versions) {
  const state = { all: false, versions: 0, reason: null };
  if (!record) return state;
  const reasons = new Set();
  let revoked = 0;
  for (const version of versions) {
    const hash = typeof version.file?.sha256 === 'string' ? version.file.sha256.toLowerCase() : null;
    if (record.all) {
      revoked += 1;
      reasons.add(record.all);
    } else if (hash && record.hashes.has(hash)) {
      revoked += 1;
      reasons.add(record.hashes.get(hash));
    }
  }
  state.versions = revoked;
  state.all = versions.length > 0 && revoked === versions.length;
  state.reason = [...reasons].sort(comparePaths).join('; ') || null;
  return state;
}

function registryProjectFields(project, versions) {
  const fields = [
    project.id,
    project.kind,
    project.name,
    project.summary,
    project.description,
    project.license,
    project.source,
  ];
  for (const key of ['authors', 'owners', 'categories', 'tags']) {
    if (Array.isArray(project[key])) fields.push(...project[key]);
  }
  for (const version of versions) {
    fields.push(version.version, version.api, version.side, version.game, ...version.capabilities);
  }
  return fields;
}

// Online sources use Node's https client directly so the TLS floor is enforced
// on the socket, certificate checks stay on and redirects are never followed.
// Tests inject `onlineTransport` and never open a socket.
const ONLINE_TIMEOUT = 10000;
const ONLINE_MAX_BYTES = 2 * 1024 * 1024;
const ONLINE_USER_AGENT = 'horizon-port-kit/0.1.0 (+https://github.com/thegreatGreenstar/horizon-basic-mod-porting-framework)';
// One socket per origin serializes concurrent searches instead of bursting an
// API, and the agent itself refuses a handshake below TLS 1.3.
const ONLINE_AGENT = new https.Agent({
  minVersion: 'TLSv1.3',
  keepAlive: true,
  maxSockets: 1,
});

function tlsAtLeast13(protocol) {
  const match = /^TLSv(\d+)\.(\d+)$/.exec(String(protocol ?? ''));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 3);
}

function httpsJson(urlString, { headers = {}, timeout = ONLINE_TIMEOUT } = {}) {
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(urlString);
    } catch {
      resolve({ error: 'invalid request URL' });
      return;
    }
    if (url.protocol !== 'https:') {
      resolve({ error: `refusing non-HTTPS URL (${url.protocol})` });
      return;
    }
    const req = https.request(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'user-agent': ONLINE_USER_AGENT,
        ...headers,
      },
      agent: ONLINE_AGENT,
      minVersion: 'TLSv1.3',
      rejectUnauthorized: true,
      timeout,
    }, (res) => {
      const protocol = typeof res.socket?.getProtocol === 'function' ? res.socket.getProtocol() : null;
      if (!tlsAtLeast13(protocol)) {
        res.resume();
        req.destroy();
        resolve({ error: `refusing TLS below 1.3 (${protocol ?? 'unknown'})` });
        return;
      }
      const chunks = [];
      let size = 0;
      let settled = false;
      res.on('data', (chunk) => {
        if (settled) return;
        size += chunk.length;
        if (size > ONLINE_MAX_BYTES) {
          settled = true;
          req.destroy();
          resolve({ error: `response exceeded ${ONLINE_MAX_BYTES} bytes` });
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({
          status: res.statusCode ?? null,
          retryAfter: res.headers['retry-after'] ?? null,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      res.on('error', () => {
        if (settled) return;
        settled = true;
        resolve({ error: 'response stream failed' });
      });
    });
    req.on('timeout', () => {
      const err = new Error('timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', (err) => {
      const code = err?.code ?? 'network error';
      resolve({ error: code === 'ETIMEDOUT' ? `request timed out after ${timeout} ms` : `request failed (${code})` });
    });
    req.end();
  });
}

// Launcher search is opt-in: it may contact the registry over the network, so
// the offline path never starts a process. The JSON shape is not pinned by the
// launcher docs, so the parser accepts a list or the common wrapper keys and
// reports an explicit error instead of guessing.
const LAUNCHER_SEARCH_TIMEOUT = 10000;

function launcherSearch(query, { launcherPath = null, env = process.env, timeout = LAUNCHER_SEARCH_TIMEOUT } = {}) {
  const info = {
    requested: true,
    queried: false,
    command: null,
    error: null,
    entries: 0,
    skipped: 0,
    results: 0,
    items: [],
  };
  const args = ['mods', 'search'];
  if (query) args.push(query);
  args.push('--json');
  info.command = `horizon-launcher ${args.join(' ')}`;
  const binary = launcherPath ? path.resolve(String(launcherPath)) : executableOnPath('horizon-launcher', env);
  if (!binary) {
    info.error = 'horizon-launcher not found on PATH';
    return info;
  }
  const res = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout,
    env,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (res.error?.code === 'ETIMEDOUT') {
    info.error = `horizon-launcher mods search timed out after ${timeout} ms`;
    return info;
  }
  if (res.error) {
    info.error = `horizon-launcher mods search failed (${res.error.code ?? 'spawn error'})`;
    return info;
  }
  if (res.status !== 0) {
    info.error = `horizon-launcher mods search exited with code ${res.status}`;
    return info;
  }
  let payload;
  try {
    payload = JSON.parse((res.stdout ?? '').trim());
  } catch {
    info.error = 'horizon-launcher mods search returned invalid JSON';
    return info;
  }
  const entries = launcherEntries(payload);
  if (!entries) {
    info.error = 'horizon-launcher mods search returned an unrecognized JSON shape';
    return info;
  }
  info.queried = true;
  info.entries = entries.length;
  info.items = entries;
  return info;
}

function launcherEntryResult(entry, query, tokens) {
  const id = textField(entry.id) ?? textField(entry.slug) ?? textField(entry.name);
  if (!id) return null;
  const name = textField(entry.name);
  const version = textField(entry.version);
  const source = textField(entry.source);
  const kind = textField(entry.kind);
  const fields = [id, name, version, source, kind, entry.summary, entry.description, entry.license];
  return {
    kind: 'launcher-mod',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      name ?? id,
      version ? `version=${version}` : null,
      `source=${source ?? 'unknown'}`,
      kind ? `kind=${kind}` : null,
    ].filter(Boolean).join(' '),
    status: entry.installed === true ? 'installed' : null,
    category: 'launcher-mod',
    blocking: false,
    source: source ?? 'horizon-launcher',
    launcherSource: source,
  };
}

const SEARCH_KIND_RANK = { api: 0, hook: 1, mod: 2, 'launcher-mod': 3, 'online-mod': 4, 'registry-project': 5 };

function compareSearchResults(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  const rankA = SEARCH_KIND_RANK[a.kind] ?? 9;
  const rankB = SEARCH_KIND_RANK[b.kind] ?? 9;
  if (rankA !== rankB) return rankA - rankB;
  return comparePaths(String(a.id), String(b.id));
}

function summarizeSearchResults(results, { registrySkipped = 0 } = {}) {
  return {
    total: results.length,
    api: results.filter((r) => r.kind === 'api').length,
    hook: results.filter((r) => r.kind === 'hook').length,
    mod: results.filter((r) => r.kind === 'mod').length,
    launcherMod: results.filter((r) => r.kind === 'launcher-mod').length,
    onlineMod: results.filter((r) => r.kind === 'online-mod').length,
    registryProject: results.filter((r) => r.kind === 'registry-project' && !r.revoked).length,
    registryRevoked: results.filter((r) => r.kind === 'registry-project' && r.revoked).length,
    registrySkipped,
  };
}

// Online project search is opt-in and makes at most one request per source per
// call. There are no automatic retries, so a rate limit is reported, never
// hammered. TLS, redirects and response size are handled by httpsJson.
export const ONLINE_SOURCES = Object.freeze(['modrinth', 'curseforge']);
const ONLINE_DEFAULT_LIMIT = 10;
const ONLINE_MAX_LIMIT = 25;

function onlineLimitValue(limit) {
  if (limit === undefined) return ONLINE_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > ONLINE_MAX_LIMIT) {
    throw new Error(`online limit must be an integer from 1 to ${ONLINE_MAX_LIMIT}`);
  }
  return limit;
}

function modrinthUrl(query, limit) {
  const url = new URL('https://api.modrinth.com/v2/search');
  url.searchParams.set('query', query);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', '0');
  url.searchParams.set('index', 'relevance');
  return url.toString();
}

function curseforgeUrl(query, limit, { gameId = 432, classId = null } = {}) {
  const url = new URL('https://api.curseforge.com/v1/mods/search');
  url.searchParams.set('gameId', String(gameId));
  if (classId !== null) url.searchParams.set('classId', String(classId));
  url.searchParams.set('searchFilter', query);
  url.searchParams.set('sortField', '13');
  url.searchParams.set('sortOrder', 'desc');
  url.searchParams.set('index', '0');
  url.searchParams.set('pageSize', String(limit));
  return url.toString();
}

function modrinthHits(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.hits)) return null;
  return payload.hits;
}

function curseforgeMods(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) return null;
  return payload.data;
}

function modrinthResult(entry, query, tokens) {
  const projectId = textField(entry.project_id);
  const slug = textField(entry.slug);
  const title = textField(entry.title);
  const id = projectId ?? slug;
  if (!id) return null;
  const description = textField(entry.description);
  const author = textField(entry.author);
  const projectType = textField(entry.project_type);
  const license = textField(entry.license);
  const categories = Array.isArray(entry.categories) ? entry.categories.filter((v) => typeof v === 'string') : [];
  const versions = Array.isArray(entry.versions) ? entry.versions.filter((v) => typeof v === 'string') : [];
  const downloads = Number.isInteger(entry.downloads) ? entry.downloads : null;
  const fields = [id, slug, title, description, author, projectType, license, ...categories, ...versions];
  return {
    kind: 'online-mod',
    platform: 'modrinth',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      title ?? id,
      projectType ? `type=${projectType}` : null,
      downloads === null ? null : `downloads=${downloads}`,
      author ? `author=${author}` : null,
    ].filter(Boolean).join(' '),
    status: null,
    category: projectType ?? 'mod',
    blocking: false,
    source: 'modrinth',
    url: slug && projectType ? `https://modrinth.com/${projectType}/${slug}` : null,
    downloads,
    author,
    license,
  };
}

function curseforgeResult(entry, query, tokens) {
  const numericId = Number.isInteger(entry.id) ? String(entry.id) : null;
  const slug = textField(entry.slug);
  const name = textField(entry.name);
  const id = numericId ?? slug;
  if (!id) return null;
  const summaryText = textField(entry.summary);
  const authors = Array.isArray(entry.authors)
    ? entry.authors.map((author) => textField(author?.name)).filter(Boolean)
    : [];
  const categories = Array.isArray(entry.categories)
    ? entry.categories.map((category) => textField(category?.name)).filter(Boolean)
    : [];
  const website = textField(entry.links?.websiteUrl);
  const downloads = Number.isInteger(entry.downloadCount) ? entry.downloadCount : null;
  const classId = Number.isInteger(entry.classId) ? entry.classId : null;
  const fields = [id, slug, name, summaryText, ...authors, ...categories];
  return {
    kind: 'online-mod',
    platform: 'curseforge',
    score: searchScore(query, tokens, fields, id) ?? 1,
    id,
    summary: [
      name ?? id,
      classId === null ? null : `class=${classId}`,
      downloads === null ? null : `downloads=${downloads}`,
      authors.length ? `authors=${authors.join(',')}` : null,
    ].filter(Boolean).join(' '),
    status: null,
    category: 'mod',
    blocking: false,
    source: 'curseforge',
    url: website,
    downloads,
    author: authors[0] ?? null,
    license: textField(entry.licenseType),
  };
}

async function collectOnlineSource(source, query, tokens, {
  transport,
  timeout,
  limit,
  curseforgeApiKey,
  curseforgeGameId,
  curseforgeClassId,
}) {
  const info = { source, queried: false, error: null, entries: 0, skipped: 0, results: 0 };
  const headers = {};
  let url;
  if (source === 'modrinth') {
    url = modrinthUrl(query, limit);
  } else {
    if (!curseforgeApiKey) {
      info.error = 'CURSEFORGE_API_KEY is not set';
      return { info, items: [] };
    }
    url = curseforgeUrl(query, limit, { gameId: curseforgeGameId, classId: curseforgeClassId });
    headers['x-api-key'] = curseforgeApiKey;
  }
  const response = await transport(url, { headers, timeout });
  if (response.error) {
    info.error = response.error;
    return { info, items: [] };
  }
  if (response.status === 429) {
    info.error = `rate limited by ${source}${response.retryAfter ? ` (retry after ${response.retryAfter})` : ''}`;
    return { info, items: [] };
  }
  if (response.status !== 200) {
    info.error = `${source} returned HTTP ${response.status}`;
    return { info, items: [] };
  }
  let payload;
  try {
    payload = JSON.parse(response.body);
  } catch {
    info.error = `${source} returned invalid JSON`;
    return { info, items: [] };
  }
  const entries = source === 'modrinth' ? modrinthHits(payload) : curseforgeMods(payload);
  if (!entries) {
    info.error = `${source} returned an unrecognized JSON shape`;
    return { info, items: [] };
  }
  info.queried = true;
  info.entries = entries.length;
  const seen = new Set();
  const items = [];
  for (const entry of entries) {
    const item = source === 'modrinth'
      ? modrinthResult(entry, query, tokens)
      : curseforgeResult(entry, query, tokens);
    if (!item || seen.has(item.id)) {
      info.skipped += 1;
      continue;
    }
    seen.add(item.id);
    items.push(item);
  }
  info.results = items.length;
  return { info, items };
}

export async function searchRegistryOnline(query, {
  sources = [],
  onlineTransport = httpsJson,
  onlineTimeout = ONLINE_TIMEOUT,
  onlineLimit,
  curseforgeApiKey = process.env.CURSEFORGE_API_KEY ?? null,
  curseforgeGameId = 432,
  curseforgeClassId = null,
  ...searchOptions
} = {}) {
  const requested = [...new Set((Array.isArray(sources) ? sources : [sources]).map(String))];
  const unknown = requested.filter((source) => !ONLINE_SOURCES.includes(source));
  if (unknown.length) throw new Error(`unknown online source: ${unknown.join(', ')}`);
  if (!requested.length) return searchRegistry(query, searchOptions);
  const limit = onlineLimitValue(onlineLimit);
  const rawQuery = String(query ?? '').trim();
  const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const sourceInfos = [];
  const items = [];
  for (const source of requested) {
    const collected = await collectOnlineSource(source, rawQuery, tokens, {
      transport: onlineTransport,
      timeout: onlineTimeout,
      limit,
      curseforgeApiKey,
      curseforgeGameId,
      curseforgeClassId,
    });
    sourceInfos.push(collected.info);
    items.push(...collected.items);
  }
  return searchRegistry(query, {
    ...searchOptions,
    online: { limit, sources: sourceInfos, items },
  });
}

export function searchRegistry(query, {
  roots = [],
  index = null,
  launcher = false,
  launcherPath = null,
  launcherTimeout,
  limit,
  env = process.env,
  online = null,
} = {}) {
  if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error('local mod limit must be a positive integer or null');
  }
  const rawQuery = String(query ?? '').trim();
  const tokens = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const results = [];

  for (const entry of listApiMappings()) {
    const fields = [entry.id, entry.category, entry.status, entry.java, entry.horizon, entry.notes, entry.requirement];
    const score = searchScore(rawQuery.toLowerCase(), tokens, fields, entry.id);
    if (score === null) continue;
    results.push({
      kind: 'api',
      score,
      id: entry.id,
      summary: `${entry.java} -> ${entry.horizon}`,
      status: entry.status,
      category: entry.category,
      blocking: entry.blocking,
      source: 'horizon-port-kit built-in API map',
    });
  }

  if (tokens.length) {
    const queryLower = rawQuery.toLowerCase();
    const hookSource = hookMappingSource();
    const sourceLabel = `${hookSource.repository}@${hookSource.commit.slice(0, 7)}`;
    for (const hook of listHookCatalog()) {
      const counterparts = [...hook.neoforge, ...hook.fabric, ...hook.paper];
      const fields = [hook.name, hook.side, hook.contract, ...counterparts];
      let score = searchScore(queryLower, tokens, fields, hook.name);
      if (score === null) continue;
      const exactCounterpart = counterparts.some((value) => {
        const lower = value.toLowerCase();
        return lower === queryLower || lower.split(',').some((part) => part.trim() === queryLower);
      });
      if (exactCounterpart) score += 100;
      const parts = [];
      if (hook.neoforge.length) parts.push(`neoforge=${hook.neoforge.join(', ')}`);
      if (hook.fabric.length) parts.push(`fabric=${hook.fabric.join(', ')}`);
      if (hook.paper.length) parts.push(`paper=${hook.paper.join(', ')}`);
      const label = parts.length ? parts.join(' | ') : '(no declared counterpart)';
      const flags = [`side=${hook.side}`, `contract=${hook.contract}`];
      if (hook.cancellable) flags.push('cancellable');
      if (hook.out) flags.push(`out=${hook.out}`);
      results.push({
        kind: 'hook',
        score,
        id: hook.name,
        summary: `${label} -> ${hook.name} (${flags.join(', ')})`,
        status: 'supported',
        category: 'hook',
        blocking: false,
        source: sourceLabel,
        hook,
      });
    }
  }

  let localInfo = null;
  if (roots && roots.length) {
    const discovered = discoverLocalMods(roots, { limit });
    localInfo = {
      roots: roots.length,
      mods: discovered.mods.length,
      duplicates: discovered.duplicates,
      truncated: discovered.truncated,
      limit: discovered.limit,
    };
    for (const mod of discovered.mods) {
      const fields = [mod.id, mod.name, mod.version, mod.loader, mod.license, mod.source];
      const score = searchScore(rawQuery.toLowerCase(), tokens, fields, mod.id);
      if (score === null) continue;
      results.push({
        kind: 'mod',
        score,
        id: mod.id ?? mod.manifestPath,
        summary: `${mod.name ?? 'unknown'} ${mod.version ?? ''} (${mod.loader ?? 'unknown'}, license=${mod.license ?? 'unknown'})`.trim(),
        status: null,
        category: 'local-mod',
        blocking: false,
        source: mod.source,
        manifestHash: mod.manifestHash,
      });
    }
  }

  let indexInfo = null;
  let registrySkipped = 0;
  if (index) {
    const payload = typeof index === 'string' ? readJson(index) : index;
    const registry = readRegistryIndex(payload, typeof index === 'string' ? path.basename(index) : null);
    indexInfo = {
      schema: registry.schema,
      error: registry.error,
      projects: registry.projects.length,
      versions: registry.projects.reduce((count, entry) => count + entry.versions.length, 0),
      revoked: registry.revokedEntries,
      skippedProjects: registry.skippedProjects,
      skippedVersions: registry.skippedVersions,
      skippedRevoked: registry.skippedRevoked,
    };
    registrySkipped = registry.skippedProjects + registry.skippedVersions + registry.skippedRevoked;
    for (const { project, versions } of registry.projects) {
      const revocation = registryRevocationState(registry.revocations.get(project.id), versions);
      const fields = registryProjectFields(project, versions);
      const score = searchScore(rawQuery.toLowerCase(), tokens, fields, project.id);
      if (score === null) continue;
      const latest = versions[0] ?? {};
      const summaryParts = [
        project.kind ?? 'mod',
        `license=${project.license}`,
        `versions=${versions.length}`,
        `latest=${latest.version ?? 'unknown'}`,
        `latestGame=${latest.game ?? 'unknown'}`,
        `source=${project.source}`,
      ];
      if (revocation.all) summaryParts.push(`revoked=${revocation.reason ?? 'revoked'}`);
      else if (revocation.versions) summaryParts.push(`revokedVersions=${revocation.versions}`);
      results.push({
        kind: 'registry-project',
        score,
        id: project.id,
        summary: summaryParts.join(' '),
        status: revocation.all ? 'revoked' : null,
        category: project.kind ?? 'mod',
        blocking: false,
        source: typeof index === 'string' ? `registry index ${path.basename(index)}` : 'registry index',
        revoked: revocation.all,
        revokedVersions: revocation.versions,
        revokedReason: revocation.reason,
        latest: {
          version: latest.version ?? null,
          game: latest.game ?? null,
          api: latest.api ?? null,
          side: latest.side ?? null,
          published: latest.published ?? null,
        },
      });
    }
  }

  let launcherInfo = null;
  if (launcher) {
    const rawLauncher = launcherSearch(rawQuery, {
      launcherPath,
      env,
      timeout: launcherTimeout ?? LAUNCHER_SEARCH_TIMEOUT,
    });
    const seenLauncher = new Set();
    for (const entry of rawLauncher.items) {
      const item = launcherEntryResult(entry, rawQuery.toLowerCase(), tokens);
      if (!item) {
        rawLauncher.skipped += 1;
        continue;
      }
      const key = `${item.launcherSource ?? ''}:${item.id}`;
      if (seenLauncher.has(key)) {
        rawLauncher.skipped += 1;
        continue;
      }
      seenLauncher.add(key);
      results.push(item);
    }
    rawLauncher.results = results.filter((item) => item.kind === 'launcher-mod').length;
    launcherInfo = { ...rawLauncher };
    delete launcherInfo.items;
  }

  let onlineInfo = null;
  if (online) {
    for (const item of online.items ?? []) results.push(item);
    onlineInfo = {
      requested: true,
      limit: online.limit ?? null,
      sources: online.sources ?? [],
    };
  }

  results.sort(compareSearchResults);

  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: SEARCH_KIND,
    query: rawQuery,
    results: results.map(({ score, ...rest }) => rest),
    index: indexInfo,
    local: localInfo,
    launcher: launcherInfo,
    online: onlineInfo,
    summary: summarizeSearchResults(results, { registrySkipped }),
  };
}

export function searchRegistryToText(result) {
  const lines = [
    `# Registry Search: ${result.query || '(all)'}`,
    `Results: total=${result.summary.total} api=${result.summary.api} hook=${result.summary.hook} mod=${result.summary.mod} launcherMod=${result.summary.launcherMod} onlineMod=${result.summary.onlineMod} registryProject=${result.summary.registryProject} registryRevoked=${result.summary.registryRevoked} registrySkipped=${result.summary.registrySkipped}`,
  ];
  if (result.index?.error) lines.push(`Index: ${result.index.error}`);
  if (result.local?.truncated) {
    lines.push(`Local: truncated at ${result.local.limit} mods (${result.local.duplicates} duplicate root or manifest entries skipped)`);
  } else if (result.local?.duplicates) {
    lines.push(`Local: ${result.local.duplicates} duplicate root or manifest entries skipped`);
  }
  if (result.launcher?.error) lines.push(`Launcher: ${result.launcher.error}`);
  else if (result.launcher) lines.push(`Launcher: ${result.launcher.results} from ${result.launcher.command}`);
  if (result.online) {
    for (const source of result.online.sources) {
      if (source.error) lines.push(`Online ${source.source}: ${source.error}`);
      else lines.push(`Online ${source.source}: ${source.results} result(s)`);
    }
  }
  lines.push('');
  if (!result.results.length) {
    lines.push('No matches.');
  } else {
    for (const item of result.results) {
      lines.push(`- [${item.kind}] ${item.id}: ${item.summary}`);
      if (item.source) lines.push(`  source: ${item.source}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

