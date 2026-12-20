// Zero-dependency deterministic Java and Kotlin structural AST extractor.
// Treats all inspected source strictly as data and bounds token/file work.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { executableOnPath, exists } from './shared.mjs';

export const AST_IR_SCHEMA_VERSION = 1;
export const PARSER_BACKENDS = Object.freeze(['builtin', 'tree-sitter', 'auto']);
export const TREE_SITTER_LIMITS = Object.freeze({
  timeoutMs: 2500,
  maxOutputBytes: 4 * 1024 * 1024,
  maxSourceBytes: 2 * 1024 * 1024,
  maxTokens: 200000,
});

const JAVA_TYPE_MAP = Object.freeze({
  boolean: 'bool',
  Boolean: 'bool',
  byte: 'i8',
  Byte: 'i8',
  short: 'i16',
  Short: 'i16',
  int: 'i32',
  Integer: 'i32',
  Int: 'i32',
  long: 'i64',
  Long: 'i64',
  float: 'f32',
  Float: 'f32',
  double: 'f64',
  Double: 'f64',
  char: 'char',
  Char: 'char',
  Character: 'char',
  String: 'String',
  void: '()',
  Void: '()',
  Unit: '()',
  UUID: 'String',
  ResourceLocation: 'String',
  Identifier: 'String',
});

const RUST_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn',
  'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in',
  'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return',
  'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type',
  'unsafe', 'use', 'where', 'while', 'abstract', 'become', 'box', 'do',
  'final', 'macro', 'override', 'priv', 'try', 'typeof', 'unsized',
  'virtual', 'yield',
]);

export function sanitizeRustIdent(raw, fallback = 'item') {
  const cleaned = String(raw ?? '')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^_+/, '')
    .replace(/_+/g, '_');
  const base = cleaned || fallback;
  const safe = /^[0-9]/.test(base) ? `n_${base}` : base;
  return RUST_KEYWORDS.has(safe) ? `r#${safe}` : safe;
}

