// Deterministic, zero-dependency YAML subset parser for plugin.yml and paper-plugin.yml.
// Supports key/value scalars, nested maps, block/flow sequences, quoted strings and comments.
// Unsupported YAML features (multi-document streams, merge keys, anchors/aliases, custom tags)
// emit deterministic warnings instead of misparsing or crashing.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquoteScalar(raw) {
  const s = raw.trim();
  if (s === '') return null;
  if (s === 'true' || s === 'True' || s === 'TRUE') return true;
  if (s === 'false' || s === 'False' || s === 'FALSE') return false;
  if (s === 'null' || s === 'Null' || s === 'NULL' || s === '~') return null;
  if ((s.startsWith('"') && s.endsWith('"') && s.length >= 2)) {
    return s.slice(1, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\');
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

function splitFlowItems(inner) {
  const items = [];
  let cur = '';
  let quote = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        i += 1;
        cur += inner[i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '[' || ch === '{') {
      depth += 1;
      cur += ch;
    } else if (ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      if (cur.trim()) items.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function findColonOutsideQuotes(text) {
  let quote = null;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (ch === ':' && depth === 0 && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
      return i;
    }
  }
  return -1;
}

function parseFlowValue(raw, warnings, lineNo) {
  const s = raw.trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowItems(inner).map((item) => parseFlowValue(item, warnings, lineNo));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const part of splitFlowItems(inner)) {
      const colon = findColonOutsideQuotes(part);
      if (colon < 0) continue;
      const k = String(unquoteScalar(part.slice(0, colon)) ?? '').trim();
      const v = part.slice(colon + 1).trim();
      if (k === '<<') {
        warnings.push(`Unsupported YAML merge key at line ${lineNo}`);
        continue;
      }
      if (k) obj[k] = parseFlowValue(v, warnings, lineNo);
    }
    return obj;
  }
  if (/^[&*][A-Za-z0-9_-]+/.test(s)) {
    warnings.push(`Unsupported YAML anchor/alias at line ${lineNo}: ${s}`);
    return null;
  }
  if (/^!{1,2}[A-Za-z0-9_./:-]+/.test(s)) {
    warnings.push(`Unsupported YAML custom tag at line ${lineNo}: ${s.split(/\s/)[0]}`);
    const rest = s.replace(/^!{1,2}[A-Za-z0-9_./:-]+\s*/, '');
    return rest ? unquoteScalar(rest) : null;
  }
  return unquoteScalar(s);
}

export function parseYamlLite(source) {
  const warnings = [];
  const rawLines = String(source ?? '').split(/\r?\n/);
  const lines = [];
  let sawContent = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    const stripped = stripComment(rawLines[i]);
    const trimmed = stripped.trim();
    if (!trimmed) continue;
    if (trimmed === '---' || trimmed === '...') {
      if (sawContent) {
        warnings.push(`Unsupported YAML multi-document marker at line ${lineNo}: ${trimmed}`);
        break;
      }
      continue;
    }
    sawContent = true;
    const indent = stripped.match(/^[ ]*/)[0].length;
    if (/^\t/.test(stripped)) {
      warnings.push(`Unsupported leading tab indentation at line ${lineNo}`);
    }
    lines.push({ indent, text: trimmed, lineNo });
  }

  let idx = 0;

  function parseBlock(minIndent) {
    if (idx >= lines.length) return {};
    if (lines[idx].text.startsWith('- ') || lines[idx].text === '-') {
      return parseSequence(lines[idx].indent);
    }
    return parseMapping(minIndent);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (idx < lines.length) {
      const line = lines[idx];
      if (line.indent < seqIndent) break;
      if (line.indent > seqIndent) break;
      if (!(line.text.startsWith('- ') || line.text === '-')) break;
      const rest = line.text === '-' ? '' : line.text.slice(2).trim();
      idx += 1;
      if (!rest) {
        if (idx < lines.length && lines[idx].indent > seqIndent) {
          arr.push(parseBlock(lines[idx].indent));
        } else {
          arr.push(null);
        }
        continue;
      }
      const colon = findColonOutsideQuotes(rest);
      if (colon > 0) {
        const key = String(unquoteScalar(rest.slice(0, colon)) ?? '').trim();
        const valRaw = rest.slice(colon + 1).trim();
        const obj = {};
        if (key === '<<') {
          warnings.push(`Unsupported YAML merge key at line ${line.lineNo}`);
        } else if (valRaw) {
          obj[key] = parseFlowValue(valRaw, warnings, line.lineNo);
        } else if (idx < lines.length && lines[idx].indent > seqIndent) {
          obj[key] = parseBlock(lines[idx].indent);
        } else {
          obj[key] = null;
        }
        // Read continuation keys indented inside the sequence item.
        if (idx < lines.length && lines[idx].indent > seqIndent && !lines[idx].text.startsWith('- ')) {
          const extra = parseMapping(lines[idx].indent);
          if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
            Object.assign(obj, extra);
          }
        }
        arr.push(obj);
      } else {
        arr.push(parseFlowValue(rest, warnings, line.lineNo));
      }
    }
    return arr;
  }

  function parseMapping(mapIndent) {
    const obj = {};
    while (idx < lines.length) {
      const line = lines[idx];
      if (line.indent < mapIndent) break;
      if (line.indent > mapIndent) {
        warnings.push(`Unexpected indentation at line ${line.lineNo}`);
        idx += 1;
        continue;
      }
      if (line.text.startsWith('- ') || line.text === '-') break;
      const colon = findColonOutsideQuotes(line.text);
      if (colon < 0) {
        warnings.push(`Unparseable YAML line ${line.lineNo}`);
        idx += 1;
        continue;
      }
      const key = String(unquoteScalar(line.text.slice(0, colon)) ?? '').trim();
      const valRaw = line.text.slice(colon + 1).trim();
      idx += 1;
      if (key === '<<') {
        warnings.push(`Unsupported YAML merge key at line ${line.lineNo}`);
        continue;
      }
      if (!key) continue;
      if (valRaw === '|' || valRaw === '>' || valRaw === '|-' || valRaw === '>-') {
        const blockLines = [];
        while (idx < lines.length && lines[idx].indent > mapIndent) {
          blockLines.push(lines[idx].text);
          idx += 1;
        }
        obj[key] = valRaw.startsWith('|') ? blockLines.join('\n') : blockLines.join(' ');
      } else if (valRaw) {
        obj[key] = parseFlowValue(valRaw, warnings, line.lineNo);
      } else if (idx < lines.length && lines[idx].indent > mapIndent) {
        obj[key] = parseBlock(lines[idx].indent);
      } else if (idx < lines.length && lines[idx].indent === mapIndent && (lines[idx].text.startsWith('- ') || lines[idx].text === '-')) {
        obj[key] = parseSequence(lines[idx].indent);
      } else {
        obj[key] = null;
      }
    }
    return obj;
  }

  const data = lines.length ? parseBlock(lines[0].indent) : {};
  return { data: data && typeof data === 'object' && !Array.isArray(data) ? data : {}, warnings };
}
