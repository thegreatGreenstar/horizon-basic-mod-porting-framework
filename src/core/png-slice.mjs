// Zero-dependency pure-JS PNG decoder, cropper, atlas slicer, and encoder.
// Uses node:zlib only. Supports 8-bit non-interlaced grayscale, RGB, indexed
// (PLTE + optional tRNS), grayscale+alpha, and RGBA with all 5 scanline filters.
// Internal module of src/core.mjs.

import zlib from 'node:zlib';

export const PNG_SLICE_SCHEMA_VERSION = 1;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_DIM = 8192;
const MAX_INFLATE_BYTES = 256 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilterScanlines(raw, width, height, bytesPerPixel) {
  const stride = width * bytesPerPixel;
  const expected = height * (stride + 1);
  if (raw.length < expected) {
    throw new Error(`PNG decompressed data too short: got ${raw.length} bytes, expected ${expected}.`);
  }
  const out = new Uint8Array(height * stride);
  let srcOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[srcOff++];
    const rowOff = y * stride;
    const prevRowOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = raw[srcOff++];
      const a = x >= bytesPerPixel ? out[rowOff + x - bytesPerPixel] : 0;
      const b = y > 0 ? out[prevRowOff + x] : 0;
      const c = (x >= bytesPerPixel && y > 0) ? out[prevRowOff + x - bytesPerPixel] : 0;
      let val;
      if (filter === 0) val = byte;
      else if (filter === 1) val = (byte + a) & 0xff;
      else if (filter === 2) val = (byte + b) & 0xff;
      else if (filter === 3) val = (byte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG scanline filter type ${filter} at row ${y}.`);
      out[rowOff + x] = val;
    }
  }
  return out;
}

function bytesPerPixelForColorType(colorType) {
  switch (colorType) {
    case 0: return 1; // Grayscale
    case 2: return 3; // RGB
    case 3: return 1; // Indexed
    case 4: return 2; // Grayscale + Alpha
    case 6: return 4; // RGBA
    default: throw new Error(`Unsupported PNG color type ${colorType}.`);
  }
}

export function decodePng(buffer, options = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature.');
  }
  const verifyCrc = options.verifyCrc !== false;
  let offset = 8;
  let ihdr = null;
  let plte = null;
  let trns = null;
  const idatChunks = [];
  let sawIend = false;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (crcEnd > buf.length) {
      throw new Error(`Truncated PNG chunk "${type}" at offset ${offset}.`);
    }
    const typeAndData = buf.subarray(offset + 4, dataEnd);
    const data = buf.subarray(dataStart, dataEnd);
    if (verifyCrc) {
      const expectedCrc = buf.readUInt32BE(dataEnd);
      const actualCrc = crc32(typeAndData);
      if (expectedCrc !== actualCrc) {
        throw new Error(`PNG CRC mismatch in chunk "${type}".`);
      }
    }
    if (type === 'IHDR') {
      if (length !== 13) throw new Error(`Invalid PNG IHDR length: ${length}.`);
      const width = data.readUInt32BE(0);
      const height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      const compression = data[10];
      const filterMethod = data[11];
      const interlaceMethod = data[12];
      if (width <= 0 || height <= 0 || width > MAX_PNG_DIM || height > MAX_PNG_DIM) {
        throw new Error(`Invalid PNG dimensions: ${width}x${height}.`);
      }
      if (compression !== 0 || filterMethod !== 0) {
        throw new Error(`Unsupported PNG compression/filter method: ${compression}/${filterMethod}.`);
      }
      if (interlaceMethod !== 0) {
        throw new Error('Unsupported interlaced (Adam7) PNG.');
      }
      if (bitDepth !== 8) {
        throw new Error(`Unsupported PNG bit depth ${bitDepth} (only 8-bit non-interlaced PNGs are supported).`);
      }
      bytesPerPixelForColorType(colorType);
      ihdr = { width, height, bitDepth, colorType, interlaceMethod };
    } else if (type === 'PLTE') {
      if (length % 3 !== 0) throw new Error('Invalid PNG PLTE chunk length.');
      plte = Buffer.from(data);
    } else if (type === 'tRNS') {
      trns = Buffer.from(data);
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    offset = crcEnd;
  }

  if (!ihdr) throw new Error('PNG missing IHDR chunk.');
  if (!sawIend) throw new Error('PNG missing IEND chunk.');
  if (idatChunks.length === 0) throw new Error('PNG missing IDAT data.');

  const compressed = Buffer.concat(idatChunks);
  const bpp = bytesPerPixelForColorType(ihdr.colorType);
  const expectedSize = ihdr.height * (ihdr.width * bpp + 1);
  const maxOutputLength = Math.min(options.maxOutputLength ?? MAX_INFLATE_BYTES, Math.max(expectedSize * 2, 1024));
  let raw;
  try {
    raw = zlib.inflateSync(compressed, { maxOutputLength });
  } catch (err) {
    throw new Error(`PNG IDAT inflate failed: ${err.message}`);
  }

  const pixels = unfilterScanlines(raw, ihdr.width, ihdr.height, bpp);
  const count = ihdr.width * ihdr.height;
  const rgba = new Uint8Array(count * 4);

  if (ihdr.colorType === 6) {
    rgba.set(pixels);
  } else if (ihdr.colorType === 2) {
    const tr = trns && trns.length >= 6 ? trns.readUInt16BE(0) : -1;
    const tg = trns && trns.length >= 6 ? trns.readUInt16BE(2) : -1;
    const tb = trns && trns.length >= 6 ? trns.readUInt16BE(4) : -1;
    for (let i = 0; i < count; i++) {
      const r = pixels[i * 3];
      const g = pixels[i * 3 + 1];
      const b = pixels[i * 3 + 2];
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = (r === tr && g === tg && b === tb) ? 0 : 255;
    }
  } else if (ihdr.colorType === 0) {
    const tGray = trns && trns.length >= 2 ? trns.readUInt16BE(0) : -1;
    for (let i = 0; i < count; i++) {
      const v = pixels[i];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = v === tGray ? 0 : 255;
    }
  } else if (ihdr.colorType === 4) {
    for (let i = 0; i < count; i++) {
      const v = pixels[i * 2];
      const a = pixels[i * 2 + 1];
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = a;
    }
  } else if (ihdr.colorType === 3) {
    if (!plte) throw new Error('Indexed PNG missing PLTE chunk.');
    const paletteLen = plte.length / 3;
    for (let i = 0; i < count; i++) {
      const idx = pixels[i];
      if (idx >= paletteLen) {
        throw new Error(`Indexed PNG palette index ${idx} out of bounds (palette size ${paletteLen}).`);
      }
      rgba[i * 4] = plte[idx * 3];
      rgba[i * 4 + 1] = plte[idx * 3 + 1];
      rgba[i * 4 + 2] = plte[idx * 3 + 2];
      rgba[i * 4 + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }

  return {
    width: ihdr.width,
    height: ihdr.height,
    rgba,
    colorType: ihdr.colorType,
    bitDepth: ihdr.bitDepth,
    interlaceMethod: ihdr.interlaceMethod,
  };
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodePngRgba(width, height, rgba) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid PNG encode dimensions: ${width}x${height}.`);
  }
  const expected = width * height * 4;
  if (!rgba || rgba.length !== expected) {
    throw new Error(`Invalid RGBA buffer length: got ${rgba?.length ?? 0}, expected ${expected}.`);
  }
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dst = y * (stride + 1);
    raw[dst] = 0; // filter: None
    const src = y * stride;
    raw.set(rgba.subarray(src, src + stride), dst + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // non-interlaced
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function cropRgba(image, x, y, w, h) {
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > image.width || y + h > image.height) {
    throw new Error(`Crop rectangle (${x},${y},${w}x${h}) exceeds image bounds (${image.width}x${image.height}).`);
  }
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const srcStart = ((y + row) * image.width + x) * 4;
    const dstStart = row * w * 4;
    out.set(image.rgba.subarray(srcStart, srcStart + w * 4), dstStart);
  }
  return { width: w, height: h, rgba: out };
}

