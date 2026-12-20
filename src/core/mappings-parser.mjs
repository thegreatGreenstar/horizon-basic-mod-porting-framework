// Dependency-free pure-JS historical mapping parsers and source symbol normalizer.
// Supports .srg, .tsrg, Tiny v1/v2, ProGuard, and MCP methods.csv/fields.csv.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';

export const MAPPINGS_PARSER_SCHEMA_VERSION = 1;

export const MAPPING_PROVENANCE_TAGS = Object.freeze({
  mcp: '[remapped:mcp]',
  srg: '[remapped:srg]',
  tsrg: '[remapped:tsrg]',
  tiny: '[remapped:tiny]',
  proguard: '[remapped:proguard]',
});

function createEmptyIndex(format, provenance) {
  return {
    schemaVersion: MAPPINGS_PARSER_SCHEMA_VERSION,
    format,
    provenance: provenance ?? MAPPING_PROVENANCE_TAGS[format] ?? `[remapped:${format}]`,
    classes: Object.create(null),
    fields: Object.create(null),
    methods: Object.create(null),
    collisions: [],
  };
}

function recordMapping(targetMap, collisions, kind, from, to) {
  if (!from || !to) return;
  const existing = targetMap[from];
  if (existing === undefined) {
    targetMap[from] = to;
  } else if (existing !== to) {
    // Track ambiguous collisions explicitly instead of guessing.
    if (Array.isArray(existing)) {
      if (!existing.includes(to)) {
        existing.push(to);
        existing.sort();
      }
    } else {
      targetMap[from] = [existing, to].sort();
    }
    const existingCollision = collisions.find((c) => c.kind === kind && c.from === from);
    if (existingCollision) {
      existingCollision.candidates = [...targetMap[from]];
    } else {
      collisions.push({ kind, from, candidates: [...targetMap[from]] });
    }
  }
}

function finalizeIndex(index) {
  const sortObj = (obj) => {
    const out = {};
    for (const key of Object.keys(obj).sort()) {
      out[key] = obj[key];
    }
    return out;
  };
  const collisions = [...index.collisions].sort((a, b) => a.kind.localeCompare(b.kind) || a.from.localeCompare(b.from));
  return {
    schemaVersion: index.schemaVersion,
    format: index.format,
    provenance: index.provenance,
    classes: sortObj(index.classes),
    fields: sortObj(index.fields),
    methods: sortObj(index.methods),
    collisions,
  };
}

function leafName(memberPath) {
  const slash = memberPath.lastIndexOf('/');
  return slash >= 0 ? memberPath.slice(slash + 1) : memberPath;
}

export function parseSrgMappings(text) {
  const index = createEmptyIndex('srg', MAPPING_PROVENANCE_TAGS.srg);
  const lines = String(text ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'CL:' && parts.length >= 3) {
      recordMapping(index.classes, index.collisions, 'class', parts[1], parts[2]);
    } else if (parts[0] === 'FD:' && parts.length >= 3) {
      recordMapping(index.fields, index.collisions, 'field', leafName(parts[1]), leafName(parts[2]));
    } else if (parts[0] === 'MD:' && parts.length >= 5) {
      recordMapping(index.methods, index.collisions, 'method', leafName(parts[1]), leafName(parts[3]));
    }
  }
  return finalizeIndex(index);
}

export function parseTsrgMappings(text) {
  const index = createEmptyIndex('tsrg', MAPPING_PROVENANCE_TAGS.tsrg);
  const lines = String(text ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    if (!rawLine || rawLine.trim().startsWith('#')) continue;
    if (/^tsrg2\b/.test(rawLine.trim())) continue;
    const isIndented = rawLine.startsWith('\t') || rawLine.startsWith('  ');
    const parts = rawLine.trim().split(/\s+/);
    if (!isIndented && parts.length >= 2) {
      recordMapping(index.classes, index.collisions, 'class', parts[0], parts[1]);
    } else if (isIndented && parts.length === 2) {
      recordMapping(index.fields, index.collisions, 'field', parts[0], parts[1]);
    } else if (isIndented && parts.length >= 3) {
      // TSRG method: <obf> <desc> <mapped>
      recordMapping(index.methods, index.collisions, 'method', parts[0], parts[2]);
    }
  }
  return finalizeIndex(index);
}

