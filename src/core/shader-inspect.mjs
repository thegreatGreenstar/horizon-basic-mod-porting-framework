// Shader pack inspection and static triage classification.
// Supports Iris/OptiFine GLSL `shaders/` packs and Horizon Shader API 0.2 `.hshader` packs.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { classifyLicense } from './inspect.mjs';
import { comparePaths, exists, readText, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const SHADER_INSPECTION_SCHEMA_VERSION = 1;
export const SHADER_INSPECTION_KIND = 'horizon-port-shader-inspection';
export const SHADER_CLASSIFICATION_KIND = 'horizon-port-shader-classification';
export const SHADER_INCLUDE_MAX_DEPTH = 10;

const SHADER_STAGE_EXT = new Set(['.vsh', '.fsh', '.gsh', '.csh', '.tcs', '.tes']);
const OUT_OF_SCOPE_PATTERNS = [
  { id: 'distant-horizons', test: (rel) => /(?:^|\/)dh[^/]*\.(?:vsh|fsh|gsh|csh|tcs|tes|properties)$/i.test(rel) },
  { id: 'voxy', test: (rel) => /(?:^|\/)voxy\.json$/i.test(rel) },
  { id: 'colorwheel', test: (rel) => /(?:^|\/)colorwheel\.properties$/i.test(rel) },
  { id: 'vivecraft', test: (rel) => /(?:^|\/)vivecraft[^/]*$/i.test(rel) },
  { id: 'photonics', test: (rel) => /(?:^|\/)photonics[^/]*$/i.test(rel) },
];
const DECOY_FILE_RE = /^shaderfile_.*\.placebo$/i;
const WORLD_DIR_RE = /^world(-?\d+)$/;
const INCLUDE_RE = /^\s*#\s*include\s+"([^"]+)"/gm;
const DEFINE_OPTION_RE = /^\s*(?:#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)\b|\/\/\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)\b|const\s+(?:bool|int|float)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=)/gm;
const HORIZON_STAGES = ['sky', 'material', 'vertex', 'entity', 'weather', 'post', 'tonemap', 'shadow', 'frame'];

function findHorizonManifest(rootDir) {
  const direct = path.join(rootDir, 'horizon-shaders.toml');
  if (exists(direct)) return { manifestPath: direct, packRoot: rootDir };
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return null;
  }
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  if (dirs.length === 1) {
    const nestedRoot = path.join(rootDir, dirs[0].name);
    const nested = path.join(nestedRoot, 'horizon-shaders.toml');
    if (exists(nested)) return { manifestPath: nested, packRoot: nestedRoot };
  }
  return null;
}

function findShadersRoot(rootDir, files) {
  const direct = path.join(rootDir, 'shaders');
  if (exists(direct)) {
    try {
      if (fs.statSync(direct).isDirectory()) return { shadersDir: direct, shadersPrefix: 'shaders/' };
    } catch {
      // ignore
    }
  }
  // Locate the shallowest `shaders/` directory by name, ignoring decoy root files.
  const candidates = new Set();
  for (const file of files) {
    const rel = toPosix(path.relative(rootDir, file));
    const idx = rel.toLowerCase().split('/').indexOf('shaders');
    if (idx >= 0) {
      const parts = rel.split('/');
      const prefix = `${parts.slice(0, idx + 1).join('/')}/`;
      candidates.add(prefix);
    }
  }
  const sorted = [...candidates].sort((a, b) => a.split('/').length - b.split('/').length || comparePaths(a, b));
  if (!sorted.length) return null;
  const shadersPrefix = sorted[0];
  return {
    shadersDir: path.join(rootDir, ...shadersPrefix.replace(/\/$/, '').split('/')),
    shadersPrefix,
  };
}

function countPropertyAssignments(text) {
  if (!text) return 0;
  let count = 0;
  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    if (line.includes('=')) count += 1;
  }
  return count;
}

