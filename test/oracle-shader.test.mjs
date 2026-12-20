import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  SHADER_STATIC_SCHEMA_VERSION,
  probeShaderOracles,
  validateGlslStatic,
  validateWgslStatic,
} from '../src/core.mjs';

test('validateWgslStatic validates entry points, bindings, duplicates, and compute workgroup_size', () => {
  const valid = [
    '@group(0) @binding(0) var<uniform> view: mat4x4<f32>;',
    '@group(0) @binding(1) var samp: sampler;',
    '@vertex fn vs_main(@builtin(vertex_index) idx: u32) -> @builtin(position) vec4<f32> {',
    '  return vec4<f32>(0.0, 0.0, 0.0, 1.0);',
    '}',
  ].join('\n');

  const r1 = validateWgslStatic(valid);
  const r2 = validateWgslStatic(valid);
  assert.deepEqual(r1, r2);
  assert.equal(r1.schemaVersion, SHADER_STATIC_SCHEMA_VERSION);
  assert.equal(r1.verification, 'static-only');
  assert.equal(r1.ok, true);
  assert.deepEqual(r1.entryPoints, [{ stage: 'vertex', name: 'vs_main' }]);
  assert.equal(r1.bindings.length, 2);
  assert.equal(r1.uniforms.length, 1);
  assert.ok(r1.limitations.length > 0);

  const invalid = [
    '@group(0) @binding(0) var<uniform> a: vec4<f32>;',
    '@group(0) @binding(0) var<uniform> b: vec4<f32>;',
    '@compute fn cs_main() { }',
  ].join('\n');
  const bad = validateWgslStatic(invalid);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('Duplicate @group(0) @binding(0)')));
  assert.ok(bad.errors.some((e) => e.includes('missing @workgroup_size')));
});

test('validateGlslStatic checks version, main(), location collisions, and balanced delimiters', () => {
  const valid = [
    '#version 450',
    'layout(location = 0) in vec3 inPos;',
    'layout(location = 0) out vec4 outColor;',
    'void main() {',
    '  outColor = vec4(inPos, 1.0);',
    '}',
  ].join('\n');
  const ok = validateGlslStatic(valid);
  assert.equal(ok.ok, true);
  assert.equal(ok.version, '450');
  assert.equal(ok.hasMain, true);

  const bad = validateGlslStatic('layout(location = 0) in vec3 a;\nlayout(location = 0) in vec3 b;\nvoid foo() {');
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('Duplicate in layout(location = 0)')));
  assert.ok(bad.errors.some((e) => e.includes('Missing void main()')));
  assert.ok(bad.errors.some((e) => e.includes('Unclosed delimiter')));
  assert.ok(bad.warnings.some((w) => w.includes('#version')));
});

test('glslangValidator oracle agrees with validateGlslStatic on synthetic valid and invalid GLSL', (t) => {
  const probe = probeShaderOracles();
  if (!probe.oracles.glslangValidator?.available) {
    t.skip('oracle not installed: glslangValidator absent on host');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-shader-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const validPath = path.join(tmp, 'valid.frag');
  const validSrc = '#version 450\nlayout(location = 0) out vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }\n';
  fs.writeFileSync(validPath, validSrc, 'utf8');

  const invalidPath = path.join(tmp, 'invalid.frag');
  const invalidSrc = '#version 450\nvoid main() {\n';
  fs.writeFileSync(invalidPath, invalidSrc, 'utf8');

  const pureValid = validateGlslStatic(validSrc);
  const oracleValid = spawnSync('glslangValidator', [validPath], { encoding: 'utf8' });
  assert.equal(pureValid.ok, true);
  assert.equal(oracleValid.status, 0, oracleValid.stdout + oracleValid.stderr);

  const pureInvalid = validateGlslStatic(invalidSrc);
  const oracleInvalid = spawnSync('glslangValidator', [invalidPath], { encoding: 'utf8' });
  assert.equal(pureInvalid.ok, false);
  assert.notEqual(oracleInvalid.status, 0);
});