export function parseTinyMappings(text) {
  const index = createEmptyIndex('tiny', MAPPING_PROVENANCE_TAGS.tiny);
  const lines = String(text ?? '').split(/\r?\n/);
  let isV2 = false;
  for (const rawLine of lines) {
    if (!rawLine || rawLine.trim().startsWith('#')) continue;
    if (rawLine.startsWith('tiny\t2\t')) {
      isV2 = true;
      continue;
    }
    if (rawLine.startsWith('v1\t')) {
      isV2 = false;
      continue;
    }
    const parts = rawLine.split('\t');
    if (isV2) {
      if (parts[0] === 'c' && parts.length >= 3) {
        recordMapping(index.classes, index.collisions, 'class', parts[1], parts[2]);
      } else if (parts[0] === '' && parts[1] === 'f' && parts.length >= 5) {
        recordMapping(index.fields, index.collisions, 'field', parts[3], parts[4]);
      } else if (parts[0] === '' && parts[1] === 'm' && parts.length >= 5) {
        recordMapping(index.methods, index.collisions, 'method', parts[3], parts[4]);
      }
    } else {
      if (parts[0] === 'CLASS' && parts.length >= 3) {
        recordMapping(index.classes, index.collisions, 'class', parts[1], parts[2]);
      } else if (parts[0] === 'FIELD' && parts.length >= 5) {
        recordMapping(index.fields, index.collisions, 'field', parts[3], parts[4]);
      } else if (parts[0] === 'METHOD' && parts.length >= 5) {
        recordMapping(index.methods, index.collisions, 'method', parts[3], parts[4]);
      }
    }
  }
  return finalizeIndex(index);
}

export function parseProguardMappings(text) {
  const index = createEmptyIndex('proguard', MAPPING_PROVENANCE_TAGS.proguard);
  const lines = String(text ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const isIndented = rawLine.startsWith(' ') || rawLine.startsWith('\t');
    if (!isIndented) {
      const m = trimmed.match(/^(\S+)\s*->\s*(\S+):$/);
      if (m) {
        recordMapping(index.classes, index.collisions, 'class', m[2].replace(/\./g, '/'), m[1].replace(/\./g, '/'));
      }
    } else {
      const memberMatch = trimmed.match(/^(?:\d+:\d+:)?\S+\s+([^(:\s]+)(?:\([^)]*\))?(?::\d+:\d+)?\s*->\s*(\S+)$/);
      if (memberMatch) {
        const isMethod = trimmed.includes('(');
        if (isMethod) {
          recordMapping(index.methods, index.collisions, 'method', memberMatch[2], memberMatch[1]);
        } else {
          recordMapping(index.fields, index.collisions, 'field', memberMatch[2], memberMatch[1]);
        }
      }
    }
  }
  return finalizeIndex(index);
}

export function parseMcpCsvMappings(text, kind = 'methods') {
  const index = createEmptyIndex('mcp', MAPPING_PROVENANCE_TAGS.mcp);
  const lines = String(text ?? '').split(/\r?\n/);
  const target = kind === 'fields' ? index.fields : index.methods;
  const colKind = kind === 'fields' ? 'field' : 'method';
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    if (i === 0 && /^searge,name\b/i.test(line)) continue;
    const cols = line.split(',');
    if (cols.length < 2) continue;
    const searge = cols[0].trim();
    const mapped = cols[1].trim();
    if (!searge || !mapped) continue;
    recordMapping(target, index.collisions, colKind, searge, mapped);
  }
  return finalizeIndex(index);
}

export function mergeSymbolIndexes(indexes) {
  const merged = createEmptyIndex('merged', '[remapped:merged]');
  const provenances = new Set();
  for (const idx of indexes) {
    if (!idx) continue;
    if (idx.provenance) provenances.add(idx.provenance);
    for (const [k, v] of Object.entries(idx.classes ?? {})) {
      const vals = Array.isArray(v) ? v : [v];
      for (const val of vals) recordMapping(merged.classes, merged.collisions, 'class', k, val);
    }
    for (const [k, v] of Object.entries(idx.fields ?? {})) {
      const vals = Array.isArray(v) ? v : [v];
      for (const val of vals) recordMapping(merged.fields, merged.collisions, 'field', k, val);
    }
    for (const [k, v] of Object.entries(idx.methods ?? {})) {
      const vals = Array.isArray(v) ? v : [v];
      for (const val of vals) recordMapping(merged.methods, merged.collisions, 'method', k, val);
    }
  }
  merged.provenance = provenances.size === 1
    ? [...provenances][0]
    : [...provenances].sort().join(',');
  return finalizeIndex(merged);
}

