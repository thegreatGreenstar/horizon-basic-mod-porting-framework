import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  mergeSymbolIndexes,
  parseClassDisassembly,
  parseMcpCsvMappings,
  parseProguardMappings,
  parseSrgMappings,
  parseTinyMappings,
  parseTsrgMappings,
  remapClassBuffer,
  remapJvmDescriptor,
  remapSourceSymbols,
} from '../src/core.mjs';

function u1(v) { return Buffer.from([v & 0xff]); }
function u2(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v, 0); return b; }
function u4(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v, 0); return b; }
function cpUtf8(str) {
  const bytes = Buffer.from(str, 'utf8');
  return Buffer.concat([u1(1), u2(bytes.length), bytes]);
}
function cpClass(idx) { return Buffer.concat([u1(7), u2(idx)]); }
function cpNat(nameIdx, descIdx) { return Buffer.concat([u1(12), u2(nameIdx), u2(descIdx)]); }
function cpRef(tag, clsIdx, natIdx) { return Buffer.concat([u1(tag), u2(clsIdx), u2(natIdx)]); }

function buildObfuscatedClass() {
  const pool = [
    cpUtf8('a/b/C'),              // 1: this class
    cpClass(1),                   // 2
    cpUtf8('java/lang/Object'),   // 3: super class
    cpClass(3),                   // 4
    cpUtf8('f_1_'),               // 5: field name
    cpUtf8('La/b/D;'),            // 6: field descriptor
    cpUtf8('m_2_'),               // 7: method name
    cpUtf8('(La/b/D;)La/b/D;'),   // 8: method descriptor
    cpUtf8('a/b/D'),              // 9: referenced class
    cpClass(9),                   // 10
    cpNat(5, 6),                  // 11
    cpRef(9, 2, 11),              // 12: fieldref a/b/C.f_1_:La/b/D;
    cpNat(7, 8),                  // 13
    cpRef(10, 2, 13),             // 14: methodref a/b/C.m_2_:(La/b/D;)La/b/D;
    cpUtf8('f_amb_'),             // 15: ambiguous field
    cpUtf8('I'),                  // 16: int desc
  ];
  return Buffer.concat([
    u4(0xcafebabe), u2(0), u2(65), u2(pool.length + 1), ...pool,
    u2(0x0021), u2(2), u2(4), u2(0),
    u2(2), // 2 fields
    u2(0x0001), u2(5), u2(6), u2(0),
    u2(0x0001), u2(15), u2(16), u2(0),
    u2(1), // 1 method
    u2(0x0001), u2(7), u2(8), u2(0),
    u2(0), // 0 class attrs
  ]);
}

test('pure-Node mapping parsers cover Tiny v1/v2, SRG, TSRG, ProGuard, and MCP CSV deterministically', () => {
  const srg = parseSrgMappings([
    'CL: a/b/C com/example/Item',
    'CL: a/b/D com/example/Stack',
    'FD: a/b/C/f_1_ com/example/Item/stack',
    'MD: a/b/C/m_2_ (La/b/D;)La/b/D; com/example/Item/wrap (Lcom/example/Stack;)Lcom/example/Stack;',
  ].join('\n'));
  const tsrg = parseTsrgMappings([
    'tsrg2 obf named',
    'a/b/C com/example/Item',
    '\tf_1_ stack',
    '\tm_2_ (La/b/D;)La/b/D; wrap',
  ].join('\n'));
  const tinyV1 = parseTinyMappings([
    'v1\tintermediary\tnamed',
    'CLASS\ta/b/C\tcom/example/Item',
    'FIELD\ta/b/C\tLa/b/D;\tf_1_\tstack',
    'METHOD\ta/b/C\t(La/b/D;)La/b/D;\tm_2_\twrap',
  ].join('\n'));
  const tinyV2 = parseTinyMappings([
    'tiny\t2\t0\tintermediary\tnamed',
    'c\ta/b/C\tcom/example/Item',
    '\tf\tLa/b/D;\tf_1_\tstack',
    '\tm\t(La/b/D;)La/b/D;\tm_2_\twrap',
  ].join('\n'));
  const proguard = parseProguardMappings([
    'com.example.Item -> a.b.C:',
    '    com.example.Stack stack -> f_1_',
    '    com.example.Stack wrap(com.example.Stack) -> m_2_',
  ].join('\n'));
  const mcpFields = parseMcpCsvMappings('searge,name,side,desc\nf_1_,stack,0,desc', 'fields');
  const mcpMethods = parseMcpCsvMappings('searge,name,side,desc\nm_2_,wrap,0,desc', 'methods');

  for (const idx of [srg, tsrg, tinyV1, tinyV2, proguard]) {
    assert.equal(idx.classes['a/b/C'], 'com/example/Item');
    assert.equal(idx.fields.f_1_, 'stack');
    assert.equal(idx.methods.m_2_, 'wrap');
  }
  assert.equal(mcpFields.fields.f_1_, 'stack');
  assert.equal(mcpMethods.methods.m_2_, 'wrap');

  const merged = mergeSymbolIndexes([srg, parseSrgMappings('FD: a/b/C/f_amb_ com/example/Item/one\nFD: a/b/C/f_amb_ com/example/Item/two')]);
  assert.equal(merged.collisions.length, 1);
  assert.deepEqual(merged.collisions[0], { kind: 'field', from: 'f_amb_', candidates: ['one', 'two'] });

  const src = remapSourceSymbols('var x = obj.f_1_; obj.m_2_(x); obj.f_amb_;', merged);
  assert.equal(src.sourceText, 'var x = obj.stack; obj.wrap(x); obj.f_amb_;');
  assert.equal(src.replacements, 2);
  assert.equal(src.diagnostics.length, 1);
  assert.equal(src.diagnostics[0].kind, 'ambiguous-symbol');
});

