import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  CLASSFILE_DISASM_SCHEMA_VERSION,
  parseClassDisassembly,
  renderJavaStubFromClass,
} from '../src/core.mjs';

function u1(v) { return Buffer.from([v & 0xff]); }
function u2(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v, 0); return b; }
function u4(v) { const b = Buffer.alloc(4); b.writeUInt32BE(v, 0); return b; }

function cpUtf8(str) {
  const bytes = Buffer.from(str, 'utf8');
  return Buffer.concat([u1(1), u2(bytes.length), bytes]);
}
function cpClass(nameIdx) { return Buffer.concat([u1(7), u2(nameIdx)]); }
function cpString(utf8Idx) { return Buffer.concat([u1(8), u2(utf8Idx)]); }
function cpNat(nameIdx, descIdx) { return Buffer.concat([u1(12), u2(nameIdx), u2(descIdx)]); }
function cpRef(tag, classIdx, natIdx) { return Buffer.concat([u1(tag), u2(classIdx), u2(natIdx)]); }

function buildSyntheticClass() {
  // Constant pool entries (1-indexed)
  const pool = [
    cpUtf8('com/example/Widget'),        // 1
    cpClass(1),                          // 2: this_class
    cpUtf8('java/lang/Object'),          // 3
    cpClass(3),                          // 4: super_class
    cpUtf8('java/io/Serializable'),      // 5
    cpClass(5),                          // 6: interface
    cpUtf8('COUNT'),                     // 7: field name
    cpUtf8('I'),                         // 8: field desc
    cpUtf8('init'),                      // 9: method name
    cpUtf8('(Ljava/lang/String;)V'),     // 10: method desc
    cpUtf8('Code'),                      // 11
    cpUtf8('SourceFile'),                // 12
    cpUtf8('Widget.java'),               // 13
    cpUtf8('hello'),                     // 14: string literal
    cpString(14),                        // 15
    cpRef(9, 2, 17),                     // 16: Fieldref Widget.COUNT:I
    cpNat(7, 8),                         // 17: NameAndType COUNT:I
    cpUtf8('helper'),                    // 18
    cpUtf8('()V'),                       // 19
    cpNat(18, 19),                       // 20
    cpRef(10, 2, 20),                    // 21: Methodref Widget.helper:()V
    cpUtf8('RuntimeVisibleAnnotations'), // 22
    cpUtf8('Ljava/lang/Deprecated;'),    // 23
  ];

  const header = Buffer.concat([
    u4(0xcafebabe),
    u2(0),
    u2(65),
    u2(pool.length + 1),
    ...pool,
  ]);

  const classMeta = Buffer.concat([
    u2(0x0021), // public + super
    u2(2),      // this_class
    u2(4),      // super_class
    u2(1),      // 1 interface
    u2(6),      // java/io/Serializable
  ]);

  const fields = Buffer.concat([
    u2(1),
    u2(0x0019), // public static final
    u2(7),      // COUNT
    u2(8),      // I
    u2(0),      // 0 attrs
  ]);

  // Bytecode: ldc #15 ("hello"), getstatic #16 (Widget.COUNT), invokestatic #21 (Widget.helper), return
  const codeBytes = Buffer.from([
    0x12, 15,
    0xb2, 0x00, 16,
    0xb8, 0x00, 21,
    0xba, 0x00, 0x00, 0x00, 0x00, // invokedynamic (flagged unsupported)
    0xb1,
  ]);
  const codeAttrBody = Buffer.concat([
    u2(2), u2(2),
    u4(codeBytes.length), codeBytes,
    u2(0), // exception_table_length
    u2(0), // attributes_count
  ]);
  const codeAttr = Buffer.concat([u2(11), u4(codeAttrBody.length), codeAttrBody]);

  const methods = Buffer.concat([
    u2(1),
    u2(0x0009), // public static
    u2(9),      // init
    u2(10),     // (Ljava/lang/String;)V
    u2(1),
    codeAttr,
  ]);

  const annBody = Buffer.concat([u2(1), u2(23), u2(0)]);
  const classAttrs = Buffer.concat([
    u2(2),
    u2(12), u4(2), u2(13), // SourceFile = Widget.java
    u2(22), u4(annBody.length), annBody, // RuntimeVisibleAnnotations: @Deprecated
  ]);

  return Buffer.concat([header, classMeta, fields, methods, classAttrs]);
}

function hasCommand(cmd) {
  const res = spawnSync(cmd, ['-version'], { encoding: 'utf8' });
  return !res.error && res.status === 0;
}