function detectLicenseText(rootDir, manifestLicense = null) {
  if (manifestLicense && String(manifestLicense).trim()) {
    return { source: 'horizon-shaders.toml', raw: String(manifestLicense).trim() };
  }
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return { source: null, raw: null };
  }
  const licenseFiles = entries
    .filter((entry) => entry.isFile() && /^(?:license|licence|copying)(?:\.[a-z0-9]+)?$/i.test(entry.name))
    .map((entry) => entry.name);
  for (const name of licenseFiles) {
    const text = readText(path.join(rootDir, name));
    const head = text.slice(0, 4096);
    if (/all rights reserved/i.test(head)) return { source: name, raw: 'All Rights Reserved' };
    if (/apache license\s+version 2\.0/i.test(head)) return { source: name, raw: 'Apache-2.0' };
    if (/gnu lesser general public license\s+version 3/i.test(head)) return { source: name, raw: 'LGPL-3.0' };
    if (/gnu general public license\s+version 3/i.test(head)) return { source: name, raw: 'GPL-3.0' };
    if (/mozilla public license\s+version 2\.0/i.test(head)) return { source: name, raw: 'MPL-2.0' };
    if (/mit license/i.test(head) || /permission is hereby granted, free of charge/i.test(head)) {
      return { source: name, raw: 'MIT' };
    }
    if (/creative commons[\s\S]{0,120}noncommercial/i.test(head)) return { source: name, raw: 'CC-BY-NC' };
    if (/creative commons[\s\S]{0,120}noderivatives/i.test(head)) return { source: name, raw: 'CC-BY-ND' };
    return { source: name, raw: null };
  }
  const readme = entries.find((entry) => entry.isFile() && /^readme(?:\.[a-z0-9]+)?$/i.test(entry.name));
  if (readme) {
    const text = readText(path.join(rootDir, readme.name)).slice(0, 4096);
    if (/all rights reserved/i.test(text)) return { source: readme.name, raw: 'All Rights Reserved' };
    const spdx = text.match(/\b(?:licen[cs]e)\s*[:=]\s*(MIT|Apache-2\.0|BSD-[23]-Clause|ISC|GPL-3\.0|LGPL-3\.0|MPL-2\.0|All Rights Reserved)\b/i);
    if (spdx) return { source: readme.name, raw: spdx[1] };
  }
  return { source: null, raw: null };
}

function parseShaderPropertiesSummary(text) {
  const profiles = new Set();
  const screens = new Set();
  const sliders = new Set();
  const customTextures = new Set();
  let hasConditionals = false;
  for (const rawLine of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#\s*(?:if|ifdef|ifndef|elif|else|endif)\b/.test(line)) {
      hasConditionals = true;
      continue;
    }
    if (line.startsWith('#') || line.startsWith('//')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key.startsWith('profile.')) profiles.add(key.slice('profile.'.length));
    else if (key === 'screen' || key.startsWith('screen.')) screens.add(key === 'screen' ? 'root' : key.slice('screen.'.length));
    else if (key === 'sliders') {
      for (const item of val.split(/\s+/).filter(Boolean)) sliders.add(item);
    } else if (key.startsWith('texture.')) {
      customTextures.add(key);
    }
  }
  return {
    profiles: [...profiles].sort(comparePaths),
    screens: [...screens].sort(comparePaths),
    sliders: [...sliders].sort(comparePaths),
    customTextures: [...customTextures].sort(comparePaths),
    hasConditionals,
  };
}

