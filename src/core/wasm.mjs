// Wasm section inventory.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import { comparePaths } from './shared.mjs';

export const WASM_SECTION_NAMES = Object.freeze({
  0: 'custom',
  1: 'type',
  2: 'import',
  3: 'function',
  4: 'table',
  5: 'memory',
  6: 'global',
  7: 'export',
  8: 'start',
  9: 'element',
  10: 'code',
  11: 'data',
  12: 'dataCount',
  13: 'tag',
});

const WASM_EXTERNAL_KINDS = Object.freeze(['function', 'table', 'memory', 'global', 'tag']);
const WASM_VALUE_TYPES = Object.freeze({
  0x7f: 'i32',
  0x7e: 'i64',
  0x7d: 'f32',
  0x7c: 'f64',
  0x7b: 'v128',
  0x70: 'funcref',
  0x6f: 'externref',
});

// One line, table-safe rendering for names that come from the binary.
function wasmLabel(value) {
  return String(value ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|');
}

function wasmLimits(limits) {
  return `min=${limits.min} max=${limits.max ?? '-'} shared=${limits.shared ? 'yes' : 'no'} memory64=${limits.memory64 ? 'yes' : 'no'}`;
}

export function readWasmSections(input) {
  const buffer = Buffer.isBuffer(input)
    ? input
    : typeof input === 'string'
      ? fs.readFileSync(input)
      : Buffer.from(input);
  if (buffer.length < 8) throw new Error('Not a wasm module: shorter than the 8 byte header');
  if (buffer.readUInt32BE(0) !== 0x0061736d || buffer.readUInt32LE(4) !== 1) {
    throw new Error('Not a wasm module: bad magic or unsupported version');
  }
  let offset = 8;
  const fail = (message) => {
    throw new Error(`Malformed wasm module: ${message}`);
  };
  const uleb = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (offset >= buffer.length) fail('truncated LEB128 value');
      const byte = buffer[offset++];
      result += (byte & 0x7f) * 2 ** shift;
      shift += 7;
      if (!(byte & 0x80)) return result;
      if (shift > 35) fail('LEB128 value is too long');
    }
  };
  const name = () => {
    const length = uleb();
    if (offset + length > buffer.length) fail('truncated name');
    const value = buffer.toString('utf8', offset, offset + length);
    offset += length;
    return value;
  };
  const limits = () => {
    const flags = uleb();
    const min = uleb();
    const max = flags & 1 ? uleb() : null;
    return { min, max, shared: Boolean(flags & 2), memory64: Boolean(flags & 4) };
  };
  const sections = [];
  const imports = [];
  const exports = [];
  const memories = [];
  while (offset < buffer.length) {
    const id = buffer[offset++];
    const size = uleb();
    const end = offset + size;
    if (end > buffer.length) fail(`section ${id} is truncated`);
    const section = { id, name: WASM_SECTION_NAMES[id] ?? `unknown-${id}`, size };
    if (id === 0) {
      section.customName = name();
    } else if (id === 2) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) {
        const module = name();
        const field = name();
        const kindByte = buffer[offset++];
        const kind = WASM_EXTERNAL_KINDS[kindByte] ?? `unknown-${kindByte}`;
        const entry = { module, field, kind };
        if (kindByte === 0) {
          entry.typeIndex = uleb();
        } else if (kindByte === 1) {
          entry.elementType = WASM_VALUE_TYPES[buffer[offset++]] ?? 'unknown';
          entry.limits = limits();
        } else if (kindByte === 2) {
          entry.limits = limits();
          memories.push({ source: 'import', module, field, ...entry.limits });
        } else if (kindByte === 3) {
          entry.valueType = WASM_VALUE_TYPES[buffer[offset++]] ?? 'unknown';
          entry.mutable = Boolean(buffer[offset++]);
        } else if (kindByte === 4) {
          entry.attribute = buffer[offset++];
          entry.typeIndex = uleb();
        } else {
          fail(`unknown import kind ${kindByte}`);
        }
        imports.push(entry);
      }
    } else if (id === 5) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) memories.push({ source: 'defined', index: i, ...limits() });
    } else if (id === 7) {
      const count = uleb();
      for (let i = 0; i < count; i += 1) {
        const field = name();
        const kindByte = buffer[offset++];
        exports.push({ field, kind: WASM_EXTERNAL_KINDS[kindByte] ?? `unknown-${kindByte}`, index: uleb() });
      }
    } else if (id === 8) {
      section.startFunction = uleb();
    }
    sections.push(section);
    offset = end;
  }
  return {
    schemaVersion: 1,
    kind: 'horizon-port-wasm-inventory',
    byteLength: buffer.length,
    sections,
    imports,
    exports,
    memories,
    summary: {
      sections: sections.length,
      imports: imports.length,
      exports: exports.length,
      memories: memories.length,
      hasStart: sections.some((section) => section.name === 'start'),
      customSections: sections.filter((section) => section.id === 0).map((section) => section.customName).sort(comparePaths),
      importModules: [...new Set(imports.map((entry) => entry.module))].sort(comparePaths),
    },
  };
}

export function wasmInventoryToText(inventory) {
  const lines = [
    '# Wasm inventory',
    `Bytes: ${inventory.byteLength}`,
    `Sections: ${inventory.summary.sections} (${inventory.sections.map((section) => section.name).join(', ') || 'none'})`,
    '',
    '| ID | Name | Size |',
    '| --- | --- | --- |',
  ];
  for (const section of inventory.sections) {
    const name = section.customName === undefined ? section.name : `${section.name} (${wasmLabel(section.customName)})`;
    lines.push(`| ${section.id} | ${wasmLabel(name)} | ${section.size} |`);
  }
  lines.push('', `Imports: ${inventory.imports.length}`);
  for (const entry of inventory.imports) {
    const detail = entry.kind === 'function' || entry.kind === 'tag'
      ? `type ${entry.typeIndex}`
      : entry.kind === 'memory' || entry.kind === 'table'
        ? wasmLimits(entry.limits)
        : entry.kind === 'global'
          ? `${entry.valueType} mutable=${entry.mutable ? 'yes' : 'no'}`
          : '';
    lines.push(`- ${wasmLabel(entry.module)}.${wasmLabel(entry.field)} (${entry.kind}${detail ? `, ${detail}` : ''})`);
  }
  lines.push(`Exports: ${inventory.exports.length}`);
  for (const entry of inventory.exports) {
    lines.push(`- ${wasmLabel(entry.field)} (${entry.kind}, index ${entry.index})`);
  }
  lines.push(`Memories: ${inventory.memories.length}`);
  for (const memory of inventory.memories) {
    const origin = memory.source === 'defined' ? `defined[${memory.index}]` : `import ${wasmLabel(memory.module)}.${wasmLabel(memory.field)}`;
    lines.push(`- ${origin} ${wasmLimits(memory)}`);
  }
  const start = inventory.sections.find((section) => section.name === 'start');
  lines.push(`Start: ${start ? `function ${start.startFunction}` : 'none'}`);
  lines.push(`Custom sections: ${inventory.summary.customSections.map(wasmLabel).join(', ') || 'none'}`);
  lines.push(`Import modules: ${inventory.summary.importModules.map(wasmLabel).join(', ') || 'none'}`);
  return `${lines.join('\n')}\n`;
}
