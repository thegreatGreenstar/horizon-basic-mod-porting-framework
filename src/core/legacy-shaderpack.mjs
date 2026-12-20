// Deterministic legacy GLSL #version 120/130, old OptiFine block.properties,
// and retired Horizon Shader API 0.1 -> API 0.2 pre-modernizer.
// Scraps EOL OpenGL 2.1 fixed-function syntax and API 0.1 headers by default.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { upgradeBlockId } from './mc-upgrade-ids.mjs';
import { DEFAULT_TARGET_HORIZON_VERSIONS, resolveTargetVersion } from './mc-version.mjs';
import { comparePaths, exists, readText, toPosix, walkFiles } from './shared.mjs';
import { evaluateTranspileGate, PRIVATE_ONLY_DISCLAIMER } from './transpile.mjs';

export const LEGACY_SHADERPACK_SCHEMA_VERSION = 1;
export const LEGACY_SHADERPACK_KIND = 'horizon-port-legacy-shaderpack';

function ensureNoOverlap(inputAbs, outAbs) {
  const inNorm = path.resolve(inputAbs);
  const outNorm = path.resolve(outAbs);
  if (inNorm === outNorm) {
    throw new Error('Output directory must not match input shader pack path.');
  }
  const rel = path.relative(inNorm, outNorm);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('Output directory must not be inside input shader pack directory.');
  }
}

