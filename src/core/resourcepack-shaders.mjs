// Deterministic resource pack core/post shader audit and GLSL compatibility checks.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize } from './archive.mjs';
import { SUPPORTED_CORE_SHADERS } from './resourcepack.mjs';
import { comparePaths, executableOnPath, exists, readText, toPosix, walkFiles } from './shared.mjs';

export const RESOURCEPACK_SHADER_AUDIT_SCHEMA_VERSION = 1;
export const RESOURCEPACK_SHADER_AUDIT_KIND = 'horizon-port-resourcepack-shader-audit';

const MOJ_IMPORT_RE = /^\s*#\s*(?:moj_import|include)\s+<([^>]+)>/gm;
const VERSION_RE = /^\s*#version\s+(\d+)/m;
const LINEAR_BLEND_BYPASSED = new Set(['core/sky', 'core/stars', 'core/rendertype_lines']);

function findPackRoot(rootDir) {
  if (exists(path.join(rootDir, 'pack.mcmeta'))) return rootDir;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return rootDir;
  }
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  if (dirs.length === 1) {
    const nested = path.join(rootDir, dirs[0].name);
    if (exists(path.join(nested, 'pack.mcmeta'))) return nested;
  }
  return rootDir;
}

function runOptionalShaderTool(tool, absFile, env, options = {}) {
  const explicitBin = tool === 'naga' ? options.nagaBin : options.glslangBin;
  const bin = explicitBin ?? executableOnPath(tool === 'naga' ? 'naga' : 'glslangValidator', env);
  if (!bin) {
    return { tool, status: 'blocked', reason: `${tool} not found on PATH`, output: null };
  }
  const args = tool === 'naga' ? [absFile] : ['-V', absFile];
  try {
    const res = spawnSync(bin, args, {
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 5000,
      env,
      maxBuffer: 256 * 1024,
    });
    const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().slice(0, 1024);
    if (res.error) {
      return { tool, status: 'blocked', reason: res.error.message, output: null };
    }
    if (res.status === 0) {
      return { tool, status: 'passed', reason: null, output: out || null };
    }
    return { tool, status: 'failed', reason: `Exit status ${res.status}`, output: out || null };
  } catch (error) {
    return { tool, status: 'blocked', reason: error.message, output: null };
  }
}

