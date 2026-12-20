// Bounded, deterministic JVM .class constant-pool parser.
// Reads only the classfile header and constant pool (JVMS §4.1, §4.4) without
// decoding method bytecode, keeping closed-source JARs inside clean-room rules.
// Internal module of src/core.mjs.

import fs from 'node:fs';

export const CLASS_FILE_MAGIC = 0xcafebabe;
export const CLASS_FILE_MAX_BYTES = 8 * 1024 * 1024;
export const CLASS_FILE_MAX_POOL_COUNT = 65535;

function readClassHeaderAndPool(input, { maxBytes = CLASS_FILE_MAX_BYTES } = {}) {
  let buf;
  if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (input instanceof Uint8Array) {
    buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  } else {
    const stat = fs.statSync(input);
    if (stat.size > maxBytes) {
      throw new Error(`classfile exceeds maximum size of ${maxBytes} bytes`);
    }
    buf = fs.readFileSync(input);
  }

  if (buf.length > maxBytes) {
    throw new Error(`classfile exceeds maximum size of ${maxBytes} bytes`);
  }
  if (buf.length < 10) {
    throw new Error('truncated classfile header');
  }
  if (buf.readUInt32BE(0) !== CLASS_FILE_MAGIC) {
    throw new Error('invalid classfile magic header');
  }

  const minorVersion = buf.readUInt16BE(4);
  const majorVersion = buf.readUInt16BE(6);
  const constantPoolCount = buf.readUInt16BE(8);
  if (constantPoolCount > CLASS_FILE_MAX_POOL_COUNT) {
    throw new Error(`constant pool count ${constantPoolCount} exceeds limit`);
  }

  const pool = new Array(constantPoolCount).fill(null);
  let offset = 10;

  const ensure = (needed) => {
    if (offset + needed > buf.length) {
      throw new Error('truncated classfile constant pool');
    }
  };

  for (let i = 1; i < constantPoolCount; i += 1) {
    ensure(1);
    const tag = buf.readUInt8(offset);
    offset += 1;

    switch (tag) {
      case 1: { // CONSTANT_Utf8
        ensure(2);
        const len = buf.readUInt16BE(offset);
        offset += 2;
        ensure(len);
        pool[i] = { tag, value: buf.subarray(offset, offset + len).toString('utf8') };
        offset += len;
        break;
      }
      case 3: // CONSTANT_Integer
      case 4: // CONSTANT_Float
        ensure(4);
        offset += 4;
        break;
      case 5: // CONSTANT_Long (two slots)
      case 6: // CONSTANT_Double (two slots)
        ensure(8);
        offset += 8;
        i += 1;
        break;
      case 7: // CONSTANT_Class
      case 8: // CONSTANT_String
      case 16: // CONSTANT_MethodType
      case 19: // CONSTANT_Module
      case 20: { // CONSTANT_Package
        ensure(2);
        pool[i] = { tag, index: buf.readUInt16BE(offset) };
        offset += 2;
        break;
      }
      case 9: // CONSTANT_Fieldref
      case 10: // CONSTANT_Methodref
      case 11: { // CONSTANT_InterfaceMethodref
        ensure(4);
        pool[i] = {
          tag,
          classIndex: buf.readUInt16BE(offset),
          nameAndTypeIndex: buf.readUInt16BE(offset + 2),
        };
        offset += 4;
        break;
      }
      case 12: { // CONSTANT_NameAndType
        ensure(4);
        pool[i] = {
          tag,
          nameIndex: buf.readUInt16BE(offset),
          descriptorIndex: buf.readUInt16BE(offset + 2),
        };
        offset += 4;
        break;
      }
      case 15: // CONSTANT_MethodHandle
        ensure(3);
        offset += 3;
        break;
      case 17: // CONSTANT_Dynamic
      case 18: // CONSTANT_InvokeDynamic
        ensure(4);
        offset += 4;
        break;
      default:
        throw new Error(`invalid constant pool tag ${tag}`);
    }
  }

  const poolEntryAt = (index) => (index > 0 && index < pool.length ? pool[index] : null);
  const utf8At = (index) => {
    const entry = poolEntryAt(index);
    return entry && entry.tag === 1 ? entry.value : null;
  };
  const classNameAt = (index) => {
    const entry = poolEntryAt(index);
    return entry && entry.tag === 7 ? utf8At(entry.index) : null;
  };
  const memberRefAt = (index) => {
    const entry = poolEntryAt(index);
    if (!entry || (entry.tag !== 9 && entry.tag !== 10 && entry.tag !== 11)) return null;
    const owner = classNameAt(entry.classIndex);
    const nt = poolEntryAt(entry.nameAndTypeIndex);
    const name = nt && nt.tag === 12 ? utf8At(nt.nameIndex) : null;
    const descriptor = nt && nt.tag === 12 ? utf8At(nt.descriptorIndex) : null;
    if (!owner || !name) return null;
    return {
      kind: entry.tag === 9 ? 'field' : (entry.tag === 11 ? 'interface-method' : 'method'),
      owner,
      name,
      descriptor,
    };
  };
  const constantSummaryAt = (index) => {
    const entry = poolEntryAt(index);
    if (!entry) return null;
    if (entry.tag === 8) return { kind: 'string', value: utf8At(entry.index) };
    if (entry.tag === 7) return { kind: 'class', value: utf8At(entry.index) };
    if (entry.tag === 1) return { kind: 'utf8', value: entry.value };
    if (entry.tag === 16) return { kind: 'method-type', value: utf8At(entry.index) };
    return { kind: `tag-${entry.tag}`, value: null };
  };

  const classes = new Set();
  const utf8 = new Set();
  const refs = new Set();

  for (let i = 1; i < pool.length; i += 1) {
    const entry = pool[i];
    if (!entry) continue;
    if (entry.tag === 1) {
      utf8.add(entry.value);
    } else if (entry.tag === 7) {
      const name = utf8At(entry.index);
      if (name) classes.add(name);
    } else if (entry.tag === 9 || entry.tag === 10 || entry.tag === 11) {
      const ref = memberRefAt(i);
      if (ref) refs.add(`${ref.owner}.${ref.name}`);
    }
  }

  return {
    buf,
    offset,
    majorVersion,
    minorVersion,
    constantPoolCount,
    poolEntryAt,
    utf8At,
    classNameAt,
    memberRefAt,
    constantSummaryAt,
    classes: [...classes].sort(),
    utf8: [...utf8].sort(),
    refs: [...refs].sort(),
  };
}

