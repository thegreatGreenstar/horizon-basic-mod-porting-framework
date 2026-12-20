// Bounded zero-dependency pure-JS big-endian NBT parser and serializer (Tags 0-12).
// Optional gzip decompression/compression uses node:zlib with maxOutputLength cap.
// Internal module of src/core.mjs.

import zlib from 'node:zlib';

export const NBT_SCHEMA_VERSION = 1;
export const DEFAULT_MAX_NBT_BYTES = 32 * 1024 * 1024;
export const DEFAULT_MAX_NBT_DEPTH = 64;

export const NBT_TAG = Object.freeze({
  END: 0,
  BYTE: 1,
  SHORT: 2,
  INT: 3,
  LONG: 4,
  FLOAT: 5,
  DOUBLE: 6,
  BYTE_ARRAY: 7,
  STRING: 8,
  LIST: 9,
  COMPOUND: 10,
  INT_ARRAY: 11,
  LONG_ARRAY: 12,
});

function isGzip(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

class NbtReader {
  constructor(buf, maxDepth) {
    this.buf = buf;
    this.offset = 0;
    this.maxDepth = maxDepth;
  }

  ensure(n) {
    if (this.offset + n > this.buf.length) {
      throw new Error(`Unexpected end of NBT buffer at offset ${this.offset} (need ${n} bytes).`);
    }
  }

  readByte() { this.ensure(1); const v = this.buf.readInt8(this.offset); this.offset += 1; return v; }
  readUByte() { this.ensure(1); const v = this.buf.readUInt8(this.offset); this.offset += 1; return v; }
  readShort() { this.ensure(2); const v = this.buf.readInt16BE(this.offset); this.offset += 2; return v; }
  readUShort() { this.ensure(2); const v = this.buf.readUInt16BE(this.offset); this.offset += 2; return v; }
  readInt() { this.ensure(4); const v = this.buf.readInt32BE(this.offset); this.offset += 4; return v; }
  readLong() { this.ensure(8); const v = this.buf.readBigInt64BE(this.offset); this.offset += 8; return v; }
  readFloat() { this.ensure(4); const v = this.buf.readFloatBE(this.offset); this.offset += 4; return v; }
  readDouble() { this.ensure(8); const v = this.buf.readDoubleBE(this.offset); this.offset += 8; return v; }

  readString() {
    const len = this.readUShort();
    this.ensure(len);
    const s = this.buf.subarray(this.offset, this.offset + len).toString('utf8');
    this.offset += len;
    return s;
  }

  readPayload(tagType, depth) {
    if (depth > this.maxDepth) {
      throw new Error(`NBT nesting depth exceeded maximum (${this.maxDepth}).`);
    }
    switch (tagType) {
      case NBT_TAG.BYTE: return { type: tagType, value: this.readByte() };
      case NBT_TAG.SHORT: return { type: tagType, value: this.readShort() };
      case NBT_TAG.INT: return { type: tagType, value: this.readInt() };
      case NBT_TAG.LONG: return { type: tagType, value: this.readLong() };
      case NBT_TAG.FLOAT: return { type: tagType, value: this.readFloat() };
      case NBT_TAG.DOUBLE: return { type: tagType, value: this.readDouble() };
      case NBT_TAG.BYTE_ARRAY: {
        const len = this.readInt();
        if (len < 0) throw new Error(`Invalid NBT ByteArray length: ${len}.`);
        this.ensure(len);
        const arr = Int8Array.from(this.buf.subarray(this.offset, this.offset + len));
        this.offset += len;
        return { type: tagType, value: arr };
      }
      case NBT_TAG.STRING: return { type: tagType, value: this.readString() };
      case NBT_TAG.LIST: {
        const elemType = this.readUByte();
        const len = this.readInt();
        if (len < 0) throw new Error(`Invalid NBT List length: ${len}.`);
        const items = [];
        for (let i = 0; i < len; i++) {
          items.push(this.readPayload(elemType, depth + 1));
        }
        return { type: tagType, elemType, value: items };
      }
      case NBT_TAG.COMPOUND: {
        const entries = {};
        while (true) {
          const t = this.readUByte();
          if (t === NBT_TAG.END) break;
          const name = this.readString();
          entries[name] = this.readPayload(t, depth + 1);
        }
        return { type: tagType, value: entries };
      }
      case NBT_TAG.INT_ARRAY: {
        const len = this.readInt();
        if (len < 0) throw new Error(`Invalid NBT IntArray length: ${len}.`);
        this.ensure(len * 4);
        const arr = new Int32Array(len);
        for (let i = 0; i < len; i++) arr[i] = this.readInt();
        return { type: tagType, value: arr };
      }
      case NBT_TAG.LONG_ARRAY: {
        const len = this.readInt();
        if (len < 0) throw new Error(`Invalid NBT LongArray length: ${len}.`);
        this.ensure(len * 8);
        const arr = new BigInt64Array(len);
        for (let i = 0; i < len; i++) arr[i] = this.readLong();
        return { type: tagType, value: arr };
      }
      default:
        throw new Error(`Unknown NBT tag type: ${tagType}.`);
    }
  }
}

export function parseNbt(buffer, options = {}) {
  const input = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const maxBytes = options.maxOutputLength ?? DEFAULT_MAX_NBT_BYTES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_NBT_DEPTH;
  let buf = input;
  if (isGzip(input)) {
    try {
      buf = zlib.gunzipSync(input, { maxOutputLength: maxBytes });
    } catch (err) {
      throw new Error(`NBT gzip decompression failed: ${err.message}`);
    }
  } else if (input.length > maxBytes) {
    throw new Error(`NBT payload exceeds maximum size (${maxBytes} bytes).`);
  }
  const reader = new NbtReader(buf, maxDepth);
  const rootType = reader.readUByte();
  if (rootType !== NBT_TAG.COMPOUND) {
    throw new Error(`Expected root NBT compound tag (10), got ${rootType}.`);
  }
  const name = reader.readString();
  const root = reader.readPayload(NBT_TAG.COMPOUND, 0);
  return { name, root };
}

class NbtWriter {
  constructor() {
    this.chunks = [];
  }

  writeByte(v) { const b = Buffer.alloc(1); b.writeInt8(v, 0); this.chunks.push(b); }
  writeUByte(v) { const b = Buffer.alloc(1); b.writeUInt8(v, 0); this.chunks.push(b); }
  writeShort(v) { const b = Buffer.alloc(2); b.writeInt16BE(v, 0); this.chunks.push(b); }
  writeUShort(v) { const b = Buffer.alloc(2); b.writeUInt16BE(v, 0); this.chunks.push(b); }
  writeInt(v) { const b = Buffer.alloc(4); b.writeInt32BE(v, 0); this.chunks.push(b); }
  writeLong(v) { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v), 0); this.chunks.push(b); }
  writeFloat(v) { const b = Buffer.alloc(4); b.writeFloatBE(v, 0); this.chunks.push(b); }
  writeDouble(v) { const b = Buffer.alloc(8); b.writeDoubleBE(v, 0); this.chunks.push(b); }

  writeString(s) {
    const strBuf = Buffer.from(String(s), 'utf8');
    if (strBuf.length > 0xffff) throw new Error('NBT string exceeds 65535 bytes.');
    this.writeUShort(strBuf.length);
    this.chunks.push(strBuf);
  }

  writePayload(node) {
    switch (node.type) {
      case NBT_TAG.BYTE: this.writeByte(node.value); break;
      case NBT_TAG.SHORT: this.writeShort(node.value); break;
      case NBT_TAG.INT: this.writeInt(node.value); break;
      case NBT_TAG.LONG: this.writeLong(node.value); break;
      case NBT_TAG.FLOAT: this.writeFloat(node.value); break;
      case NBT_TAG.DOUBLE: this.writeDouble(node.value); break;
      case NBT_TAG.BYTE_ARRAY: {
        const arr = node.value;
        this.writeInt(arr.length);
        this.chunks.push(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
        break;
      }
      case NBT_TAG.STRING: this.writeString(node.value); break;
      case NBT_TAG.LIST: {
        const items = node.value ?? [];
        const elemType = node.elemType ?? (items[0]?.type ?? NBT_TAG.END);
        this.writeUByte(elemType);
        this.writeInt(items.length);
        for (const item of items) this.writePayload(item);
        break;
      }
      case NBT_TAG.COMPOUND: {
        const keys = Object.keys(node.value).sort();
        for (const k of keys) {
          const entry = node.value[k];
          this.writeUByte(entry.type);
          this.writeString(k);
          this.writePayload(entry);
        }
        this.writeUByte(NBT_TAG.END);
        break;
      }
      case NBT_TAG.INT_ARRAY: {
        const arr = node.value;
        this.writeInt(arr.length);
        for (let i = 0; i < arr.length; i++) this.writeInt(arr[i]);
        break;
      }
      case NBT_TAG.LONG_ARRAY: {
        const arr = node.value;
        this.writeInt(arr.length);
        for (let i = 0; i < arr.length; i++) this.writeLong(arr[i]);
        break;
      }
      default:
        throw new Error(`Unsupported NBT tag type for serialization: ${node.type}.`);
    }
  }

  toBuffer() {
    return Buffer.concat(this.chunks);
  }
}