test('parseClassDisassembly recovers flags, members, annotations, bytecode refs, and unsupported opcodes', () => {
  const buf = buildSyntheticClass();
  const disasm = parseClassDisassembly(buf);
  assert.equal(disasm.schemaVersion, CLASSFILE_DISASM_SCHEMA_VERSION);
  assert.equal(disasm.majorVersion, 65);
  assert.equal(disasm.thisClass, 'com/example/Widget');
  assert.equal(disasm.superClass, 'java/lang/Object');
  assert.deepEqual(disasm.interfaces, ['java/io/Serializable']);
  assert.equal(disasm.sourceFile, 'Widget.java');
  assert.ok(disasm.modifiers.includes('public'));
  assert.deepEqual(disasm.annotations.map((a) => a.type), ['Ljava/lang/Deprecated;']);

  assert.equal(disasm.fields.length, 1);
  assert.equal(disasm.fields[0].name, 'COUNT');
  assert.equal(disasm.fields[0].descriptor, 'I');
  assert.deepEqual(disasm.fields[0].modifiers, ['public', 'static', 'final']);

  assert.equal(disasm.methods.length, 1);
  const m = disasm.methods[0];
  assert.equal(m.name, 'init');
  assert.equal(m.descriptor, '(Ljava/lang/String;)V');
  assert.ok(m.code);
  assert.deepEqual(m.code.stringLiterals, ['hello']);
  assert.deepEqual(m.code.fieldRefs, ['com/example/Widget.COUNT:I']);
  assert.deepEqual(m.code.methodRefs, ['com/example/Widget.helper()V']);
  assert.deepEqual(disasm.unsupportedConstructs, ['invokedynamic']);

  const stub1 = renderJavaStubFromClass(disasm);
  const stub2 = renderJavaStubFromClass(disasm);
  assert.equal(stub1, stub2);
  assert.match(stub1, /partial structural stub/i);
  assert.match(stub1, /package com\.example;/);
  assert.match(stub1, /@java\.lang\.Deprecated/);
  assert.match(stub1, /public class Widget implements java\.io\.Serializable/);
  assert.match(stub1, /public static final int COUNT;/);
  assert.match(stub1, /\/\/ calls: com\/example\/Widget\.helper\(\)V/);
  assert.match(stub1, /\/\/ fields: com\/example\/Widget\.COUNT:I/);
  assert.match(stub1, /\/\/ strings: "hello"/);
  assert.match(stub1, /invokedynamic/);
});

test('parseClassDisassembly rejects invalid classfile magic and truncated input', () => {
  assert.throws(() => parseClassDisassembly(Buffer.from('not-a-classfile')), /magic/i);
  assert.throws(() => parseClassDisassembly(Buffer.from([0xca, 0xfe, 0xba])), /truncated/i);
});

test('javap oracle agrees with pure-Node parseClassDisassembly on javac-compiled synthetic fixture', (t) => {
  if (!hasCommand('javac') || !hasCommand('javap')) {
    t.skip('oracle not installed: javac/javap absent on host');
    return;
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hpk-oracle-classfile-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const pkgDir = path.join(tmp, 'com', 'example');
  fs.mkdirSync(pkgDir, { recursive: true });
  const javaPath = path.join(pkgDir, 'OracleSample.java');
  fs.writeFileSync(javaPath, [
    'package com.example;',
    'import java.io.Serializable;',
    'public class OracleSample implements Serializable {',
    '  public static final int VERSION = 7;',
    '  public String greet(String name) {',
    '    return "hi:" + name;',
    '  }',
    '  public int add(int a, int b) {',
    '    return a + b + VERSION;',
    '  }',
    '}',
    '',
  ].join('\n'), 'utf8');

  const compile = spawnSync('javac', [javaPath], { encoding: 'utf8' });
  assert.equal(compile.status, 0, compile.stderr);

  const classPath = path.join(pkgDir, 'OracleSample.class');
  const javap = spawnSync('javap', ['-p', '-s', '-c', classPath], { encoding: 'utf8' });
  assert.equal(javap.status, 0, javap.stderr);

  const disasm = parseClassDisassembly(classPath);
  assert.equal(disasm.thisClass, 'com/example/OracleSample');
  assert.equal(disasm.superClass, 'java/lang/Object');
  assert.deepEqual(disasm.interfaces, ['java/io/Serializable']);

  // Compare declared field/method names and descriptors against javap -p -s output.
  for (const field of disasm.fields) {
    assert.ok(javap.stdout.includes(field.name), `javap missing field ${field.name}`);
    assert.ok(javap.stdout.includes(`descriptor: ${field.descriptor}`), `javap missing descriptor ${field.descriptor}`);
  }
  for (const method of disasm.methods) {
    const label = method.name === '<init>' ? 'com.example.OracleSample()' : method.name;
    assert.ok(javap.stdout.includes(label), `javap missing method ${label}`);
    assert.ok(javap.stdout.includes(`descriptor: ${method.descriptor}`), `javap missing descriptor ${method.descriptor}`);
  }
});
