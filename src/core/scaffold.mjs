// Deterministic .hmod scaffold generator for hybrid non-AI and AI porting.
// Generates original skeleton files only; never copies or transpiles third-party
// Java or Kotlin code.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { portablePathProblem } from './extract.mjs';
import { HMOD_ID_PATTERN, validateHmodLayout } from './hmod.mjs';
import { inspectMod, normalizePortedFrom, resourceRoot } from './inspect.mjs';
import { mapJavaToHorizon } from './mapping.mjs';
import { createParityPlan } from './parity.mjs';
import { comparePaths, exists, relative, sha256File, walkFiles } from './shared.mjs';

export const SCAFFOLD_SCHEMA_VERSION = 1;
export const SCAFFOLD_KIND = 'horizon-port-scaffold';
export const SCAFFOLD_KINDS = Object.freeze(['content', 'native', 'wasm']);

const HEX_40_PATTERN = /^[0-9a-f]{40}$/i;
const DEFAULT_HORIZON_API = '0.2';
const DEFAULT_HORIZON_GAME = '26.3';
const LOCAL_SDK_PATH = '.horizon/sdk/api/crates/horizon-mod-api';
const CODE_CATEGORIES = new Set([
  'code',
  'lifecycle',
  'events',
  'commands',
  'networking',
  'config',
  'keybind',
  'render',
  'mixin',
  'access-widener',
  'reflection',
  'compatibility',
  'runtime',
]);

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function resolveOutputPath(root, rel) {
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck === '..' || relCheck.startsWith(`..${path.sep}`) || path.isAbsolute(relCheck)) {
    throw new Error(`Refusing to write outside the scaffold directory: ${JSON.stringify(rel)}`);
  }
  return full;
}

function normalizeModId(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return HMOD_ID_PATTERN.test(cleaned) ? cleaned : '';
}

function resolveSide(metadata) {
  const side = typeof metadata?.side === 'string' ? metadata.side.trim().toLowerCase() : '';
  if (side === 'client' || side === 'server' || side === 'both') return side;
  const env = typeof metadata?.environment === 'string' ? metadata.environment.trim().toLowerCase() : '';
  if (env === 'client') return 'client';
  if (env === 'server') return 'server';
  return 'both';
}

function chooseScaffoldKind(requested, inspection, mapping) {
  if (requested !== undefined && requested !== null && requested !== '') {
    const normalized = String(requested).trim().toLowerCase();
    if (!SCAFFOLD_KINDS.includes(normalized)) {
      throw new Error(`Invalid scaffold kind ${JSON.stringify(requested)}: expected ${SCAFFOLD_KINDS.join(', ')}`);
    }
    return normalized;
  }
  if ((inspection.source?.javaFiles ?? 0) > 0 || (inspection.source?.kotlinFiles ?? 0) > 0) return 'native';
  if ((inspection.classes?.modOwned ?? inspection.classes?.total ?? 0) > 0) return 'native';
  if ((mapping.mappings ?? []).some((entry) => entry.status !== 'supported' && CODE_CATEGORIES.has(entry.category))) {
    return 'native';
  }
  return 'content';
}

function resolveNativePins(kind, { horizonCommit = null, mixinsCommit = null } = {}) {
  const hasHorizon = horizonCommit !== null && horizonCommit !== undefined && String(horizonCommit).trim() !== '';
  const hasMixins = mixinsCommit !== null && mixinsCommit !== undefined && String(mixinsCommit).trim() !== '';
  if (!hasHorizon && !hasMixins) return null;
  if (kind !== 'native') {
    throw new Error('Commit pins (horizonCommit and mixinsCommit) apply only to native scaffolds');
  }
  if (!hasHorizon || !hasMixins) {
    throw new Error('Both horizonCommit and mixinsCommit are required to emit a [native] table');
  }
  const horizon = String(horizonCommit).trim().toLowerCase();
  const mixins = String(mixinsCommit).trim().toLowerCase();
  if (!HEX_40_PATTERN.test(horizon)) {
    throw new Error(`Invalid horizonCommit ${JSON.stringify(horizonCommit)}: expected a 40-character hex commit`);
  }
  if (!HEX_40_PATTERN.test(mixins)) {
    throw new Error(`Invalid mixinsCommit ${JSON.stringify(mixinsCommit)}: expected a 40-character hex commit`);
  }
  return { horizon, mixins };
}

