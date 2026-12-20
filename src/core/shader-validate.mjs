// Pure-Node deterministic static validators for WGSL and GLSL shaders,
// plus optional oracle probing for glslangValidator, naga, spirv-cross, and horizon-shader.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { spawnSync } from 'node:child_process';

export const SHADER_STATIC_SCHEMA_VERSION = 1;

const STATIC_LIMITATIONS = Object.freeze([
  'Static checks do not perform full GPU type-checking, SPIR-V optimization, or driver validation.',
  'Run optional naga, glslangValidator, spirv-cross, or horizon-shader oracles for full compilation checks.',
]);

function stripShaderComments(source) {
  const text = String(source ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function checkBalancedDelimiters(text, errors) {
  const stack = [];
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const opens = new Set(['(', '[', '{']);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (opens.has(ch)) {
      stack.push(ch);
    } else if (pairs[ch]) {
      if (stack.length === 0 || stack.pop() !== pairs[ch]) {
        errors.push(`Unbalanced delimiter '${ch}'`);
        return;
      }
    }
  }
  if (stack.length > 0) {
    errors.push(`Unclosed delimiter '${stack[stack.length - 1]}'`);
  }
}

export function validateWgslStatic(source) {
  const cleaned = stripShaderComments(source);
  const errors = [];
  const warnings = [];
  const entryPoints = [];
  const bindings = [];
  const uniforms = [];

  checkBalancedDelimiters(cleaned, errors);

  const seenBindings = new Set();
  for (const m of cleaned.matchAll(/@group\s*\(\s*(\d+)\s*\)\s*@binding\s*\(\s*(\d+)\s*\)\s*var(?:<([^>]+)>)?\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^;]+);/g)) {
    const group = Number(m[1]);
    const binding = Number(m[2]);
    const addrSpace = (m[3] ?? 'handle').trim();
    const name = m[4];
    const type = m[5].trim();
    const key = `${group}:${binding}`;
    if (seenBindings.has(key)) {
      errors.push(`Duplicate @group(${group}) @binding(${binding}) declaration`);
    }
    seenBindings.add(key);
    bindings.push({ group, binding, addressSpace: addrSpace, name, type });
    if (addrSpace === 'uniform' || addrSpace.startsWith('uniform')) {
      uniforms.push({ group, binding, name, type });
    }
  }

  for (const m of cleaned.matchAll(/((?:@[A-Za-z_][A-Za-z0-9_]*(?:\([^)]*\))?\s*)+)fn\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const attrs = m[1];
    const name = m[2];
    let stage = null;
    if (/@vertex\b/.test(attrs)) stage = 'vertex';
    else if (/@fragment\b/.test(attrs)) stage = 'fragment';
    else if (/@compute\b/.test(attrs)) stage = 'compute';
    if (!stage) continue;
    entryPoints.push({ stage, name });
    if (stage === 'compute' && !/@workgroup_size\s*\(/.test(attrs)) {
      errors.push(`Compute entry point '${name}' is missing @workgroup_size(...)`);
    }
  }

  if (entryPoints.length === 0) {
    warnings.push('No @vertex, @fragment, or @compute entry point found');
  }

  bindings.sort((a, b) => a.group - b.group || a.binding - b.binding || a.name.localeCompare(b.name));
  uniforms.sort((a, b) => a.group - b.group || a.binding - b.binding || a.name.localeCompare(b.name));
  entryPoints.sort((a, b) => a.stage.localeCompare(b.stage) || a.name.localeCompare(b.name));

  return {
    schemaVersion: SHADER_STATIC_SCHEMA_VERSION,
    language: 'wgsl',
    verification: 'static-only',
    ok: errors.length === 0,
    entryPoints,
    bindings,
    uniforms,
    errors: [...new Set(errors)].sort(),
    warnings: [...new Set(warnings)].sort(),
    limitations: [...STATIC_LIMITATIONS],
  };
}

export function validateGlslStatic(source) {
  const cleaned = stripShaderComments(source);
  const errors = [];
  const warnings = [];
  let version = null;
  const inputLocations = new Set();
  const outputLocations = new Set();
  const uniforms = [];

  checkBalancedDelimiters(cleaned, errors);

  const verMatch = cleaned.match(/^\s*#version\s+([^\r\n]+)/m);
  if (verMatch) {
    version = verMatch[1].trim();
  } else {
    warnings.push('Missing #version directive');
  }

  for (const m of cleaned.matchAll(/layout\s*\([^)]*location\s*=\s*(\d+)[^)]*\)\s*(in|out)\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const loc = Number(m[1]);
    const dir = m[2];
    const set = dir === 'in' ? inputLocations : outputLocations;
    if (set.has(loc)) {
      errors.push(`Duplicate ${dir} layout(location = ${loc})`);
    }
    set.add(loc);
  }

  for (const m of cleaned.matchAll(/^\s*(?:layout\s*\([^)]*\)\s*)?uniform\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
    uniforms.push({ type: m[1], name: m[2] });
  }

  const hasMain = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/.test(cleaned);
  if (!hasMain) {
    errors.push('Missing void main() entry point');
  }

  uniforms.sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));

  return {
    schemaVersion: SHADER_STATIC_SCHEMA_VERSION,
    language: 'glsl',
    verification: 'static-only',
    ok: errors.length === 0,
    version,
    hasMain,
    uniforms,
    errors: [...new Set(errors)].sort(),
    warnings: [...new Set(warnings)].sort(),
    limitations: [...STATIC_LIMITATIONS],
  };
}

export function probeShaderOracles() {
  const candidates = [
    ['glslangValidator', ['--version']],
    ['naga', ['--version']],
    ['spirv-cross', ['--version']],
    ['horizon-shader', ['--version']],
  ];
  const out = {};
  for (const [bin, args] of candidates) {
    const res = spawnSync(bin, args, { encoding: 'utf8' });
    out[bin] = !res.error && res.status === 0
      ? { available: true, version: (res.stdout || res.stderr).trim().split(/\r?\n/)[0] || '' }
      : { available: false, version: null };
  }
  return {
    schemaVersion: SHADER_STATIC_SCHEMA_VERSION,
    oracles: out,
  };
}
