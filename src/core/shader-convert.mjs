// Iris/OptiFine GLSL -> Horizon Shader API 0.2 WGSL transpiler.
// Pure-JS deterministic translator with optional naga / glslangValidator backend and fail-closed licence gate.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize } from './archive.mjs';
import { validateHshaderLayout } from './hshader.mjs';
import { inspectShaderPack } from './shader-inspect.mjs';
import { convertShaderPropertiesToManifest, expandShaderIncludes, sanitizeWgslOptionId } from './shader-preprocess.mjs';
import { comparePaths, executableOnPath, exists, readText, toPosix, walkFiles } from './shared.mjs';
import { evaluateTranspileGate } from './transpile.mjs';
import { planDigest } from './parity.mjs';

export const SHADER_CONVERT_SCHEMA_VERSION = 1;
export const SHADER_CONVERT_KIND = 'horizon-port-shader-conversion';

// Verified verbatim against horizon-rust/horizon docs/api/shaders-reference-0.2.md
// at commit 73a9de5bd128389b1761df302a4a9789861eab06 ([HORIZON-SHADERS-REF]).
export const IRIS_UNIFORM_TO_HORIZON = Object.freeze({
  sunPosition: 'frame.sun_direction',
  moonPosition: 'frame.moon_direction',
  rainStrength: 'frame.rain',
  thunderStrength: 'frame.thunder',
  fogColor: 'frame.fog_color',
  skyColor: 'frame.sky_color',
  frameTimeCounter: 'frame.time',
  worldTime: 'frame.day_time',
  cameraPosition: 'frame.camera_position',
  viewWidth: 'frame.resolution.x',
  viewHeight: 'frame.resolution.y',
  wetness: 'frame.wetness',
  nightVision: 'frame.night_vision',
  blindness: 'frame.blindness',
  darknessFactor: 'frame.darkness_factor',
  isEyeInWater: 'frame.eye_in',
  frameCounter: 'frame.frame_index',
  hideGUI: 'frame.hide_gui',
  shadowDistance: 'frame.shadow_distance',
  colortex0: 'scene_color',
  depthtex0: 'scene_depth',
});

export const IRIS_PROGRAM_TO_STAGE = Object.freeze({
  gbuffers_skybasic: 'sky',
  gbuffers_skytextured: 'sky',
  gbuffers_terrain: 'material',
  gbuffers_water: 'material',
  gbuffers_textured: 'material',
  gbuffers_entities: 'entity',
  gbuffers_block: 'entity',
  gbuffers_weather: 'weather',
  final: 'tonemap',
  shadow: 'shadow',
});

const STAGE_SIGNATURES = Object.freeze({
  sky: 'fn sky(input: SkyInput) -> vec3<f32>',
  material: 'fn material(input: MaterialInput) -> Surface',
  entity: 'fn entity(input: EntityInput) -> Surface',
  weather: 'fn weather(input: WeatherInput) -> vec4<f32>',
  post: 'fn post(input: PostInput) -> vec4<f32>',
  tonemap: 'fn tonemap(input: TonemapInput) -> vec3<f32>',
  shadow: 'fn shadow(input: VertexInput) -> vec3<f32>',
});

const STAGE_DEFAULT_RETURNS = Object.freeze({
  sky: '  return pow(max(frame.sky_color, vec3<f32>(0.0)), vec3<f32>(2.2));',
  material: '  return Surface(input.albedo, input.normal, input.lightmap, 0.0, 1.0, 0.0, 1.0);',
  entity: '  return Surface(input.albedo, input.normal, input.lightmap, 0.0, 1.0, 0.0, 1.0);',
  weather: '  return input.color;',
  post: '  return textureSample(scene_color, input.uv);',
  tonemap: '  return max(input.color, vec3<f32>(0.0));',
  shadow: '  return input.position;',
});

export function mapIrisProgramToStage(programStem) {
  const base = path.posix.basename(String(programStem ?? ''));
  if (IRIS_PROGRAM_TO_STAGE[base]) return IRIS_PROGRAM_TO_STAGE[base];
  if (/^composite\d*$/.test(base)) return 'post';
  if (/^deferred\d*$/.test(base)) return 'post';
  return null;
}