export function toSnakeCase(raw) {
  const text = String(raw ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();
  return sanitizeRustIdent(text || 'item');
}

export function toPascalCase(raw) {
  const parts = String(raw ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  const pascal = parts
    .map((p) => {
      const lowerRest = p === p.toUpperCase() ? p.slice(1).toLowerCase() : p.slice(1);
      return p.charAt(0).toUpperCase() + lowerRest;
    })
    .join('');
  return sanitizeRustIdent(pascal || 'Item');
}

export function toScreamingSnake(raw) {
  const text = String(raw ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  return sanitizeRustIdent(text || 'CONST_ITEM');
}

export function mapTypeToRust(rawType, { forConst = false } = {}) {
  const trimmed = String(rawType ?? '').trim().replace(/\?$/, '');
  if (!trimmed) return { rust: '()', known: false };

  // Handle arrays: int[] / String[]
  if (trimmed.endsWith('[]')) {
    const inner = mapTypeToRust(trimmed.slice(0, -2));
    return { rust: `Vec<${inner.rust}>`, known: inner.known };
  }

  // Handle generic containers: List<T>, Set<T>, Map<K, V>, Optional<T>
  const generic = trimmed.match(/^([A-Za-z_][A-Za-z0-9_.$]*)<(.+)>$/);
  if (generic) {
    const container = generic[1].split('.').pop();
    const args = splitTopLevel(generic[2], ',');
    if ((container === 'List' || container === 'ArrayList' || container === 'MutableList' || container === 'Collection') && args.length === 1) {
      const inner = mapTypeToRust(args[0]);
      return { rust: `Vec<${inner.rust}>`, known: inner.known };
    }
    if ((container === 'Set' || container === 'HashSet' || container === 'MutableSet') && args.length === 1) {
      const inner = mapTypeToRust(args[0]);
      return { rust: `std::collections::BTreeSet<${inner.rust}>`, known: inner.known };
    }
    if ((container === 'Map' || container === 'HashMap' || container === 'MutableMap') && args.length === 2) {
      const k = mapTypeToRust(args[0]);
      const v = mapTypeToRust(args[1]);
      return { rust: `std::collections::BTreeMap<${k.rust}, ${v.rust}>`, known: k.known && v.known };
    }
    if (container === 'Optional' && args.length === 1) {
      const inner = mapTypeToRust(args[0]);
      return { rust: `Option<${inner.rust}>`, known: inner.known };
    }
  }

  const simple = trimmed.split('.').pop();
  if (Object.prototype.hasOwnProperty.call(JAVA_TYPE_MAP, simple)) {
    const mapped = JAVA_TYPE_MAP[simple];
    if (forConst && mapped === 'String') return { rust: '&str', known: true };
    return { rust: mapped, known: true };
  }

  return { rust: toPascalCase(simple), known: false };
}

export function stripCommentsPreservingStrings(source) {
  const text = String(source ?? '').replace(/\r\n/g, '\n');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    // Triple-quoted string (Java text block or Kotlin raw string)
    if (ch === '"' && next === '"' && text[i + 2] === '"') {
      out += '"""';
      i += 3;
      while (i < text.length) {
        if (text[i] === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
          out += '"""';
          i += 3;
          break;
        }
        out += text[i];
        i += 1;
      }
      continue;
    }
    // Normal string or char literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < text.length) {
        const c = text[i];
        out += c;
        i += 1;
        if (c === '\\' && i < text.length) {
          out += text[i];
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function splitTopLevel(text, delimiter = ',') {
  const parts = [];
  let current = '';
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let depthAngle = 0;
  let quote = null;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < text.length) {
        current += text[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === '<') depthAngle += 1;
    else if (ch === '>') depthAngle = Math.max(0, depthAngle - 1);

    if (ch === delimiter && depthParen === 0 && depthBracket === 0 && depthBrace === 0 && depthAngle === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') parts.push(current.trim());
  return parts;
}

function findMatchingBrace(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function translateLiteralToRust(rawValue, rustType) {
  const val = String(rawValue ?? '').trim();
  if (!val) return null;
  if (val === 'true' || val === 'false') return val;
  if (/^"(?:[^"\\]|\\.)*"$/.test(val)) {
    if (rustType === 'String') return `String::from(${val})`;
    return val;
  }
  if (/^'(?:[^'\\]|\\.)'$/.test(val)) return val;
  if (/^-?0x[0-9a-fA-F_]+[lL]?$/.test(val)) {
    return val.replace(/[lL]$/, '');
  }
  if (/^-?[0-9][0-9_]*[lL]?$/.test(val)) {
    const clean = val.replace(/[lL]$/, '');
    if (rustType === 'f32' || rustType === 'f64') return `${clean}.0`;
    return clean;
  }
  if (/^-?[0-9][0-9_]*\.[0-9_]*(?:[eE][+-]?[0-9]+)?[fFdD]?$/.test(val)) {
    return val.replace(/[fFdD]$/, '');
  }
  return null;
}

export function defaultValueForRustType(rustType) {
  switch (rustType) {
    case 'bool': return 'false';
    case 'i8':
    case 'i16':
    case 'i32':
    case 'i64': return '0';
    case 'f32':
    case 'f64': return '0.0';
    case 'char': return "'\\0'";
    case 'String': return 'String::new()';
    case '&str': return '""';
    default:
      if (rustType.startsWith('Vec<')) return 'Vec::new()';
      if (rustType.startsWith('Option<')) return 'None';
      if (rustType.startsWith('std::collections::')) return 'Default::default()';
      return 'Default::default()';
  }
}

// Mechanically translate a bounded pure/simple Java or Kotlin expression into Rust.
// Returns { rust, supported } — fails closed (supported: false) if it sees unknown API calls or complex syntax.
export function translateSimpleExpression(expr, { knownIdentifiers = new Set(), returnType = null } = {}) {
  const trimmed = String(expr ?? '').trim();
  if (!trimmed) return { rust: null, supported: false };

  // Direct literal
  const lit = translateLiteralToRust(trimmed, returnType);
  if (lit !== null) return { rust: lit, supported: true };

  // Reject lambdas, new object allocations, method references, casts we can't safely translate
  if (/->|::|\bnew\s+|\binstanceof\b|\bsuper\b|\bthis\./.test(trimmed)) {
    return { rust: null, supported: false };
  }

  // Handle simple ternary: cond ? thenExpr : elseExpr
  if (trimmed.includes('?') && trimmed.includes(':')) {
    let qIdx = -1;
    let cIdx = -1;
    let depth = 0;
    let quote = null;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
      else if (depth === 0 && ch === '?' && qIdx === -1) qIdx = i;
      else if (depth === 0 && ch === ':' && qIdx !== -1 && cIdx === -1) cIdx = i;
    }
    if (qIdx > 0 && cIdx > qIdx) {
      const cond = translateSimpleExpression(trimmed.slice(0, qIdx), { knownIdentifiers });
      const thenPart = translateSimpleExpression(trimmed.slice(qIdx + 1, cIdx), { knownIdentifiers, returnType });
      const elsePart = translateSimpleExpression(trimmed.slice(cIdx + 1), { knownIdentifiers, returnType });
      if (cond.supported && thenPart.supported && elsePart.supported) {
        return { rust: `if ${cond.rust} { ${thenPart.rust} } else { ${elsePart.rust} }`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // Handle Math.max(a, b), Math.min(a, b), Math.abs(a), Math.clamp(v, lo, hi)
  const mathCall = trimmed.match(/^(?:java\.lang\.)?Math\.(max|min|abs|floor|ceil|round|sqrt|clamp)\((.+)\)$/);
  if (mathCall) {
    const op = mathCall[1];
    const args = splitTopLevel(mathCall[2], ',').map((a) => translateSimpleExpression(a, { knownIdentifiers }));
    if (args.every((a) => a.supported)) {
      if ((op === 'max' || op === 'min') && args.length === 2) {
        return { rust: `(${args[0].rust}).${op}(${args[1].rust})`, supported: true };
      }
      if ((op === 'abs' || op === 'floor' || op === 'ceil' || op === 'round' || op === 'sqrt') && args.length === 1) {
        return { rust: `(${args[0].rust}).${op}()`, supported: true };
      }
      if (op === 'clamp' && args.length === 3) {
        return { rust: `(${args[0].rust}).clamp(${args[1].rust}, ${args[2].rust})`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // Handle Optional helpers: Optional.empty(), Optional.of(x), Optional.ofNullable(x)
  const optCall = trimmed.match(/^Optional\.(empty|of|ofNullable)\((.*)\)$/);
  if (optCall) {
    const op = optCall[1];
    const rawArgs = optCall[2].trim();
    if (op === 'empty' && !rawArgs) return { rust: 'None', supported: true };
    if ((op === 'of' || op === 'ofNullable') && rawArgs) {
      const arg = translateSimpleExpression(rawArgs, { knownIdentifiers });
      if (arg.supported) return { rust: `Some(${arg.rust})`, supported: true };
    }
    return { rust: null, supported: false };
  }

  // Handle safe String/Optional zero-arg or single-arg method calls on a known identifier
  const memberCall = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.(length|isEmpty|trim|toLowerCase|toUpperCase|isPresent|contains|startsWith|endsWith|equals|orElse)\((.*)\)$/);
  if (memberCall && knownIdentifiers.has(memberCall[1])) {
    const recv = toSnakeCase(memberCall[1]);
    const method = memberCall[2];
    const rawArgs = memberCall[3].trim();
    if (!rawArgs) {
      if (method === 'length') return { rust: `(${recv}.len() as i32)`, supported: true };
      if (method === 'isEmpty') return { rust: `${recv}.is_empty()`, supported: true };
      if (method === 'trim') return { rust: `${recv}.trim().to_string()`, supported: true };
      if (method === 'toLowerCase') return { rust: `${recv}.to_lowercase()`, supported: true };
      if (method === 'toUpperCase') return { rust: `${recv}.to_uppercase()`, supported: true };
      if (method === 'isPresent') return { rust: `${recv}.is_some()`, supported: true };
    } else {
      const arg = translateSimpleExpression(rawArgs, { knownIdentifiers });
      if (arg.supported) {
        if (method === 'contains') return { rust: `${recv}.contains(${arg.rust})`, supported: true };
        if (method === 'startsWith') return { rust: `${recv}.starts_with(${arg.rust})`, supported: true };
        if (method === 'endsWith') return { rust: `${recv}.ends_with(${arg.rust})`, supported: true };
        if (method === 'equals') return { rust: `(${recv} == ${arg.rust})`, supported: true };
        if (method === 'orElse') return { rust: `${recv}.unwrap_or(${arg.rust})`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // Reject any other function/method calls (e.g., foo.bar(), Minecraft.getInstance())
  if (/[A-Za-z0-9_]\s*\(/.test(trimmed)) {
    return { rust: null, supported: false };
  }

  // Reject dotted member accesses unless they are numeric decimals
  if (/[A-Za-z_]\.[A-Za-z_]/.test(trimmed)) {
    return { rust: null, supported: false };
  }

  // Validate only safe operators, literals, and known identifiers appear
  const withoutStrings = trimmed.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)'/g, '0');
  const idents = withoutStrings.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
  const reserved = new Set(['true', 'false']);
  for (const id of idents) {
    if (reserved.has(id)) continue;
    if (!knownIdentifiers.has(id)) {
      return { rust: null, supported: false };
    }
  }

  // Normalize Java numeric suffixes (1.5f -> 1.5, 10L -> 10)
  let rustExpr = trimmed
    .replace(/\b([0-9][0-9_]*\.[0-9_]+)[fFdD]\b/g, '$1')
    .replace(/\b([0-9][0-9_]*)[lL]\b/g, '$1');

  // Rename identifiers to snake_case when matching known local/param identifiers
  for (const id of [...knownIdentifiers].sort((a, b) => b.length - a.length)) {
    const snake = toSnakeCase(id);
    if (snake !== id) {
      rustExpr = rustExpr.replace(new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), snake);
    }
  }

  return { rust: rustExpr, supported: true };
}

const SYNTHETIC_METHOD_RE = /^(?:access\$\d+|lambda\$|\$values$|\$deserializeLambda\$|.*\$default$)/;
const KOTLIN_INTRINSICS_STMT_RE = /^(?:kotlin\.jvm\.internal\.)?Intrinsics\.(?:checkNotNullParameter|checkNotNullExpressionValue|checkNotNull|checkExpressionValueIsNotNull|checkParameterIsNotNull|areEqual|reifiedOperationMarker)\s*\([^;]*\)\s*;?\s*/;

function stripKotlinIntrinsicsStatements(bodyText) {
  let text = String(bodyText ?? '').trim();
  let changed = true;
  while (changed && text.length > 0) {
    changed = false;
    const m = text.match(KOTLIN_INTRINSICS_STMT_RE);
    if (m && m.index === 0) {
      text = text.slice(m[0].length).trim();
      changed = true;
    }
  }
  return text;
}

function translateSimpleMethodBody(bodyText, { params, returnType, knownFields }) {
  const trimmed = stripKotlinIntrinsicsStatements(bodyText);
  const knownIdentifiers = new Set([
    ...params.map((p) => p.originalName),
    ...knownFields,
  ]);

  // Empty void method
  if (!trimmed && returnType === '()') {
    return { rustBody: '', supported: true, skipReason: null };
  }

  // Single return expression: `return <expr>;`
  const singleReturn = trimmed.match(/^return\s+([^;]+);$/);
  if (singleReturn) {
    const translated = translateSimpleExpression(singleReturn[1], { knownIdentifiers, returnType });
    if (translated.supported) {
      return { rustBody: translated.rust, supported: true, skipReason: null };
    }
    return { rustBody: null, supported: false, skipReason: 'return expression references external or unsupported JVM API' };
  }

  // Kotlin single expression body (without `return`)
  if (!trimmed.includes(';') && !trimmed.includes('{') && !trimmed.includes('\n')) {
    const translated = translateSimpleExpression(trimmed, { knownIdentifiers, returnType });
    if (translated.supported) {
      return { rustBody: translated.rust, supported: true, skipReason: null };
    }
    return { rustBody: null, supported: false, skipReason: 'expression body references external or unsupported API' };
  }

  // Java switch expression return: `return switch (x) { case 1 -> a; default -> b; };`
  const switchReturn = trimmed.match(/^return\s+switch\s*\(([^)]+)\)\s*\{([\s\S]+)\}\s*;$/);
  if (switchReturn) {
    const scrutinee = translateSimpleExpression(switchReturn[1], { knownIdentifiers });
    if (scrutinee.supported) {
      const arms = switchReturn[2]
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
      const rustArms = [];
      let allOk = arms.length > 0;
      for (const arm of arms) {
        const arrow = arm.match(/^(default|case\s+[^-]+)\s*->\s*(.+)$/);
        if (!arrow) { allOk = false; break; }
        const patRaw = arrow[1].trim();
        const rhs = translateSimpleExpression(arrow[2], { knownIdentifiers, returnType });
        if (!rhs.supported) { allOk = false; break; }
        if (patRaw === 'default') {
          rustArms.push(`        _ => ${rhs.rust},`);
        } else {
          const pats = splitTopLevel(patRaw.replace(/^case\s+/, ''), ',').map((p) => translateLiteralToRust(p, null));
          if (pats.some((p) => p === null)) { allOk = false; break; }
          rustArms.push(`        ${pats.join(' | ')} => ${rhs.rust},`);
        }
      }
      if (allOk) {
        return {
          rustBody: `match ${scrutinee.rust} {\n${rustArms.join('\n')}\n    }`,
          supported: true,
          skipReason: null,
        };
      }
    }
    return { rustBody: null, supported: false, skipReason: 'switch expression contains unsupported patterns or external calls' };
  }

  // Guarded if-return followed by fallback return: `if (cond) return a; return b;`
  const ifReturn = trimmed.match(/^if\s*\(([^)]+)\)\s*(?:\{\s*)?return\s+([^;]+);(?:\s*\})?\s*(?:else\s*(?:\{\s*)?)?return\s+([^;]+);(?:\s*\})?$/);
  if (ifReturn) {
    const cond = translateSimpleExpression(ifReturn[1], { knownIdentifiers });
    const thenExpr = translateSimpleExpression(ifReturn[2], { knownIdentifiers, returnType });
    const elseExpr = translateSimpleExpression(ifReturn[3], { knownIdentifiers, returnType });
    if (cond.supported && thenExpr.supported && elseExpr.supported) {
      return {
        rustBody: `if ${cond.rust} {\n        ${thenExpr.rust}\n    } else {\n        ${elseExpr.rust}\n    }`,
        supported: true,
        skipReason: null,
      };
    }
  }

  // Multi-statement sequential pure method: local typed/var declarations, simple assignments, guarded if-returns, final return
  if (!trimmed.includes('{') && !trimmed.includes('}')) {
    const rawStmts = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    if (rawStmts.length >= 2 && rawStmts.length <= 24) {
      const localScope = new Set(knownIdentifiers);
      const rustLines = [];
      let ok = true;
      for (let i = 0; i < rawStmts.length; i += 1) {
        const stmt = rawStmts[i];
        const isLast = i === rawStmts.length - 1;

        const decl = stmt.match(/^(?:final\s+)?(boolean|byte|short|int|long|float|double|char|String|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
        if (decl) {
          const rawType = decl[1];
          const varName = decl[2];
          const mapped = rawType === 'var' ? { rust: null, known: true } : mapTypeToRust(rawType);
          const rhs = translateSimpleExpression(decl[3], { knownIdentifiers: localScope, returnType: mapped.rust });
          if (!rhs.supported) { ok = false; break; }
          localScope.add(varName);
          const rustName = toSnakeCase(varName);
          rustLines.push(mapped.rust ? `let mut ${rustName}: ${mapped.rust} = ${rhs.rust};` : `let mut ${rustName} = ${rhs.rust};`);
          continue;
        }

        const assign = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+=|-=|\*=|\/=|=)\s*(.+)$/);
        if (assign && localScope.has(assign[1])) {
          const rhs = translateSimpleExpression(assign[3], { knownIdentifiers: localScope });
          if (!rhs.supported) { ok = false; break; }
          rustLines.push(`${toSnakeCase(assign[1])} ${assign[2]} ${rhs.rust};`);
          continue;
        }

        const guardRet = stmt.match(/^if\s*\(([^)]+)\)\s*return\s+(.+)$/);
        if (guardRet) {
          const cond = translateSimpleExpression(guardRet[1], { knownIdentifiers: localScope });
          const val = translateSimpleExpression(guardRet[2], { knownIdentifiers: localScope, returnType });
          if (!cond.supported || !val.supported) { ok = false; break; }
          rustLines.push(`if ${cond.rust} { return ${val.rust}; }`);
          continue;
        }

        const ret = stmt.match(/^return\s+(.+)$/);
        if (ret) {
          const val = translateSimpleExpression(ret[1], { knownIdentifiers: localScope, returnType });
          if (!val.supported) { ok = false; break; }
          rustLines.push(isLast ? val.rust : `return ${val.rust};`);
          continue;
        }

        ok = false;
        break;
      }
      if (ok && rustLines.length) {
        return { rustBody: rustLines.join('\n    '), supported: true, skipReason: null };
      }
    }
  }

  return {
    rustBody: null,
    supported: false,
    skipReason: 'method body uses control flow, side effects, or external Minecraft/loader APIs requiring manual Horizon wiring',
  };
}

function extractJavaStructures(clean, relPath) {
  const pkgMatch = clean.match(/^\s*package\s+([A-Za-z0-9_.]+)\s*;/m);
  const pkg = pkgMatch ? pkgMatch[1] : null;
  const imports = [...clean.matchAll(/^\s*import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;/gm)].map((m) => m[1]);

  const constants = [];
  const fields = [];
  const enums = [];
  const records = [];
  const methods = [];
  const registries = [];
  const events = [];
  const commands = [];
  const configs = [];
  const payloads = [];
  const keybinds = [];
  const mixins = [];

  // 1. Mixin target class (supports @Mixin(Foo.class), @Mixin({Foo.class}), and @Mixin(value = {Foo.class}))
  const mixinTargetMatch = clean.match(/@Mixin\s*\(\s*([^)]+)\)/);
  let mixinTarget = null;
  if (mixinTargetMatch) {
    const rawTarget = mixinTargetMatch[1]
      .replace(/^\s*value\s*=\s*/, '')
      .replace(/^\s*\{\s*|\s*\}\s*$/g, '')
      .split(',')[0]
      .replace(/\.class\b/g, '')
      .trim();
    if (rawTarget) mixinTarget = rawTarget;
  }
  if (mixinTarget) {
    const injectorRe = /@(Inject|Redirect|Overwrite|ModifyArg|ModifyArgs|ModifyConstant|ModifyVariable|ModifyExpressionValue|WrapOperation)\s*(?:\(([\s\S]*?)\))?\s*(?:(?:public|private|protected|static|final)\s+)*[A-Za-z0-9_<>[\].?]+\s+([A-Za-z0-9_$]+)\s*\(/g;
    for (const match of clean.matchAll(injectorRe)) {
      const kind = match[1];
      const args = match[2] || '';
      const handler = match[3];
      if (SYNTHETIC_METHOD_RE.test(handler)) continue;
      const methodMatch = args.match(/method\s*=\s*(?:\{\s*)?"([^"]+)"/);
      const atMatch = args.match(/(?:\{\s*)?@?(?:[A-Za-z0-9_.]+\.)?At\s*\(\s*(?:value\s*=\s*)?"([^"]+)"/);
      const cancellable = /cancellable\s*=\s*true/.test(args);
      mixins.push({
        file: relPath,
        target: mixinTarget,
        kind,
        handler,
        method: methodMatch ? methodMatch[1] : null,
        at: atMatch ? atMatch[1] : null,
        cancellable,
      });
    }
  }

  // 2. Java records: `public record Foo(int x, String name) { ... }`
  const recordRe = /(?:public\s+|private\s+|protected\s+)?record\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g;
  for (const match of clean.matchAll(recordRe)) {
    const name = match[1];
    const params = splitTopLevel(match[2], ',').map((p) => {
      const tokens = p.replace(/@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*/g, '').trim().split(/\s+/);
      if (tokens.length < 2) return null;
      const fieldName = tokens[tokens.length - 1];
      const rawType = tokens.slice(0, -1).join(' ');
      const mapped = mapTypeToRust(rawType);
      return {
        originalName: fieldName,
        rustName: toSnakeCase(fieldName),
        rawType,
        rustType: mapped.rust,
        knownType: mapped.known,
        defaultValue: defaultValueForRustType(mapped.rust),
      };
    }).filter(Boolean);
    records.push({ file: relPath, name, rustName: toPascalCase(name), fields: params });
  }

  // 3. Java enums: `public enum Foo { A, B, C; }`
  const enumRe = /(?:public\s+|private\s+|protected\s+)?enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:implements\s+[^{]+)?\{/g;
  for (const match of clean.matchAll(enumRe)) {
    const name = match[1];
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingBrace(clean, openIdx);
    if (closeIdx === -1) continue;
    const body = clean.slice(openIdx + 1, closeIdx);
    const variantSection = body.split(';')[0];
    const variants = splitTopLevel(variantSection, ',')
      .map((entry) => entry.replace(/@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*/g, '').trim())
      .map((entry) => entry.match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1] ?? null)
      .filter(Boolean)
      .map((v) => ({ originalName: v, rustName: toPascalCase(v) }));
    if (variants.length) {
      enums.push({ file: relPath, name, rustName: toPascalCase(name), variants });
    }
  }

  // 4. Static final constants (primitive & String)
  const constRe = /(?:public|private|protected)?\s*static\s+final\s+(boolean|byte|short|int|long|float|double|char|String)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;]+);/g;
  for (const match of clean.matchAll(constRe)) {
    const rawType = match[1];
    const name = match[2];
    const rawValue = match[3].trim();
    const mapped = mapTypeToRust(rawType, { forConst: true });
    const rustValue = translateLiteralToRust(rawValue, mapped.rust);
    if (rustValue !== null) {
      constants.push({
        file: relPath,
        originalName: name,
        rustName: toScreamingSnake(name),
        rawType,
        rustType: mapped.rust,
        rustValue,
      });
    }
  }

  // 5. Simple typed config / state fields (e.g. `private static boolean showHud = true;`)
  const fieldRe = /(?:public|private|protected)\s+(?:static\s+)?(boolean|byte|short|int|long|float|double|String)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;]+);/g;
  const constNames = new Set(constants.map((c) => c.originalName));
  for (const match of clean.matchAll(fieldRe)) {
    const rawType = match[1];
    const name = match[2];
    if (constNames.has(name)) continue;
    const rawValue = match[3].trim();
    const mapped = mapTypeToRust(rawType);
    const rustValue = translateLiteralToRust(rawValue, mapped.rust);
    if (rustValue !== null) {
      fields.push({
        file: relPath,
        originalName: name,
        rustName: toSnakeCase(name),
        rawType,
        rustType: mapped.rust,
        defaultValue: rustValue,
      });
    }
  }

  // 6. Registry registrations (Fabric & Forge/NeoForge)
  const fabricRegRe = /Registry\.register\(\s*Registries\.([A-Z_]+)\s*,\s*(?:new\s+ResourceLocation|Identifier\.of|ResourceLocation\.fromNamespaceAndPath)\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*\)/g;
  for (const match of clean.matchAll(fabricRegRe)) {
    registries.push({
      file: relPath,
      loader: 'fabric',
      registry: match[1].toLowerCase(),
      namespace: match[2],
      id: match[3],
    });
  }
  const deferredRegRe = /([A-Za-z0-9_]+)\.register\(\s*"([a-z0-9_/-]+)"\s*,/g;
  if (/DeferredRegister/.test(clean)) {
    const deferredKinds = new Map();
    for (const def of clean.matchAll(/([A-Za-z0-9_]+)\s*=\s*DeferredRegister\.create\(\s*(?:Registries|ForgeRegistries|BuiltInRegistries)\.([A-Z_]+)/g)) {
      deferredKinds.set(def[1], def[2].toLowerCase());
    }
    for (const match of clean.matchAll(deferredRegRe)) {
      const regVar = match[1];
      if (!deferredKinds.has(regVar)) continue;
      registries.push({
        file: relPath,
        loader: 'forge-neoforge',
        registry: deferredKinds.get(regVar),
        namespace: null,
        id: match[2],
      });
    }
  }

  // 7. Events (Fabric callbacks & Forge/NeoForge @SubscribeEvent)
  const fabricEventRe = /\b(ClientTickEvents|ServerTickEvents|PlayerBlockBreakEvents|AttackBlockCallback|UseBlockCallback|UseItemCallback|HudRenderCallback|ServerLifecycleEvents|ServerPlayConnectionEvents|CommandRegistrationCallback|EntityLoadEvents)\.(EVENT|AFTER|BEFORE|END_CLIENT_TICK|START_CLIENT_TICK|END_SERVER_TICK|START_SERVER_TICK|SERVER_STARTED|SERVER_STOPPING|JOIN|DISCONNECT)\.register\s*\(/g;
  for (const match of clean.matchAll(fabricEventRe)) {
    events.push({
      file: relPath,
      loader: 'fabric',
      event: `${match[1]}.${match[2]}`,
      handler: null,
    });
  }
  const subscribeEventRe = /@SubscribeEvent(?:\([^)]*\))?\s*(?:public|private|protected)?\s*(?:static\s+)?void\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*([A-Za-z0-9_.]+)\s+[A-Za-z_][A-Za-z0-9_]*\s*\)/g;
  for (const match of clean.matchAll(subscribeEventRe)) {
    events.push({
      file: relPath,
      loader: 'forge-neoforge',
      event: match[2],
      handler: match[1],
    });
  }

  // 8. Brigadier Commands
  const cmdRe = /(?:LiteralArgumentBuilder|Commands)\.literal\(\s*"([^"]+)"\s*\)/g;
  for (const match of clean.matchAll(cmdRe)) {
    commands.push({ file: relPath, name: match[1] });
  }

  // 9. Config libraries / builders
  if (/YetAnotherConfigLib|AutoConfig|ClothConfig|ModConfigSpec|ForgeConfigSpec/.test(clean) || /Config\.java$/i.test(relPath)) {
    const titleMatch = clean.match(/\.title\(\s*"([^"]+)"\s*\)/);
    const categories = [...clean.matchAll(/\.name\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);
    configs.push({
      file: relPath,
      title: titleMatch ? titleMatch[1] : null,
      categories: [...new Set(categories)].sort(),
      fields: fields.filter((f) => f.file === relPath),
    });
  }

  // 10. Networking payloads
  const payloadRe = /PayloadTypeRegistry\.(playC2S|playS2C|configurationC2S|configurationS2C)\(\)\.register\(\s*([A-Za-z0-9_.]+)/g;
  for (const match of clean.matchAll(payloadRe)) {
    payloads.push({
      file: relPath,
      direction: match[1],
      typeRef: match[2],
    });
  }

  // 11. Keybindings
  const keyRe = /new\s+KeyMapping\(\s*"([^"]+)"/g;
  for (const match of clean.matchAll(keyRe)) {
    keybinds.push({ file: relPath, translationKey: match[1] });
  }

  // 12. Methods (check if pure/mechanically transpilable; supports generic return types, multi-line annotations, throws clauses, and skips synthetic/bridge/lambda artifacts)
  const knownFieldNames = new Set([...fields.map((f) => f.originalName), ...constants.map((c) => c.originalName)]);
  const methodRe = /(?:@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*)*(public|private|protected)\s+((?:static|final|synchronized|default|abstract)\s+)*([A-Za-z_][A-Za-z0-9_.]*(?:<[^;{}]+>)?(?:\[\])*)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;
  const seenMethodOffsets = new Set();
  for (const match of clean.matchAll(methodRe)) {
    const modStr = match[2] || '';
    const rawReturnType = match[3].trim();
    const name = match[4];
    if (SYNTHETIC_METHOD_RE.test(name)) continue;
    if (['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'record', 'class', 'interface', 'enum'].includes(name)) continue;
    if (['record', 'class', 'interface', 'enum', 'return', 'new', 'throw'].includes(rawReturnType)) continue;
    const openIdx = match.index + match[0].length - 1;
    if (seenMethodOffsets.has(openIdx)) continue;
    seenMethodOffsets.add(openIdx);
    const rawParams = match[5].trim();
    const closeIdx = findMatchingBrace(clean, openIdx);
    if (closeIdx === -1) continue;
    const body = clean.slice(openIdx + 1, closeIdx);

    const parsedParams = rawParams
      ? splitTopLevel(rawParams, ',').map((p) => {
          const tokens = p.replace(/@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*/g, '').replace(/\bfinal\b/g, '').trim().split(/\s+/);
          if (tokens.length < 2) return null;
          const pName = tokens[tokens.length - 1];
          const pType = tokens.slice(0, -1).join(' ');
          const mapped = mapTypeToRust(pType);
          return { originalName: pName, rustName: toSnakeCase(pName), rawType: pType, rustType: mapped.rust, knownType: mapped.known };
        }).filter(Boolean)
      : [];

    const retMapped = mapTypeToRust(rawReturnType);
    const allParamsKnown = parsedParams.every((p) => p.knownType);
    const translated = allParamsKnown && retMapped.known
      ? translateSimpleMethodBody(body, { params: parsedParams, returnType: retMapped.rust, knownFields: knownFieldNames })
      : { rustBody: null, supported: false, skipReason: 'method signature uses Minecraft or external Java types' };

    methods.push({
      file: relPath,
      originalName: name,
      rustName: toSnakeCase(name),
      isStatic: /\bstatic\b/.test(modStr),
      rawReturnType,
      params: parsedParams,
      returnType: retMapped.rust,
      transpiled: translated.supported,
      rustBody: translated.rustBody,
      skipReason: translated.skipReason ?? null,
    });
  }

  const staticImports = [...clean.matchAll(/^\s*import\s+static\s+([A-Za-z0-9_.*]+)\s*;/gm)].map((m) => m[1]);
  const types = extractTypeDeclarations(clean, relPath, 'java');

  return {
    file: relPath,
    language: 'java',
    packageName: pkg,
    imports,
    staticImports,
    types,
    constants,
    fields,
    enums,
    records,
    methods,
    registries,
    events,
    commands,
    configs,
    payloads,
    keybinds,
    mixins,
  };
}

function extractKotlinStructures(clean, relPath) {
  const pkgMatch = clean.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
  const pkg = pkgMatch ? pkgMatch[1] : null;
  const imports = [...clean.matchAll(/^\s*import\s+([A-Za-z0-9_.*]+)/gm)].map((m) => m[1]);

  const constants = [];
  const fields = [];
  const enums = [];
  const records = [];
  const methods = [];

  // Kotlin `data class Foo(val x: Int = 1, val name: String = "a")`
  const dataClassRe = /data\s+class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/g;
  for (const match of clean.matchAll(dataClassRe)) {
    const name = match[1];
    const params = splitTopLevel(match[2], ',').map((p) => {
      const m = p.trim().match(/^(?:val|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z0-9_.<>?]+)(?:\s*=\s*(.+))?$/);
      if (!m) return null;
      const mapped = mapTypeToRust(m[2]);
      const lit = m[3] ? translateLiteralToRust(m[3], mapped.rust) : null;
      return {
        originalName: m[1],
        rustName: toSnakeCase(m[1]),
        rawType: m[2],
        rustType: mapped.rust,
        knownType: mapped.known,
        defaultValue: lit ?? defaultValueForRustType(mapped.rust),
      };
    }).filter(Boolean);
    records.push({ file: relPath, name, rustName: toPascalCase(name), fields: params });
  }

  // Kotlin `enum class Foo { A, B }`
  const enumRe = /enum\s+class\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?\s*\{/g;
  for (const match of clean.matchAll(enumRe)) {
    const name = match[1];
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingBrace(clean, openIdx);
    if (closeIdx === -1) continue;
    const body = clean.slice(openIdx + 1, closeIdx).split(';')[0];
    const variants = splitTopLevel(body, ',')
      .map((entry) => entry.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)/)?.[1] ?? null)
      .filter(Boolean)
      .map((v) => ({ originalName: v, rustName: toPascalCase(v) }));
    if (variants.length) {
      enums.push({ file: relPath, name, rustName: toPascalCase(name), variants });
    }
  }

  // Kotlin `const val FOO: String = "bar"` or `const val MAX = 10`
  const constRe = /\bconst\s+val\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*([A-Za-z0-9_]+))?\s*=\s*([^\n;]+)/g;
  for (const match of clean.matchAll(constRe)) {
    const name = match[1];
    const rawVal = match[3].trim();
    let rawType = match[2] || null;
    if (!rawType) {
      if (rawVal === 'true' || rawVal === 'false') rawType = 'Boolean';
      else if (/^"/.test(rawVal)) rawType = 'String';
      else if (/\./.test(rawVal)) rawType = 'Double';
      else if (/^-?[0-9]+$/.test(rawVal)) rawType = 'Int';
    }
    if (!rawType) continue;
    const mapped = mapTypeToRust(rawType, { forConst: true });
    const rustValue = translateLiteralToRust(rawVal, mapped.rust);
    if (rustValue !== null) {
      constants.push({
        file: relPath,
        originalName: name,
        rustName: toScreamingSnake(name),
        rawType,
        rustType: mapped.rust,
        rustValue,
      });
    }
  }

  // Kotlin single-expression or block functions: `fun add(a: Int, b: Int): Int = a + b`
  const funExprRe = /\bfun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*:\s*([A-Za-z0-9_.<>?]+)\s*=\s*([^\n]+)/g;
  const knownFields = new Set(constants.map((c) => c.originalName));
  for (const match of clean.matchAll(funExprRe)) {
    const name = match[1];
    const parsedParams = splitTopLevel(match[2], ',').map((p) => {
      const pm = p.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([A-Za-z0-9_.<>?]+)$/);
      if (!pm) return null;
      const mapped = mapTypeToRust(pm[2]);
      return { originalName: pm[1], rustName: toSnakeCase(pm[1]), rawType: pm[2], rustType: mapped.rust, knownType: mapped.known };
    }).filter(Boolean);
    const retMapped = mapTypeToRust(match[3]);
    const translated = parsedParams.every((p) => p.knownType) && retMapped.known
      ? translateSimpleMethodBody(match[4], { params: parsedParams, returnType: retMapped.rust, knownFields })
      : { rustBody: null, supported: false, skipReason: 'function signature uses Minecraft or external Kotlin types' };
    methods.push({
      file: relPath,
      originalName: name,
      rustName: toSnakeCase(name),
      isStatic: true,
      params: parsedParams,
      returnType: retMapped.rust,
      transpiled: translated.supported,
      rustBody: translated.rustBody,
      skipReason: translated.skipReason ?? null,
    });
  }

  const types = extractTypeDeclarations(clean, relPath, 'kotlin');

  return {
    file: relPath,
    language: 'kotlin',
    packageName: pkg,
    imports,
    staticImports: [],
    types,
    constants,
    fields,
    enums,
    records,
    methods,
    registries: [],
    events: [],
    commands: [],
    configs: [],
    payloads: [],
    keybinds: [],
    mixins: [],
  };
}

/**
 * Recursive-descent parser for Java/Kotlin generic types such as `Map<String, List<BlockPos>>`.
 */
export function parseGenericType(raw) {
  const trimmed = String(raw ?? '').trim().replace(/\?$/, '');
  if (!trimmed) return { name: '', raw: '', args: [] };
  const angleIdx = trimmed.indexOf('<');
  if (angleIdx === -1 || !trimmed.endsWith('>')) {
    return { name: trimmed, raw: trimmed, args: [] };
  }
  const name = trimmed.slice(0, angleIdx).trim();
  const inner = trimmed.slice(angleIdx + 1, -1);
  const args = splitTopLevel(inner, ',').map((part) => parseGenericType(part));
  return { name, raw: trimmed, args };
}

/**
 * Deterministic bounded lexer producing `{ kind, value, line }` tokens while skipping comments and whitespace.
 */
export function tokenizeModSource(source, { maxTokens = TREE_SITTER_LIMITS.maxTokens } = {}) {
  const text = String(source ?? '').replace(/\r\n/g, '\n');
  const tokens = [];
  let i = 0;
  let line = 1;
  const twoCharOps = new Set(['->', '::', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '<<', '>>', '?.', '?:', '..']);

  while (i < text.length && tokens.length < maxTokens) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '\n') { line += 1; i += 1; continue; }
    if (/\s/.test(ch)) { i += 1; continue; }

    // Line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i += 1;
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }
    // Triple-quoted string
    if (ch === '"' && next === '"' && text[i + 2] === '"') {
      const startLine = line;
      let val = '"""';
      i += 3;
      while (i < text.length) {
        if (text[i] === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
          val += '"""';
          i += 3;
          break;
        }
        if (text[i] === '\n') line += 1;
        val += text[i];
        i += 1;
      }
      tokens.push({ kind: 'string', value: val, line: startLine });
      continue;
    }
    // Normal string or char
    if (ch === '"' || ch === "'") {
      const startLine = line;
      const quote = ch;
      let val = ch;
      i += 1;
      while (i < text.length) {
        const c = text[i];
        val += c;
        i += 1;
        if (c === '\n') line += 1;
        if (c === '\\' && i < text.length) {
          val += text[i];
          if (text[i] === '\n') line += 1;
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      tokens.push({ kind: quote === '"' ? 'string' : 'char', value: val, line: startLine });
      continue;
    }
    // Annotation token
    if (ch === '@' && /[A-Za-z_]/.test(next ?? '')) {
      let val = '@';
      i += 1;
      while (i < text.length && /[A-Za-z0-9_.]/.test(text[i])) {
        val += text[i];
        i += 1;
      }
      tokens.push({ kind: 'annotation', value: val, line });
      continue;
    }
    // Identifier
    if (/[A-Za-z_$]/.test(ch)) {
      let val = ch;
      i += 1;
      while (i < text.length && /[A-Za-z0-9_$]/.test(text[i])) {
        val += text[i];
        i += 1;
      }
      tokens.push({ kind: 'ident', value: val, line });
      continue;
    }
    // Number literal
    if (/[0-9]/.test(ch)) {
      let val = ch;
      i += 1;
      while (i < text.length && /[0-9a-fA-FxXbB._lLfFdD]/.test(text[i])) {
        val += text[i];
        i += 1;
      }
      tokens.push({ kind: 'number', value: val, line });
      continue;
    }
    // Two-character operators
    if (next && twoCharOps.has(ch + next)) {
      tokens.push({ kind: 'op', value: ch + next, line });
      i += 2;
      continue;
    }
    tokens.push({ kind: 'punct', value: ch, line });
    i += 1;
  }
  return tokens;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function splitSuperTypes(raw) {
  return splitTopLevel(String(raw ?? '').trim(), ',')
    .map((entry) => entry.replace(/\([^)]*\)\s*$/, '').trim())
    .filter(Boolean);
}

/**
 * Recursive-descent type declaration extractor supporting nested/inner classes,
 * interfaces, enums, records, and Kotlin data classes/objects/companion objects.
 */
function extractTypeDeclarations(clean, relPath, language, parentType = null, offsetLine = 1) {
  const results = [];
  const pattern = language === 'kotlin'
    ? /((?:@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*)*)((?:(?:public|private|protected|internal|open|abstract|sealed|final|inner)\s+)*)(companion\s+object|object|data\s+class|enum\s+class|interface|class)(?:\s+([A-Za-z_][A-Za-z0-9_]*))?(?:<[^>{}\n]+>)?(?:\s*\([^)]*\))?(?:\s*:\s*([^{\n]+))?\s*(\{)?/g
    : /((?:@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*)*)((?:(?:public|private|protected|static|final|abstract|sealed|non-sealed|strictfp)\s+)*)(record|enum|interface|class)\s+([A-Za-z_][A-Za-z0-9_]*)(?:<[^>{}\n]+>)?(?:\s*\([^)]*\))?(?:\s+extends\s+([A-Za-z0-9_.,<>\s]+?))?(?:\s+implements\s+([A-Za-z0-9_.,<>\s]+?))?(?:\s+permits\s+[A-Za-z0-9_.,<>\s]+?)?\s*\{/g;

  let match;
  while ((match = pattern.exec(clean)) !== null) {
    const rawAnnotations = match[1] || '';
    const rawMods = (match[2] || '').trim();
    const rawKind = match[3].replace(/\s+/g, ' ');
    const name = match[4] || (rawKind === 'companion object' ? 'Companion' : null);
    if (!name) continue;
    // Skip Java `.class` literal tokens or Kotlin keyword false matches
    if (name === 'if' || name === 'for' || name === 'while') continue;

    const annotations = [...rawAnnotations.matchAll(/@([A-Za-z0-9_.]+)/g)].map((a) => a[1]);
    const modifiers = rawMods ? rawMods.split(/\s+/).filter(Boolean) : [];
    const line = offsetLine + lineNumberAt(clean, match.index) - 1;

    let extendsList = [];
    let implementsList = [];
    if (language === 'kotlin') {
      const supers = match[5] ? splitSuperTypes(match[5]) : [];
      extendsList = supers;
    } else {
      extendsList = match[5] ? splitSuperTypes(match[5]) : [];
      implementsList = match[6] ? splitSuperTypes(match[6]) : [];
    }

    const entry = {
      file: relPath,
      kind: rawKind,
      name,
      parentType,
      modifiers,
      annotations,
      extends: extendsList,
      implements: implementsList,
      line,
    };
    results.push(entry);

    const hasBrace = language === 'kotlin' ? Boolean(match[6]) : true;
    if (hasBrace) {
      const openIdx = match.index + match[0].length - 1;
      const closeIdx = findMatchingBrace(clean, openIdx);
      if (closeIdx > openIdx) {
        const innerBody = clean.slice(openIdx + 1, closeIdx);
        const qualifiedParent = parentType ? `${parentType}.${name}` : name;
        const innerLineOffset = offsetLine + lineNumberAt(clean, openIdx) - 1;
        const nested = extractTypeDeclarations(innerBody, relPath, language, qualifiedParent, innerLineOffset);
        results.push(...nested);
        pattern.lastIndex = closeIdx + 1;
      }
    }
  }
  return results;
}

/**
 * Optional bounded external `tree-sitter` CLI adapter. Never executes target source.
 * Falls back cleanly to `"builtin"` when the binary, grammar, or timeout fails.
 */
export function runTreeSitterAdapter(source, relPath, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : TREE_SITTER_LIMITS.timeoutMs;
  const maxSourceBytes = Number.isFinite(options.maxSourceBytes) ? options.maxSourceBytes : TREE_SITTER_LIMITS.maxSourceBytes;
  const maxOutputBytes = Number.isFinite(options.maxOutputBytes) ? options.maxOutputBytes : TREE_SITTER_LIMITS.maxOutputBytes;
  const byteLen = Buffer.byteLength(String(source ?? ''), 'utf8');
  if (byteLen > maxSourceBytes) {
    return { ok: false, cst: null, reason: `source exceeds maxSourceBytes (${maxSourceBytes})`, backend: 'builtin' };
  }

  const configuredBin = options.treeSitterBin ?? process.env.HORIZON_TREE_SITTER_BIN ?? null;
  const bin = configuredBin && exists(configuredBin) ? configuredBin : executableOnPath('tree-sitter', options.env ?? process.env);
  if (!bin && typeof options.treeSitterRunner !== 'function') {
    return {
      ok: false,
      cst: null,
      reason: 'tree-sitter binary not found',
      backend: 'builtin',
      fallback: {
        mode: 'java-ast',
        missingTool: 'tree-sitter',
      },
    };
  }

  if (typeof options.treeSitterRunner === 'function') {
    try {
      const res = options.treeSitterRunner({ source, relPath, bin, grammarDir: options.treeSitterGrammarDir ?? null, timeoutMs });
      if (res && res.ok) {
        return { ok: true, cst: String(res.cst ?? '').slice(0, maxOutputBytes), reason: null, backend: 'tree-sitter' };
      }
      return { ok: false, cst: null, reason: res?.reason ?? 'tree-sitter runner declined', backend: 'builtin' };
    } catch (err) {
      return { ok: false, cst: null, reason: `tree-sitter runner error: ${err.message}`, backend: 'builtin' };
    }
  }

  const ext = /\.kt$/i.test(relPath) ? '.kt' : '.java';
  let tmpDir = null;
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-ts-'));
    const tmpFile = path.join(tmpDir, `input${ext}`);
    fs.writeFileSync(tmpFile, String(source ?? ''), 'utf8');
    const args = ['parse', tmpFile, '--quiet'];
    const grammarDir = options.treeSitterGrammarDir ?? process.env.HORIZON_TREE_SITTER_GRAMMAR_DIR ?? null;
    if (grammarDir && exists(grammarDir)) {
      args.push('--scope', ext === '.kt' ? 'source.kotlin' : 'source.java');
    }
    const res = spawnSync(bin, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: maxOutputBytes,
      env: options.env ?? process.env,
    });
    if (res.error?.code === 'ETIMEDOUT') {
      return { ok: false, cst: null, reason: `tree-sitter timed out after ${timeoutMs} ms`, backend: 'builtin' };
    }
    if (res.error) {
      return { ok: false, cst: null, reason: `tree-sitter spawn error: ${res.error.code ?? res.error.message}`, backend: 'builtin' };
    }
    if (res.status !== 0) {
      return { ok: false, cst: null, reason: `tree-sitter exited with status ${res.status}`, backend: 'builtin' };
    }
    return {
      ok: true,
      cst: String(res.stdout ?? '').slice(0, maxOutputBytes),
      reason: null,
      backend: 'tree-sitter',
    };
  } catch (err) {
    return { ok: false, cst: null, reason: `tree-sitter adapter failed: ${err.message}`, backend: 'builtin' };
  } finally {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  }
}

export function parseModSourceFile(source, relPath, options = {}) {
  const requested = options.parserBackend ?? 'builtin';
  if (!PARSER_BACKENDS.includes(requested)) {
    throw new Error(`Invalid parser backend "${requested}". Expected one of: ${PARSER_BACKENDS.join(', ')}`);
  }

  let parserBackendUsed = 'builtin';
  let parserFallbackReason = null;
  let treeSitterCst = null;

  if (requested === 'tree-sitter' || requested === 'auto') {
    const adapter = runTreeSitterAdapter(source, relPath, options);
    if (adapter.ok) {
      parserBackendUsed = 'tree-sitter';
      treeSitterCst = adapter.cst;
    } else {
      parserBackendUsed = 'builtin';
      parserFallbackReason = adapter.reason;
    }
  }

  const clean = stripCommentsPreservingStrings(source);
  const tokens = tokenizeModSource(source);
  const lambdas = tokens.filter((t) => t.kind === 'op' && t.value === '->').length;
  const hasSwitchExpressions = /\bswitch\s*\(/.test(clean) && clean.includes('->');
  const hasPatternInstanceof = /\binstanceof\s+[A-Z][A-Za-z0-9_<>[\].]*\s+[a-z_][A-Za-z0-9_]*/.test(clean);

  const base = /\.kt$/i.test(relPath)
    ? extractKotlinStructures(clean, relPath)
    : extractJavaStructures(clean, relPath);

  return {
    irVersion: AST_IR_SCHEMA_VERSION,
    parserBackendRequested: requested,
    parserBackendUsed,
    parserFallbackReason,
    ...(treeSitterCst !== null ? { treeSitterCst } : {}),
    tokenCount: tokens.length,
    lambdas,
    hasSwitchExpressions,
    hasPatternInstanceof,
    ...base,
  };
}
