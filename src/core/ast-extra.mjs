// Pure-Node deterministic AST extractors for Kotlin, Rust, and GLSL subsets,
// plus an optional tree-sitter CLI oracle comparison helper.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { spawnSync } from 'node:child_process';

export const EXTRA_AST_SCHEMA_VERSION = 1;

function stripCommentsAndStrings(source, { keepStrings = false } = {}) {
  const text = String(source ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let lit = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\' && i + 1 < text.length) {
          lit += text[i] + text[i + 1];
          i += 2;
          continue;
        }
        lit += text[i];
        if (text[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += keepStrings ? lit : '""';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function uniqueSorted(items) {
  return [...new Set(items.filter(Boolean))].sort();
}

export function parseKotlinAst(source) {
  const cleaned = stripCommentsAndStrings(source);
  const lines = cleaned.split(/\r?\n/);
  let pkg = null;
  const imports = [];
  const annotations = [];
  const types = [];
  const functions = [];
  const properties = [];
  const unsupportedSyntax = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const pkgMatch = line.match(/^package\s+([A-Za-z_][A-Za-z0-9_.]*)/);
    if (pkgMatch) {
      pkg = pkgMatch[1];
      continue;
    }
    const impMatch = line.match(/^import\s+([A-Za-z_][A-Za-z0-9_.*]*)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?/);
    if (impMatch) {
      imports.push(impMatch[2] ? `${impMatch[1]} as ${impMatch[2]}` : impMatch[1]);
      continue;
    }
    for (const ann of line.matchAll(/@([A-Za-z_][A-Za-z0-9_.]*)/g)) {
      annotations.push(ann[1]);
    }
    const typeMatch = line.match(
      /^(?:(?:public|private|internal|protected|open|abstract|final|sealed|data|value|enum|annotation|inner|inline)\s+)*(class|interface|object|enum\s+class)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (typeMatch) {
      types.push({
        kind: typeMatch[1].replace(/\s+/g, ' '),
        name: typeMatch[2],
        isData: /\bdata\s+class\b/.test(line),
        isSealed: /\bsealed\s+(?:class|interface)\b/.test(line),
      });
      continue;
    }
    const funMatch = line.match(
      /^(?:(?:public|private|internal|protected|override|open|suspend|inline|operator|infix|tailrec)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[A-Za-z0-9_.<>?]+\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/,
    );
    if (funMatch) {
      functions.push({
        name: funMatch[1],
        isSuspend: /\bsuspend\s+fun\b/.test(line),
        isOverride: /\boverride\s+/.test(line),
      });
      continue;
    }
    const propMatch = line.match(
      /^(?:(?:public|private|internal|protected|override|open|const|lateinit)\s+)*(val|var)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (propMatch) {
      properties.push({ mutability: propMatch[1], name: propMatch[2] });
      continue;
    }
    if (/\bby\s+lazy\b|\bdelegate\b/.test(line)) unsupportedSyntax.push('delegated-property');
    if (/\bwhen\s*\(/.test(line)) unsupportedSyntax.push('when-expression');
    if (/\bcontext\s*\(/.test(line)) unsupportedSyntax.push('context-receivers');
  }

  return {
    schemaVersion: EXTRA_AST_SCHEMA_VERSION,
    language: 'kotlin',
    package: pkg,
    imports: uniqueSorted(imports),
    annotations: uniqueSorted(annotations),
    types: types.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind)),
    functions: functions.sort((a, b) => a.name.localeCompare(b.name)),
    properties: properties.sort((a, b) => a.name.localeCompare(b.name)),
    unsupportedSyntax: uniqueSorted(unsupportedSyntax),
  };
}

export function parseRustAst(source) {
  const cleaned = stripCommentsAndStrings(source);
  const lines = cleaned.split(/\r?\n/);
  const uses = [];
  const attributes = [];
  const mods = [];
  const items = [];
  const functions = [];
  const impls = [];
  const unsupportedSyntax = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#[') || line.startsWith('#![')) {
      const m = line.match(/^#!?\[([^\]]+)\]/);
      if (m) attributes.push(m[1].trim());
      continue;
    }
    const useMatch = line.match(/^(?:pub(?:\([^)]*\))?\s+)?use\s+([^;]+);/);
    if (useMatch) {
      uses.push(useMatch[1].trim());
      continue;
    }
    const modMatch = line.match(/^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (modMatch) {
      mods.push(modMatch[1]);
      continue;
    }
    const itemMatch = line.match(
      /^(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|const|static|type)\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (itemMatch) {
      items.push({ kind: itemMatch[1], name: itemMatch[2], isPublic: line.startsWith('pub') });
      continue;
    }
    const implMatch = line.match(/^impl(?:<[^>]+>)?\s+(?:([A-Za-z_][A-Za-z0-9_:<>]*)\s+for\s+)?([A-Za-z_][A-Za-z0-9_:<>]*)/);
    if (implMatch) {
      impls.push({ trait: implMatch[1] ?? null, target: implMatch[2] });
      continue;
    }
    const fnMatch = line.match(
      /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/,
    );
    if (fnMatch) {
      functions.push({
        name: fnMatch[1],
        isPublic: line.startsWith('pub'),
        isAsync: /\basync\s+/.test(line),
        isUnsafe: /\bunsafe\s+/.test(line),
      });
      continue;
    }
    if (/\bmacro_rules!\s*/.test(line)) unsupportedSyntax.push('macro_rules');
    if (/\bunsafe\s*\{/.test(line)) unsupportedSyntax.push('unsafe-block');
  }

  return {
    schemaVersion: EXTRA_AST_SCHEMA_VERSION,
    language: 'rust',
    uses: uniqueSorted(uses),
    attributes: uniqueSorted(attributes),
    mods: uniqueSorted(mods),
    items: items.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind)),
    impls: impls.sort((a, b) => `${a.target}:${a.trait ?? ''}`.localeCompare(`${b.target}:${b.trait ?? ''}`)),
    functions: functions.sort((a, b) => a.name.localeCompare(b.name)),
    unsupportedSyntax: uniqueSorted(unsupportedSyntax),
  };
}

export function parseGlslAst(source) {
  const cleaned = stripCommentsAndStrings(source);
  const lines = cleaned.split(/\r?\n/);
  let version = null;
  const extensions = [];
  const defines = [];
  const uniforms = [];
  const inputs = [];
  const outputs = [];
  const structs = [];
  const functions = [];
  const unsupportedSyntax = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const verMatch = line.match(/^#version\s+(.+)$/);
    if (verMatch) {
      version = verMatch[1].trim();
      continue;
    }
    const extMatch = line.match(/^#extension\s+(\S+)\s*:\s*(\S+)/);
    if (extMatch) {
      extensions.push(`${extMatch[1]}:${extMatch[2]}`);
      continue;
    }
    const defMatch = line.match(/^#define\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (defMatch) {
      defines.push(defMatch[1]);
      continue;
    }
    const uniformMatch = line.match(/^(?:layout\s*\([^)]*\)\s*)?uniform\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (uniformMatch) {
      uniforms.push({ type: uniformMatch[1], name: uniformMatch[2] });
      continue;
    }
    const inMatch = line.match(/^(?:layout\s*\([^)]*\)\s*)?(?:in|attribute)\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (inMatch) {
      inputs.push({ type: inMatch[1], name: inMatch[2] });
      continue;
    }
    const outMatch = line.match(/^(?:layout\s*\([^)]*\)\s*)?(?:out|varying)\s+([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (outMatch) {
      outputs.push({ type: outMatch[1], name: outMatch[2] });
      continue;
    }
    const structMatch = line.match(/^struct\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (structMatch) {
      structs.push(structMatch[1]);
      continue;
    }
    const fnMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:\{|;)?$/);
    if (fnMatch && !['if', 'for', 'while', 'switch', 'return'].includes(fnMatch[1])) {
      functions.push({ returnType: fnMatch[1], name: fnMatch[2] });
      continue;
    }
    if (/\bsubroutine\b/.test(line)) unsupportedSyntax.push('subroutine');
    if (/\bgeometry\b/.test(line)) unsupportedSyntax.push('geometry-qualifier');
  }

  return {
    schemaVersion: EXTRA_AST_SCHEMA_VERSION,
    language: 'glsl',
    version,
    extensions: uniqueSorted(extensions),
    defines: uniqueSorted(defines),
    uniforms: uniforms.sort((a, b) => a.name.localeCompare(b.name)),
    inputs: inputs.sort((a, b) => a.name.localeCompare(b.name)),
    outputs: outputs.sort((a, b) => a.name.localeCompare(b.name)),
    structs: uniqueSorted(structs),
    functions: functions.sort((a, b) => a.name.localeCompare(b.name)),
    unsupportedSyntax: uniqueSorted(unsupportedSyntax),
  };
}

// Optional tree-sitter oracle probe. Returns { ran: false, reason } cleanly when absent.
export function compareWithTreeSitterOracle(language, { bin = 'tree-sitter' } = {}) {
  const probe = spawnSync(bin, ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    return {
      schemaVersion: EXTRA_AST_SCHEMA_VERSION,
      language,
      ran: false,
      reason: `${bin} not installed on host`,
    };
  }
  return {
    schemaVersion: EXTRA_AST_SCHEMA_VERSION,
    language,
    ran: true,
    version: probe.stdout.trim(),
    reason: null,
  };
}
