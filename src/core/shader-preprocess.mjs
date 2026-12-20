// Deterministic Iris/OptiFine shader preprocessor and properties-to-horizon-shaders.toml converter.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import path from 'node:path';
import { HSHADER_ID_PATTERN, HSHADER_LIMITS } from './hshader.mjs';
import { SHADER_INCLUDE_MAX_DEPTH } from './shader-inspect.mjs';
import { comparePaths, exists, readText, toPosix } from './shared.mjs';

export const SHADER_PREPROCESS_SCHEMA_VERSION = 1;

const INCLUDE_LINE_RE = /^(\s*)#\s*include\s+"([^"]+)"\s*$/;
const DEFINE_LINE_RE = /^\s*(\/\/\s*)?#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+([^/\r\n]*?))?(?:\s*\/\/\s*(.*))?$/;
const CONST_LINE_RE = /^\s*const\s+(bool|int|float)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;/\r\n]+?)\s*;(?:\s*\/\/\s*(.*))?$/;
const BRACKET_CHOICES_RE = /\[([^\]]+)\]/;

export function sanitizeWgslOptionId(name) {
  let id = String(name ?? '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!id) id = 'opt';
  if (/^[0-9]/.test(id)) id = `opt_${id}`;
  if (id.startsWith('horizon_')) id = `pack_${id.slice('horizon_'.length)}`;
  return id.slice(0, 64);
}

export function sanitizePackId(rawId) {
  let id = String(rawId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  if (!id || !HSHADER_ID_PATTERN.test(id)) id = 'converted_shader';
  return id;
}

function resolveIncludePath(targetRaw, currentRel) {
  const cleaned = targetRaw.trim();
  const resolved = cleaned.startsWith('/')
    ? toPosix(path.posix.normalize(cleaned.slice(1)))
    : toPosix(path.posix.normalize(path.posix.join(path.posix.dirname(currentRel), cleaned)));
  if (!resolved || resolved.startsWith('..') || path.posix.isAbsolute(resolved)) {
    return { error: 'traversal', path: cleaned };
  }
  return { error: null, path: resolved };
}

export function expandShaderIncludes(source, relPath, shadersDir, options = {}) {
  const maxDepth = options.maxDepth ?? SHADER_INCLUDE_MAX_DEPTH;
  const readFile = options.readFile ?? ((rel) => {
    const full = path.join(shadersDir, ...rel.split('/'));
    return exists(full) ? readText(full) : null;
  });
  const included = new Set();
  const warnings = [];
  const errors = [];

  const expand = (text, currentRel, stack, depth) => {
    const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const match = line.match(INCLUDE_LINE_RE);
      if (!match) {
        out.push(line);
        continue;
      }
      const indent = match[1] ?? '';
      const rawTarget = match[2];
      const res = resolveIncludePath(rawTarget, currentRel);
      if (res.error) {
        errors.push({ code: 'include_traversal', from: currentRel, target: rawTarget, line: i + 1 });
        out.push(`${indent}// [include blocked: ${rawTarget}]`);
        continue;
      }
      if (stack.has(res.path)) {
        errors.push({ code: 'include_cycle', from: currentRel, target: res.path, line: i + 1 });
        out.push(`${indent}// [include cycle: ${res.path}]`);
        continue;
      }
      if (depth >= maxDepth) {
        errors.push({ code: 'include_max_depth', from: currentRel, target: res.path, line: i + 1, maxDepth });
        out.push(`${indent}// [include max depth ${maxDepth}: ${res.path}]`);
        continue;
      }
      const body = readFile(res.path);
      if (body === null || body === undefined) {
        warnings.push({ code: 'include_missing', from: currentRel, target: res.path, line: i + 1 });
        out.push(`${indent}// [include missing: ${res.path}]`);
        continue;
      }
      included.add(res.path);
      const nextStack = new Set(stack);
      nextStack.add(res.path);
      out.push(`${indent}// begin include: ${res.path}`);
      out.push(expand(body, res.path, nextStack, depth + 1));
      out.push(`${indent}// end include: ${res.path}`);
    }
    return out.join('\n');
  };

  const normalizedRel = toPosix(relPath || 'main.fsh');
  const text = expand(source, normalizedRel, new Set([normalizedRel]), 0);
  return {
    text,
    included: [...included].sort(comparePaths),
    warnings,
    errors,
  };
}

function evalSimpleCondition(expr, defines) {
  const cleaned = String(expr ?? '').trim();
  if (!cleaned) return false;
  // Support `defined(NAME)` / `defined NAME`, `!`, `&&`, `||`, `==`, `!=`, and integer/bool literals
  let jsExpr = cleaned
    .replace(/\bdefined\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)/g, (_, name) => (name in defines ? '1' : '0'))
    .replace(/\bdefined\s+([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => (name in defines ? '1' : '0'))
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (tok) => {
      if (tok === 'true') return '1';
      if (tok === 'false') return '0';
      if (tok in defines) {
        const val = defines[tok];
        if (typeof val === 'boolean') return val ? '1' : '0';
        if (typeof val === 'number' && Number.isFinite(val)) return String(val);
        const num = Number(val);
        return Number.isFinite(num) ? String(num) : '1';
      }
      return '0';
    });
  // Only allow safe arithmetic/boolean tokens before evaluating via minimal parser
  if (!/^[0-9\s()!<>=&|+\-*/.]+$/.test(jsExpr)) return false;
  try {
    // eslint-disable-next-line no-new-func
    return Boolean(Function(`"use strict"; return (${jsExpr});`)());
  } catch {
    return false;
  }
}

export function evaluatePreprocessorConditionals(source, defines = {}) {
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  // Stack entries: { parentActive, branchMatched, active }
  const stack = [];
  const isActive = () => stack.every((frame) => frame.active);
  const out = [];

  for (const line of lines) {
    const trimmed = line.trim();
    const ifdef = trimmed.match(/^#\s*ifdef\s+([A-Za-z_][A-Za-z0-9_]*)$/);
    if (ifdef) {
      const parentActive = isActive();
      const hit = parentActive && Object.prototype.hasOwnProperty.call(defines, ifdef[1]) && defines[ifdef[1]] !== false;
      stack.push({ parentActive, branchMatched: hit, active: hit });
      continue;
    }
    const ifndef = trimmed.match(/^#\s*ifndef\s+([A-Za-z_][A-Za-z0-9_]*)$/);
    if (ifndef) {
      const parentActive = isActive();
      const hit = parentActive && (!Object.prototype.hasOwnProperty.call(defines, ifndef[1]) || defines[ifndef[1]] === false);
      stack.push({ parentActive, branchMatched: hit, active: hit });
      continue;
    }
    const ifExpr = trimmed.match(/^#\s*if\s+(.+)$/);
    if (ifExpr) {
      const parentActive = isActive();
      const hit = parentActive && evalSimpleCondition(ifExpr[1], defines);
      stack.push({ parentActive, branchMatched: hit, active: hit });
      continue;
    }
    const elifExpr = trimmed.match(/^#\s*elif\s+(.+)$/);
    if (elifExpr && stack.length > 0) {
      const top = stack[stack.length - 1];
      const hit = top.parentActive && !top.branchMatched && evalSimpleCondition(elifExpr[1], defines);
      top.active = hit;
      if (hit) top.branchMatched = true;
      continue;
    }
    if (/^#\s*else$/.test(trimmed) && stack.length > 0) {
      const top = stack[stack.length - 1];
      top.active = top.parentActive && !top.branchMatched;
      top.branchMatched = true;
      continue;
    }
    if (/^#\s*endif$/.test(trimmed) && stack.length > 0) {
      stack.pop();
      continue;
    }
    if (isActive()) out.push(line);
  }
  return out.join('\n');
}

export function parseLangFile(text) {
  const options = {};
  const comments = {};
  const screens = {};
  const profiles = {};
  const values = {};

  for (const rawLine of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key.startsWith('option.') && key.endsWith('.comment')) {
      comments[key.slice('option.'.length, -'.comment'.length)] = val;
    } else if (key.startsWith('option.')) {
      options[key.slice('option.'.length)] = val;
    } else if (key.startsWith('screen.')) {
      screens[key.slice('screen.'.length)] = val;
    } else if (key.startsWith('profile.')) {
      profiles[key.slice('profile.'.length)] = val;
    } else if (key.startsWith('value.')) {
      values[key.slice('value.'.length)] = val;
    }
  }
  return { options, comments, screens, profiles, values };
}

function parseOptionLiteral(raw) {
  const text = String(raw ?? '').trim();
  if (text === 'true' || text === 'false') return { kind: 'bool', value: text === 'true' };
  if (/^-?\d+$/.test(text)) return { kind: 'int', value: Number.parseInt(text, 10) };
  if (/^-?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fF]?$/.test(text)) {
    return { kind: 'float', value: Number.parseFloat(text) };
  }
  return null;
}

export function extractShaderOptions(sources, options = {}) {
  const lang = options.lang ?? { options: {}, comments: {}, screens: {}, profiles: {}, values: {} };
  const sliderSet = new Set(options.sliders ?? []);
  const found = new Map();

  for (const entry of sources ?? []) {
    const text = typeof entry === 'string' ? entry : entry.text;
    for (const rawLine of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
      const dm = rawLine.match(DEFINE_LINE_RE);
      if (dm) {
        const commentedOut = Boolean(dm[1]);
        const name = dm[2];
        const rawVal = (dm[3] ?? '').trim();
        const comment = (dm[4] ?? '').trim();
        if (/^(?:MC_|GL_|IRIS_|OPTIFINE_)/.test(name)) continue;
        if (found.has(name)) continue;
        const choicesMatch = comment.match(BRACKET_CHOICES_RE);
        if (!rawVal) {
          found.set(name, {
            originalName: name,
            id: sanitizeWgslOptionId(name),
            type: 'bool',
            default: !commentedOut,
            label: lang.options[name] ?? name,
            description: lang.comments[name] ?? null,
            slider: sliderSet.has(name),
            choices: null,
          });
          continue;
        }
        const lit = parseOptionLiteral(rawVal);
        if (!lit) continue;
        const choices = choicesMatch
          ? choicesMatch[1].trim().split(/\s+/).filter(Boolean)
          : null;
        found.set(name, {
          originalName: name,
          id: sanitizeWgslOptionId(name),
          type: choices && choices.length > 0 ? 'choice' : lit.kind,
          default: lit.value,
          label: lang.options[name] ?? name,
          description: lang.comments[name] ?? null,
          slider: sliderSet.has(name),
          choices,
        });
        continue;
      }
      const cm = rawLine.match(CONST_LINE_RE);
      if (cm) {
        const typeName = cm[1];
        const name = cm[2];
        const rawVal = cm[3];
        const comment = (cm[4] ?? '').trim();
        if (found.has(name)) continue;
        const lit = parseOptionLiteral(rawVal);
        if (!lit) continue;
        const choicesMatch = comment.match(BRACKET_CHOICES_RE);
        const choices = choicesMatch ? choicesMatch[1].trim().split(/\s+/).filter(Boolean) : null;
        found.set(name, {
          originalName: name,
          id: sanitizeWgslOptionId(name),
          type: choices && choices.length > 0 ? 'choice' : typeName,
          default: lit.value,
          label: lang.options[name] ?? name,
          description: lang.comments[name] ?? null,
          slider: sliderSet.has(name),
          choices,
        });
      }
    }
  }

  return [...found.values()].sort((a, b) => comparePaths(a.originalName, b.originalName));
}

export function parseBlockProperties(text) {
  const materials = [];
  for (const rawLine of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const match = line.match(/^block\.(\d+)\s*=\s*(.+)$/);
    if (!match) continue;
    const id = Number.parseInt(match[1], 10);
    const tokens = match[2].trim().split(/\s+/).filter(Boolean);
    const blocks = [];
    const tags = [];
    for (const token of tokens) {
      if (token.startsWith('#')) tags.push(token);
      else blocks.push(token);
    }
    materials.push({
      id,
      blocks: [...new Set(blocks)].sort(comparePaths),
      tags: [...new Set(tags)].sort(comparePaths),
    });
  }
  return materials.sort((a, b) => a.id - b.id);
}

function tomlStr(value) {
  return JSON.stringify(String(value));
}

export function convertShaderPropertiesToManifest(input = {}, options = {}) {
  const id = sanitizePackId(input.id ?? 'converted_shader');
  const name = String(input.name ?? id);
  const version = String(input.version ?? '0.1.0');
  const license = input.license ? String(input.license) : 'All Rights Reserved';
  const defines = options.defines ?? {};

  const lang = parseLangFile(input.langText ?? '');
  const evaluatedProps = evaluatePreprocessorConditionals(input.shadersProperties ?? '', defines);
  const sliders = [];
  const screens = {};
  const profiles = [];
  const textures = [];
  const sky = {};
  const shadow = {};

  for (const rawLine of evaluatedProps.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (key === 'sliders') {
      for (const s of val.split(/\s+/).filter(Boolean)) sliders.push(s);
    } else if (key.startsWith('screen.')) {
      const screenName = key.slice('screen.'.length);
      screens[screenName] = val.split(/\s+/).filter(Boolean);
    } else if (key.startsWith('profile.')) {
      const profName = key.slice('profile.'.length);
      profiles.push({
        name: profName,
        label: lang.profiles[profName] ?? profName,
        settings: val.split(/\s+/).filter(Boolean),
      });
    } else if (key === 'sunPathRotation') {
      const n = Number.parseFloat(val);
      if (Number.isFinite(n)) sky.sun_path_rotation = n;
    } else if (key === 'shadowDistance') {
      const n = Number.parseFloat(val);
      if (Number.isFinite(n)) shadow.distance = n;
    } else if (key === 'shadowMapResolution') {
      const n = Number.parseInt(val, 10);
      if (Number.isFinite(n)) shadow.resolution = n;
    } else if (key.startsWith('texture.')) {
      const texName = key.split('.').slice(2).join('.') || key.slice('texture.'.length);
      textures.push({
        name: sanitizeWgslOptionId(texName),
        file: val,
        filter: 'linear',
        wrap: 'repeat',
      });
    }
  }

  const allOptions = extractShaderOptions(input.shaderSources ?? [], { lang, sliders });
  const allMaterials = parseBlockProperties(input.blockProperties ?? '');
  const warnings = [];

  let emittedOptions = allOptions;
  if (allOptions.length > HSHADER_LIMITS.maxOptions) {
    warnings.push(`option count ${allOptions.length} exceeds Horizon limit ${HSHADER_LIMITS.maxOptions}; truncating to first ${HSHADER_LIMITS.maxOptions}`);
    emittedOptions = allOptions.slice(0, HSHADER_LIMITS.maxOptions);
  }
  let emittedMaterials = allMaterials;
  if (allMaterials.length > HSHADER_LIMITS.maxMaterials) {
    warnings.push(`material count ${allMaterials.length} exceeds Horizon limit ${HSHADER_LIMITS.maxMaterials}; truncating to first ${HSHADER_LIMITS.maxMaterials}`);
    emittedMaterials = allMaterials.slice(0, HSHADER_LIMITS.maxMaterials);
  }
  let emittedTextures = textures.sort((a, b) => comparePaths(a.name, b.name));
  if (emittedTextures.length > HSHADER_LIMITS.maxTextures) {
    warnings.push(`texture count ${emittedTextures.length} exceeds Horizon limit ${HSHADER_LIMITS.maxTextures}; truncating to first ${HSHADER_LIMITS.maxTextures}`);
    emittedTextures = emittedTextures.slice(0, HSHADER_LIMITS.maxTextures);
  }

  const pages = Object.keys(screens)
    .sort(comparePaths)
    .slice(0, HSHADER_LIMITS.maxPages)
    .map((screenName) => ({
      name: screenName,
      title: lang.screens[screenName] ?? screenName,
      items: screens[screenName].map((tok) => sanitizeWgslOptionId(tok)),
    }));

  const tagsSet = new Set();
  for (const mat of emittedMaterials) {
    for (const tag of mat.tags) tagsSet.add(tag.replace(/^#/, ''));
  }
  const tags = [...tagsSet].sort(comparePaths).slice(0, HSHADER_LIMITS.maxTags).map((tagName, idx) => ({
    name: sanitizeWgslOptionId(tagName),
    bit: idx,
    source: `#${tagName}`,
  }));

  const lines = [
    'schema = 1',
    `id = ${tomlStr(id)}`,
    `name = ${tomlStr(name)}`,
    `version = ${tomlStr(version)}`,
    'api = "0.2"',
    `license = ${tomlStr(license)}`,
  ];

  const stageFiles = input.stages ?? {};
  if (stageFiles.sky) lines.push('', '[sky]', `file = ${tomlStr(stageFiles.sky)}`, ...(sky.sun_path_rotation !== undefined ? [`sun_path_rotation = ${sky.sun_path_rotation}`] : []));
  else if (Object.keys(sky).length) lines.push('', '[sky]', ...(sky.sun_path_rotation !== undefined ? [`sun_path_rotation = ${sky.sun_path_rotation}`] : []));

  if (stageFiles.material) lines.push('', '[material]', `file = ${tomlStr(stageFiles.material)}`);
  if (stageFiles.vertex) lines.push('', '[vertex]', `file = ${tomlStr(stageFiles.vertex)}`);
  if (stageFiles.entity) lines.push('', '[entity]', `file = ${tomlStr(stageFiles.entity)}`);
  if (stageFiles.weather) lines.push('', '[weather]', `file = ${tomlStr(stageFiles.weather)}`);
  if (stageFiles.tonemap) lines.push('', '[tonemap]', `file = ${tomlStr(stageFiles.tonemap)}`);
  if (stageFiles.shadow || Object.keys(shadow).length) {
    lines.push('', '[shadow]');
    if (stageFiles.shadow) lines.push(`file = ${tomlStr(stageFiles.shadow)}`);
    if (shadow.resolution !== undefined) lines.push(`resolution = ${shadow.resolution}`);
    if (shadow.distance !== undefined) lines.push(`distance = ${shadow.distance}`);
  }
  for (const postFile of stageFiles.post ?? []) {
    lines.push('', '[[post]]', `file = ${tomlStr(postFile)}`);
  }

  for (const opt of emittedOptions) {
    lines.push('', '[[options]]', `name = ${tomlStr(opt.id)}`, `label = ${tomlStr(opt.label)}`, `type = ${tomlStr(opt.type)}`);
    if (opt.type === 'bool') lines.push(`default = ${opt.default ? 'true' : 'false'}`);
    else lines.push(`default = ${JSON.stringify(opt.default)}`);
    if (opt.description) lines.push(`description = ${tomlStr(opt.description)}`);
  }
  for (const page of pages) {
    lines.push('', '[[pages]]', `name = ${tomlStr(page.name)}`, `title = ${tomlStr(page.title)}`, `items = [${page.items.map(tomlStr).join(', ')}]`);
  }
  for (const mat of emittedMaterials) {
    lines.push('', '[[materials]]', `id = ${mat.id}`);
    if (mat.blocks.length) lines.push(`blocks = [${mat.blocks.map(tomlStr).join(', ')}]`);
  }
  for (const tag of tags) {
    lines.push('', '[[tags]]', `name = ${tomlStr(tag.name)}`, `bit = ${tag.bit}`);
  }
  for (const tex of emittedTextures) {
    lines.push('', '[[textures]]', `name = ${tomlStr(tex.name)}`, `file = ${tomlStr(tex.file)}`, `filter = ${tomlStr(tex.filter)}`, `wrap = ${tomlStr(tex.wrap)}`);
  }

  const sortedProfiles = profiles.sort((a, b) => comparePaths(a.name, b.name));

  return {
    schemaVersion: SHADER_PREPROCESS_SCHEMA_VERSION,
    manifestToml: `${lines.join('\n')}\n`,
    manifest: { id, name, version, api: '0.2', schema: 1, license },
    options: emittedOptions,
    pages,
    sky,
    shadow,
    materials: emittedMaterials,
    tags,
    textures: emittedTextures,
    profiles: sortedProfiles,
    warnings,
  };
}