export function parseClassConstantPool(input, options = {}) {
  const { majorVersion, minorVersion, constantPoolCount, classes, utf8, refs } = readClassHeaderAndPool(input, options);
  return {
    majorVersion,
    minorVersion,
    constantPoolCount,
    classes,
    utf8,
    refs,
  };
}

function readElementValue(buf, state, utf8At) {
  if (state.offset + 1 > buf.length) return { ok: false, value: undefined };
  const tag = String.fromCharCode(buf.readUInt8(state.offset));
  state.offset += 1;
  switch (tag) {
    case 'B':
    case 'C':
    case 'D':
    case 'F':
    case 'I':
    case 'J':
    case 'S':
    case 'Z':
    case 's': {
      if (state.offset + 2 > buf.length) return { ok: false, value: undefined };
      const idx = buf.readUInt16BE(state.offset);
      state.offset += 2;
      return { ok: true, value: tag === 's' ? utf8At(idx) : undefined };
    }
    case 'e': {
      if (state.offset + 4 > buf.length) return { ok: false, value: undefined };
      state.offset += 4;
      return { ok: true, value: undefined };
    }
    case 'c': {
      if (state.offset + 2 > buf.length) return { ok: false, value: undefined };
      state.offset += 2;
      return { ok: true, value: undefined };
    }
    case '@': {
      const nested = readAnnotation(buf, state, utf8At);
      return { ok: nested !== null, value: undefined };
    }
    case '[': {
      if (state.offset + 2 > buf.length) return { ok: false, value: undefined };
      const count = buf.readUInt16BE(state.offset);
      state.offset += 2;
      const items = [];
      for (let i = 0; i < count; i += 1) {
        const elem = readElementValue(buf, state, utf8At);
        if (!elem.ok) return { ok: false, value: undefined };
        if (elem.value !== undefined) items.push(elem.value);
      }
      return { ok: true, value: items.length ? items : undefined };
    }
    default:
      return { ok: false, value: undefined };
  }
}

function readAnnotation(buf, state, utf8At) {
  if (state.offset + 4 > buf.length) return null;
  const typeIndex = buf.readUInt16BE(state.offset);
  const numPairs = buf.readUInt16BE(state.offset + 2);
  state.offset += 4;
  const type = utf8At(typeIndex);
  const elements = {};
  for (let i = 0; i < numPairs; i += 1) {
    if (state.offset + 2 > buf.length) return null;
    const nameIndex = buf.readUInt16BE(state.offset);
    state.offset += 2;
    const key = utf8At(nameIndex);
    const val = readElementValue(buf, state, utf8At);
    if (!val.ok) return null;
    if (key && val.value !== undefined && val.value !== null) {
      elements[key] = val.value;
    }
  }
  return type ? { type, elements } : null;
}