export function isFullyTransparent(image) {
  const rgba = image.rgba;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 0) return false;
  }
  return true;
}

export function sliceAtlasGrid(image, options = {}) {
  const cols = options.cols ?? 16;
  const rows = options.rows ?? 16;
  const skipEmpty = options.skipEmpty !== false;
  const tileMap = options.tileMap ?? null;
  if (image.width % cols !== 0 || image.height % rows !== 0) {
    throw new Error(`Atlas dimensions ${image.width}x${image.height} are not evenly divisible by ${cols}x${rows}.`);
  }
  const tileW = image.width / cols;
  const tileH = image.height / rows;
  const tiles = [];

  if (Array.isArray(tileMap)) {
    for (const entry of tileMap) {
      const { col, row, name } = entry;
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      const tileImg = cropRgba(image, col * tileW, row * tileH, tileW, tileH);
      if (skipEmpty && isFullyTransparent(tileImg)) continue;
      tiles.push({ col, row, name, image: tileImg, png: encodePngRgba(tileW, tileH, tileImg.rgba) });
    }
    return tiles;
  }

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const tileImg = cropRgba(image, col * tileW, row * tileH, tileW, tileH);
      if (skipEmpty && isFullyTransparent(tileImg)) continue;
      tiles.push({ col, row, name: `tile_${row}_${col}`, image: tileImg, png: encodePngRgba(tileW, tileH, tileImg.rgba) });
    }
  }
  return tiles;
}