export function serializeNbt(name, rootCompound, options = {}) {
  if (!rootCompound || rootCompound.type !== NBT_TAG.COMPOUND) {
    throw new Error('serializeNbt expects a COMPOUND root tag.');
  }
  const writer = new NbtWriter();
  writer.writeUByte(NBT_TAG.COMPOUND);
  writer.writeString(name ?? '');
  writer.writePayload(rootCompound);
  const raw = writer.toBuffer();
  if (options.gzip) {
    return zlib.gzipSync(raw, { level: 6 });
  }
  return raw;
}

export const nbt = Object.freeze({
  byte: (value) => ({ type: NBT_TAG.BYTE, value }),
  short: (value) => ({ type: NBT_TAG.SHORT, value }),
  int: (value) => ({ type: NBT_TAG.INT, value }),
  long: (value) => ({ type: NBT_TAG.LONG, value: BigInt(value) }),
  float: (value) => ({ type: NBT_TAG.FLOAT, value }),
  double: (value) => ({ type: NBT_TAG.DOUBLE, value }),
  byteArray: (value) => ({ type: NBT_TAG.BYTE_ARRAY, value: Int8Array.from(value) }),
  string: (value) => ({ type: NBT_TAG.STRING, value: String(value) }),
  list: (elemType, value) => ({ type: NBT_TAG.LIST, elemType, value }),
  compound: (value) => ({ type: NBT_TAG.COMPOUND, value }),
  intArray: (value) => ({ type: NBT_TAG.INT_ARRAY, value: Int32Array.from(value) }),
  longArray: (value) => ({ type: NBT_TAG.LONG_ARRAY, value: BigInt64Array.from(value, (v) => BigInt(v)) }),
});
