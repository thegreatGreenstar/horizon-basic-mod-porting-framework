// Horizon Shader API 0.2 (.hshader) layout validator and horizon-shader CLI wrapper.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize } from './archive.mjs';
import { comparePaths, executableOnPath, exists, readText, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const HSHADER_LAYOUT_SCHEMA_VERSION = 1;
export const HSHADER_LAYOUT_KIND = 'horizon-port-hshader-layout';
export const HSHADER_ID_PATTERN = /^[a-z0-9_]{1,64}$/;
export const HSHADER_COMMAND_KIND = 'horizon-port-shader-command';
export const HSHADER_COMMAND_ACTIONS = Object.freeze(['check', 'pack']);

// Exact limits verified against horizon-rust/horizon crates/horizon-shader-api/src/manifest.rs
// at commit 73a9de5bd128389b1761df302a4a9789861eab06 ([HORIZON-SHADERS-API]).
export const HSHADER_LIMITS = Object.freeze({
  maxOptions: 128,
  maxPages: 32,
  maxPageItems: 64,
  maxPostPasses: 40,
  maxPostTargets: 16,
  maxMaterials: 1024,
  maxMaterialId: 65535,
  maxEntityMaterials: 64,
  maxEntityMaterialId: 65535,
  maxBiomes: 64,
  maxBiomeKey: 65535,
  maxTags: 32,
  maxTextures: 8,
  maxTextureSize: 2048,
  maxTexture3dSize: 256,
  maxTexture3dBytes: 16 * 1024 * 1024,
  maxLights: 256,
  maxParticleLights: 32,
  maxGpuMs: 16.0,
});

const STAGE_TABLES = ['sky', 'material', 'vertex', 'entity', 'weather', 'tonemap', 'shadow', 'frame'];
const ENGINE_INPUT_STRUCTS = ['PostInput', 'MaterialInput', 'SkyInput', 'EntityInput', 'WeatherInput', 'TonemapInput', 'Frame'];

function stripWgslComments(source) {
  return String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\r\n]*/g, '');
}