function skipMembers(buf, state) {
  if (state.offset + 2 > buf.length) return false;
  const count = buf.readUInt16BE(state.offset);
  state.offset += 2;
  for (let i = 0; i < count; i += 1) {
    if (state.offset + 8 > buf.length) return false;
    const attrCount = buf.readUInt16BE(state.offset + 6);
    state.offset += 8;
    for (let j = 0; j < attrCount; j += 1) {
      if (state.offset + 6 > buf.length) return false;
      const attrLen = buf.readUInt32BE(state.offset + 2);
      state.offset += 6 + attrLen;
      if (state.offset > buf.length) return false;
    }
  }
  return true;
}

// Parse classfile header, constant pool, this_class, super_class, and class-level
// RuntimeVisibleAnnotations (JVMS §4.1, §4.4, §4.7.16) without decoding method bodies.
export function parseClassMetadata(input, options = {}) {
  const parsed = readClassHeaderAndPool(input, options);
  const { buf, utf8At, classNameAt } = parsed;
  const state = { offset: parsed.offset };
  let thisClass = null;
  let superClass = null;
  const annotations = [];

  if (state.offset + 6 <= buf.length) {
    const thisIdx = buf.readUInt16BE(state.offset + 2);
    const superIdx = buf.readUInt16BE(state.offset + 4);
    thisClass = classNameAt(thisIdx);
    superClass = superIdx === 0 ? null : classNameAt(superIdx);
    state.offset += 6;

    if (state.offset + 2 <= buf.length) {
      const ifaceCount = buf.readUInt16BE(state.offset);
      state.offset += 2 + ifaceCount * 2;
      if (state.offset <= buf.length && skipMembers(buf, state) && skipMembers(buf, state)) {
        if (state.offset + 2 <= buf.length) {
          const attrCount = buf.readUInt16BE(state.offset);
          state.offset += 2;
          for (let i = 0; i < attrCount; i += 1) {
            if (state.offset + 6 > buf.length) break;
            const nameIdx = buf.readUInt16BE(state.offset);
            const attrLen = buf.readUInt32BE(state.offset + 2);
            const attrStart = state.offset + 6;
            const attrEnd = attrStart + attrLen;
            if (attrEnd > buf.length) break;
            if (utf8At(nameIdx) === 'RuntimeVisibleAnnotations' && attrLen >= 2) {
              const annState = { offset: attrStart + 2 };
              const numAnns = buf.readUInt16BE(attrStart);
              for (let j = 0; j < numAnns; j += 1) {
                const ann = readAnnotation(buf, annState, utf8At);
                if (!ann || annState.offset > attrEnd) break;
                annotations.push(ann);
              }
            }
            state.offset = attrEnd;
          }
        }
      }
    }
  }

  annotations.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));

  return {
    majorVersion: parsed.majorVersion,
    minorVersion: parsed.minorVersion,
    constantPoolCount: parsed.constantPoolCount,
    thisClass,
    superClass,
    annotations,
    classes: parsed.classes,
    utf8: parsed.utf8,
    refs: parsed.refs,
  };
}

export const CLASSFILE_DISASM_SCHEMA_VERSION = 1;

const CLASS_ACCESS_MAP = [
  [0x0001, 'public'],
  [0x0010, 'final'],
  [0x0200, 'interface'],
  [0x0400, 'abstract'],
  [0x1000, 'synthetic'],
  [0x2000, 'annotation'],
  [0x4000, 'enum'],
  [0x8000, 'module'],
];

const FIELD_ACCESS_MAP = [
  [0x0001, 'public'],
  [0x0002, 'private'],
  [0x0004, 'protected'],
  [0x0008, 'static'],
  [0x0010, 'final'],
  [0x0040, 'volatile'],
  [0x0080, 'transient'],
  [0x1000, 'synthetic'],
  [0x4000, 'enum'],
];

const METHOD_ACCESS_MAP = [
  [0x0001, 'public'],
  [0x0002, 'private'],
  [0x0004, 'protected'],
  [0x0008, 'static'],
  [0x0010, 'final'],
  [0x0020, 'synchronized'],
  [0x0040, 'bridge'],
  [0x0080, 'varargs'],
  [0x0100, 'native'],
  [0x0400, 'abstract'],
  [0x0800, 'strict'],
  [0x1000, 'synthetic'],
];