function buildIncludeGraph(shaderFiles, shadersDir) {
  const fileSet = new Set(shaderFiles.map((file) => toPosix(path.relative(shadersDir, file))));
  const graph = new Map();
  const missingIncludes = [];

  for (const file of shaderFiles) {
    const rel = toPosix(path.relative(shadersDir, file));
    const text = readText(file);
    const deps = [];
    let match;
    INCLUDE_RE.lastIndex = 0;
    while ((match = INCLUDE_RE.exec(text)) !== null) {
      const targetRaw = match[1].trim();
      const resolved = targetRaw.startsWith('/')
        ? toPosix(path.posix.normalize(targetRaw.slice(1)))
        : toPosix(path.posix.normalize(path.posix.join(path.posix.dirname(rel), targetRaw)));
      if (resolved.startsWith('..') || path.posix.isAbsolute(resolved)) {
        missingIncludes.push({ from: rel, target: targetRaw, reason: 'traversal' });
        continue;
      }
      deps.push(resolved);
      if (!fileSet.has(resolved)) {
        missingIncludes.push({ from: rel, target: resolved, reason: 'missing' });
      }
    }
    graph.set(rel, [...new Set(deps)].sort(comparePaths));
  }

  let maxDepth = 0;
  const cycles = new Set();
  const memoDepth = new Map();

  const dfs = (node, stack) => {
    if (stack.has(node)) {
      cycles.add(node);
      return 0;
    }
    if (memoDepth.has(node)) return memoDepth.get(node);
    const deps = graph.get(node) ?? [];
    if (!deps.length) {
      memoDepth.set(node, 0);
      return 0;
    }
    stack.add(node);
    let best = 0;
    for (const dep of deps) {
      if (!graph.has(dep)) continue;
      const d = 1 + dfs(dep, stack);
      if (d > best) best = d;
    }
    stack.delete(node);
    memoDepth.set(node, best);
    if (best > maxDepth) maxDepth = best;
    return best;
  };

  for (const node of [...graph.keys()].sort(comparePaths)) {
    dfs(node, new Set());
  }

  const edges = [];
  for (const [from, deps] of [...graph.entries()].sort((a, b) => comparePaths(a[0], b[0]))) {
    for (const to of deps) edges.push({ from, to });
  }

  return {
    nodeCount: graph.size,
    edgeCount: edges.length,
    maxDepth,
    exceedsMaxDepth: maxDepth > SHADER_INCLUDE_MAX_DEPTH,
    cycles: [...cycles].sort(comparePaths),
    missingIncludes: missingIncludes.sort((a, b) => comparePaths(a.from, b.from) || comparePaths(a.target, b.target)),
    edges,
  };
}