function writeOut(outAbs, relPosix, content) {
  const full = path.join(outAbs, ...relPosix.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

export function detectLegacyShaderPack(input) {
  const mat = materialize(input);
  try {
    const root = mat.root;
    const files = [];
    walkFiles(root, (full) => { files.push(toPosix(path.relative(root, full))); });
    files.sort(comparePaths);

    const hasGlsl120 = files.some((rel) => /\.(?:vsh|fsh|gsh|csh|glsl)$/i.test(rel) && /#version\s+1(?:20|30)\b/.test(readText(path.join(root, rel))));
    const hasBlockProps = files.some((rel) => rel.endsWith('block.properties'));
    let hasApi01 = false;
    const manifestPath = path.join(root, 'horizon-shaders.toml');
    if (exists(manifestPath)) {
      hasApi01 = /\bapi\s*=\s*["']0\.1["']/.test(readText(manifestPath));
    }
    const isLegacyShaderPack = hasGlsl120 || hasApi01;
    const signals = [];
    if (hasGlsl120) signals.push('glsl-120-or-130');
    if (hasApi01) signals.push('horizon-shader-api-0.1');
    if (hasBlockProps) signals.push('block.properties');

    return {
      schemaVersion: LEGACY_SHADERPACK_SCHEMA_VERSION,
      isLegacyShaderPack,
      hasGlsl120,
      hasApi01,
      hasBlockProps,
      signals,
    };
  } finally {
    mat.cleanup();
  }
}

export function modernizeLegacyGlsl120(glslSource, stage = 'fragment') {
  let code = String(glslSource ?? '');
  const changes = [];
  const advisories = [];
  const directives = {};
  const isVertex = stage === 'vertex';

  // Extract /* DRAWBUFFERS:... */
  const dbMatch = code.match(/\/\*\s*DRAWBUFFERS\s*:\s*([0-9A-Za-z]+)\s*\*\//);
  if (dbMatch) {
    directives.drawBuffers = dbMatch[1];
    changes.push(`extract-drawbuffers:${dbMatch[1]}`);
  }

  // Extract const int shadowMapResolution = ...
  const smMatch = code.match(/\bconst\s+int\s+shadowMapResolution\s*=\s*(\d+)\s*;/);
  if (smMatch) {
    directives.shadowMapResolution = Number(smMatch[1]);
    changes.push(`extract-shadowMapResolution:${smMatch[1]}`);
  }

  // Version header upgrade
  if (/#version\s+1(?:20|30)\b/.test(code)) {
    code = code.replace(/#version\s+1(?:20|30)\b[^\n]*/, '#version 330 core');
    changes.push('version->330-core');
  }

  // Storage qualifiers
  if (/\battribute\s+/.test(code)) {
    code = code.replace(/\battribute\s+/g, 'in ');
    changes.push('attribute->in');
  }
  if (/\bvarying\s+/.test(code)) {
    code = code.replace(/\bvarying\s+/g, isVertex ? 'out ' : 'in ');
    changes.push(isVertex ? 'varying->out' : 'varying->in');
  }

  // Texture sampling built-ins
  const texReplacements = [
    [/\btexture2DLod\s*\(/g, 'textureLod(', 'texture2DLod->textureLod'],
    [/\bshadow2DLod\s*\(/g, 'textureLod(', 'shadow2DLod->textureLod'],
    [/\btexture2D\s*\(/g, 'texture(', 'texture2D->texture'],
    [/\btexture3D\s*\(/g, 'texture(', 'texture3D->texture'],
    [/\bshadow2D\s*\(/g, 'texture(', 'shadow2D->texture'],
  ];
  for (const [re, rep, label] of texReplacements) {
    if (re.test(code)) {
      code = code.replace(re, rep);
      changes.push(label);
    }
  }

  // Fixed-function vertex/matrix built-ins
  const builtinReplacements = [
    [/\bftransform\s*\(\s*\)/g, '(gbufferProjection * gbufferModelView * vec4(vaPosition, 1.0))', 'ftransform->explicit-mvp'],
    [/\bgl_ModelViewProjectionMatrix\b/g, '(gbufferProjection * gbufferModelView)', 'gl_ModelViewProjectionMatrix->explicit'],
    [/\bgl_ModelViewMatrix\b/g, 'gbufferModelView', 'gl_ModelViewMatrix->gbufferModelView'],
    [/\bgl_ProjectionMatrix\b/g, 'gbufferProjection', 'gl_ProjectionMatrix->gbufferProjection'],
    [/\bgl_NormalMatrix\b/g, 'mat3(gbufferModelView)', 'gl_NormalMatrix->explicit'],
    [/\bgl_TextureMatrix\s*\[\s*0\s*\]/g, 'textureMatrix', 'gl_TextureMatrix[0]->textureMatrix'],
    [/\bgl_TextureMatrix\s*\[\s*1\s*\]/g, 'lightmapMatrix', 'gl_TextureMatrix[1]->lightmapMatrix'],
    [/\bgl_Vertex\b/g, 'vec4(vaPosition, 1.0)', 'gl_Vertex->vaPosition'],
    [/\bgl_Normal\b/g, 'vaNormal', 'gl_Normal->vaNormal'],
    [/\bgl_Color\b/g, 'vaColor', 'gl_Color->vaColor'],
    [/\bgl_MultiTexCoord0\b/g, 'vec4(vaUV0, 0.0, 1.0)', 'gl_MultiTexCoord0->vaUV0'],
    [/\bgl_MultiTexCoord1\b/g, 'vec4(vaUV2, 0.0, 1.0)', 'gl_MultiTexCoord1->vaUV2'],
  ];
  for (const [re, rep, label] of builtinReplacements) {
    if (re.test(code)) {
      code = code.replace(re, rep);
      changes.push(label);
    }
  }

  // Fragment outputs
  const outDecls = [];
  if (!isVertex) {
    const fragDataIndices = new Set();
    code = code.replace(/\bgl_FragData\s*\[\s*(\d+)\s*\]/g, (_, idx) => {
      fragDataIndices.add(Number(idx));
      return `outColor${idx}`;
    });
    if (fragDataIndices.size > 0) {
      for (const idx of [...fragDataIndices].sort((a, b) => a - b)) {
        outDecls.push(`layout(location = ${idx}) out vec4 outColor${idx};`);
      }
      changes.push(`gl_FragData->outColor(${[...fragDataIndices].sort((a, b) => a - b).join(',')})`);
    }
    if (/\bgl_FragColor\b/.test(code)) {
      code = code.replace(/\bgl_FragColor\b/g, 'fragColor');
      outDecls.push('layout(location = 0) out vec4 fragColor;');
      changes.push('gl_FragColor->fragColor');
    }
    if (outDecls.length > 0) {
      const versionEnd = code.indexOf('\n');
      if (versionEnd >= 0 && code.startsWith('#version ')) {
        code = `${code.slice(0, versionEnd + 1)}${outDecls.join('\n')}\n${code.slice(versionEnd + 1)}`;
      } else {
        code = `${outDecls.join('\n')}\n${code}`;
      }
    }
  }

  // Advisories for implicit OpenGL fixed-function state
  if (/\bgl_Fog\b|\bgl_FogFragCoord\b/.test(code)) {
    advisories.push('Uses legacy gl_Fog state; replace with explicit fog uniforms in Horizon Shader API 0.2.');
  }
  if (/\balphaTestRef\b/.test(code)) {
    advisories.push('Uses legacy alphaTestRef; review discard threshold in Horizon Shader API 0.2 material stage.');
  }

  return {
    schemaVersion: LEGACY_SHADERPACK_SCHEMA_VERSION,
    stage,
    source: code,
    changes: changes.sort(),
    directives,
    advisories: advisories.sort(),
  };
}

export function upgradeLegacyBlockProperties(text) {
  const changes = [];
  const lines = String(text ?? '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(\s*block\.(\d+)\s*=\s*)(.+)$/);
    if (!m) {
      out.push(line);
      continue;
    }
    const [, prefix, groupId, rhs] = m;
    const tokens = rhs.trim().split(/\s+/);
    const mapped = tokens.map((tok) => {
      if (!/^\d+(?::\d+)?$/.test(tok)) return tok;
      const [num, meta] = tok.split(':');
      const res = upgradeBlockId(Number(num), meta !== undefined ? Number(meta) : null);
      if (res?.id && !res.id.startsWith('unknown')) {
        changes.push(`block.${groupId}: ${tok} -> ${res.id}`);
        return res.id;
      }
      return tok;
    });
    out.push(`${prefix}${mapped.join(' ')}`);
  }
  return {
    text: `${out.join('\n')}\n`,
    changes: changes.sort(),
  };
}

function renderReportMarkdown(result) {
  const lines = [
    '# Legacy Shader Pack Upgrade Report',
    '',
    `- Resolved target version: \`${result.targetResolution.target}\` (${result.targetResolution.reason})`,
    `- Upgraded shader files: ${result.upgradedShaders.length}`,
    `- Upgraded block.properties: ${result.upgradedBlockProperties.length}`,
    `- Upgraded API 0.1 manifests: ${result.upgradedManifests.length}`,
    `- Extracted directives: ${Object.keys(result.directives).length}`,
    '',
  ];
  if (result.privateUseOnly) {
    lines.push(`> ${PRIVATE_ONLY_DISCLAIMER}`, '');
  }
  if (result.advisories.length > 0) {
    lines.push('## Advisories', '');
    for (const a of result.advisories) lines.push(`- ${a}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function upgradeLegacyShaderPack(input, outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('upgradeLegacyShaderPack requires an explicit external outDir.');
  }
  const inputAbs = path.resolve(input);
  const outAbs = path.resolve(outDir);
  ensureNoOverlap(inputAbs, outAbs);

  const license = options.license ?? 'unknown';
  const gate = evaluateTranspileGate(license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  if (!gate.allowed) {
    return {
      schemaVersion: LEGACY_SHADERPACK_SCHEMA_VERSION,
      kind: LEGACY_SHADERPACK_KIND,
      status: 'blocked',
      gate,
      error: gate.reason || 'Licence gate blocked legacy shader pack upgrade.',
    };
  }

  if (exists(outAbs) && fs.readdirSync(outAbs).length > 0 && !options.force) {
    throw new Error('Output directory is not empty. Pass force: true to overwrite.');
  }

  const targetResolution = resolveTargetVersion(
    options.modSupportedVersions ?? [],
    options.horizonVersions ?? DEFAULT_TARGET_HORIZON_VERSIONS,
    options,
  );

  const mat = materialize(input);
  try {
    const root = mat.root;
    fs.mkdirSync(outAbs, { recursive: true });
    const files = [];
    walkFiles(root, (full) => { files.push(full); });
    files.sort(comparePaths);

    const upgradedShaders = [];
    const upgradedBlockProperties = [];
    const upgradedManifests = [];
    const directives = {};
    const advisories = [];

    for (const full of files) {
      const rel = toPosix(path.relative(root, full));
      if (rel === 'horizon-shaders.toml') {
        const text = readText(full);
        if (/\bapi\s*=\s*["']0\.1["']/.test(text)) {
          const next = text.replace(/\bapi\s*=\s*["']0\.1["']/, 'api = "0.2"');
          writeOut(outAbs, rel, next);
          upgradedManifests.push(rel);
          advisories.push('Upgraded retired Horizon Shader API 0.1 to 0.2: review sRGB-to-linear light conversions.');
        } else {
          writeOut(outAbs, rel, text);
        }
        continue;
      }

      if (rel.endsWith('block.properties')) {
        const res = upgradeLegacyBlockProperties(readText(full));
        writeOut(outAbs, rel, res.text);
        if (res.changes.length > 0) upgradedBlockProperties.push(rel);
        continue;
      }

      if (/\.(?:vsh|fsh|gsh|csh|glsl)$/i.test(rel)) {
        const stage = rel.endsWith('.vsh') ? 'vertex' : 'fragment';
        const res = modernizeLegacyGlsl120(readText(full), stage);
        writeOut(outAbs, rel, res.source);
        if (res.changes.length > 0) upgradedShaders.push(rel);
        if (Object.keys(res.directives).length > 0) directives[rel] = res.directives;
        for (const a of res.advisories) advisories.push(`${rel}: ${a}`);
        continue;
      }

      writeOut(outAbs, rel, fs.readFileSync(full));
    }

    upgradedShaders.sort(comparePaths);
    upgradedBlockProperties.sort(comparePaths);
    upgradedManifests.sort(comparePaths);
    advisories.sort(comparePaths);

    const privateUseOnly = Boolean(gate.privateOnlyMarker);
    const result = {
      schemaVersion: LEGACY_SHADERPACK_SCHEMA_VERSION,
      kind: LEGACY_SHADERPACK_KIND,
      status: 'upgraded',
      targetResolution,
      privateUseOnly,
      upgradedShaders,
      upgradedBlockProperties,
      upgradedManifests,
      directives,
      advisories,
      gate,
    };
    writeOut(outAbs, 'SHADER_UPGRADE.md', renderReportMarkdown(result));
    return result;
  } finally {
    mat.cleanup();
  }
}