function decodeAccessFlags(flags, table) {
  const out = [];
  for (const [mask, name] of table) {
    if ((flags & mask) !== 0) out.push(name);
  }
  return out;
}

// Selected JVM opcodes (JVMS §6.5) sufficient for structural reference recovery.
const OPCODE_NAMES = Object.freeze({
  0x00: 'nop',
  0x01: 'aconst_null',
  0x12: 'ldc',
  0x13: 'ldc_w',
  0x14: 'ldc2_w',
  0xac: 'ireturn',
  0xad: 'lreturn',
  0xae: 'freturn',
  0xaf: 'dreturn',
  0xb0: 'areturn',
  0xb1: 'return',
  0xb2: 'getstatic',
  0xb3: 'putstatic',
  0xb4: 'getfield',
  0xb5: 'putfield',
  0xb6: 'invokevirtual',
  0xb7: 'invokespecial',
  0xb8: 'invokestatic',
  0xb9: 'invokeinterface',
  0xba: 'invokedynamic',
  0xbb: 'new',
  0xbd: 'anewarray',
  0xbf: 'athrow',
  0xc0: 'checkcast',
  0xc1: 'instanceof',
  0xc4: 'wide',
  0xc5: 'multianewarray',
  0xa8: 'jsr',
  0xa9: 'ret',
  0xaa: 'tableswitch',
  0xab: 'lookupswitch',
});

function readAnnotationsAttr(buf, attrStart, attrEnd, utf8At) {
  const list = [];
  if (attrEnd - attrStart < 2) return list;
  const numAnns = buf.readUInt16BE(attrStart);
  const annState = { offset: attrStart + 2 };
  for (let j = 0; j < numAnns; j += 1) {
    const ann = readAnnotation(buf, annState, utf8At);
    if (!ann || annState.offset > attrEnd) break;
    list.push(ann);
  }
  list.sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0));
  return list;
}