export function auditResourcePackShaders(input, options = {}) {
  const mat = materialize(input, options.limits);
  try {
    const packRoot = findPackRoot(mat.root);
    const allFiles = [];
    walkFiles(packRoot, (full) => {
      allFiles.push(toPosix(path.relative(packRoot, full)));
    });
    allFiles.sort(comparePaths);

    const coreFiles = [];
    const includeFiles = new Map();
    const postFiles = [];
    const postEffectFiles = [];
    const polytoneShaderModifiers = [];

    for (const rel of allFiles) {
      if (/^assets\/[^/]+\/shaders\/core\/.+\.(vsh|fsh|json)$/i.test(rel)) {
        coreFiles.push(rel);
      } else if (/^assets\/[^/]+\/shaders\/include\/.+\.glsl$/i.test(rel)) {
        const match = rel.match(/^assets\/([^/]+)\/shaders\/include\/(.+)$/);
        if (match) {
          includeFiles.set(`${match[1]}:${match[2]}`, rel);
          includeFiles.set(match[2], rel);
        }
      } else if (/^assets\/[^/]+\/shaders\/post\//i.test(rel)) {
        postFiles.push(rel);
      } else if (/^assets\/[^/]+\/post_effect\/.+\.json$/i.test(rel)) {
        postEffectFiles.push(rel);
      } else if (/^assets\/[^/]+\/polytone\/shader_modifiers\/.+\.json$/i.test(rel)) {
        polytoneShaderModifiers.push(rel);
      }
    }

    const coreTargets = [];
    const seenTargets = new Set();
    const lints = [];
    const imports = [];
    const externalChecks = [];
    const env = options.env ?? process.env;
    const validateWithTool = options.validateWith ?? null;

    for (const rel of coreFiles) {
      const targetMatch = rel.match(/\/shaders\/(core\/[^/.]+)/);
      const target = targetMatch ? targetMatch[1] : null;
      if (target && !seenTargets.has(target)) {
        seenTargets.add(target);
        const supported = SUPPORTED_CORE_SHADERS.has(target);
        const caveats = [];
        if (target === 'core/text') {
          caveats.push('Verify OIT text variant behaviour in Horizon client.');
        }
        if (LINEAR_BLEND_BYPASSED.has(target)) {
          caveats.push('Bypassed under shader-pack [frame] blend = "linear".');
        }
        coreTargets.push({ target, supported, caveats });
        if (!supported) {
          lints.push({
            severity: 'warning',
            code: 'unsupported-core-target',
            path: rel,
            message: `Core shader target ${target} is outside Horizon's supported core shader list.`,
          });
        }
      }

      if (!/\.(vsh|fsh)$/i.test(rel)) continue;
      const absFile = path.join(packRoot, rel);
      const text = readText(absFile) ?? '';

      // Resolve #moj_import <...> and #include <...>
      MOJ_IMPORT_RE.lastIndex = 0;
      let match;
      while ((match = MOJ_IMPORT_RE.exec(text)) !== null) {
        const ref = match[1].trim();
        const isPolytoneGlobals = ref === 'polytone_globals.glsl';
        const resolved = isPolytoneGlobals ? 'builtin:polytone_globals.glsl' : (includeFiles.get(ref) ?? null);
        imports.push({
          path: rel,
          include: ref,
          resolved,
          status: resolved ? 'resolved' : 'unresolved',
        });
        if (!resolved) {
          lints.push({
            severity: 'warning',
            code: 'unresolved-moj-import',
            path: rel,
            message: `Could not resolve include <${ref}> inside pack shaders/include/.`,
          });
        }
      }

      // Deterministic static GLSL lints
      const verMatch = text.match(VERSION_RE);
      if (verMatch && Number(verMatch[1]) < 150) {
        lints.push({
          severity: 'warning',
          code: 'legacy-glsl-version',
          path: rel,
          message: `GLSL #version ${verMatch[1]} is older than 150; naga translation expects modern GLSL.`,
        });
      }
      if (/\bgl_FragColor\b/.test(text)) {
        lints.push({
          severity: 'warning',
          code: 'legacy-frag-color',
          path: rel,
          message: 'Uses legacy gl_FragColor; replace with explicit out vec4 declaration for naga.',
        });
      }
      if (/^\s*(attribute|varying)\s+/m.test(text)) {
        lints.push({
          severity: 'warning',
          code: 'legacy-storage-qualifier',
          path: rel,
          message: 'Uses legacy attribute/varying qualifier; replace with in/out.',
        });
      }
      if (/\btexture\s*\(\s*(Sampler\d+)\b/.test(text) && !/\buniform\s+sampler\w*\s+Sampler\d+/.test(text)) {
        lints.push({
          severity: 'warning',
          code: 'undeclared-sampler',
          path: rel,
          message: 'References SamplerN without an explicit uniform sampler declaration in this file.',
        });
      }

      if (validateWithTool === 'naga' || validateWithTool === 'glslang') {
        externalChecks.push({
          path: rel,
          ...runOptionalShaderTool(validateWithTool, absFile, env, options),
        });
      }
    }

    const sortedTargets = coreTargets.sort((a, b) => comparePaths(a.target, b.target));
    const unsupportedCount = sortedTargets.filter((t) => !t.supported).length;
    const failedExternal = externalChecks.filter((c) => c.status === 'failed').length;
    const blockedExternal = externalChecks.filter((c) => c.status === 'blocked').length;

    let status = 'passed';
    if (failedExternal > 0) status = 'failed';
    else if (unsupportedCount > 0 || lints.length > 0 || blockedExternal > 0) status = 'warning';

    return {
      schemaVersion: RESOURCEPACK_SHADER_AUDIT_SCHEMA_VERSION,
      kind: RESOURCEPACK_SHADER_AUDIT_KIND,
      status,
      summary: {
        coreFileCount: coreFiles.length,
        coreTargetCount: sortedTargets.length,
        unsupportedCoreTargetCount: unsupportedCount,
        includeCount: [...new Set(includeFiles.values())].length,
        postFileCount: postFiles.length,
        postEffectCount: postEffectFiles.length,
        polytoneShaderModifierCount: polytoneShaderModifiers.length,
        unresolvedImportCount: imports.filter((i) => i.status === 'unresolved').length,
        lintCount: lints.length,
        externalCheckCount: externalChecks.length,
      },
      coreTargets: sortedTargets,
      includes: [...new Set(includeFiles.values())].sort(comparePaths),
      postFiles,
      postEffectFiles,
      polytoneShaderModifiers,
      imports: imports.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.include, b.include)),
      lints: lints.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.code, b.code)),
      externalChecks,
    };
  } finally {
    mat.cleanup();
  }
}
