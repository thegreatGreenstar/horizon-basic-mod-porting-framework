// Minimal TOML parsing for mod manifests, with no third-party dependencies.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

function stripTomlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function findTomlEquals(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '=') return i;
  }
  return -1;
}

function splitTomlInline(body) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      current += ch;
      if (quote === '"' && ch === '\\' && i + 1 < body.length) { current += body[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function parseTomlBasicString(value) {
  let out = '';
  for (let i = 1; i < value.length; i++) {
    const ch = value[i];
    if (ch === '"') break;
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[++i];
      if (next === 'n') out += '\n';
      else if (next === 't') out += '\t';
      else if (next === 'r') out += '\r';
      else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(value.slice(i + 1, i + 5))) {
        out += String.fromCharCode(parseInt(value.slice(i + 1, i + 5), 16));
        i += 4;
      } else out += next;
    } else out += ch;
  }
  return out;
}

function unquoteTomlKey(raw) {
  const key = String(raw).trim();
  if (!key) return '';
  if (key.startsWith('"')) return parseTomlBasicString(key);
  if (key.startsWith("'")) {
    const end = key.indexOf("'", 1);
    return end > 0 ? key.slice(1, end) : key.slice(1);
  }
  return key;
}

function parseTomlValue(raw) {
  const value = String(raw).trim();
  if (!value) return '';
  if ((value.startsWith('"""') && value.endsWith('"""')) || (value.startsWith("'''") && value.endsWith("'''"))) {
    return value.length >= 6 ? value.slice(3, -3) : '';
  }
  if (value.startsWith('"')) return parseTomlBasicString(value);
  if (value.startsWith("'")) {
    const end = value.indexOf("'", 1);
    return end > 0 ? value.slice(1, end) : value.slice(1);
  }
  if (value.startsWith('[')) {
    const end = value.lastIndexOf(']');
    const body = end > 0 ? value.slice(1, end) : value.slice(1);
    return splitTomlInline(body).map((part) => parseTomlValue(part));
  }
  if (value.startsWith('{')) {
    const end = value.lastIndexOf('}');
    const body = end > 0 ? value.slice(1, end) : value.slice(1);
    const table = {};
    for (const part of splitTomlInline(body)) {
      const eq = findTomlEquals(part);
      if (eq < 0) continue;
      const key = unquoteTomlKey(part.slice(0, eq));
      if (!key) continue;
      table[key] = parseTomlValue(part.slice(eq + 1));
    }
    return table;
  }
  return value;
}

// Minimal, lenient TOML reader for the fields mods.toml / neoforge.mods.toml /
// horizon-mod.toml actually use. It never throws: unreadable lines are skipped.
// Scalars stay text, arrays become arrays and inline tables become objects.
export function parseTomlLite(text) {
  const out = { top: {}, mods: [], dependencies: [], tables: {}, arrays: {} };
  out.arrays.mods = out.mods;
  out.arrays.dependencies = out.dependencies;
  let target = out.top;

  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;
    if (line.startsWith('[[')) {
      const m = line.match(/^\[\[\s*([^\]]+?)\s*\]\]/);
      if (!m) continue;
      const name = m[1];
      const entry = {};
      let bucket;
      if (name === 'mods') bucket = out.mods;
      else if (name === 'dependencies' || name.startsWith('dependencies.')) bucket = out.dependencies;
      else bucket = out.arrays[name] ??= [];
      bucket.push(entry);
      target = entry;
      continue;
    }
    if (line.startsWith('[')) {
      const m = line.match(/^\[\s*([^\]]+?)\s*\]/);
      if (!m) continue;
      target = out.tables[m[1]] ??= {};
      continue;
    }
    const eq = findTomlEquals(line);
    if (eq < 0) continue;
    const key = unquoteTomlKey(line.slice(0, eq));
    if (!key) continue;
    let valueText = line.slice(eq + 1).trim();
    if (!valueText) continue;
    const multi = valueText.match(/^("""|''')/);
    if (multi && valueText.indexOf(multi[1], multi[1].length) === -1) {
      const delim = multi[1];
      const chunks = [valueText.slice(delim.length)];
      while (i + 1 < lines.length) {
        const next = lines[++i];
        const at = next.indexOf(delim);
        if (at >= 0) {
          chunks.push(next.slice(0, at));
          break;
        }
        chunks.push(next);
      }
      valueText = `${delim}${chunks.join('\n')}${delim}`;
    }
    target[key] = parseTomlValue(valueText);
  }
  return out;
}