function decodeCodeAttribute(buf, attrStart, attrEnd, parsed, unsupportedSet) {
  if (attrEnd - attrStart < 8) {
    return {
      maxStack: 0,
      maxLocals: 0,
      codeLength: 0,
      instructions: [],
      fieldRefs: [],
      methodRefs: [],
      typeRefs: [],
      stringLiterals: [],
      exceptionTableCount: 0,
      truncated: true,
    };
  }
  const maxStack = buf.readUInt16BE(attrStart);
  const maxLocals = buf.readUInt16BE(attrStart + 2);
  const codeLength = buf.readUInt32BE(attrStart + 4);
  const codeStart = attrStart + 8;
  const codeEnd = codeStart + codeLength;
  if (codeEnd > attrEnd) {
    return {
      maxStack,
      maxLocals,
      codeLength,
      instructions: [],
      fieldRefs: [],
      methodRefs: [],
      typeRefs: [],
      stringLiterals: [],
      exceptionTableCount: 0,
      truncated: true,
    };
  }

  const instructions = [];
  const fieldRefs = new Set();
  const methodRefs = new Set();
  const typeRefs = new Set();
  const stringLiterals = new Set();
  const maxInstructions = 4096;
  let truncated = false;
  let pc = 0;

  while (pc < codeLength) {
    if (instructions.length >= maxInstructions) {
      truncated = true;
      break;
    }
    const op = buf.readUInt8(codeStart + pc);
    const mnemonic = OPCODE_NAMES[op] ?? `op_0x${op.toString(16).padStart(2, '0')}`;
    const readU16 = (rel) => (codeStart + pc + rel + 2 <= codeEnd ? buf.readUInt16BE(codeStart + pc + rel) : null);

    if (op === 0xb2 || op === 0xb3 || op === 0xb4 || op === 0xb5) {
      const idx = readU16(1);
      if (idx === null) { truncated = true; break; }
      const ref = parsed.memberRefAt(idx);
      if (ref) {
        fieldRefs.add(`${ref.owner}.${ref.name}${ref.descriptor ? `:${ref.descriptor}` : ''}`);
        instructions.push({ pc, op: mnemonic, target: `${ref.owner}.${ref.name}`, descriptor: ref.descriptor });
      } else {
        instructions.push({ pc, op: mnemonic, poolIndex: idx });
      }
      pc += 3;
    } else if (op === 0xb6 || op === 0xb7 || op === 0xb8) {
      const idx = readU16(1);
      if (idx === null) { truncated = true; break; }
      const ref = parsed.memberRefAt(idx);
      if (ref) {
        methodRefs.add(`${ref.owner}.${ref.name}${ref.descriptor ?? ''}`);
        instructions.push({ pc, op: mnemonic, target: `${ref.owner}.${ref.name}`, descriptor: ref.descriptor });
      } else {
        instructions.push({ pc, op: mnemonic, poolIndex: idx });
      }
      pc += 3;
    } else if (op === 0xb9) { // invokeinterface
      const idx = readU16(1);
      if (idx === null || pc + 5 > codeLength) { truncated = true; break; }
      const ref = parsed.memberRefAt(idx);
      if (ref) {
        methodRefs.add(`${ref.owner}.${ref.name}${ref.descriptor ?? ''}`);
        instructions.push({ pc, op: mnemonic, target: `${ref.owner}.${ref.name}`, descriptor: ref.descriptor });
      } else {
        instructions.push({ pc, op: mnemonic, poolIndex: idx });
      }
      pc += 5;
    } else if (op === 0xba) { // invokedynamic
      if (pc + 5 > codeLength) { truncated = true; break; }
      unsupportedSet.add('invokedynamic');
      instructions.push({ pc, op: mnemonic, poolIndex: readU16(1) });
      pc += 5;
    } else if (op === 0xbb || op === 0xbd || op === 0xc0 || op === 0xc1) {
      const idx = readU16(1);
      if (idx === null) { truncated = true; break; }
      const cls = parsed.classNameAt(idx);
      if (cls) typeRefs.add(cls);
      instructions.push({ pc, op: mnemonic, target: cls ?? `#${idx}` });
      pc += 3;
    } else if (op === 0x12) { // ldc
      if (pc + 2 > codeLength) { truncated = true; break; }
      const idx = buf.readUInt8(codeStart + pc + 1);
      const summary = parsed.constantSummaryAt(idx);
      if (summary?.kind === 'string' && summary.value !== null) stringLiterals.add(summary.value);
      if (summary?.kind === 'class' && summary.value !== null) typeRefs.add(summary.value);
      instructions.push({ pc, op: mnemonic, poolIndex: idx });
      pc += 2;
    } else if (op === 0x13 || op === 0x14) { // ldc_w / ldc2_w
      const idx = readU16(1);
      if (idx === null) { truncated = true; break; }
      const summary = parsed.constantSummaryAt(idx);
      if (summary?.kind === 'string' && summary.value !== null) stringLiterals.add(summary.value);
      if (summary?.kind === 'class' && summary.value !== null) typeRefs.add(summary.value);
      instructions.push({ pc, op: mnemonic, poolIndex: idx });
      pc += 3;
    } else if (op === 0xaa) { // tableswitch
      unsupportedSet.add('tableswitch');
      const pad = (4 - ((pc + 1) % 4)) % 4;
      const base = codeStart + pc + 1 + pad;
      if (base + 12 > codeEnd) { truncated = true; break; }
      const low = buf.readInt32BE(base + 4);
      const high = buf.readInt32BE(base + 8);
      const count = high >= low ? high - low + 1 : 0;
      const nextPc = pc + 1 + pad + 12 + count * 4;
      if (nextPc > codeLength || nextPc <= pc) { truncated = true; break; }
      instructions.push({ pc, op: mnemonic });
      pc = nextPc;
    } else if (op === 0xab) { // lookupswitch
      unsupportedSet.add('lookupswitch');
      const pad = (4 - ((pc + 1) % 4)) % 4;
      const base = codeStart + pc + 1 + pad;
      if (base + 8 > codeEnd) { truncated = true; break; }
      const npairs = buf.readInt32BE(base + 4);
      if (npairs < 0) { truncated = true; break; }
      const nextPc = pc + 1 + pad + 8 + npairs * 8;
      if (nextPc > codeLength || nextPc <= pc) { truncated = true; break; }
      instructions.push({ pc, op: mnemonic });
      pc = nextPc;
    } else if (op === 0xc4) { // wide
      unsupportedSet.add('wide');
      if (pc + 2 > codeLength) { truncated = true; break; }
      const subOp = buf.readUInt8(codeStart + pc + 1);
      pc += subOp === 0x84 ? 6 : 4;
    } else if (op === 0xc5) { // multianewarray
      if (pc + 4 > codeLength) { truncated = true; break; }
      pc += 4;
    } else if (op === 0xa8 || op === 0xa9) {
      unsupportedSet.add(mnemonic);
      pc += op === 0xa8 ? 3 : 2;
    } else if ((op >= 0x99 && op <= 0xa7) || op === 0xc6 || op === 0xc7 || op === 0x11 || op === 0x84) {
      pc += 3;
    } else if (op === 0xc8 || op === 0xc9) {
      pc += 5;
    } else if (
      op === 0x10 || op === 0xbc
      || (op >= 0x15 && op <= 0x19)
      || (op >= 0x36 && op <= 0x3a)
    ) {
      pc += 2;
    } else {
      pc += 1;
    }
  }

  let exceptionTableCount = 0;
  if (codeEnd + 2 <= attrEnd) {
    exceptionTableCount = buf.readUInt16BE(codeEnd);
    if (exceptionTableCount > 0) unsupportedSet.add('exception-handlers');
  }

  return {
    maxStack,
    maxLocals,
    codeLength,
    instructions,
    fieldRefs: [...fieldRefs].sort(),
    methodRefs: [...methodRefs].sort(),
    typeRefs: [...typeRefs].sort(),
    stringLiterals: [...stringLiterals].sort(),
    exceptionTableCount,
    truncated,
  };
}

