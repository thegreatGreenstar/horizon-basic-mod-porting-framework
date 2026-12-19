// Bounded, deterministic JVM .class constant-pool parser.
// Reads only the classfile header and constant pool (JVMS §4.1, §4.4) without
// decoding method bytecode, keeping closed-source JARs inside clean-room rules.
// Internal module of src/core.mjs.

import fs from 'node:fs';

export const CLASS_FILE_MAGIC = 0xcafebabe;
export const CLASS_FILE_MAX_BYTES = 8 * 1024 * 1024;
export const CLASS_FILE_MAX_POOL_COUNT = 65535;

export function parseClassConstantPool(input, { maxBytes = CLASS_FILE_MAX_BYTES } = {}) {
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
    majorVersion,
    minorVersion,
    constantPoolCount,
    classes: [...classes].sort(),
    utf8: [...utf8].sort(),
    refs: [...refs].sort(),
  };
}
