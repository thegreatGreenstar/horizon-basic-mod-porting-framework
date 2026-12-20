import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTRA_AST_SCHEMA_VERSION,
  compareWithTreeSitterOracle,
  parseGlslAst,
  parseKotlinAst,
  parseRustAst,
  parseTomlLite,
  parseYamlLite,
} from '../src/core.mjs';

test('parseKotlinAst extracts package, imports, annotations, types, functions, properties, and diagnostics deterministically', () => {
  const src = [
    'package com.example.mod',
    'import net.fabricmc.api.ModInitializer',
    'import kotlin.math.max as kMax',
    '@JvmStatic',
    'sealed class Packet',
    'data class Ping(val id: Int)',
    'suspend fun handle(packet: Packet) {',
    '  when (packet) {',
    '    is Ping -> Unit',
    '  }',
    '}',
    'var active = true',
  ].join('\n');

  const a1 = parseKotlinAst(src);
  const a2 = parseKotlinAst(src);
  assert.deepEqual(a1, a2);
  assert.equal(a1.schemaVersion, EXTRA_AST_SCHEMA_VERSION);
  assert.equal(a1.language, 'kotlin');
  assert.equal(a1.package, 'com.example.mod');
  assert.deepEqual(a1.imports, ['kotlin.math.max as kMax', 'net.fabricmc.api.ModInitializer']);
  assert.deepEqual(a1.annotations, ['JvmStatic']);
  assert.deepEqual(a1.types, [
    { kind: 'class', name: 'Packet', isData: false, isSealed: true },
    { kind: 'class', name: 'Ping', isData: true, isSealed: false },
  ]);
  assert.deepEqual(a1.functions, [{ name: 'handle', isSuspend: true, isOverride: false }]);
  assert.deepEqual(a1.properties, [{ mutability: 'var', name: 'active' }]);
  assert.deepEqual(a1.unsupportedSyntax, ['when-expression']);
});

test('parseRustAst extracts uses, attributes, mods, items, impls, functions, and diagnostics deterministically', () => {
  const src = [
    'use horizon_mod_api::Hooks;',
    'pub mod items;',
    '#[derive(Debug)]',
    'pub struct Widget {}',
    'enum Mode { Fast }',
    'trait Action {}',
    'impl Action for Widget {}',
    'pub async fn tick() {}',
    'macro_rules! gen { () => {} }',
  ].join('\n');

  const r1 = parseRustAst(src);
  const r2 = parseRustAst(src);
  assert.deepEqual(r1, r2);
  assert.equal(r1.schemaVersion, EXTRA_AST_SCHEMA_VERSION);
  assert.deepEqual(r1.uses, ['horizon_mod_api::Hooks']);
  assert.deepEqual(r1.attributes, ['derive(Debug)']);
  assert.deepEqual(r1.mods, ['items']);
  assert.deepEqual(r1.items.map((i) => `${i.kind}:${i.name}`), ['trait:Action', 'enum:Mode', 'struct:Widget']);
  assert.deepEqual(r1.impls, [{ trait: 'Action', target: 'Widget' }]);
  assert.deepEqual(r1.functions, [{ name: 'tick', isPublic: true, isAsync: true, isUnsafe: false }]);
  assert.deepEqual(r1.unsupportedSyntax, ['macro_rules']);
});

test('parseGlslAst extracts directives, uniforms, io, structs, functions, and diagnostics deterministically', () => {
  const src = [
    '#version 330 core',
    '#extension GL_ARB_explicit_attrib_location : enable',
    '#define MAX_LIGHTS 8',
    'layout(location = 0) in vec3 vPos;',
    'out vec4 fragColor;',
    'uniform mat4 modelView;',
    'struct Light {',
    '  vec3 color;',
    '};',
    'vec4 shade(vec3 n) {',
    '  return vec4(n, 1.0);',
    '}',
    'subroutine vec4 ShadeFunc();',
  ].join('\n');

  const g1 = parseGlslAst(src);
  const g2 = parseGlslAst(src);
  assert.deepEqual(g1, g2);
  assert.equal(g1.version, '330 core');
  assert.deepEqual(g1.extensions, ['GL_ARB_explicit_attrib_location:enable']);
  assert.deepEqual(g1.defines, ['MAX_LIGHTS']);
  assert.deepEqual(g1.inputs, [{ type: 'vec3', name: 'vPos' }]);
  assert.deepEqual(g1.outputs, [{ type: 'vec4', name: 'fragColor' }]);
  assert.deepEqual(g1.uniforms, [{ type: 'mat4', name: 'modelView' }]);
  assert.deepEqual(g1.structs, ['Light']);
  assert.deepEqual(g1.functions, [{ returnType: 'vec4', name: 'shade' }]);
  assert.deepEqual(g1.unsupportedSyntax, ['subroutine']);
});

test('pure-Node TOML and YAML-lite parsers remain deterministic with zero deps', () => {
  const toml = parseTomlLite('id = "demo"\n[properties]\nkind = "test"\n');
  assert.equal(toml.top.id, 'demo');
  assert.equal(toml.tables.properties.kind, 'test');

  const yaml = parseYamlLite('name: demo\nversion: 1.0.0\nmain: com.example.Demo\n');
  assert.equal(yaml.data.name, 'demo');
  assert.equal(yaml.data.main, 'com.example.Demo');
});

test('tree-sitter oracle check skips cleanly when CLI is absent', (t) => {
  const probe = compareWithTreeSitterOracle('kotlin');
  if (!probe.ran) {
    t.skip(`oracle not installed: ${probe.reason}`);
    return;
  }
  assert.equal(probe.ran, true);
});