function readMembers(buf, state, parsed, accessMap, isMethod, unsupportedSet) {
  const members = [];
  if (state.offset + 2 > buf.length) return members;
  const count = buf.readUInt16BE(state.offset);
  state.offset += 2;
  for (let i = 0; i < count; i += 1) {
    if (state.offset + 8 > buf.length) break;
    const accessFlags = buf.readUInt16BE(state.offset);
    const nameIdx = buf.readUInt16BE(state.offset + 2);
    const descIdx = buf.readUInt16BE(state.offset + 4);
    const attrCount = buf.readUInt16BE(state.offset + 6);
    state.offset += 8;

    let signature = null;
    let annotations = [];
    let code = null;
    let hasConstantValue = false;

    for (let j = 0; j < attrCount; j += 1) {
      if (state.offset + 6 > buf.length) break;
      const attrNameIdx = buf.readUInt16BE(state.offset);
      const attrLen = buf.readUInt32BE(state.offset + 2);
      const attrStart = state.offset + 6;
      const attrEnd = attrStart + attrLen;
      if (attrEnd > buf.length) break;
      const attrName = parsed.utf8At(attrNameIdx);
      if (attrName === 'Signature' && attrLen === 2) {
        signature = parsed.utf8At(buf.readUInt16BE(attrStart));
      } else if (attrName === 'RuntimeVisibleAnnotations') {
        annotations = readAnnotationsAttr(buf, attrStart, attrEnd, parsed.utf8At);
      } else if (attrName === 'ConstantValue' && !isMethod && attrLen === 2) {
        hasConstantValue = true;
      } else if (attrName === 'Code' && isMethod) {
        code = decodeCodeAttribute(buf, attrStart, attrEnd, parsed, unsupportedSet);
      }
      state.offset = attrEnd;
    }

    const member = {
      name: parsed.utf8At(nameIdx) ?? `#${nameIdx}`,
      descriptor: parsed.utf8At(descIdx) ?? `#${descIdx}`,
      accessFlags,
      modifiers: decodeAccessFlags(accessFlags, accessMap),
      signature,
      annotations,
    };
    if (isMethod) {
      member.code = code;
    } else {
      member.hasConstantValue = hasConstantValue;
    }
    members.push(member);
  }
  members.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.descriptor < b.descriptor ? -1 : a.descriptor > b.descriptor ? 1 : 0));
  return members;
}