export function parseMappingsFile(filePath) {
  const base = path.basename(filePath).toLowerCase();
  const content = fs.readFileSync(filePath, 'utf8');
  if (base.endsWith('.tsrg')) return parseTsrgMappings(content);
  if (base.endsWith('.srg') || base.endsWith('.csrg')) return parseSrgMappings(content);
  if (base.endsWith('.tiny') || /^tiny\t2\t|^v1\t/.test(content)) return parseTinyMappings(content);
  if (base.includes('fields') && base.endsWith('.csv')) return parseMcpCsvMappings(content, 'fields');
  if (base.includes('methods') && base.endsWith('.csv')) return parseMcpCsvMappings(content, 'methods');
  if (base.endsWith('.txt') || /->\s*\S+:/.test(content)) return parseProguardMappings(content);
  throw new Error(`Unsupported mappings format: ${base}`);
}

export function remapSourceSymbols(sourceText, symbolIndex) {
  const text = String(sourceText ?? '');
  const index = symbolIndex ?? createEmptyIndex('none', '');
  const tokens = Object.create(null);
  const ambiguous = new Set();

  const registerMap = (map, kind) => {
    for (const [from, to] of Object.entries(map ?? {})) {
      if (Array.isArray(to)) {
        ambiguous.add(`${kind}:${from}`);
      } else {
        tokens[from] = to;
      }
    }
  };
  registerMap(index.methods, 'method');
  registerMap(index.fields, 'field');

  let replacements = 0;
  const diagnostics = [];

  // Replace unambiguous identifiers deterministically.
  const remapped = text.replace(/\b[A-Za-z_][A-Za-z0-9_]*\b/g, (word) => {
    if (tokens[word] !== undefined && tokens[word] !== word) {
      replacements += 1;
      return tokens[word];
    }
    if (ambiguous.has(`method:${word}`) || ambiguous.has(`field:${word}`)) {
      diagnostics.push({
        kind: 'ambiguous-symbol',
        token: word,
        reason: `Multiple target mappings exist for ${word}; supply an external bytecode remapper to disambiguate.`,
      });
    }
    return word;
  });

  return {
    schemaVersion: MAPPINGS_PARSER_SCHEMA_VERSION,
    provenance: index.provenance ?? '',
    sourceText: remapped,
    replacements,
    diagnostics,
  };
}

// Remap JVM internal class names inside field/method descriptors (e.g. Lpkg/Old; -> Lpkg/New;).
export function remapJvmDescriptor(descriptor, classMap) {
  const desc = String(descriptor ?? '');
  if (!desc || !classMap) return desc;
  return desc.replace(/L([^;]+);/g, (full, internalName) => {
    const mapped = classMap[internalName];
    if (typeof mapped === 'string' && mapped && mapped !== internalName) {
      return `L${mapped};`;
    }
    return full;
  });
}