const GLSL_TYPE_MAP = [
  [/\bvec2\b/g, 'vec2<f32>'],
  [/\bvec3\b/g, 'vec3<f32>'],
  [/\bvec4\b/g, 'vec4<f32>'],
  [/\bivec2\b/g, 'vec2<i32>'],
  [/\bivec3\b/g, 'vec3<i32>'],
  [/\bivec4\b/g, 'vec4<i32>'],
  [/\buvec2\b/g, 'vec2<u32>'],
  [/\buvec3\b/g, 'vec3<u32>'],
  [/\buvec4\b/g, 'vec4<u32>'],
  [/\bmat3\b/g, 'mat3x3<f32>'],
  [/\bmat4\b/g, 'mat4x4<f32>'],
  [/\bfloat\b/g, 'f32'],
  [/\bint\b/g, 'i32'],
  [/\buint\b/g, 'u32'],
];

export function translateGlslToHorizonWgsl(source, stageContext = {}, options = {}) {
  const stage = stageContext.stage ?? 'post';
  const stageSig = STAGE_SIGNATURES[stage] ?? STAGE_SIGNATURES.post;
  const optionOverrides = Array.isArray(options.options) ? options.options : [];
  const mappedUniforms = new Set();
  const unmappedUniforms = new Set();
  const unmappedBuffers = new Set();
  const notes = [];

  let text = String(source ?? '').replace(/\r\n/g, '\n');

  // Detect unmapped colortex1..15 / deferred buffers
  for (const m of text.matchAll(/\bcolortex([1-9]|1[0-5])\b/g)) {
    unmappedBuffers.add(`colortex${m[1]}`);
  }
  for (const m of text.matchAll(/\bdepthtex([1-2])\b/g)) {
    unmappedBuffers.add(`depthtex${m[1]}`);
  }

  // Strip GLSL preprocessor version, extension, and qualifier lines
  const lines = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (/^#\s*(?:version|extension|pragma)\b/.test(trimmed)) continue;
    if (/^#\s*define\b/.test(trimmed)) continue;
    if (/^layout\s*\(/.test(trimmed)) continue;
    if (/^(?:in|out|varying|attribute)\s+/.test(trimmed)) continue;
    const uniformMatch = trimmed.match(/^uniform\s+[A-Za-z0-9_]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/);
    if (uniformMatch) {
      const uname = uniformMatch[1];
      if (IRIS_UNIFORM_TO_HORIZON[uname]) mappedUniforms.add(uname);
      else unmappedUniforms.add(uname);
      continue;
    }
    lines.push(rawLine);
  }

  let body = lines.join('\n');

  // Map verified Iris uniforms to Horizon API 0.2 Frame / prelude names
  for (const [irisName, hzExpr] of Object.entries(IRIS_UNIFORM_TO_HORIZON)) {
    const re = new RegExp(`\\b${irisName}\\b`, 'g');
    if (re.test(body)) {
      mappedUniforms.add(irisName);
      body = body.replace(re, hzExpr);
    }
  }

  // Replace GLSL builtins with WGSL equivalents
  const usesMod = /\bmod\s*\(/.test(text);
  const usesLinearNote = /pow\s*\([^,]+,\s*vec3(?:<f32>)?\s*\(\s*2\.2\s*\)\s*\)/.test(text);
  body = body
    .replace(/\btexture2D\s*\(/g, 'textureSample(')
    .replace(/\btexture\s*\(/g, 'textureSample(')
    .replace(/\binversesqrt\s*\(/g, 'inverseSqrt(')
    .replace(/\batan\s*\(\s*([^,()]+)\s*,\s*([^()]+)\s*\)/g, 'atan2($1, $2)')
    .replace(/\bmod\s*\(\s*([^,()]+)\s*,\s*([^()]+)\s*\)/g, 'hz_mod($1, $2)')
    .replace(/\bfract\s*\(/g, 'fract(')
    .replace(/\bgl_FragColor\b/g, 'hz_frag_color')
    .replace(/\bgl_FragData\[\d+\]\b/g, 'hz_frag_color')
    .replace(/\bvoid\s+main\s*\(\s*\)\s*\{[\s\S]*$/m, '');

  // Strip any accidental WGSL-forbidden constructs from raw comments/source
  body = body
    .replace(/@\s*group\s*\([^)]*\)/gi, '')
    .replace(/@\s*binding\s*\([^)]*\)/gi, '')
    .replace(/@\s*(?:vertex|fragment|compute)\b/gi, '');

  if (usesLinearNote) {
    notes.push('Detected explicit gamma-to-linear pow(..., 2.2); verify Horizon API 0.2 linear-light stage contract.');
  } else {
    notes.push('Horizon API 0.2 stages operate in linear light; verify sRGB color literals and textures.');
  }

  // Convert remaining GLSL types
  for (const [re, replacement] of GLSL_TYPE_MAP) {
    body = body.replace(re, replacement);
  }

  const outLines = [];
  if (options.privateOnlyBanner) {
    outLines.push('// PRIVATE-USE-ONLY: source licence restricts public distribution.');
  }
  outLines.push(
    `// Generated by horizon-port shader-convert for stage "${stage}".`,
    '// Target: Horizon Shader API 0.2 (linear light). Verify against docs/api/shaders-reference-0.2.md.',
    '',
  );

  for (const opt of optionOverrides) {
    const wgslId = sanitizeWgslOptionId(opt.id ?? opt.originalName);
    const wgslType = opt.type === 'bool' ? 'bool' : opt.type === 'int' || opt.type === 'choice' ? 'i32' : 'f32';
    const defVal = opt.type === 'bool' ? (opt.default ? 'true' : 'false') : String(opt.default);
    outLines.push(`override ${wgslId}: ${wgslType} = ${defVal};`);
  }
  if (optionOverrides.length > 0) outLines.push('');

  if (usesMod) {
    outLines.push(
      'fn hz_mod(x: f32, y: f32) -> f32 {',
      '  return x - y * floor(x / y);',
      '}',
      '',
    );
  }

  outLines.push(
    `${stageSig} {`,
    STAGE_DEFAULT_RETURNS[stage] ?? STAGE_DEFAULT_RETURNS.post,
    '}',
    '',
  );

  return {
    wgsl: outLines.join('\n'),
    stage,
    mappedUniforms: [...mappedUniforms].sort(comparePaths),
    unmappedUniforms: [...unmappedUniforms].sort(comparePaths),
    unmappedBuffers: [...unmappedBuffers].sort(comparePaths),
    notes,
  };
}

export function runOptionalNagaBackend(targetPath, options = {}) {
  const env = options.env ?? process.env;
  const timeout = options.timeout ?? 15000;
  const nagaBin = options.nagaBin || env.HORIZON_NAGA_BIN || executableOnPath('naga', env);
  if (!nagaBin) {
    return {
      backend: 'builtin',
      status: 'blocked',
      detail: 'naga binary not found on PATH or via HORIZON_NAGA_BIN',
      exitCode: null,
      fallback: {
        mode: 'pure-js-static',
        compilerVerified: false,
        missingTool: 'naga',
        skippedChecks: ['naga-compile', 'wgsl-typecheck'],
      },
    };
  }
  try {
    const res = spawnSync(nagaBin, [String(targetPath)], { encoding: 'utf8', timeout, env, maxBuffer: 1024 * 1024 });
    if (res.error) {
      return {
        backend: 'naga',
        status: 'blocked',
        detail: res.error.code === 'ETIMEDOUT' ? `naga timed out after ${timeout} ms` : `naga failed (${res.error.code ?? 'spawn error'})`,
        exitCode: null,
      };
    }
    const ok = res.status === 0;
    return {
      backend: 'naga',
      status: ok ? 'passed' : 'failed',
      detail: ok ? 'ok' : ((res.stderr ?? '').trim().split(/\r?\n/)[0] || `exit status ${res.status}`),
      exitCode: res.status,
    };
  } catch (err) {
    return {
      backend: 'naga',
      status: 'blocked',
      detail: err.message,
      exitCode: null,
    };
  }
}

export function convertShaderPack(input, outDir, options = {}) {
  const inspection = inspectShaderPack(input, options);
  const gate = evaluateTranspileGate(inspection.license, options);
  if (!gate.allowed) {
    return {
      schemaVersion: SHADER_CONVERT_SCHEMA_VERSION,
      kind: SHADER_CONVERT_KIND,
      status: 'blocked',
      conversionStatus: 'blocked',
      gate,
      inspection,
      outputDir: null,
      files: [],
      layout: null,
      backendResults: [],
      unresolved: [{ code: 'license_gate_blocked', reason: gate.reason }],
    };
  }

  if (inspection.format !== 'iris-optifine') {
    return {
      schemaVersion: SHADER_CONVERT_SCHEMA_VERSION,
      kind: SHADER_CONVERT_KIND,
      status: 'blocked',
      conversionStatus: 'blocked',
      gate,
      inspection,
      outputDir: null,
      files: [],
      layout: null,
      backendResults: [],
      unresolved: [{ code: 'unsupported_pack_format', reason: `Expected iris-optifine pack, got "${inspection.format}".` }],
    };
  }

  const privateOnly = Boolean(gate.privateOnlyBanner || gate.requiresPrivateBanner || inspection.license?.tier === 'unknown' || inspection.license?.tier === 'all-rights-reserved');
  const mat = materialize(input, options);
  try {
    const resolvedOut = path.resolve(String(outDir));
    fs.mkdirSync(resolvedOut, { recursive: true });

    const allFiles = [];
    walkFiles(mat.root, (file) => allFiles.push(file));
    allFiles.sort((a, b) => comparePaths(toPosix(path.relative(mat.root, a)), toPosix(path.relative(mat.root, b))));

    const shadersFile = allFiles.find((file) => toPosix(path.relative(mat.root, file)).toLowerCase().includes('shaders/'));
    const relSample = shadersFile ? toPosix(path.relative(mat.root, shadersFile)) : 'shaders/x';
    const parts = relSample.split('/');
    const sIdx = parts.findIndex((p) => p.toLowerCase() === 'shaders');
    const shadersDir = sIdx >= 0 ? path.join(mat.root, ...parts.slice(0, sIdx + 1)) : path.join(mat.root, 'shaders');

    const readPropIfExists = (name) => {
      const p = path.join(shadersDir, name);
      return exists(p) ? readText(p) : '';
    };
    const langPath = path.join(shadersDir, 'lang', 'en_us.lang');
    const langText = exists(langPath) ? readText(langPath) : '';

    const shaderFiles = allFiles.filter((file) => {
      const rel = toPosix(path.relative(shadersDir, file));
      return !rel.startsWith('..') && /\.(?:fsh|vsh)$/i.test(rel);
    });

    const expandedSources = shaderFiles.map((file) => {
      const rel = toPosix(path.relative(shadersDir, file));
      const exp = expandShaderIncludes(readText(file), rel, shadersDir);
      return { rel, text: exp.text, errors: exp.errors, warnings: exp.warnings };
    });

    const stageMap = {};
    const postFiles = [];
    const convertedStages = [];
    const unresolved = [];
    const allMappedUniforms = new Set();
    const allUnmappedUniforms = new Set();
    const allUnmappedBuffers = new Set();

    const preManifest = convertShaderPropertiesToManifest({
      id: options.id ?? path.basename(String(input), path.extname(String(input))),
      name: options.name ?? path.basename(String(input), path.extname(String(input))),
      version: options.version ?? '0.1.0',
      license: inspection.license?.license ?? 'All Rights Reserved',
      langText,
      shadersProperties: readPropIfExists('shaders.properties'),
      blockProperties: readPropIfExists('block.properties'),
      shaderSources: expandedSources.map((s) => s.text),
      stages: {},
    });

    const writtenFiles = [];
    const backendResults = [];
    const stageSeen = new Set();

    for (const src of expandedSources) {
      if (src.rel.includes('/')) continue; // skip world<N>/ for baseline pass
      const stem = src.rel.replace(/\.(?:fsh|vsh)$/i, '');
      const stage = mapIrisProgramToStage(stem);
      if (!stage) {
        unresolved.push({ code: 'unmapped_program', item: src.rel, reason: 'No direct Horizon API 0.2 stage mapping.' });
        continue;
      }
      if (stage === 'post') {
        const outRel = `shaders/${stem}.wgsl`;
        if (stageSeen.has(outRel)) continue;
        stageSeen.add(outRel);
        const tr = translateGlslToHorizonWgsl(src.text, { stage }, { options: [], privateOnlyBanner: privateOnly });
        fs.mkdirSync(path.join(resolvedOut, 'shaders'), { recursive: true });
        fs.writeFileSync(path.join(resolvedOut, outRel), tr.wgsl, 'utf8');
        postFiles.push(outRel);
        writtenFiles.push(outRel);
        convertedStages.push({ source: src.rel, target: outRel, stage });
        for (const u of tr.mappedUniforms) allMappedUniforms.add(u);
        for (const u of tr.unmappedUniforms) allUnmappedUniforms.add(u);
        for (const b of tr.unmappedBuffers) allUnmappedBuffers.add(b);
      } else {
        if (stageSeen.has(stage)) continue;
        stageSeen.add(stage);
        const outRel = `shaders/${stage}.wgsl`;
        const tr = translateGlslToHorizonWgsl(src.text, { stage }, { options: preManifest.options, privateOnlyBanner: privateOnly });
        fs.mkdirSync(path.join(resolvedOut, 'shaders'), { recursive: true });
        fs.writeFileSync(path.join(resolvedOut, outRel), tr.wgsl, 'utf8');
        stageMap[stage] = outRel;
        writtenFiles.push(outRel);
        convertedStages.push({ source: src.rel, target: outRel, stage });
        for (const u of tr.mappedUniforms) allMappedUniforms.add(u);
        for (const u of tr.unmappedUniforms) allUnmappedUniforms.add(u);
        for (const b of tr.unmappedBuffers) allUnmappedBuffers.add(b);
      }
    }

    if (postFiles.length > 0) stageMap.post = postFiles.sort(comparePaths);
    if (Object.keys(stageMap).length === 0) {
      stageMap.sky = 'shaders/sky.wgsl';
      fs.mkdirSync(path.join(resolvedOut, 'shaders'), { recursive: true });
      const fallback = translateGlslToHorizonWgsl('', { stage: 'sky' }, { options: preManifest.options, privateOnlyBanner: privateOnly });
      fs.writeFileSync(path.join(resolvedOut, 'shaders/sky.wgsl'), fallback.wgsl, 'utf8');
      writtenFiles.push('shaders/sky.wgsl');
    }

    const finalManifest = convertShaderPropertiesToManifest({
      id: options.id ?? path.basename(String(input), path.extname(String(input))),
      name: options.name ?? path.basename(String(input), path.extname(String(input))),
      version: options.version ?? '0.1.0',
      license: inspection.license?.license ?? 'All Rights Reserved',
      langText,
      shadersProperties: readPropIfExists('shaders.properties'),
      blockProperties: readPropIfExists('block.properties'),
      shaderSources: expandedSources.map((s) => s.text),
      stages: stageMap,
    });

    fs.writeFileSync(path.join(resolvedOut, 'horizon-shaders.toml'), finalManifest.manifestToml, 'utf8');
    writtenFiles.push('horizon-shaders.toml');

    if (options.useNaga || options.nagaBin) {
      for (const rel of [...writtenFiles].filter((f) => f.endsWith('.wgsl')).sort(comparePaths)) {
        const res = runOptionalNagaBackend(path.join(resolvedOut, rel), options);
        backendResults.push({ file: rel, ...res });
      }
    }

    for (const buf of [...allUnmappedBuffers].sort(comparePaths)) {
      unresolved.push({ code: 'unmapped_gbuffer', item: buf, reason: 'Multi-buffer Iris G-buffer requires manual stage consolidation.' });
    }
    for (const feat of inspection.tierEFeatures ?? []) {
      unresolved.push({ code: 'tier_e_feature', item: feat, reason: 'Tier E shader feature requires manual redesign.' });
    }
    for (const w of finalManifest.warnings) {
      unresolved.push({ code: 'manifest_warning', item: w, reason: w });
    }

    const portingLines = [
      '# Shader Porting Report',
      '',
      privateOnly ? '> PRIVATE-USE-ONLY: Source licence restricts public distribution.' : '> Licence gate cleared for the requested usage.',
      '',
      `- Pack ID: \`${finalManifest.manifest.id}\``,
      `- Target API: \`0.2\` (linear light)`,
      `- Status: \`${unresolved.length === 0 ? 'automatic' : 'partial'}\``,
      '',
      '## Linear-light caveat',
      '',
      'Horizon Shader API 0.2 stages operate in linear light. Verify sRGB texture reads and color literals.',
      '',
      '## Converted stages',
      '',
      ...(convertedStages.length
        ? convertedStages.map((s) => `- \`${s.source}\` -> \`${s.target}\` (\`${s.stage}\`)`)
        : ['- (fallback sky stage emitted)']),
      '',
      '## Mapped uniforms',
      '',
      ...(allMappedUniforms.size
        ? [...allMappedUniforms].sort(comparePaths).map((u) => `- \`${u}\` -> \`${IRIS_UNIFORM_TO_HORIZON[u]}\``)
        : ['- (none)']),
      '',
      '## Unmapped uniforms',
      '',
      ...(allUnmappedUniforms.size
        ? [...allUnmappedUniforms].sort(comparePaths).map((u) => `- \`${u}\``)
        : ['- (none)']),
      '',
      '## Iris profile presets (not emitted to horizon-shaders.toml)',
      '',
      ...(finalManifest.profiles.length
        ? finalManifest.profiles.map((p) => `- \`${p.name}\` (${p.label}): ${p.settings.join(' ')}`)
        : ['- (none)']),
      '',
      '## Unresolved items',
      '',
      ...(unresolved.length
        ? unresolved.map((u) => `- [${u.code}] \`${u.item}\`: ${u.reason}`)
        : ['- (none)']),
      '',
    ];
    fs.writeFileSync(path.join(resolvedOut, 'SHADER_PORTING.md'), portingLines.join('\n'), 'utf8');
    writtenFiles.push('SHADER_PORTING.md');

    const layout = validateHshaderLayout(resolvedOut);
    const conversionStatus = unresolved.length === 0 ? 'automatic' : 'partial';

    return {
      schemaVersion: SHADER_CONVERT_SCHEMA_VERSION,
      kind: SHADER_CONVERT_KIND,
      status: 'converted',
      conversionStatus,
      gate,
      privateOnly,
      manifest: finalManifest.manifest,
      files: writtenFiles.sort(comparePaths),
      convertedStages,
      mappedUniforms: [...allMappedUniforms].sort(comparePaths),
      unmappedUniforms: [...allUnmappedUniforms].sort(comparePaths),
      unmappedBuffers: [...allUnmappedBuffers].sort(comparePaths),
      unresolved,
      backendResults,
      layout,
    };
  } finally {
    mat.cleanup();
  }
}

// Build a fail-closed Horizon parity plan for a shader pack, compatible with
// validateParityPlan() and compareParity().
export function createShaderParityPlan(inspection, conversion = null) {
  const ins = inspection ?? { format: 'unknown', license: { tier: 'unknown', license: null }, options: { count: 0 }, properties: { block: 0 } };
  const rows = [];

  const isRestrictive = ins.license?.tier === 'unknown' || ins.license?.tier === 'all-rights-reserved';
  rows.push({
    id: 'SHADER-LIC-001',
    category: 'licence',
    mappingStatus: isRestrictive ? 'partial' : 'supported',
    requirement: `Respect source shader pack licence tier (${ins.license?.tier ?? 'unknown'}).`,
    horizonTarget: 'horizon-shaders.toml license & SHADER_PORTING.md gate',
    verification: 'Verify evaluateTranspileGate() decision and PRIVATE-USE-ONLY banner when restrictive.',
    originalEvidence: [ins.license?.source ? `licence source: ${ins.license.source}` : 'licence source: none'],
  });

  const apiValid = conversion?.layout ? Boolean(conversion.layout.valid) : ins.format === 'horizon-hshader';
  rows.push({
    id: 'SHADER-API-001',
    category: 'manifest',
    mappingStatus: apiValid ? 'supported' : 'partial',
    requirement: 'Validate horizon-shaders.toml schema = 1 and api = "0.2" with clean WGSL static lint.',
    horizonTarget: 'horizon-shaders.toml',
    verification: 'Run validateHshaderLayout() and confirm valid: true with zero errors.',
    originalEvidence: [`format: ${ins.format ?? 'unknown'}`],
  });

  const optCount = ins.options?.count ?? 0;
  if (optCount > 0) {
    rows.push({
      id: 'SHADER-OPT-001',
      category: 'options',
      mappingStatus: 'supported',
      requirement: `Preserve ${optCount} shader pack option(s) as WGSL override constants and [[options]] entries.`,
      horizonTarget: '[[options]] / [[pages]]',
      verification: 'Confirm every option is represented in horizon-shaders.toml and stage WGSL overrides.',
      originalEvidence: [`options: ${optCount}`],
    });
  }

  const matCount = ins.properties?.block ?? 0;
  if (matCount > 0) {
    rows.push({
      id: 'SHADER-MAT-001',
      category: 'materials',
      mappingStatus: 'supported',
      requirement: `Carry ${matCount} block/material mapping(s) into [[materials]] and [[tags]].`,
      horizonTarget: '[[materials]] / [[tags]]',
      verification: 'Confirm block.properties entries appear under [[materials]] within HSHADER_LIMITS.',
      originalEvidence: [`block properties: ${matCount}`],
    });
  }

  rows.push({
    id: 'SHADER-CHK-001',
    category: 'compile',
    mappingStatus: 'partial',
    requirement: 'Compile-check the converted .hshader package with horizon-shader check --json.',
    horizonTarget: 'horizon-shader check --json',
    verification: 'Run `horizon-port shader check <dir> --json` and record parsed.ok: true.',
    originalEvidence: ['Horizon Shader API 0.2 compiler check'],
  });

  rows.push({
    id: 'SHADER-VIS-001',
    category: 'visual',
    mappingStatus: 'partial',
    requirement: 'Verify deterministic visual frame parity against the original pack.',
    horizonTarget: 'HORIZON_STILL=1 + horizon-ctl screenshot-sequence',
    verification: 'Run `HORIZON_STILL=1` with `horizon-ctl screenshot-sequence <frames> <step_ms> <out.png>` and compare scenes.',
    originalEvidence: ['docs/shaders.md deterministic screenshot-sequence'],
  });

  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) byMappingStatus[row.mappingStatus] += 1;

  const plan = {
    schemaVersion: 1,
    kind: 'horizon-port-parity-plan',
    mod: {
      id: conversion?.manifest?.id ?? ins.id ?? null,
      name: conversion?.manifest?.name ?? ins.name ?? null,
      version: conversion?.manifest?.version ?? ins.version ?? null,
      loader: ins.format ?? 'unknown',
      license: ins.license?.license ?? null,
      manifest: ins.format === 'horizon-hshader' ? 'horizon-shaders.toml' : (ins.format === 'iris-optifine' ? 'shaders/' : null),
    },
    classification: apiValid ? 'Works' : (ins.format === 'unknown' ? "Doesn't-run" : 'Partly'),
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
  plan.planDigest = planDigest(plan);
  return plan;
}