function inspectIrisPack(rootDir, allFiles, shadersDir, shadersPrefix, inputLabel) {
  const relFiles = allFiles.map((file) => toPosix(path.relative(rootDir, file)));
  const decoyFiles = relFiles
    .filter((rel) => !rel.includes('/') && DECOY_FILE_RE.test(rel))
    .sort(comparePaths);

  const shaderFiles = allFiles
    .filter((file) => {
      const rel = toPosix(path.relative(rootDir, file));
      return rel.startsWith(shadersPrefix);
    })
    .sort((a, b) => comparePaths(toPosix(path.relative(rootDir, a)), toPosix(path.relative(rootDir, b))));

  const stageCounts = { vsh: 0, fsh: 0, gsh: 0, csh: 0, tcs: 0, tes: 0 };
  const programs = new Set();
  const dimensions = new Set();
  const outOfScope = new Set();
  const tierEFeatures = new Set();
  const langFiles = [];
  const optionNames = new Set();
  let hasDimensionProperties = false;
  let shaderPropsText = '';
  const propertyCounts = { block: 0, item: 0, entity: 0 };
  const includeCandidates = [];

  for (const file of shaderFiles) {
    const rel = toPosix(path.relative(shadersDir, file));
    const base = path.posix.basename(rel);
    const ext = path.posix.extname(rel).toLowerCase();
    const parts = rel.split('/');

    if (WORLD_DIR_RE.test(parts[0])) dimensions.add(parts[0]);
    if (base.toLowerCase() === 'dimension.properties') {
      hasDimensionProperties = true;
      tierEFeatures.add('dimension-properties');
    }
    if (/^lang\/.*\.lang$/i.test(rel)) langFiles.push(rel);
    if (base.toLowerCase() === 'shaders.properties') shaderPropsText = readText(file);
    if (base.toLowerCase() === 'block.properties') propertyCounts.block += countPropertyAssignments(readText(file));
    if (base.toLowerCase() === 'item.properties') propertyCounts.item += countPropertyAssignments(readText(file));
    if (base.toLowerCase() === 'entity.properties') propertyCounts.entity += countPropertyAssignments(readText(file));
    if (/^indirect\./i.test(base)) tierEFeatures.add('indirect-programs');

    for (const entry of OUT_OF_SCOPE_PATTERNS) {
      if (entry.test(rel)) outOfScope.add(entry.id);
    }

    if (SHADER_STAGE_EXT.has(ext)) {
      const key = ext.slice(1);
      stageCounts[key] += 1;
      const stem = rel.slice(0, -ext.length);
      programs.add(stem);
      if (ext === '.csh') tierEFeatures.add('compute-shaders');
      if (ext === '.tcs' || ext === '.tes') tierEFeatures.add('tessellation-shaders');
      if (ext === '.gsh') tierEFeatures.add('geometry-shaders');
      if (/^setup\d*$/i.test(path.posix.basename(stem))) tierEFeatures.add('compute-setup');
      includeCandidates.push(file);
      const text = readText(file);
      let m;
      DEFINE_OPTION_RE.lastIndex = 0;
      while ((m = DEFINE_OPTION_RE.exec(text)) !== null) {
        const name = m[1] || m[2] || m[3];
        if (name && !/^(?:MC_|GL_|IRIS_|OPTIFINE_)/.test(name)) optionNames.add(name);
      }
    } else if (ext === '.glsl' || ext === '.inc') {
      includeCandidates.push(file);
    }
  }

  const propsSummary = parseShaderPropertiesSummary(shaderPropsText);
  const includes = buildIncludeGraph(includeCandidates, shadersDir);
  const licenseRaw = detectLicenseText(rootDir);
  const license = classifyLicense(licenseRaw.raw);

  return {
    schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
    kind: SHADER_INSPECTION_KIND,
    input: inputLabel,
    format: 'iris-optifine',
    id: null,
    name: null,
    version: null,
    api: null,
    license: {
      ...license,
      source: licenseRaw.source,
    },
    decoyFiles,
    dimensions: {
      worlds: [...dimensions].sort(comparePaths),
      hasDimensionProperties,
    },
    stages: stageCounts,
    programs: [...programs].sort(comparePaths),
    includes,
    options: {
      count: optionNames.size,
      names: [...optionNames].sort(comparePaths),
      profiles: propsSummary.profiles,
      screens: propsSummary.screens,
      sliders: propsSummary.sliders,
      hasConditionals: propsSummary.hasConditionals,
      langFiles: langFiles.sort(comparePaths),
    },
    properties: propertyCounts,
    customTextures: propsSummary.customTextures,
    tierEFeatures: [...tierEFeatures].sort(comparePaths),
    outOfScopeIntegrations: [...outOfScope].sort(comparePaths),
  };
}

