// Deterministic statement-level Java/Kotlin -> Rust code generator.
// Covers control flow, switch/match, Option/Result idioms, collections, streams,
// Math/Mth & Vec3/BlockPos helpers, and POJO/data-class struct + impl emission.
// Fails closed on reflection, try/catch, concurrency, or unknown external calls.
// Avoids std::thread, std::fs, and std::net for Wasm/Native target compatibility.

import {
  defaultValueForRustType,
  mapTypeToRust,
  splitTopLevel,
  toPascalCase,
  toSnakeCase,
  translateLiteralToRust,
  translateSimpleExpression,
} from './java-ast.mjs';

const UNSUPPORTED_PATTERNS = [
  /\bClass\.forName\b/,
  /\.getDeclaredMethod\b/,
  /\.getDeclaredField\b/,
  /\bjava\.lang\.reflect\b/,
  /\btry\s*\{/,
  /\bcatch\s*\(/,
  /\bfinally\s*\{/,
  /\bthrow\s+/,
  /\bsynchronized\s*\(/,
  /\bnew\s+Thread\b/,
  /\bCompletableFuture\b/,
  /\bExecutors\b/,
  /\bjava\.io\./,
  /\bjava\.nio\./,
  /\bjava\.net\./,
];

function findMatchingChar(text, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function containsUnsupportedConstruct(text) {
  return UNSUPPORTED_PATTERNS.some((re) => re.test(text));
}

function translateLambdaPredicate(rawLambda, fallbackParam = 'item') {
  const m = String(rawLambda ?? '').trim().match(/^\(?([A-Za-z_][A-Za-z0-9_]*)\)?\s*->\s*(.+)$/);
  if (!m) return null;
  const param = m[1];
  const bodyRaw = m[2].trim();
  const bodyScope = new Set([param, fallbackParam]);
  const translated = translateExpression(bodyRaw, { knownIdentifiers: bodyScope });
  if (!translated.supported) return null;
  return { param: toSnakeCase(param), body: translated.rust };
}

/**
 * Translate a Java/Kotlin expression into Rust, extending `translateSimpleExpression`
 * with `Mth.*`, `Math.sin/cos`, `Optional.*`, collection idioms, simple streams,
 * and `Vec3`/`BlockPos` arithmetic helpers. Fails closed if unsupported.
 */
export function translateExpression(expr, { knownIdentifiers = new Set(), returnType = null } = {}) {
  const trimmed = String(expr ?? '').trim();
  if (!trimmed) return { rust: null, supported: false };
  if (containsUnsupportedConstruct(trimmed)) return { rust: null, supported: false };

  // 1. Mth.clamp / Mth.lerp / Mth.floor / Mth.ceil / Mth.abs / Mth.sqrt / Mth.sin / Mth.cos / Math.sin / Math.cos
  const mthMatch = trimmed.match(/^(?:Mth|(?:java\.lang\.)?Math)\.(clamp|lerp|floor|ceil|abs|min|max|sqrt|sin|cos)\((.+)\)$/);
  if (mthMatch) {
    const op = mthMatch[1];
    const args = splitTopLevel(mthMatch[2], ',').map((a) => translateExpression(a, { knownIdentifiers }));
    if (args.every((a) => a.supported)) {
      if (op === 'clamp' && args.length === 3) {
        return { rust: `(${args[0].rust}).clamp(${args[1].rust}, ${args[2].rust})`, supported: true };
      }
      if (op === 'lerp' && args.length === 3) {
        // Mth.lerp(delta, start, end) -> start + delta * (end - start)
        return { rust: `((${args[1].rust}) + (${args[0].rust}) * ((${args[2].rust}) - (${args[1].rust})))`, supported: true };
      }
      if ((op === 'min' || op === 'max') && args.length === 2) {
        return { rust: `(${args[0].rust}).${op}(${args[1].rust})`, supported: true };
      }
      if (['floor', 'ceil', 'abs', 'sqrt', 'sin', 'cos'].includes(op) && args.length === 1) {
        return { rust: `(${args[0].rust}).${op}()`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // 2. Optional.of/ofNullable/empty and chained .map(...).orElse(...)
  const optChain = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.map\((.+?)\)\.orElse\((.+)\)$/);
  if (optChain && knownIdentifiers.has(optChain[1])) {
    const recv = toSnakeCase(optChain[1]);
    const lam = translateLambdaPredicate(optChain[2]);
    const fallback = translateExpression(optChain[3], { knownIdentifiers, returnType });
    if (lam && fallback.supported) {
      return { rust: `${recv}.map(|${lam.param}| ${lam.body}).unwrap_or(${fallback.rust})`, supported: true };
    }
    return { rust: null, supported: false };
  }

  const optMap = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.map\((.+)\)$/);
  if (optMap && knownIdentifiers.has(optMap[1])) {
    const recv = toSnakeCase(optMap[1]);
    const lam = translateLambdaPredicate(optMap[2]);
    if (lam) {
      return { rust: `${recv}.map(|${lam.param}| ${lam.body})`, supported: true };
    }
    return { rust: null, supported: false };
  }

  const optFactory = trimmed.match(/^Optional\.(of|ofNullable|empty)\((.*)\)$/);
  if (optFactory) {
    const op = optFactory[1];
    const rawArgs = optFactory[2].trim();
    if (op === 'empty' && !rawArgs) return { rust: 'None', supported: true };
    if ((op === 'of' || op === 'ofNullable') && rawArgs) {
      const inner = translateExpression(rawArgs, { knownIdentifiers });
      if (inner.supported) return { rust: `Some(${inner.rust})`, supported: true };
    }
    return { rust: null, supported: false };
  }

  // 3. Stream pipeline: `xs.stream().filter(p -> ...).map(x -> ...).toList()`
  const streamMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.stream\(\)((?:\.(?:filter|map)\([^)]*\))+)\.(toList|count)\(\)$/);
  if (streamMatch && knownIdentifiers.has(streamMatch[1])) {
    const recv = toSnakeCase(streamMatch[1]);
    const opsRaw = streamMatch[2];
    const terminal = streamMatch[3];
    const opRe = /\.(filter|map)\(([^)]*)\)/g;
    const stages = [];
    let ok = true;
    for (const m of opsRaw.matchAll(opRe)) {
      const lam = translateLambdaPredicate(m[2]);
      if (!lam) { ok = false; break; }
      if (m[1] === 'filter') {
        stages.push(`.filter(|${lam.param}| ${lam.body})`);
      } else {
        stages.push(`.map(|${lam.param}| ${lam.body})`);
      }
    }
    if (ok && stages.length > 0) {
      const end = terminal === 'count' ? '.count() as i64' : '.collect::<Vec<_>>()';
      return { rust: `${recv}.iter()${stages.join('')}${end}`, supported: true };
    }
    return { rust: null, supported: false };
  }

  // 4. Collection idioms: size, isEmpty, add, get, contains, put, getOrDefault
  const collMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.(size|isEmpty|add|get|contains|containsKey|put|getOrDefault)\((.*)\)$/);
  if (collMatch && knownIdentifiers.has(collMatch[1])) {
    const recv = toSnakeCase(collMatch[1]);
    const method = collMatch[2];
    const rawArgs = collMatch[3].trim();
    const args = rawArgs ? splitTopLevel(rawArgs, ',').map((a) => translateExpression(a, { knownIdentifiers })) : [];
    if (args.every((a) => a.supported)) {
      if (method === 'size' && args.length === 0) return { rust: `(${recv}.len() as i32)`, supported: true };
      if (method === 'isEmpty' && args.length === 0) return { rust: `${recv}.is_empty()`, supported: true };
      if (method === 'add' && args.length === 1) return { rust: `${recv}.push(${args[0].rust})`, supported: true };
      if (method === 'get' && args.length === 1) return { rust: `${recv}.get(&${args[0].rust})`, supported: true };
      if ((method === 'contains' || method === 'containsKey') && args.length === 1) {
        return { rust: `${recv}.contains(&${args[0].rust})`, supported: true };
      }
      if (method === 'put' && args.length === 2) {
        return { rust: `${recv}.insert(${args[0].rust}, ${args[1].rust})`, supported: true };
      }
      if (method === 'getOrDefault' && args.length === 2) {
        return { rust: `${recv}.get(&${args[0].rust}).cloned().unwrap_or(${args[1].rust})`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // 5. Vec3 / BlockPos helpers: `.offset(dx, dy, dz)`, `.add(x, y, z)`, `.scale(s)`, `.lengthSqr()`
  const vecMatch = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\.(offset|add|scale|lengthSqr)\((.*)\)$/);
  if (vecMatch && knownIdentifiers.has(vecMatch[1])) {
    const recv = toSnakeCase(vecMatch[1]);
    const method = vecMatch[2];
    const rawArgs = vecMatch[3].trim();
    const args = rawArgs ? splitTopLevel(rawArgs, ',').map((a) => translateExpression(a, { knownIdentifiers })) : [];
    if (args.every((a) => a.supported)) {
      if ((method === 'offset' || method === 'add') && args.length === 3) {
        return { rust: `(${recv}.0 + ${args[0].rust}, ${recv}.1 + ${args[1].rust}, ${recv}.2 + ${args[2].rust})`, supported: true };
      }
      if (method === 'scale' && args.length === 1) {
        return { rust: `(${recv}.0 * ${args[0].rust}, ${recv}.1 * ${args[0].rust}, ${recv}.2 * ${args[0].rust})`, supported: true };
      }
      if (method === 'lengthSqr' && args.length === 0) {
        return { rust: `(${recv}.0 * ${recv}.0 + ${recv}.1 * ${recv}.1 + ${recv}.2 * ${recv}.2)`, supported: true };
      }
    }
    return { rust: null, supported: false };
  }

  // 6. Java `switch` expression inline: `switch (x) { case 1 -> a; default -> b; }`
  const switchExpr = trimmed.match(/^switch\s*\(([^)]+)\)\s*\{([\s\S]+)\}$/);
  if (switchExpr) {
    return translateSwitchArms(switchExpr[1], switchExpr[2], knownIdentifiers, returnType);
  }

  // 7. Fall back to existing strict pure-expression translator
  return translateSimpleExpression(trimmed, { knownIdentifiers, returnType });
}

function translateSwitchArms(rawScrutinee, rawBody, knownIdentifiers, returnType) {
  const scrutinee = translateExpression(rawScrutinee, { knownIdentifiers });
  if (!scrutinee.supported) return { rust: null, supported: false };

  const body = String(rawBody ?? '').trim();
  const rustArms = [];
  let hasDefault = false;

  // Arrow-style Java 14+ switch arms (`case 1 -> expr; default -> expr;`)
  if (body.includes('->')) {
    const arms = body.split(';').map((s) => s.trim()).filter(Boolean);
    if (arms.length === 0) return { rust: null, supported: false };
    for (const arm of arms) {
      const arrow = arm.match(/^(default|case\s+.+?)\s*->\s*(.+)$/);
      if (!arrow) return { rust: null, supported: false };
      const patRaw = arrow[1].trim();
      const rhs = translateExpression(arrow[2], { knownIdentifiers, returnType });
      if (!rhs.supported) return { rust: null, supported: false };
      if (patRaw === 'default') {
        hasDefault = true;
        rustArms.push(`_ => ${rhs.rust},`);
      } else {
        const pats = splitTopLevel(patRaw.replace(/^case\s+/, ''), ',').map((p) => {
          const lit = translateLiteralToRust(p, null);
          return lit !== null ? lit : p.trim();
        });
        rustArms.push(`${pats.join(' | ')} => ${rhs.rust},`);
      }
    }
  } else {
    // Classic `case X: return Y; break; default: return Z;`
    const segments = body.split(/(?=\b(?:case\s+|default\s*:))/).map((s) => s.trim()).filter(Boolean);
    if (segments.length === 0) return { rust: null, supported: false };
    for (const seg of segments) {
      const m = seg.match(/^(default|case\s+[^:]+)\s*:\s*([\s\S]+)$/);
      if (!m) return { rust: null, supported: false };
      const patRaw = m[1].trim();
      const stmtPart = m[2].replace(/\bbreak\s*;/g, '').trim();
      const retMatch = stmtPart.match(/^return\s+([^;]+);$/);
      if (!retMatch) return { rust: null, supported: false };
      const rhs = translateExpression(retMatch[1], { knownIdentifiers, returnType });
      if (!rhs.supported) return { rust: null, supported: false };
      if (patRaw === 'default') {
        hasDefault = true;
        rustArms.push(`_ => ${rhs.rust},`);
      } else {
        const pats = splitTopLevel(patRaw.replace(/^case\s+/, ''), ',').map((p) => {
          const lit = translateLiteralToRust(p, null);
          return lit !== null ? lit : p.trim();
        });
        rustArms.push(`${pats.join(' | ')} => ${rhs.rust},`);
      }
    }
  }

  if (!hasDefault) {
    if (returnType === '()') rustArms.push('_ => (),');
    else return { rust: null, supported: false };
  }
  return {
    rust: `match ${scrutinee.rust} {\n${rustArms.map((a) => `    ${a}`).join('\n')}\n}`,
    supported: true,
  };
}

function splitTopLevelStatements(text) {
  const stmts = [];
  let i = 0;
  const len = text.length;
  while (i < len) {
    while (i < len && /\s/.test(text[i])) i += 1;
    if (i >= len) break;

    let start = i;
    let emitted = false;
    let depthParen = 0;
    let depthBrace = 0;
    let quote = null;

    while (i < len) {
      const ch = text[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '(') depthParen += 1;
      else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
      else if (ch === '{') depthBrace += 1;
      else if (ch === '}') {
        depthBrace = Math.max(0, depthBrace - 1);
        if (depthBrace === 0 && depthParen === 0) {
          // Check if followed by `else`, `else if`, or `;`
          let look = i + 1;
          while (look < len && /\s/.test(text[look])) look += 1;
          if (text.slice(look).startsWith('else')) {
            i = look;
            continue;
          }
          if (text[look] === ';') {
            stmts.push(text.slice(start, look + 1).trim());
            emitted = true;
            i = look + 1;
            break;
          }
          stmts.push(text.slice(start, i + 1).trim());
          emitted = true;
          i += 1;
          break;
        }
      } else if (ch === ';' && depthParen === 0 && depthBrace === 0) {
        stmts.push(text.slice(start, i + 1).trim());
        emitted = true;
        i += 1;
        break;
      }
      i += 1;
    }
    if (!emitted && i >= len && start < len) {
      const rest = text.slice(start).trim();
      if (rest) stmts.push(rest);
    }
  }
  return stmts;
}

/**
 * Translate a multi-statement Java or Kotlin method body into Rust statements.
 * Returns `{ rustBody, supported, statementCount, skipReason }`.
 */
export function translateMethodBody(bodyText, { params = [], returnType = '()', knownFields = new Set() } = {}) {
  const trimmed = String(bodyText ?? '').trim();
  const knownIdentifiers = new Set([
    ...params.map((p) => p.originalName),
    ...knownFields,
  ]);

  if (!trimmed && returnType === '()') {
    return { rustBody: '', supported: true, statementCount: 0, skipReason: null };
  }
  if (containsUnsupportedConstruct(trimmed)) {
    return {
      rustBody: null,
      supported: false,
      statementCount: 0,
      skipReason: 'unsupported construct (reflection, try/catch, concurrency, or I/O API)',
    };
  }

  const blockRes = translateBlock(trimmed, new Set(knownIdentifiers), returnType, 0);
  if (!blockRes.supported) {
    return {
      rustBody: null,
      supported: false,
      statementCount: 0,
      skipReason: blockRes.skipReason ?? 'method body uses unsupported statements or external APIs',
    };
  }
  return {
    rustBody: blockRes.lines.join('\n'),
    supported: true,
    statementCount: blockRes.statementCount,
    skipReason: null,
  };
}

function translateBlock(text, scope, returnType, depth) {
  if (depth > 8) return { supported: false, lines: [], statementCount: 0, skipReason: 'nesting depth limit exceeded' };
  const stmts = splitTopLevelStatements(text);
  if (stmts.length === 0) return { supported: true, lines: [], statementCount: 0, skipReason: null };
  if (stmts.length > 48) return { supported: false, lines: [], statementCount: 0, skipReason: 'method exceeds statement limit' };

  const localScope = new Set(scope);
  const lines = [];
  let statementCount = 0;

  for (let idx = 0; idx < stmts.length; idx += 1) {
    const stmt = stmts[idx];
    const isLast = idx === stmts.length - 1;
    const translated = translateStatement(stmt, localScope, returnType, isLast && depth === 0, depth);
    if (!translated.supported) return translated;
    lines.push(...translated.lines);
    statementCount += translated.statementCount;
  }

  return { supported: true, lines, statementCount, skipReason: null };
}

function translateStatement(raw, scope, returnType, isTailReturn, depth) {
  const stmt = raw.trim();
  if (!stmt) return { supported: true, lines: [], statementCount: 0 };

  // 1. `if (...) { ... } else if (...) { ... } else { ... }`
  if (stmt.startsWith('if') && /^if\s*\(/.test(stmt)) {
    const openParen = stmt.indexOf('(');
    const closeParen = findMatchingChar(stmt, openParen, '(', ')');
    if (closeParen === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced if condition' };
    const condRaw = stmt.slice(openParen + 1, closeParen);
    const cond = translateExpression(condRaw, { knownIdentifiers: scope });
    if (!cond.supported) return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported if condition' };
    let rest = stmt.slice(closeParen + 1).trim();

    let thenBody = '';
    if (rest.startsWith('{')) {
      const closeBrace = findMatchingChar(rest, 0, '{', '}');
      if (closeBrace === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced if block' };
      thenBody = rest.slice(1, closeBrace);
      rest = rest.slice(closeBrace + 1).trim();
    } else {
      const semi = rest.indexOf(';');
      if (semi === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unterminated if statement' };
      thenBody = rest.slice(0, semi + 1);
      rest = rest.slice(semi + 1).trim();
    }

    const thenRes = translateBlock(thenBody, scope, returnType, depth + 1);
    if (!thenRes.supported) return thenRes;

    const lines = [
      `if ${cond.rust} {`,
      ...thenRes.lines.map((l) => `    ${l}`),
      '}',
    ];
    let count = 1 + thenRes.statementCount;

    if (rest.startsWith('else')) {
      const afterElse = rest.slice(4).trim();
      if (afterElse.startsWith('if')) {
        const elseIfRes = translateStatement(afterElse, scope, returnType, isTailReturn, depth);
        if (!elseIfRes.supported) return elseIfRes;
        lines[lines.length - 1] = `} else ${elseIfRes.lines[0]}`;
        lines.push(...elseIfRes.lines.slice(1));
        count += elseIfRes.statementCount;
      } else if (afterElse.startsWith('{')) {
        const closeElse = findMatchingChar(afterElse, 0, '{', '}');
        if (closeElse === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced else block' };
        const elseRes = translateBlock(afterElse.slice(1, closeElse), scope, returnType, depth + 1);
        if (!elseRes.supported) return elseRes;
        lines[lines.length - 1] = '} else {';
        lines.push(...elseRes.lines.map((l) => `    ${l}`));
        lines.push('}');
        count += elseRes.statementCount;
      } else {
        const elseRes = translateBlock(afterElse, scope, returnType, depth + 1);
        if (!elseRes.supported) return elseRes;
        lines[lines.length - 1] = '} else {';
        lines.push(...elseRes.lines.map((l) => `    ${l}`));
        lines.push('}');
        count += elseRes.statementCount;
      }
    }
    return { supported: true, lines, statementCount: count };
  }

  // 2. `while (cond) { ... }`
  if (/^while\s*\(/.test(stmt)) {
    const openParen = stmt.indexOf('(');
    const closeParen = findMatchingChar(stmt, openParen, '(', ')');
    const cond = closeParen !== -1 ? translateExpression(stmt.slice(openParen + 1, closeParen), { knownIdentifiers: scope }) : { supported: false };
    const rest = closeParen !== -1 ? stmt.slice(closeParen + 1).trim() : '';
    if (!cond.supported || !rest.startsWith('{')) {
      return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported while loop' };
    }
    const closeBrace = findMatchingChar(rest, 0, '{', '}');
    if (closeBrace === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced while block' };
    const bodyRes = translateBlock(rest.slice(1, closeBrace), scope, returnType, depth + 1);
    if (!bodyRes.supported) return bodyRes;
    return {
      supported: true,
      lines: [`while ${cond.rust} {`, ...bodyRes.lines.map((l) => `    ${l}`), '}'],
      statementCount: 1 + bodyRes.statementCount,
    };
  }

  // 3. `for (...) { ... }` (enhanced for-each OR counting C-style for OR general while fallback)
  if (/^for\s*\(/.test(stmt)) {
    const openParen = stmt.indexOf('(');
    const closeParen = findMatchingChar(stmt, openParen, '(', ')');
    if (closeParen === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced for header' };
    const header = stmt.slice(openParen + 1, closeParen).trim();
    const rest = stmt.slice(closeParen + 1).trim();
    if (!rest.startsWith('{')) return { supported: false, lines: [], statementCount: 0, skipReason: 'for loop requires braces' };
    const closeBrace = findMatchingChar(rest, 0, '{', '}');
    if (closeBrace === -1) return { supported: false, lines: [], statementCount: 0, skipReason: 'unbalanced for block' };
    const rawBody = rest.slice(1, closeBrace);

    // 3a. Enhanced for-each: `for (T item : items)`
    const forEach = header.match(/^(?:final\s+)?[A-Za-z0-9_.<>[\]]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+)$/);
    if (forEach) {
      const iterVar = forEach[1];
      const collection = translateExpression(forEach[2], { knownIdentifiers: scope });
      if (!collection.supported) return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported for-each collection' };
      const innerScope = new Set(scope);
      innerScope.add(iterVar);
      const bodyRes = translateBlock(rawBody, innerScope, returnType, depth + 1);
      if (!bodyRes.supported) return bodyRes;
      return {
        supported: true,
        lines: [`for ${toSnakeCase(iterVar)} in &${collection.rust} {`, ...bodyRes.lines.map((l) => `    ${l}`), '}'],
        statementCount: 1 + bodyRes.statementCount,
      };
    }

    // 3b. C-style counting loop: `for (int i = 0; i < n; i++)`
    // Do not use splitTopLevel here because `<` in `i < n` is a comparison, not a generic bracket.
    const parts = header.split(';').map((p) => p.trim());
    if (parts.length === 3) {
      const initMatch = parts[0].match(/^(?:int|long|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
      const condMatch = initMatch && parts[1].match(new RegExp(`^${initMatch[1]}\\s*(<|<=)\\s*(.+)$`));
      const incMatch = initMatch && parts[2].match(new RegExp(`^(?:${initMatch[1]}\\+\\+|\\+\\+${initMatch[1]}|${initMatch[1]}\\s*\\+=\\s*1)$`));
      if (initMatch && condMatch && incMatch) {
        const idxVar = initMatch[1];
        const startExpr = translateExpression(initMatch[2], { knownIdentifiers: scope });
        const endExpr = translateExpression(condMatch[2], { knownIdentifiers: scope });
        if (startExpr.supported && endExpr.supported) {
          const innerScope = new Set(scope);
          innerScope.add(idxVar);
          const bodyRes = translateBlock(rawBody, innerScope, returnType, depth + 1);
          if (!bodyRes.supported) return bodyRes;
          const rangeOp = condMatch[1] === '<=' ? '..=' : '..';
          return {
            supported: true,
            lines: [`for ${toSnakeCase(idxVar)} in ${startExpr.rust}${rangeOp}${endExpr.rust} {`, ...bodyRes.lines.map((l) => `    ${l}`), '}'],
            statementCount: 1 + bodyRes.statementCount,
          };
        }
      }
    }
    return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported for loop form' };
  }

  // 4. `switch (x) { ... }` statement
  if (/^switch\s*\(/.test(stmt)) {
    const openParen = stmt.indexOf('(');
    const closeParen = findMatchingChar(stmt, openParen, '(', ')');
    const rest = closeParen !== -1 ? stmt.slice(closeParen + 1).trim() : '';
    if (closeParen !== -1 && rest.startsWith('{')) {
      const closeBrace = findMatchingChar(rest, 0, '{', '}');
      if (closeBrace !== -1) {
        const sw = translateSwitchArms(stmt.slice(openParen + 1, closeParen), rest.slice(1, closeBrace), scope, returnType);
        if (sw.supported) {
          return { supported: true, lines: sw.rust.split('\n'), statementCount: 1 };
        }
      }
    }
    return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported switch statement' };
  }

  const noSemi = stmt.replace(/;$/, '').trim();

  // 5. `return <expr>;`
  const retMatch = noSemi.match(/^return\s+([\s\S]+)$/);
  if (retMatch) {
    const val = translateExpression(retMatch[1], { knownIdentifiers: scope, returnType });
    if (!val.supported) return { supported: false, lines: [], statementCount: 0, skipReason: 'unsupported return expression' };
    const line = isTailReturn ? val.rust : `return ${val.rust};`;
    return { supported: true, lines: line.split('\n'), statementCount: 1 };
  }

  // 6. Local variable declaration (`int x = ...;`, `var m = ...;`, `List<String> xs = ...;`)
  const declMatch = noSemi.match(/^(?:final\s+)?([A-Za-z_][A-Za-z0-9_.<>[\]]*)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/);
  if (declMatch && !['return', 'else', 'case', 'throw'].includes(declMatch[1])) {
    const rawType = declMatch[1];
    const varName = declMatch[2];
    const mapped = rawType === 'var' ? { rust: null, known: true } : mapTypeToRust(rawType);
    const rhs = translateExpression(declMatch[3], { knownIdentifiers: scope, returnType: mapped.rust });
    if (!rhs.supported) return { supported: false, lines: [], statementCount: 0, skipReason: `unsupported initializer for ${varName}` };
    scope.add(varName);
    const rustName = toSnakeCase(varName);
    const line = mapped.rust
      ? `let mut ${rustName}: ${mapped.rust} = ${rhs.rust};`
      : `let mut ${rustName} = ${rhs.rust};`;
    return { supported: true, lines: line.split('\n'), statementCount: 1 };
  }

  // 7. Increment / decrement (`x++`, `x--`)
  const incDec = noSemi.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+\+|--)$/);
  if (incDec && scope.has(incDec[1])) {
    const op = incDec[2] === '++' ? '+= 1' : '-= 1';
    return { supported: true, lines: [`${toSnakeCase(incDec[1])} ${op};`], statementCount: 1 };
  }

  // 8. Compound or direct assignment (`x = ...;`, `x += ...;`)
  const assignMatch = noSemi.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+=|-=|\*=|\/=|=)\s*([\s\S]+)$/);
  if (assignMatch && scope.has(assignMatch[1])) {
    const rhs = translateExpression(assignMatch[3], { knownIdentifiers: scope });
    if (!rhs.supported) return { supported: false, lines: [], statementCount: 0, skipReason: `unsupported assignment to ${assignMatch[1]}` };
    return { supported: true, lines: [`${toSnakeCase(assignMatch[1])} ${assignMatch[2]} ${rhs.rust};`], statementCount: 1 };
  }

  // 9. Standalone expression statement (e.g. `list.add(x);`)
  const exprRes = translateExpression(noSemi, { knownIdentifiers: scope });
  if (exprRes.supported) {
    return { supported: true, lines: [`${exprRes.rust};`], statementCount: 1 };
  }

  return { supported: false, lines: [], statementCount: 0, skipReason: `unsupported statement: ${stmt.slice(0, 60)}` };
}

/**
 * Emit a Rust struct + `impl` block with `pub fn new(...)` and methods for a POJO / Kotlin data class.
 */
export function renderPojoImplRs({ name, fields = [], methods = [] }) {
  const structName = toPascalCase(name);
  const lines = [
    '#[derive(Debug, Clone, PartialEq)]',
    `pub struct ${structName} {`,
  ];
  for (const field of fields) {
    const fName = field.rustName ?? toSnakeCase(field.originalName ?? field.name);
    const fType = field.rustType ?? mapTypeToRust(field.rawType).rust;
    lines.push(`    pub ${fName}: ${fType},`);
  }
  lines.push('}', '', `impl ${structName} {`);
  const ctorParams = fields
    .map((f) => `${f.rustName ?? toSnakeCase(f.originalName ?? f.name)}: ${f.rustType ?? mapTypeToRust(f.rawType).rust}`)
    .join(', ');
  lines.push(`    pub fn new(${ctorParams}) -> Self {`);
  lines.push('        Self {');
  for (const field of fields) {
    const fName = field.rustName ?? toSnakeCase(field.originalName ?? field.name);
    lines.push(`            ${fName},`);
  }
  lines.push('        }', '    }');

  for (const method of methods) {
    if (!method.transpiled || method.rustBody === null) continue;
    const mName = method.rustName ?? toSnakeCase(method.originalName);
    const mParams = (method.params ?? []).map((p) => `${p.rustName}: ${p.rustType}`);
    const sigParams = method.isStatic ? mParams.join(', ') : ['&self', ...mParams].join(', ');
    lines.push('');
    lines.push(`    pub fn ${mName}(${sigParams}) -> ${method.returnType} {`);
    if (method.rustBody) {
      for (const bodyLine of method.rustBody.split('\n')) {
        lines.push(`        ${bodyLine}`);
      }
    }
    lines.push('    }');
  }

  lines.push('}', '');
  return lines.join('\n');
}

/**
 * Helper used by callers to estimate tokens saved by translating statements deterministically.
 */
export function estimateStatementsTokenSavings(statementCount) {
  return Math.max(0, Math.round(Number(statementCount || 0) * 18));
}

export { defaultValueForRustType };
