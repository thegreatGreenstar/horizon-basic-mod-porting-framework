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