function inspectHorizonHshaderPack(rootDir, manifestPath, packRoot, allFiles, inputLabel) {
  const manifestText = readText(manifestPath);
  const parsed = parseTomlLite(manifestText);
  const top = parsed.top ?? {};
  const stagesPresent = HORIZON_STAGES.filter((stage) => {
    if (stage === 'post') return Array.isArray(parsed.arrays?.post) && parsed.arrays.post.length > 0;
    return Boolean(parsed.tables?.[stage]);
  });
  const wgslFiles = allFiles
    .map((file) => toPosix(path.relative(packRoot, file)))
    .filter((rel) => rel.toLowerCase().endsWith('.wgsl'))
    .sort(comparePaths);
  const licenseRaw = detectLicenseText(packRoot, top.license ?? null);
  const license = classifyLicense(licenseRaw.raw);
  const customTextures = Array.isArray(parsed.arrays?.textures)
    ? parsed.arrays.textures.map((t) => String(t.name ?? t.file ?? '')).filter(Boolean).sort(comparePaths)
    : [];
  const options = Array.isArray(parsed.arrays?.options)
    ? parsed.arrays.options.map((o) => String(o.name ?? o.id ?? '')).filter(Boolean).sort(comparePaths)
    : [];
  const pages = Array.isArray(parsed.arrays?.pages)
    ? parsed.arrays.pages.map((p) => String(p.name ?? p.title ?? '')).filter(Boolean).sort(comparePaths)
    : [];
  const materialsCount = Array.isArray(parsed.arrays?.materials) ? parsed.arrays.materials.length : 0;
  const tagsCount = Array.isArray(parsed.arrays?.tags) ? parsed.arrays.tags.length : 0;

  return {
    schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
    kind: SHADER_INSPECTION_KIND,
    input: inputLabel,
    format: 'horizon-hshader',
    id: top.id ? String(top.id) : null,
    name: top.name ? String(top.name) : null,
    version: top.version ? String(top.version) : null,
    api: top.api ? String(top.api) : null,
    schema: top.schema !== undefined ? Number(top.schema) : null,
    license: {
      ...license,
      source: licenseRaw.source,
    },
    decoyFiles: [],
    dimensions: {
      worlds: [],
      hasDimensionProperties: false,
    },
    stages: {
      wgsl: wgslFiles.length,
      manifestStages: stagesPresent,
    },
    programs: wgslFiles,
    includes: {
      nodeCount: wgslFiles.length,
      edgeCount: 0,
      maxDepth: 0,
      exceedsMaxDepth: false,
      cycles: [],
      missingIncludes: [],
      edges: [],
    },
    options: {
      count: options.length,
      names: options,
      profiles: [],
      screens: pages,
      sliders: [],
      hasConditionals: false,
      langFiles: [],
    },
    properties: {
      block: materialsCount,
      item: 0,
      entity: tagsCount,
    },
    customTextures,
    tierEFeatures: [],
    outOfScopeIntegrations: [],
  };
}

export function inspectShaderPack(input, options = {}) {
  const mat = materialize(input, options);
  try {
    const inputLabel = path.basename(path.resolve(String(input)));
    const allFiles = [];
    walkFiles(mat.root, (file) => allFiles.push(file));
    allFiles.sort((a, b) => comparePaths(toPosix(path.relative(mat.root, a)), toPosix(path.relative(mat.root, b))));
    const horizon = findHorizonManifest(mat.root);
    if (horizon) {
      return inspectHorizonHshaderPack(mat.root, horizon.manifestPath, horizon.packRoot, allFiles, inputLabel);
    }
    const shaders = findShadersRoot(mat.root, allFiles);
    if (shaders) {
      return inspectIrisPack(mat.root, allFiles, shaders.shadersDir, shaders.shadersPrefix, inputLabel);
    }
    const licenseRaw = detectLicenseText(mat.root);
    return {
      schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
      kind: SHADER_INSPECTION_KIND,
      input: inputLabel,
      format: 'unknown',
      id: null,
      name: null,
      version: null,
      api: null,
      license: {
        ...classifyLicense(licenseRaw.raw),
        source: licenseRaw.source,
      },
      decoyFiles: [],
      dimensions: { worlds: [], hasDimensionProperties: false },
      stages: {},
      programs: [],
      includes: { nodeCount: 0, edgeCount: 0, maxDepth: 0, exceedsMaxDepth: false, cycles: [], missingIncludes: [], edges: [] },
      options: { count: 0, names: [], profiles: [], screens: [], sliders: [], hasConditionals: false, langFiles: [] },
      properties: { block: 0, item: 0, entity: 0 },
      customTextures: [],
      tierEFeatures: [],
      outOfScopeIntegrations: [],
    };
  } finally {
    mat.cleanup();
  }
}