// Deterministic pure-Node JVM .class constant-pool remapper.
// Rewrites CONSTANT_Class names, descriptors, and unambiguous field/method names
// without requiring a JVM or external remapper JAR. Never mutates the input buffer.
// Note: complex local-variable table and record-attribute fixups stay optional
// strengths of tiny-remapper / AutoRenamingTool / SpecialSource.
export function remapClassBuffer(input, symbolIndex) {
  const buf = Buffer.isBuffer(input)
    ? input
    : (input instanceof Uint8Array
      ? Buffer.from(input.buffer, input.byteOffset, input.byteLength)
      : (() => { throw new Error('remapClassBuffer expects a Buffer or Uint8Array'); })());
  if (buf.length < 10) throw new Error('truncated classfile header');
  if (buf.readUInt32BE(0) !== 0xcafebabe) throw new Error('invalid classfile magic header');

  const index = symbolIndex ?? createEmptyIndex('none', '');
  const classMap = index.classes ?? {};
  const fieldMap = index.fields ?? {};
  const methodMap = index.methods ?? {};

  const minorVersion = buf.readUInt16BE(4);
  const majorVersion = buf.readUInt16BE(6);
  const cpCount = buf.readUInt16BE(8);

  const pool = new Array(cpCount).fill(null);
  let offset = 10;
  const ensure = (needed) => {
    if (offset + needed > buf.length) throw new Error('truncated classfile constant pool');
  };

  for (let i = 1; i < cpCount; i += 1) {
    ensure(1);
    const tag = buf.readUInt8(offset);
    const start = offset;
    offset += 1;
    switch (tag) {
      case 1: {
        ensure(2);
        const len = buf.readUInt16BE(offset);
        offset += 2;
        ensure(len);
        const value = buf.subarray(offset, offset + len).toString('utf8');
        offset += len;
        pool[i] = { tag, value, raw: buf.subarray(start, offset) };
        break;
      }
      case 3:
      case 4:
        ensure(4);
        offset += 4;
        pool[i] = { tag, raw: buf.subarray(start, offset) };
        break;
      case 5:
      case 6:
        ensure(8);
        offset += 8;
        pool[i] = { tag, raw: buf.subarray(start, offset), wide: true };
        i += 1;
        break;
      case 7:
      case 8:
      case 16:
      case 19:
      case 20:
        ensure(2);
        pool[i] = { tag, index: buf.readUInt16BE(offset), raw: buf.subarray(start, offset + 2) };
        offset += 2;
        break;
      case 9:
      case 10:
      case 11:
        ensure(4);
        pool[i] = {
          tag,
          classIndex: buf.readUInt16BE(offset),
          nameAndTypeIndex: buf.readUInt16BE(offset + 2),
          raw: buf.subarray(start, offset + 4),
        };
        offset += 4;
        break;
      case 12:
        ensure(4);
        pool[i] = {
          tag,
          nameIndex: buf.readUInt16BE(offset),
          descriptorIndex: buf.readUInt16BE(offset + 2),
          raw: buf.subarray(start, offset + 4),
        };
        offset += 4;
        break;
      case 15:
        ensure(3);
        offset += 3;
        pool[i] = { tag, raw: buf.subarray(start, offset) };
        break;
      case 17:
      case 18:
        ensure(4);
        offset += 4;
        pool[i] = { tag, raw: buf.subarray(start, offset) };
        break;
      default:
        throw new Error(`invalid constant pool tag ${tag}`);
    }
  }

  const tail = buf.subarray(offset);
  const utf8Values = new Array(cpCount).fill(null);
  const utf8Dirty = new Set();
  for (let i = 1; i < cpCount; i += 1) {
    if (pool[i]?.tag === 1) utf8Values[i] = pool[i].value;
  }

  const classRenames = new Set();
  const fieldRenames = new Set();
  const methodRenames = new Set();
  const descriptorRenames = new Set();
  const ambiguous = new Set();
  const warnings = [];

  const classUtf8Indices = new Set();
  const fieldNameIndices = new Set();
  const methodNameIndices = new Set();
  const descIndices = new Set();

  for (let i = 1; i < cpCount; i += 1) {
    const entry = pool[i];
    if (!entry) continue;
    if (entry.tag === 7) classUtf8Indices.add(entry.index);
    if (entry.tag === 16) descIndices.add(entry.index);
    if (entry.tag === 12) descIndices.add(entry.descriptorIndex);
    if (entry.tag === 9) {
      const nt = pool[entry.nameAndTypeIndex];
      if (nt?.tag === 12) fieldNameIndices.add(nt.nameIndex);
    }
    if (entry.tag === 10 || entry.tag === 11) {
      const nt = pool[entry.nameAndTypeIndex];
      if (nt?.tag === 12) methodNameIndices.add(nt.nameIndex);
    }
  }

  // Also scan declared field/method name and descriptor indices from class body.
  let scan = 0;
  if (scan + 8 <= tail.length) {
    scan += 6; // access_flags, this_class, super_class
    const ifaceCount = tail.readUInt16BE(scan);
    scan += 2 + ifaceCount * 2;
    const scanMembers = (targetNameSet) => {
      if (scan + 2 > tail.length) return false;
      const count = tail.readUInt16BE(scan);
      scan += 2;
      for (let i = 0; i < count; i += 1) {
        if (scan + 8 > tail.length) return false;
        targetNameSet.add(tail.readUInt16BE(scan + 2));
        descIndices.add(tail.readUInt16BE(scan + 4));
        const attrCount = tail.readUInt16BE(scan + 6);
        scan += 8;
        for (let j = 0; j < attrCount; j += 1) {
          if (scan + 6 > tail.length) return false;
          const attrLen = tail.readUInt32BE(scan + 2);
          scan += 6 + attrLen;
          if (scan > tail.length) return false;
        }
      }
      return true;
    };
    if (scan <= tail.length && scanMembers(fieldNameIndices)) {
      scanMembers(methodNameIndices);
    }
  }

  // Warn when a single CONSTANT_Utf8 slot is shared across conflicting roles.
  const applyRename = (idx, map, kind, bucket) => {
    const current = utf8Values[idx];
    if (current === null) return;
    const mapped = map[current];
    if (Array.isArray(mapped)) {
      ambiguous.add(`${kind}:${current}`);
      return;
    }
    if (typeof mapped === 'string' && mapped && mapped !== current) {
      if (utf8Dirty.has(idx) && utf8Values[idx] !== mapped) {
        warnings.push(`Shared CONSTANT_Utf8 slot #${idx} skipped conflicting ${kind} rename for ${current}`);
        return;
      }
      utf8Values[idx] = mapped;
      utf8Dirty.add(idx);
      bucket.add(`${current}->${mapped}`);
    }
  };

  for (const idx of classUtf8Indices) {
    const current = utf8Values[idx];
    if (current === null) continue;
    if (current.startsWith('[')) {
      const remapped = remapJvmDescriptor(current, classMap);
      if (remapped !== current) {
        utf8Values[idx] = remapped;
        utf8Dirty.add(idx);
        descriptorRenames.add(`${current}->${remapped}`);
      }
    } else {
      applyRename(idx, classMap, 'class', classRenames);
    }
  }

  for (const idx of descIndices) {
    const current = utf8Values[idx];
    if (current === null) continue;
    const remapped = remapJvmDescriptor(current, classMap);
    if (remapped !== current) {
      if (utf8Dirty.has(idx) && utf8Values[idx] !== remapped) {
        warnings.push(`Shared CONSTANT_Utf8 slot #${idx} skipped descriptor rewrite for ${current}`);
        continue;
      }
      utf8Values[idx] = remapped;
      utf8Dirty.add(idx);
      descriptorRenames.add(`${current}->${remapped}`);
    }
  }

  for (const idx of fieldNameIndices) {
    if (methodNameIndices.has(idx) || classUtf8Indices.has(idx) || descIndices.has(idx)) {
      warnings.push(`Shared CONSTANT_Utf8 slot #${idx} skipped field rename for ${utf8Values[idx]}`);
      continue;
    }
    applyRename(idx, fieldMap, 'field', fieldRenames);
  }

  for (const idx of methodNameIndices) {
    if (fieldNameIndices.has(idx) || classUtf8Indices.has(idx) || descIndices.has(idx)) {
      warnings.push(`Shared CONSTANT_Utf8 slot #${idx} skipped method rename for ${utf8Values[idx]}`);
      continue;
    }
    applyRename(idx, methodMap, 'method', methodRenames);
  }

  const parts = [];
  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(minorVersion, 4);
  header.writeUInt16BE(majorVersion, 6);
  header.writeUInt16BE(cpCount, 8);
  parts.push(header);

  for (let i = 1; i < cpCount; i += 1) {
    const entry = pool[i];
    if (!entry) continue;
    if (entry.tag === 1 && utf8Dirty.has(i)) {
      const encoded = Buffer.from(utf8Values[i], 'utf8');
      const chunk = Buffer.alloc(3 + encoded.length);
      chunk.writeUInt8(1, 0);
      chunk.writeUInt16BE(encoded.length, 1);
      encoded.copy(chunk, 3);
      parts.push(chunk);
    } else {
      parts.push(entry.raw);
    }
    if (entry.wide) i += 1;
  }
  parts.push(tail);

  return {
    schemaVersion: MAPPINGS_PARSER_SCHEMA_VERSION,
    provenance: index.provenance ?? '',
    buffer: Buffer.concat(parts),
    classRenames: [...classRenames].sort(),
    fieldRenames: [...fieldRenames].sort(),
    methodRenames: [...methodRenames].sort(),
    descriptorRenames: [...descriptorRenames].sort(),
    ambiguous: [...ambiguous].sort(),
    warnings: [...new Set(warnings)].sort(),
  };
}