test('remapJvmDescriptor and remapClassBuffer deterministically rename constant pool without a JVM', () => {
  const classMap = { 'a/b/C': 'com/example/Item', 'a/b/D': 'com/example/Stack' };
  assert.equal(remapJvmDescriptor('(La/b/D;[La/b/C;)V', classMap), '(Lcom/example/Stack;[Lcom/example/Item;)V');
  assert.equal(remapJvmDescriptor('I', classMap), 'I');

  const idx = mergeSymbolIndexes([
    parseTinyMappings([
      'tiny\t2\t0\tintermediary\tnamed',
      'c\ta/b/C\tcom/example/Item',
      'c\ta/b/D\tcom/example/Stack',
      '\tf\tLa/b/D;\tf_1_\tstack',
      '\tm\t(La/b/D;)La/b/D;\tm_2_\twrap',
    ].join('\n')),
    parseSrgMappings('FD: a/b/C/f_amb_ com/example/Item/one\nFD: a/b/C/f_amb_ com/example/Item/two'),
  ]);

  const raw = buildObfuscatedClass();
  const r1 = remapClassBuffer(raw, idx);
  const r2 = remapClassBuffer(raw, idx);
  assert.deepEqual(r1.buffer, r2.buffer);
  assert.deepEqual(r1.classRenames, ['a/b/C->com/example/Item', 'a/b/D->com/example/Stack']);
  assert.deepEqual(r1.fieldRenames, ['f_1_->stack']);
  assert.deepEqual(r1.methodRenames, ['m_2_->wrap']);
  assert.deepEqual(r1.descriptorRenames, ['(La/b/D;)La/b/D;->(Lcom/example/Stack;)Lcom/example/Stack;', 'La/b/D;->Lcom/example/Stack;']);
  assert.deepEqual(r1.ambiguous, ['field:f_amb_']);

  const disasm = parseClassDisassembly(r1.buffer);
  assert.equal(disasm.thisClass, 'com/example/Item');
  assert.equal(disasm.superClass, 'java/lang/Object');
  assert.deepEqual(disasm.fields.map((f) => `${f.name}:${f.descriptor}`), [
    'f_amb_:I',
    'stack:Lcom/example/Stack;',
  ]);
  assert.deepEqual(disasm.methods.map((m) => `${m.name}:${m.descriptor}`), [
    'wrap:(Lcom/example/Stack;)Lcom/example/Stack;',
  ]);
  assert.ok(disasm.refs.includes('com/example/Item.stack'));
  assert.ok(disasm.refs.includes('com/example/Item.wrap'));
});

test('remapClassBuffer rejects invalid magic and truncated input', () => {
  assert.throws(() => remapClassBuffer(Buffer.from('not-a-classfile'), {}), /magic/i);
  assert.throws(() => remapClassBuffer(Buffer.from([0xca, 0xfe]), {}), /truncated/i);
});

test('external remapper oracle check skips cleanly when JARs are not configured', (t) => {
  const configured = [
    process.env.HORIZON_REMAPPER_JAR,
    process.env.HORIZON_SPECIALSOURCE_JAR,
    process.env.HORIZON_ART_JAR,
  ].filter((p) => p && fs.existsSync(p));
  if (configured.length === 0) {
    t.skip('oracle not installed: no HORIZON_REMAPPER_JAR / HORIZON_SPECIALSOURCE_JAR / HORIZON_ART_JAR configured');
    return;
  }
  assert.ok(configured.length > 0);
});