// Parse full structural classfile disassembly (JVMS §4.1–§4.7, §6.5) in pure Node.
// Recovers access flags, interfaces, fields, methods, annotations, and selected
// Code attribute references without requiring a JVM or external decompiler.
export function parseClassDisassembly(input, options = {}) {
  const parsed = readClassHeaderAndPool(input, options);
  const { buf, utf8At, classNameAt } = parsed;
  const state = { offset: parsed.offset };
  const unsupportedSet = new Set();

  let accessFlags = 0;
  let thisClass = null;
  let superClass = null;
  const interfaces = [];
  let fields = [];
  let methods = [];
  let sourceFile = null;
  let signature = null;
  let annotations = [];

  if (state.offset + 6 <= buf.length) {
    accessFlags = buf.readUInt16BE(state.offset);
    thisClass = classNameAt(buf.readUInt16BE(state.offset + 2));
    const superIdx = buf.readUInt16BE(state.offset + 4);
    superClass = superIdx === 0 ? null : classNameAt(superIdx);
    state.offset += 6;

    if (state.offset + 2 <= buf.length) {
      const ifaceCount = buf.readUInt16BE(state.offset);
      state.offset += 2;
      for (let i = 0; i < ifaceCount; i += 1) {
        if (state.offset + 2 > buf.length) break;
        const iface = classNameAt(buf.readUInt16BE(state.offset));
        if (iface) interfaces.push(iface);
        state.offset += 2;
      }
      fields = readMembers(buf, state, parsed, FIELD_ACCESS_MAP, false, unsupportedSet);
      methods = readMembers(buf, state, parsed, METHOD_ACCESS_MAP, true, unsupportedSet);

      if (state.offset + 2 <= buf.length) {
        const attrCount = buf.readUInt16BE(state.offset);
        state.offset += 2;
        for (let i = 0; i < attrCount; i += 1) {
          if (state.offset + 6 > buf.length) break;
          const attrNameIdx = buf.readUInt16BE(state.offset);
          const attrLen = buf.readUInt32BE(state.offset + 2);
          const attrStart = state.offset + 6;
          const attrEnd = attrStart + attrLen;
          if (attrEnd > buf.length) break;
          const attrName = utf8At(attrNameIdx);
          if (attrName === 'RuntimeVisibleAnnotations') {
            annotations = readAnnotationsAttr(buf, attrStart, attrEnd, utf8At);
          } else if (attrName === 'SourceFile' && attrLen === 2) {
            sourceFile = utf8At(buf.readUInt16BE(attrStart));
          } else if (attrName === 'Signature' && attrLen === 2) {
            signature = utf8At(buf.readUInt16BE(attrStart));
          }
          state.offset = attrEnd;
        }
      }
    }
  }

  interfaces.sort();
  return {
    schemaVersion: CLASSFILE_DISASM_SCHEMA_VERSION,
    majorVersion: parsed.majorVersion,
    minorVersion: parsed.minorVersion,
    constantPoolCount: parsed.constantPoolCount,
    accessFlags,
    modifiers: decodeAccessFlags(accessFlags, CLASS_ACCESS_MAP),
    thisClass,
    superClass,
    interfaces,
    sourceFile,
    signature,
    annotations,
    fields,
    methods,
    classes: parsed.classes,
    utf8: parsed.utf8,
    refs: parsed.refs,
    unsupportedConstructs: [...unsupportedSet].sort(),
  };
}