function sanitizeComment(value) {
  return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tomlString(value) {
  const text = String(value ?? '');
  let out = '"';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

function rustStructName(id) {
  const parts = String(id).split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const pascal = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join('');
  const base = pascal || 'Port';
  return /^[0-9]/.test(base) ? `Mod${base}Mod` : `${base}Mod`;
}

function renderManifest({ id, name, version, license, side, namespaces, portedFrom, nativePins }) {
  const portedEntries = ['id', 'version', 'license', 'url']
    .filter((key) => portedFrom[key])
    .map((key) => `${key} = ${tomlString(portedFrom[key])}`);
  const lines = [
    `id = ${tomlString(id)}`,
    `name = ${tomlString(name)}`,
    `version = ${tomlString(version)}`,
    `license = ${tomlString(license)}`,
    `api = ${tomlString(DEFAULT_HORIZON_API)}`,
    `side = ${tomlString(side)}`,
    `namespaces = [${namespaces.map((ns) => tomlString(ns)).join(', ')}]`,
    `ported_from = { ${portedEntries.join(', ')} }`,
  ];
  if (nativePins) {
    lines.push(
      '',
      '[native]',
      `game = ${tomlString(DEFAULT_HORIZON_GAME)}`,
      `horizon = ${tomlString(nativePins.horizon)}`,
      `mixins = ${tomlString(nativePins.mixins)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function renderCargoToml({ id, version, kind }) {
  const lines = [
    '[package]',
    `name = ${tomlString(id)}`,
    `version = ${tomlString(version)}`,
    'edition = "2021"',
  ];
  if (kind === 'wasm') {
    lines.push(
      '',
      '[lib]',
      'crate-type = ["cdylib"]',
    );
  }
  lines.push(
    '',
    '[dependencies]',
    `horizon-mod-api = { path = ${tomlString(LOCAL_SDK_PATH)} }`,
  );
  return `${lines.join('\n')}\n`;
}

function renderLibRs({ id, originalId, version, loader, license, kind, plan, mapping }) {
  const structName = rustStructName(id);
  const hooksByMappingId = new Map();
  for (const entry of mapping.mappings ?? []) {
    if (Array.isArray(entry.hookMatches) && entry.hookMatches.length) {
      const sorted = [...entry.hookMatches].sort((a, b) => comparePaths(a.name, b.name));
      hooksByMappingId.set(entry.id, sorted);
    }
  }

  const lines = [
    '// Generated by horizon-port scaffold (deterministic clean-room skeleton).',
    `// Target: ${kind}`,
    `// Source mod: ${sanitizeComment(originalId)} ${sanitizeComment(version)} (loader: ${sanitizeComment(loader ?? 'unknown')}, license: ${sanitizeComment(license)})`,
    `// Parity plan digest: ${sanitizeComment(plan.planDigest)}`,
    '// No third-party Java or Kotlin code has been copied or translated.',
    '',
    'use mod_api::Hooks;',
    '',
    `pub struct ${structName};`,
    '',
    '// Parity row anchors:',
  ];

  const hookStubs = [];
  for (const row of plan.rows) {
    const target = sanitizeComment(row.horizonTarget);
    lines.push(`// TODO(${row.id}): [${row.category}/${row.mappingStatus}] ${target}`);
    const matched = row.mappingId ? hooksByMappingId.get(row.mappingId) ?? [] : [];
    for (const hook of matched) {
      const metaParts = [
        `side=${sanitizeComment(hook.side)}`,
        `contract=${sanitizeComment(hook.contract)}`,
        `cancellable=${Boolean(hook.cancellable)}`,
      ];
      if (hook.out) metaParts.push(`out=${sanitizeComment(hook.out)}`);
      hookStubs.push({
        rowId: row.id,
        name: sanitizeComment(hook.name),
        meta: metaParts.join(', '),
      });
    }
  }

  if (hookStubs.length) {
    lines.push('', '// Matched Horizon hook candidates (verify signatures against the pinned SDK):');
    for (const stub of hookStubs) {
      lines.push(`// TODO(${stub.rowId}): hook \`${stub.name}\` (${stub.meta})`);
      lines.push(`// fn ${stub.name}(...) { todo!(${JSON.stringify(stub.rowId)}) }`);
    }
  }

  lines.push(
    '',
    '#[mod_api::horizon_mod]',
    `impl Hooks for ${structName} {`,
    '    // Implement required Hooks methods clean-room against the pinned SDK.',
    '}',
    '',
  );

  return `${lines.join('\n')}`;
}

function createPathClaims() {
  const exact = new Set();
  const folded = new Map();
  return {
    add(rel) {
      if (exact.has(rel)) return false;
      const key = rel.normalize('NFC').toLowerCase();
      const previous = folded.get(key);
      if (previous !== undefined && previous !== rel) {
        throw new Error(`Scaffold output paths collide on case-insensitive filesystems: ${JSON.stringify(previous)} and ${JSON.stringify(rel)}`);
      }
      exact.add(rel);
      folded.set(key, rel);
      return true;
    },
  };
}

function buildTodoAnchors(plan, mapping) {
  const hooksByMappingId = new Map();
  for (const entry of mapping.mappings ?? []) {
    if (Array.isArray(entry.hookMatches) && entry.hookMatches.length) {
      hooksByMappingId.set(entry.id, [...new Set(entry.hookMatches.map((h) => h.name))].sort(comparePaths));
    }
  }
  return plan.rows
    .map((row) => ({
      rowId: row.id,
      category: row.category,
      mappingStatus: row.mappingStatus,
      hooks: row.mappingId ? hooksByMappingId.get(row.mappingId) ?? [] : [],
    }))
    .sort((a, b) => comparePaths(a.rowId, b.rowId));
}

export function scaffoldPort(input, outDir, options = {}) {
  if (!outDir) throw new Error('scaffoldPort requires an output directory');
  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) throw new Error('Refusing to use a filesystem root as the output directory');
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to scaffold into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to scaffold into a directory inside the input');
  }
  const force = Boolean(options.force);
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const inspection = inspectMod(inputAbs);
  const metadata = inspection.metadata ?? {};
  if (!metadata.loader || !metadata.id) {
    throw new Error('Cannot scaffold without a recognized mod manifest and id');
  }
  const hmodId = normalizeModId(metadata.id);
  if (!hmodId) {
    throw new Error(`Cannot derive a valid Horizon mod id from ${JSON.stringify(metadata.id)}`);
  }

  const mapping = mapJavaToHorizon(inspection);
  const resolvedKind = chooseScaffoldKind(options.kind, inspection, mapping);
  const nativePins = resolveNativePins(resolvedKind, {
    horizonCommit: options.horizonCommit,
    mixinsCommit: options.mixinsCommit,
  });
  const plan = createParityPlan(inspection, mapping);

  const name = typeof metadata.name === 'string' && metadata.name.trim() ? metadata.name.trim() : hmodId;
  const version = typeof metadata.version === 'string' && metadata.version.trim() ? metadata.version.trim() : '0.0.0';
  const license = typeof metadata.license === 'string' && metadata.license.trim() ? metadata.license.trim() : 'unknown';
  const side = resolveSide(metadata);
  const existingPortedFrom = normalizePortedFrom(metadata.portedFrom);
  const portedFrom = {
    id: existingPortedFrom?.id ?? metadata.id,
    version: existingPortedFrom?.version ?? version,
    license: existingPortedFrom?.license ?? license,
    ...(existingPortedFrom?.url ? { url: existingPortedFrom.url } : {}),
  };

  const namespaceSet = new Set([hmodId]);
  for (const ns of inspection.content?.assets?.namespaces ?? []) namespaceSet.add(ns);
  for (const ns of inspection.content?.data?.namespaces ?? []) namespaceSet.add(ns);
  const namespaces = [...namespaceSet].sort(comparePaths);

  const mat = materialize(inputAbs);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
  let staged = true;
  try {
    const claims = createPathClaims();
    const records = [];
    const writeGenerated = (rel, content) => {
      const problem = portablePathProblem(rel);
      if (problem) throw new Error(`Generated path ${JSON.stringify(rel)} is not portable: ${problem}`);
      if (!claims.add(rel)) return;
      const dest = resolveOutputPath(staging, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, 'utf8');
      records.push({ path: rel, sha256: sha256File(dest) });
    };

    writeGenerated('horizon-mod.toml', renderManifest({
      id: hmodId,
      name,
      version,
      license,
      side,
      namespaces,
      portedFrom,
      nativePins,
    }));

    if (resolvedKind === 'native' || resolvedKind === 'wasm') {
      writeGenerated('Cargo.toml', renderCargoToml({ id: hmodId, version, kind: resolvedKind }));
      writeGenerated('src/lib.rs', renderLibRs({
        id: hmodId,
        originalId: metadata.id,
        version,
        loader: metadata.loader,
        license,
        kind: resolvedKind,
        plan,
        mapping,
      }));
    }

    const resRoot = resourceRoot(mat.root);
    for (const relDir of ['assets', 'data']) {
      const srcDir = path.join(resRoot, relDir);
      if (!exists(srcDir)) continue;
      walkFiles(srcDir, (file) => {
        const rel = `${relDir}/${relative(srcDir, file)}`;
        const problem = portablePathProblem(rel);
        if (problem) throw new Error(`Resource path ${JSON.stringify(rel)} is not portable: ${problem}`);
        if (!claims.add(rel)) return;
        const dest = resolveOutputPath(staging, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file, dest);
        records.push({ path: rel, sha256: sha256File(dest) });
      });
    }

    const layout = validateHmodLayout(staging);
    if (!layout.valid) {
      const detail = layout.errors.map((issue) => `${issue.code}: ${issue.message}`).join('; ');
      throw new Error(`Generated scaffold failed layout validation: ${detail}`);
    }

    records.sort((a, b) => comparePaths(a.path, b.path));
    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(staging, outAbs);
    staged = false;

    return {
      schemaVersion: SCAFFOLD_SCHEMA_VERSION,
      kind: SCAFFOLD_KIND,
      target: resolvedKind,
      outDir: outAbs,
      mod: {
        id: hmodId,
        originalId: metadata.id,
        name,
        version,
        loader: metadata.loader,
        license,
        side,
      },
      namespaces,
      nativePinsEmitted: Boolean(nativePins),
      planDigest: plan.planDigest,
      todoAnchors: buildTodoAnchors(plan, mapping),
      files: records.map((record) => record.path),
      digests: Object.fromEntries(records.map((record) => [record.path, record.sha256])),
      layout,
    };
  } finally {
    if (staged) fs.rmSync(staging, { recursive: true, force: true });
    mat.cleanup();
  }
}

export function scaffoldToText(result) {
  const lines = [
    `# Horizon port scaffold: ${result.mod.id} (${result.target})`,
    `Source: ${result.mod.originalId} ${result.mod.version} (${result.mod.loader}, ${result.mod.license})`,
    `Side: ${result.mod.side}`,
    `Namespaces: ${result.namespaces.join(', ')}`,
    `Native pins emitted: ${result.nativePinsEmitted ? 'yes' : 'no'}`,
    `Parity plan digest: ${result.planDigest}`,
    `Layout valid: ${result.layout.valid ? 'yes' : 'no'} (errors=${result.layout.errors.length}, warnings=${result.layout.warnings.length})`,
    `Files: ${result.files.length}`,
    ...result.files.map((file) => `sha256 ${result.digests[file]}  ${file}`),
  ];
  if (result.layout.warnings.length) {
    lines.push('', 'Warnings:');
    for (const issue of result.layout.warnings) lines.push(`- ${issue.code}: ${issue.message}`);
  }
  return `${lines.join('\n')}\n`;
}