export function classifyShaderPack(inspection) {
  const reasons = [];
  if (!inspection || inspection.format === 'unknown') {
    reasons.push('no recognized horizon-shaders.toml or shaders/ folder found');
    return {
      schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
      kind: SHADER_CLASSIFICATION_KIND,
      format: inspection?.format ?? 'unknown',
      label: "Doesn't-run",
      score: 0,
      reasons,
      tierEFeatures: [],
      outOfScopeIntegrations: [],
    };
  }

  if (inspection.format === 'horizon-hshader') {
    if (inspection.api && inspection.api !== '0.2') {
      reasons.push(`unsupported Horizon Shader API "${inspection.api}" (expected "0.2")`);
      return {
        schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
        kind: SHADER_CLASSIFICATION_KIND,
        format: inspection.format,
        label: "Doesn't-run",
        score: 0,
        reasons,
        tierEFeatures: [],
        outOfScopeIntegrations: [],
      };
    }
    const stageCount = inspection.stages?.manifestStages?.length ?? 0;
    if (stageCount === 0) {
      reasons.push('no shader stages declared in horizon-shaders.toml');
      return {
        schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
        kind: SHADER_CLASSIFICATION_KIND,
        format: inspection.format,
        label: "Doesn't-run",
        score: 0,
        reasons,
        tierEFeatures: [],
        outOfScopeIntegrations: [],
      };
    }
    reasons.push(`native Horizon Shader API 0.2 pack with ${stageCount} stage(s)`);
    return {
      schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
      kind: SHADER_CLASSIFICATION_KIND,
      format: inspection.format,
      label: 'Works',
      score: 100,
      reasons,
      tierEFeatures: [],
      outOfScopeIntegrations: [],
    };
  }

  const tierE = [...(inspection.tierEFeatures ?? [])].sort(comparePaths);
  const outOfScope = [...(inspection.outOfScopeIntegrations ?? [])].sort(comparePaths);
  const includeCycles = inspection.includes?.cycles?.length ?? 0;
  const exceedsDepth = Boolean(inspection.includes?.exceedsMaxDepth);
  const programCount = inspection.programs?.length ?? 0;

  let supported = 0;
  let partial = 0;
  let blocking = 0;

  if (programCount === 0) {
    blocking += 1;
    reasons.push('no shader stage files found under shaders/');
  } else {
    partial += programCount;
    reasons.push(`${programCount} Iris/OptiFine program(s) require GLSL-to-WGSL conversion`);
  }

  if (inspection.properties?.block > 0) supported += 1;
  if (inspection.options?.count > 0) supported += 1;
  if (includeCycles > 0) {
    blocking += 1;
    reasons.push(`#include cycle detected (${inspection.includes.cycles.join(', ')})`);
  }
  if (exceedsDepth) {
    partial += 1;
    reasons.push(`#include depth ${inspection.includes.maxDepth} exceeds limit ${SHADER_INCLUDE_MAX_DEPTH}`);
  }
  if (tierE.length > 0) {
    partial += tierE.length;
    reasons.push(`Tier E features require manual stage redesign: ${tierE.join(', ')}`);
  }
  if (outOfScope.length > 0) {
    reasons.push(`out-of-scope mod integrations ignored: ${outOfScope.join(', ')}`);
  }
  if (inspection.license?.tier === 'unknown' || inspection.license?.tier === 'all-rights-reserved') {
    reasons.push(`licence tier "${inspection.license.tier}" restricts public distribution`);
  }

  const total = Math.max(supported + partial + blocking, 1);
  const score = Math.round((100 * (supported + 0.5 * partial)) / total);
  const label = blocking > 0 ? "Doesn't-run" : 'Partly';

  return {
    schemaVersion: SHADER_INSPECTION_SCHEMA_VERSION,
    kind: SHADER_CLASSIFICATION_KIND,
    format: inspection.format,
    label,
    score,
    reasons,
    tierEFeatures: tierE,
    outOfScopeIntegrations: outOfScope,
  };
}