function descriptorToJavaType(desc) {
  if (!desc) return 'Object';
  let arrays = 0;
  let i = 0;
  while (desc[i] === '[') {
    arrays += 1;
    i += 1;
  }
  const rest = desc.slice(i);
  let base;
  switch (rest[0]) {
    case 'V': base = 'void'; break;
    case 'Z': base = 'boolean'; break;
    case 'B': base = 'byte'; break;
    case 'C': base = 'char'; break;
    case 'S': base = 'short'; break;
    case 'I': base = 'int'; break;
    case 'J': base = 'long'; break;
    case 'F': base = 'float'; break;
    case 'D': base = 'double'; break;
    case 'L': {
      const end = rest.indexOf(';');
      const internal = end >= 0 ? rest.slice(1, end) : rest.slice(1);
      base = internal.replace(/\//g, '.');
      break;
    }
    default:
      base = rest;
  }
  return base + '[]'.repeat(arrays);
}

function parseMethodDescriptor(desc) {
  if (!desc || !desc.startsWith('(')) return { params: [], returnType: 'void' };
  const close = desc.indexOf(')');
  if (close < 0) return { params: [], returnType: 'void' };
  const paramStr = desc.slice(1, close);
  const returnType = descriptorToJavaType(desc.slice(close + 1));
  const params = [];
  let i = 0;
  while (i < paramStr.length) {
    const start = i;
    while (paramStr[i] === '[') i += 1;
    if (paramStr[i] === 'L') {
      const semi = paramStr.indexOf(';', i);
      i = semi >= 0 ? semi + 1 : paramStr.length;
    } else {
      i += 1;
    }
    params.push(descriptorToJavaType(paramStr.slice(start, i)));
  }
  return { params, returnType };
}

function formatAnnotationComment(ann) {
  const name = ann.type.replace(/^L/, '').replace(/;$/, '').replace(/\//g, '.');
  const keys = Object.keys(ann.elements ?? {}).sort();
  if (keys.length === 0) return `@${name}`;
  const pairs = keys.map((k) => `${k}=${JSON.stringify(ann.elements[k])}`);
  return `@${name}(${pairs.join(', ')})`;
}

// Render a deterministic Java-like structural stub from parseClassDisassembly().
// Explicitly marks method bodies as unrecovered partial bytecode stubs.
export function renderJavaStubFromClass(disassembly, { headerNote = null } = {}) {
  const internalName = disassembly?.thisClass ?? 'Unknown';
  const parts = internalName.split('/');
  const simpleName = parts[parts.length - 1] || 'Unknown';
  const pkg = parts.length > 1 ? parts.slice(0, -1).join('.') : null;
  const lines = [
    '// Generated by pure-Node classfile disassembler (partial structural stub; no JVM required)',
    '// Method bodies are NOT fully decompiled; use Vineflower/CFR/javap as optional oracles for full recovery.',
  ];
  if (headerNote) lines.push(`// ${headerNote}`);
  if (disassembly?.unsupportedConstructs?.length) {
    lines.push(`// Unsupported bytecode constructs: ${disassembly.unsupportedConstructs.join(', ')}`);
  }
  if (pkg) lines.push(`package ${pkg};`, '');
  for (const ann of disassembly?.annotations ?? []) {
    lines.push(formatAnnotationComment(ann));
  }

  const mods = (disassembly?.modifiers ?? []).filter((m) => m !== 'interface' && m !== 'enum' && m !== 'annotation' && m !== 'synthetic');
  const isInterface = (disassembly?.modifiers ?? []).includes('interface');
  const isEnum = (disassembly?.modifiers ?? []).includes('enum');
  const kind = isInterface ? 'interface' : (isEnum ? 'enum' : 'class');
  const extendsClause = !isInterface && !isEnum && disassembly?.superClass && disassembly.superClass !== 'java/lang/Object'
    ? ` extends ${disassembly.superClass.replace(/\//g, '.')}`
    : '';
  const implClause = (disassembly?.interfaces ?? []).length > 0
    ? ` ${isInterface ? 'extends' : 'implements'} ${disassembly.interfaces.map((i) => i.replace(/\//g, '.')).join(', ')}`
    : '';
  lines.push(`${mods.length ? `${mods.join(' ')} ` : ''}${kind} ${simpleName}${extendsClause}${implClause} {`);

  for (const field of disassembly?.fields ?? []) {
    for (const ann of field.annotations ?? []) {
      lines.push(`  ${formatAnnotationComment(ann)}`);
    }
    const fMods = (field.modifiers ?? []).filter((m) => m !== 'synthetic' && m !== 'enum');
    const fType = descriptorToJavaType(field.descriptor);
    lines.push(`  ${fMods.length ? `${fMods.join(' ')} ` : ''}${fType} ${field.name};`);
  }
  if ((disassembly?.fields ?? []).length > 0 && (disassembly?.methods ?? []).length > 0) {
    lines.push('');
  }

  for (const method of disassembly?.methods ?? []) {
    for (const ann of method.annotations ?? []) {
      lines.push(`  ${formatAnnotationComment(ann)}`);
    }
    const mMods = (method.modifiers ?? []).filter((m) => m !== 'synthetic' && m !== 'bridge');
    const { params, returnType } = parseMethodDescriptor(method.descriptor);
    const paramList = params.map((t, i) => `${t} arg${i}`).join(', ');
    const sig = method.name === '<init>'
      ? `${simpleName}(${paramList})`
      : (method.name === '<clinit>' ? 'static' : `${returnType} ${method.name}(${paramList})`);
    if (method.code) {
      lines.push(`  ${mMods.length && method.name !== '<clinit>' ? `${mMods.join(' ')} ` : ''}${sig} {`);
      if (method.code.methodRefs.length > 0) {
        lines.push(`    // calls: ${method.code.methodRefs.join(', ')}`);
      }
      if (method.code.fieldRefs.length > 0) {
        lines.push(`    // fields: ${method.code.fieldRefs.join(', ')}`);
      }
      if (method.code.stringLiterals.length > 0) {
        lines.push(`    // strings: ${method.code.stringLiterals.map((s) => JSON.stringify(s)).join(', ')}`);
      }
      lines.push('    // bytecode-stub: body not recovered');
      lines.push('  }');
    } else {
      lines.push(`  ${mMods.length ? `${mMods.join(' ')} ` : ''}${sig};`);
    }
  }
  lines.push('}');
  return `${lines.join('\n')}\n`;
}
