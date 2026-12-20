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

  const utf8At = (index) => {
    const entry = index > 0 && index < pool.length ? pool[index] : null;
    return entry && entry.tag === 1 ? entry.value : null;
  };
  const classNameAt = (index) => {
    const entry = index > 0 && index < pool.length ? pool[index] : null;
    return entry && entry.tag === 7 ? utf8At(entry.index) : null;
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
      const owner = classNameAt(entry.classIndex);
      const nt = entry.nameAndTypeIndex > 0 && entry.nameAndTypeIndex < pool.length ? pool[entry.nameAndTypeIndex] : null;
      const member = nt && nt.tag === 12 ? utf8At(nt.nameIndex) : null;
      if (owner && member) refs.add(`${owner}.${member}`);
    }
  }

  return {
    buf,
    offset,
    majorVersion,
    minorVersion,
    constantPoolCount,
    utf8At,
    classNameAt,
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