function lintWgslFile(relPath, content, errors) {
  const code = stripWgslComments(content);
  if (/@\s*group\s*\(/i.test(code)) {
    errors.push({ code: 'wgsl_forbidden_group', file: relPath, message: 'WGSL must not declare @group bindings (Horizon owns the bind group layout).' });
  }
  if (/@\s*binding\s*\(/i.test(code)) {
    errors.push({ code: 'wgsl_forbidden_binding', file: relPath, message: 'WGSL must not declare @binding attributes.' });
  }
  if (/@\s*(?:vertex|fragment|compute)\b/i.test(code)) {
    errors.push({ code: 'wgsl_forbidden_entrypoint', file: relPath, message: 'WGSL must not declare @vertex, @fragment, or @compute entry points.' });
  }
  const horizonIdent = code.match(/\b(?:fn|let|var|const|override|struct|alias)\s+(horizon_[A-Za-z0-9_]*)\b/);
  if (horizonIdent) {
    errors.push({ code: 'wgsl_reserved_prefix', file: relPath, message: `User identifier "${horizonIdent[1]}" must not use the reserved horizon_ prefix.` });
  }
  for (const structName of ENGINE_INPUT_STRUCTS) {
    const ctorRe = new RegExp(`\\b${structName}\\s*\\(`);
    if (ctorRe.test(code)) {
      errors.push({ code: 'wgsl_engine_struct_ctor', file: relPath, message: `WGSL must not construct engine input struct ${structName}(...).` });
    }
  }
}

function findPackRoot(rootDir) {
  if (exists(path.join(rootDir, 'horizon-shaders.toml'))) return rootDir;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return rootDir;
  }
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (dirs.length === 1) {
    const nested = path.join(rootDir, dirs[0].name);
    if (exists(path.join(nested, 'horizon-shaders.toml'))) return nested;
  }
  return rootDir;
}

function checkStageFile(packRoot, relValue, stageLabel, errors) {
  if (!relValue) return;
  const rel = String(relValue).trim();
  if (!rel) return;
  if (rel.includes('\\') || rel.startsWith('/') || rel.split('/').includes('..')) {
    errors.push({ code: 'invalid_stage_path', file: rel, message: `Stage ${stageLabel} path must be a relative forward-slash path without "..".` });
    return;
  }
  const full = path.join(packRoot, ...rel.split('/'));
  if (!exists(full)) {
    errors.push({ code: 'missing_stage_file', file: rel, message: `Stage ${stageLabel} references missing file "${rel}".` });
  }
}

export function validateHshaderLayout(input) {
  const errors = [];
  const warnings = [];
  const mat = materialize(input);
  try {
    const packRoot = findPackRoot(mat.root);
    const manifestPath = path.join(packRoot, 'horizon-shaders.toml');
    const allFiles = [];
    walkFiles(packRoot, (file) => allFiles.push(file));
    allFiles.sort((a, b) => comparePaths(toPosix(path.relative(packRoot, a)), toPosix(path.relative(packRoot, b))));

    for (const file of allFiles) {
      const rel = path.relative(packRoot, file);
      if (path.sep === '/' && rel.includes('\\')) {
        errors.push({ code: 'invalid_path_separator', file: toPosix(rel), message: 'Paths must use forward slashes.' });
      }
      const posixRel = toPosix(rel);
      if (posixRel.split('/').includes('..')) {
        errors.push({ code: 'path_traversal', file: posixRel, message: 'Paths must not contain ".." segments.' });
      }
      try {
        if (fs.lstatSync(file).isSymbolicLink()) {
          errors.push({ code: 'symlink_forbidden', file: posixRel, message: 'Symlinks are forbidden inside .hshader packages.' });
        }
      } catch {
        // ignore stat errors
      }
    }

    if (!exists(manifestPath)) {
      errors.push({ code: 'missing_manifest', file: 'horizon-shaders.toml', message: 'Missing horizon-shaders.toml at package root.' });
      return {
        schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
        kind: HSHADER_LAYOUT_KIND,
        valid: false,
        id: null,
        version: null,
        api: null,
        schema: null,
        stages: [],
        counts: { options: 0, pages: 0, postPasses: 0, materials: 0, tags: 0, textures: 0, lights: 0, particleLights: 0, wgslFiles: 0 },
        errors,
        warnings,
      };
    }

    const parsed = parseTomlLite(readText(manifestPath));
    const top = parsed.top ?? {};
    const tables = parsed.tables ?? {};
    const arrays = parsed.arrays ?? {};

    const schemaRaw = top.schema !== undefined ? Number(top.schema) : null;
    if (schemaRaw !== 1) {
      errors.push({ code: 'invalid_schema', file: 'horizon-shaders.toml', message: `Expected schema = 1, got ${JSON.stringify(top.schema ?? null)}.` });
    }

    const id = top.id !== undefined ? String(top.id).trim() : '';
    if (!HSHADER_ID_PATTERN.test(id)) {
      errors.push({ code: 'invalid_id', file: 'horizon-shaders.toml', message: `Mod/shader id "${id}" must match ${HSHADER_ID_PATTERN}.` });
    }

    const api = top.api !== undefined ? String(top.api).trim() : '';
    if (api === '0.1') {
      errors.push({ code: 'retired_api_version', file: 'horizon-shaders.toml', message: 'Shader API "0.1" is retired; target api = "0.2".' });
    } else if (api !== '0.2') {
      errors.push({ code: 'invalid_api_version', file: 'horizon-shaders.toml', message: `Expected api = "0.2", got "${api}".` });
    }

    const postPasses = Array.isArray(arrays.post) ? arrays.post : [];
    const presentStages = STAGE_TABLES.filter((name) => Boolean(tables[name]));
    if (postPasses.length > 0) presentStages.push('post');
    presentStages.sort(comparePaths);

    if (presentStages.length === 0) {
      errors.push({ code: 'missing_stages', file: 'horizon-shaders.toml', message: 'At least one shader stage table is required.' });
    }

    if (tables.vertex && !tables.material) {
      errors.push({ code: 'vertex_requires_material', file: 'horizon-shaders.toml', message: '[vertex] requires [material] to be declared.' });
    }
    if (tables.shadow && !tables.material && !tables.entity && postPasses.length === 0) {
      errors.push({ code: 'shadow_requires_consumer', file: 'horizon-shaders.toml', message: '[shadow] requires [material], [entity], or [[post]] to be declared.' });
    }
    if (tables.frame?.primaries === 'bt2020') {
      if (tables.frame.blend !== 'linear') {
        errors.push({ code: 'bt2020_requires_linear_blend', file: 'horizon-shaders.toml', message: '[frame] primaries = "bt2020" requires blend = "linear".' });
      }
      warnings.push({ code: 'bt2020_not_served', file: 'horizon-shaders.toml', message: 'Horizon does not yet serve bt2020 output buffers; fallback sRGB/linear applies.' });
    }

    // Check stage file references
    for (const stage of STAGE_TABLES) {
      if (tables[stage]?.file) checkStageFile(packRoot, tables[stage].file, stage, errors);
    }
    for (let i = 0; i < postPasses.length; i += 1) {
      const pass = postPasses[i];
      if (pass?.file) checkStageFile(packRoot, pass.file, `post[${i}]`, errors);
      if (i === postPasses.length - 1 && pass?.output !== undefined && String(pass.output).trim() !== '') {
        errors.push({ code: 'post_last_output_forbidden', file: 'horizon-shaders.toml', message: 'The last [[post]] pass must not declare an output target.' });
      }
    }

    // Check manifest caps against pinned manifest.rs limits
    const optionsList = Array.isArray(arrays.options) ? arrays.options : [];
    const pagesList = Array.isArray(arrays.pages) ? arrays.pages : [];
    const materialsList = Array.isArray(arrays.materials) ? arrays.materials : [];
    const tagsList = Array.isArray(arrays.tags) ? arrays.tags : [];
    const texturesList = Array.isArray(arrays.textures) ? arrays.textures : [];
    const lightsList = Array.isArray(arrays.lights) ? arrays.lights : [];
    const particleLightsList = Array.isArray(arrays.particle_lights) ? arrays.particle_lights : [];

    const checkCap = (name, count, limit) => {
      if (count > limit) {
        errors.push({ code: `cap_exceeded_${name}`, file: 'horizon-shaders.toml', message: `${name} count ${count} exceeds Horizon limit ${limit}.` });
      }
    };
    checkCap('options', optionsList.length, HSHADER_LIMITS.maxOptions);
    checkCap('pages', pagesList.length, HSHADER_LIMITS.maxPages);
    checkCap('post', postPasses.length, HSHADER_LIMITS.maxPostPasses);
    checkCap('materials', materialsList.length, HSHADER_LIMITS.maxMaterials);
    checkCap('tags', tagsList.length, HSHADER_LIMITS.maxTags);
    checkCap('textures', texturesList.length, HSHADER_LIMITS.maxTextures);
    checkCap('lights', lightsList.length, HSHADER_LIMITS.maxLights);
    checkCap('particle_lights', particleLightsList.length, HSHADER_LIMITS.maxParticleLights);

    for (let i = 0; i < materialsList.length; i += 1) {
      const mid = Number(materialsList[i]?.id);
      if (!Number.isInteger(mid) || mid < 1 || mid > HSHADER_LIMITS.maxMaterialId) {
        errors.push({ code: 'invalid_material_id', file: 'horizon-shaders.toml', message: `[[materials]][${i}] id must be an integer between 1 and ${HSHADER_LIMITS.maxMaterialId}.` });
      }
    }

    // WGSL static lint
    const wgslFiles = allFiles.filter((file) => file.toLowerCase().endsWith('.wgsl'));
    for (const file of wgslFiles) {
      lintWgslFile(toPosix(path.relative(packRoot, file)), readText(file), errors);
    }

    return {
      schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
      kind: HSHADER_LAYOUT_KIND,
      valid: errors.length === 0,
      id: id || null,
      version: top.version ? String(top.version) : null,
      api: api || null,
      schema: schemaRaw,
      stages: presentStages,
      counts: {
        options: optionsList.length,
        pages: pagesList.length,
        postPasses: postPasses.length,
        materials: materialsList.length,
        tags: tagsList.length,
        textures: texturesList.length,
        lights: lightsList.length,
        particleLights: particleLightsList.length,
        wgslFiles: wgslFiles.length,
      },
      errors: errors.sort((a, b) => comparePaths(a.code, b.code) || comparePaths(a.file, b.file)),
      warnings: warnings.sort((a, b) => comparePaths(a.code, b.code) || comparePaths(a.file, b.file)),
    };
  } finally {
    mat.cleanup();
  }
}

export function hshaderLayoutToText(result) {
  const lines = [
    `Horizon .hshader layout: ${result.valid ? 'VALID' : 'INVALID'}`,
    `Id: ${result.id ?? '(none)'}  Version: ${result.version ?? '(none)'}  API: ${result.api ?? '(none)'}`,
    `Stages: ${result.stages.length ? result.stages.join(', ') : '(none)'}`,
    `Counts: options=${result.counts.options} pages=${result.counts.pages} post=${result.counts.postPasses} materials=${result.counts.materials} tags=${result.counts.tags} textures=${result.counts.textures} lights=${result.counts.lights} wgsl=${result.counts.wgslFiles}`,
  ];
  if (result.errors.length) {
    lines.push('Errors:');
    for (const err of result.errors) lines.push(`- [${err.code}] ${err.file}: ${err.message}`);
  }
  if (result.warnings.length) {
    lines.push('Warnings:');
    for (const warn of result.warnings) lines.push(`- [${warn.code}] ${warn.file}: ${warn.message}`);
  }
  return `${lines.join('\n')}\n`;
}

export function runHorizonShaderCommand(action, target, options = {}) {
  if (!HSHADER_COMMAND_ACTIONS.includes(action)) {
    throw new Error(`Unsupported horizon-shader action "${action}". Expected one of: ${HSHADER_COMMAND_ACTIONS.join(', ')}`);
  }
  const env = options.env ?? process.env;
  const timeout = options.timeout ?? 15000;
  const bin = options.horizonShaderBin || env.HORIZON_SHADER_BIN || executableOnPath('horizon-shader', env);
  if (!bin) {
    return {
      schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
      kind: HSHADER_COMMAND_KIND,
      action,
      status: 'blocked',
      exitCode: null,
      detail: 'horizon-shader binary not found on PATH or via HORIZON_SHADER_BIN',
      parsed: null,
      fallback: {
        mode: 'pure-js-static',
        compilerVerified: false,
        missingTool: 'horizon-shader',
        skippedChecks: [`horizon-shader-${action}`],
      },
    };
  }
  const args = action === 'check' ? ['check', '--json', String(target)] : ['pack', String(target)];
  if (action === 'pack' && options.out) args.push('--out', String(options.out));
  try {
    const res = spawnSync(bin, args, { encoding: 'utf8', timeout, env, maxBuffer: 2 * 1024 * 1024 });
    if (res.error?.code === 'ETIMEDOUT') {
      return {
        schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
        kind: HSHADER_COMMAND_KIND,
        action,
        status: 'blocked',
        exitCode: null,
        detail: `horizon-shader timed out after ${timeout} ms`,
        parsed: null,
      };
    }
    if (res.error) {
      return {
        schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
        kind: HSHADER_COMMAND_KIND,
        action,
        status: 'blocked',
        exitCode: null,
        detail: `horizon-shader failed (${res.error.code ?? 'spawn error'})`,
        parsed: null,
      };
    }
    let parsed = null;
    if (action === 'check') {
      const stdout = (res.stdout ?? '').trim();
      if (stdout) {
        try {
          const json = JSON.parse(stdout);
          parsed = {
            ok: Boolean(json.ok),
            id: json.id ?? null,
            version: json.version ?? null,
            api: json.api ?? null,
            sha256: json.sha256 ?? null,
            stages: Array.isArray(json.stages) ? json.stages : [],
            problems: Array.isArray(json.problems) ? json.problems : [],
          };
        } catch {
          parsed = null;
        }
      }
    }
    const ok = res.status === 0 && (action !== 'check' || parsed === null || parsed.ok);
    return {
      schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
      kind: HSHADER_COMMAND_KIND,
      action,
      status: ok ? 'passed' : 'failed',
      exitCode: res.status,
      detail: ok ? 'ok' : ((res.stderr ?? '').trim().split(/\r?\n/)[0] || `exit status ${res.status}`),
      parsed,
    };
  } catch (err) {
    return {
      schemaVersion: HSHADER_LAYOUT_SCHEMA_VERSION,
      kind: HSHADER_COMMAND_KIND,
      action,
      status: 'blocked',
      exitCode: null,
      detail: err.message,
      parsed: null,
    };
  }
}
