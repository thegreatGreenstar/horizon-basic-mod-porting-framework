// Deterministic lowering of config schemas (ForgeConfigSpec/ModConfigSpec,
// Cloth Config, YACL, GSON POJOs), CustomPacketPayload/StreamCodec networking,
// Brigadier command trees, and KeyMapping registrations to Horizon Rust modules.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { HOOK_CATALOG } from '../horizon-hooks.mjs';
import { mapTypeToRust, toPascalCase, toScreamingSnake, toSnakeCase } from './java-ast.mjs';
import { comparePaths } from './shared.mjs';

export const API_LOWERING_SCHEMA_VERSION = 1;

const HOOK_BY_NAME = new Map(HOOK_CATALOG.map((hook) => [hook.name, hook]));

const BRIGADIER_ARG_TYPES = Object.freeze({
  integer: 'i32',
  longArg: 'i64',
  floatArg: 'f32',
  doubleArg: 'f64',
  bool: 'bool',
  string: 'String',
  word: 'String',
  greedyString: 'String',
});

const BYTEBUF_READ_TO_RUST = Object.freeze({
  readBoolean: 'bool',
  readByte: 'i8',
  readShort: 'i16',
  readInt: 'i32',
  readVarInt: 'i32',
  readLong: 'i64',
  readVarLong: 'i64',
  readFloat: 'f32',
  readDouble: 'f64',
  readUtf: 'String',
  readUUID: 'String',
  readResourceLocation: 'String',
  readBlockPos: '[i32; 3]',
  readEnum: 'String',
});

function sanitizeComment(value) {
  return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function verifiedHook(name) {
  return HOOK_BY_NAME.get(name) ?? null;
}

function inferRustTypeFromLiteral(raw) {
  const value = String(raw ?? '').trim();
  if (value === 'true' || value === 'false') return { rustType: 'bool', defaultValue: value };
  if (/^".*"$/.test(value)) return { rustType: 'String', defaultValue: `String::from(${value})` };
  if (/^-?\d+\.\d+[fF]$/.test(value)) return { rustType: 'f32', defaultValue: `${value.slice(0, -1)}_f32` };
  if (/^-?\d+\.\d+[dD]?$/.test(value)) return { rustType: 'f64', defaultValue: value.replace(/[dD]$/, '') };
  if (/^-?\d+[lL]$/.test(value)) return { rustType: 'i64', defaultValue: `${value.slice(0, -1)}_i64` };
  if (/^-?\d+$/.test(value)) return { rustType: 'i32', defaultValue: value };
  return { rustType: 'String', defaultValue: 'String::new()' };
}

function parseBound(raw) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).trim().replace(/[fFdDlL]$/, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function findMatchingParen(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === q) break;
        i += 1;
      }
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitArgs(raw) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      while (i < raw.length) {
        if (textCharEscape(raw, i)) { i += 1; continue; }
        if (raw[i] === q) break;
        i += 1;
      }
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) {
      const piece = raw.slice(start, i).trim();
      if (piece) out.push(piece);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function textCharEscape(text, idx) {
  return text[idx] === '\\' && idx + 1 < text.length;
}

/**
 * Extract config schemas from ForgeConfigSpec/ModConfigSpec, Cloth Config,
 * YetAnotherConfigLib (YACL), or GSON POJO config classes.
 */
export function extractConfigSchemas(source, relPath) {
  const text = String(source ?? '');
  const isSpec = /\b(?:ForgeConfigSpec|ModConfigSpec)\b/.test(text);
  const isCloth = /\b(?:AutoConfig|ClothConfig|ConfigEntry)\b/.test(text);
  const isYacl = /\bYetAnotherConfigLib\b/.test(text);
  const isGsonConfig = /\b(?:Gson|SerializedName)\b/.test(text) && /Config\.(?:java|kt)$/i.test(relPath);
  const isNamedConfig = /Config\.(?:java|kt)$/i.test(relPath);
  if (!isSpec && !isCloth && !isYacl && !isGsonConfig && !isNamedConfig) return [];

  const framework = isSpec
    ? 'neoforge-spec'
    : isCloth
      ? 'cloth-config'
      : isYacl
        ? 'yacl'
        : isGsonConfig
          ? 'gson-pojo'
          : 'pojo';

  const entries = [];
  const seenKeys = new Set();
  const categories = new Set();

  // Track Forge/NeoForge push("cat") / pop() calls in order.
  if (isSpec) {
    const stack = [];
    const tokenRe = /\.(push|pop)\s*\(\s*(?:"([^"]*)")?\s*\)|(?:(?:\.comment\s*\(\s*"([^"]*)"\s*\)\s*)?\.define(?:InRange)?\s*\()/g;
    let m;
    while ((m = tokenRe.exec(text)) !== null) {
      if (m[1] === 'push') {
        const cat = m[2] || 'general';
        stack.push(cat);
        categories.add(cat);
        continue;
      }
      if (m[1] === 'pop') {
        stack.pop();
        continue;
      }
      const comment = m[3] ? m[3].trim() : null;
      const openIdx = m.index + m[0].length - 1;
      const closeIdx = findMatchingParen(text, openIdx);
      if (closeIdx === -1) continue;
      const isRange = /defineInRange/.test(m[0]);
      const args = splitArgs(text.slice(openIdx + 1, closeIdx));
      if (args.length < 2) continue;
      const keyMatch = args[0].match(/^"([^"]+)"$/);
      if (!keyMatch) continue;
      const rawKey = keyMatch[1];
      const rustName = toSnakeCase(rawKey.replace(/[^A-Za-z0-9_]+/g, '_'));
      if (seenKeys.has(rustName)) continue;
      seenKeys.add(rustName);
      const inferred = inferRustTypeFromLiteral(args[1]);
      const entry = {
        name: rawKey,
        rustName,
        rustType: inferred.rustType,
        defaultValue: inferred.defaultValue,
        category: stack.length > 0 ? stack.join('.') : 'general',
        comment,
        min: isRange && args.length >= 3 ? parseBound(args[2]) : null,
        max: isRange && args.length >= 4 ? parseBound(args[3]) : null,
      };
      entries.push(entry);
    }
  }

  // Cloth Config / YACL / GSON / POJO fields with optional annotations.
  const fieldRe = /((?:@[A-Za-z0-9_.]+(?:\([^)]*\))?\s*)*)(?:public|private|protected)\s+(?:static\s+)?(boolean|byte|short|int|long|float|double|String)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;]+);/g;
  for (const m of text.matchAll(fieldRe)) {
    const annBlock = m[1] || '';
    const rawType = m[2];
    const name = m[3];
    const rawDefault = m[4].trim();
    const rustName = toSnakeCase(name);
    if (seenKeys.has(rustName)) continue;
    seenKeys.add(rustName);
    const mapped = mapTypeToRust(rawType);
    const inferred = inferRustTypeFromLiteral(rawDefault);
    let min = null;
    let max = null;
    const boundMatch = annBlock.match(/BoundedDiscrete\s*\(\s*min\s*=\s*(-?\d+)\s*,\s*max\s*=\s*(-?\d+)\s*\)/);
    if (boundMatch) {
      min = Number(boundMatch[1]);
      max = Number(boundMatch[2]);
    }
    const catMatch = annBlock.match(/Category\s*\(\s*"([^"]+)"\s*\)/);
    const category = catMatch ? catMatch[1] : 'general';
    categories.add(category);
    const comment = /Tooltip/.test(annBlock) ? `Tooltip for ${name}` : null;
    entries.push({
      name,
      rustName,
      rustType: mapped.known ? mapped.rust : inferred.rustType,
      defaultValue: inferred.defaultValue,
      category,
      comment,
      min,
      max,
    });
  }

  if (entries.length === 0 && !isSpec && !isCloth && !isYacl) return [];

  entries.sort((a, b) => comparePaths(`${a.category}:${a.rustName}`, `${b.category}:${b.rustName}`));
  return [{
    file: relPath,
    framework,
    categories: [...categories].sort(comparePaths),
    entries,
  }];
}

export function renderLoweredConfigRs(modId, configSchemas) {
  const structName = `${toPascalCase(modId)}Config`;
  const allEntries = [];
  const seen = new Set();
  for (const schema of configSchemas) {
    for (const entry of schema.entries ?? []) {
      if (seen.has(entry.rustName)) continue;
      seen.add(entry.rustName);
      allEntries.push({ ...entry, file: schema.file, framework: schema.framework });
    }
  }
  allEntries.sort((a, b) => comparePaths(a.rustName, b.rustName));

  const lines = [
    '// Generated by horizon-port lower-apis.',
    `// Storage path: horizon-mods/.horizon-mod-data/${modId}/`,
    '// Wire via Horizon hook `register_configs` (verified in HOOK_CATALOG).',
    '',
    '#[derive(Debug, Clone, PartialEq)]',
    `pub struct ${structName} {`,
  ];
  for (const e of allEntries) {
    const notes = [];
    if (e.comment) notes.push(sanitizeComment(e.comment));
    if (e.min !== null || e.max !== null) notes.push(`range: [${e.min ?? '-inf'}, ${e.max ?? '+inf'}]`);
    if (e.category && e.category !== 'general') notes.push(`category: ${sanitizeComment(e.category)}`);
    if (notes.length > 0) lines.push(`    /// ${notes.join(' | ')}`);
    lines.push(`    pub ${e.rustName}: ${e.rustType},`);
  }
  lines.push('}', '', `impl Default for ${structName} {`, '    fn default() -> Self {', '        Self {');
  for (const e of allEntries) {
    lines.push(`            ${e.rustName}: ${e.defaultValue},`);
  }
  lines.push('        }', '    }', '}', '');
  lines.push(`pub fn register_configs() -> ${structName} {`);
  lines.push(`    ${structName}::default()`);
  lines.push('}', '');
  return lines.join('\n');
}

/**
 * Extract CustomPacketPayload records, StreamCodec.composite field sequences,
 * and FriendlyByteBuf read/write payload definitions.
 */
export function extractNetworkingPayloads(source, relPath, options = {}) {
  const text = String(source ?? '');
  const modId = options.modId ?? 'mod';
  const payloads = [];
  const seen = new Set();

  // Direction registrations from Fabric PayloadTypeRegistry or NeoForge registrar
  const directions = new Map();
  for (const m of text.matchAll(/PayloadTypeRegistry\.(playC2S|playS2C|configurationC2S|configurationS2C)\(\)\.register\(\s*([A-Za-z0-9_]+)\./g)) {
    const dir = m[1].endsWith('C2S') ? 'c2s' : 's2c';
    directions.set(m[2], dir);
  }
  for (const m of text.matchAll(/\.(playToServer|playToClient)\(\s*([A-Za-z0-9_]+)\./g)) {
    directions.set(m[2], m[1] === 'playToServer' ? 'c2s' : 's2c');
  }

  // `record MyPayload(int x, String msg) implements CustomPacketPayload`
  const recRe = /record\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*implements\s+[^{]*CustomPacketPayload/g;
  for (const m of text.matchAll(recRe)) {
    const name = m[1];
    if (seen.has(name)) continue;
    seen.add(name);
    const fields = splitArgs(m[2]).map((p) => {
      const tokens = p.replace(/@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*/g, '').trim().split(/\s+/);
      if (tokens.length < 2) return null;
      const fieldName = tokens[tokens.length - 1];
      const rawType = tokens.slice(0, -1).join(' ');
      const mapped = mapTypeToRust(rawType);
      return {
        name: fieldName,
        rustName: toSnakeCase(fieldName),
        rawType,
        rustType: mapped.rust,
        knownType: mapped.known,
      };
    }).filter(Boolean);

    const hasCustomCodec = /StreamCodec\.of\s*\(|CompoundTag|writeNbt|readNbt|while\s*\(|for\s*\(/.test(text);
    const hasComposite = /StreamCodec\.composite\s*\(/.test(text);
    const bufReads = [...text.matchAll(/\.(read[A-Za-z]+)\s*\(/g)]
      .map((rm) => rm[1])
      .filter((fn) => Object.prototype.hasOwnProperty.call(BYTEBUF_READ_TO_RUST, fn));

    payloads.push({
      file: relPath,
      name,
      rustName: toPascalCase(name),
      channelId: `${modId}:${toSnakeCase(name)}`,
      direction: directions.get(name) ?? 'unknown',
      fields,
      codecKind: hasComposite ? 'composite' : hasCustomCodec ? 'custom' : bufReads.length > 0 ? 'bytebuf' : 'record',
      customCodec: hasCustomCodec && !hasComposite,
      bytebufReads: bufReads,
    });
  }

  // Fallback for PayloadTypeRegistry registrations without inline record definitions.
  for (const [typeName, dir] of directions.entries()) {
    if (seen.has(typeName)) continue;
    seen.add(typeName);
    payloads.push({
      file: relPath,
      name: typeName,
      rustName: toPascalCase(typeName),
      channelId: `${modId}:${toSnakeCase(typeName)}`,
      direction: dir,
      fields: [],
      codecKind: 'registration-only',
      customCodec: false,
      bytebufReads: [],
    });
  }

  payloads.sort((a, b) => comparePaths(`${a.direction}:${a.rustName}:${a.file}`, `${b.direction}:${b.rustName}:${b.file}`));
  return payloads;
}

export function renderLoweredNetworkingRs(modId, payloads) {
  const lines = [
    '// Generated by horizon-port lower-apis.',
    '// Networking payload definitions for Horizon PayloadCodec.',
    '',
  ];
  const seen = new Set();
  for (const p of payloads) {
    if (seen.has(p.rustName)) continue;
    seen.add(p.rustName);
    lines.push(`// Channel: ${sanitizeComment(p.channelId || `${modId}:${toSnakeCase(p.rustName)}`)} | direction: ${p.direction} | codec: ${p.codecKind}`);
    if (p.customCodec) {
      lines.push('// WARNING: custom StreamCodec/NBT serializer requires manual Horizon PayloadCodec implementation.');
    }
    lines.push('#[derive(Debug, Clone, PartialEq)]');
    if (p.fields.length === 0) {
      lines.push(`pub struct ${p.rustName};`, '');
    } else {
      lines.push(`pub struct ${p.rustName} {`);
      for (const f of p.fields) {
        lines.push(`    pub ${f.rustName}: ${f.rustType},`);
      }
      lines.push('}', '');
    }
    lines.push(`impl ${p.rustName} {`);
    lines.push(`    pub const CHANNEL_ID: &'static str = ${JSON.stringify(p.channelId)};`);
    lines.push(`    pub const DIRECTION: &'static str = ${JSON.stringify(p.direction)};`);
    lines.push('}', '');
  }
  return lines.join('\n');
}

/**
 * Extract Brigadier command trees (literal, argument types, permission levels).
 */
export function extractBrigadierCommands(source, relPath) {
  const text = String(source ?? '');
  const commands = [];
  const seen = new Set();

  const litRe = /(?:LiteralArgumentBuilder|Commands)\.literal\s*\(\s*"([^"]+)"\s*\)/g;
  for (const m of text.matchAll(litRe)) {
    const name = m[1];
    if (seen.has(name)) continue;
    seen.add(name);
    // Inspect a bounded slice after the literal for chained .requires / .argument calls.
    const snippet = text.slice(m.index, m.index + 600);
    const permMatch = snippet.match(/hasPermission\s*\(\s*(\d+)\s*\)/);
    const permissionLevel = permMatch ? Number(permMatch[1]) : 0;

    const args = [];
    const argRe = /Commands\.argument\s*\(\s*"([^"]+)"\s*,\s*([A-Za-z0-9_]+)\s*\.\s*([A-Za-z0-9_]+)\s*\(/g;
    for (const am of snippet.matchAll(argRe)) {
      const argName = am[1];
      const argFn = am[3];
      const rustType = BRIGADIER_ARG_TYPES[argFn] ?? null;
      args.push({
        name: argName,
        rustName: toSnakeCase(argName),
        brigadierType: `${am[2]}.${argFn}`,
        rustType,
        mapped: rustType !== null,
      });
    }
    args.sort((a, b) => comparePaths(a.rustName, b.rustName));

    commands.push({
      file: relPath,
      name,
      rustName: toSnakeCase(name.replace(/[^A-Za-z0-9_]+/g, '_')),
      permissionLevel,
      args,
    });
  }

  commands.sort((a, b) => comparePaths(a.name, b.name));
  return commands;
}

export function renderLoweredCommandsRs(commands) {
  const unique = [...new Set(commands.map((c) => c.name))].sort(comparePaths);
  const lines = [
    '// Generated by horizon-port lower-apis.',
    '// Wire via Horizon hook `register_commands` (verified in HOOK_CATALOG).',
    `pub const COMMAND_ROOTS: &[&str] = &[${unique.map((c) => JSON.stringify(c)).join(', ')}];`,
    '',
  ];
  for (const cmd of commands) {
    const structName = `${toPascalCase(cmd.rustName)}Command`;
    lines.push(`// Source: ${sanitizeComment(cmd.file)} | permission level: ${cmd.permissionLevel}`);
    if (cmd.args.length === 0) {
      lines.push(`pub struct ${structName};`);
    } else {
      lines.push(`pub struct ${structName} {`);
      for (const a of cmd.args) {
        lines.push(`    pub ${a.rustName}: ${a.rustType ?? '/* unresolved arg type */ String'},`);
      }
      lines.push('}');
    }
    lines.push(`pub fn handle_${cmd.rustName}(_cmd: ${structName}) {`);
    lines.push(`    // TODO: implement lowered handler body for /${sanitizeComment(cmd.name)}.`);
    lines.push('}', '');
  }
  return lines.join('\n');
}

/**
 * Extract KeyMapping / KeyBindingHelper registrations with GLFW key codes and categories.
 */
export function extractKeyMappings(source, relPath) {
  const text = String(source ?? '');
  const keybinds = [];
  const seen = new Set();

  const keyRe = /new\s+KeyMapping\s*\(([^)]*)\)/g;
  for (const m of text.matchAll(keyRe)) {
    const args = splitArgs(m[1]);
    if (args.length < 1) continue;
    const keyMatch = args[0].match(/^"([^"]+)"$/);
    if (!keyMatch) continue;
    const translationKey = keyMatch[1];
    if (seen.has(translationKey)) continue;
    seen.add(translationKey);

    let keyCode = null;
    let category = null;
    for (const arg of args.slice(1)) {
      if (/GLFW_KEY_[A-Z0-9_]+|KEY_[A-Z0-9_]+/.test(arg)) {
        const km = arg.match(/(GLFW_KEY_[A-Z0-9_]+|KEY_[A-Z0-9_]+)/);
        keyCode = km ? km[1] : arg;
      } else if (/^"([^"]+)"$/.test(arg)) {
        category = arg.slice(1, -1);
      }
    }

    keybinds.push({
      file: relPath,
      translationKey,
      constName: toScreamingSnake(translationKey.replace(/[^A-Za-z0-9_]+/g, '_')),
      keyCode: keyCode ?? 'UNKNOWN',
      category: category ?? 'misc',
      side: 'client',
    });
  }

  keybinds.sort((a, b) => comparePaths(a.translationKey, b.translationKey));
  return keybinds;
}

export function renderLoweredKeybindsRs(keybinds, modSide = 'both') {
  const lines = [
    '// Generated by horizon-port lower-apis.',
    '// Client-only key mappings; wire via Horizon hook `key_mapping_pre` (verified in HOOK_CATALOG).',
  ];
  if (modSide === 'server') {
    lines.push('// WARNING: mod manifest declares side = "server"; client keybinds require side = "client" or "both".');
  }
  lines.push('');
  for (const kb of keybinds) {
    lines.push(`// Source: ${sanitizeComment(kb.file)} | key: ${sanitizeComment(kb.keyCode)} | category: ${sanitizeComment(kb.category)}`);
    lines.push(`pub const ${kb.constName}: &str = ${JSON.stringify(kb.translationKey)};`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Orchestrate deterministic API lowering across all four families:
 * configs, networking payloads, Brigadier commands, and client keybinds.
 */
export function lowerApis({
  modId,
  side = 'both',
  parsedFiles = [],
  sourceTextsByFile = {},
} = {}) {
  const configs = [];
  const payloads = [];
  const commands = [];
  const keybinds = [];
  const unresolvedItems = [];
  const verifiedHooks = new Set();

  for (const parsed of parsedFiles) {
    const rel = parsed.file;
    const raw = sourceTextsByFile[rel];
    if (!raw) continue;
    configs.push(...extractConfigSchemas(raw, rel));
    payloads.push(...extractNetworkingPayloads(raw, rel, { modId }));
    commands.push(...extractBrigadierCommands(raw, rel));
    keybinds.push(...extractKeyMappings(raw, rel));
  }

  configs.sort((a, b) => comparePaths(a.file, b.file));
  payloads.sort((a, b) => comparePaths(`${a.direction}:${a.rustName}:${a.file}`, `${b.direction}:${b.rustName}:${b.file}`));
  commands.sort((a, b) => comparePaths(a.name, b.name));
  keybinds.sort((a, b) => comparePaths(a.translationKey, b.translationKey));

  const modules = {};
  if (configs.length > 0) {
    modules.config = renderLoweredConfigRs(modId, configs);
    if (verifiedHook('register_configs')) verifiedHooks.add('register_configs');
  }
  if (payloads.length > 0) {
    modules.networking = renderLoweredNetworkingRs(modId, payloads);
    for (const p of payloads) {
      if (p.customCodec) {
        unresolvedItems.push({
          kind: 'networking-codec',
          source: `${p.file}#${p.name}`,
          reason: `custom StreamCodec/NBT serializer requires manual Horizon PayloadCodec wiring (fields: ${p.fields.map((f) => f.name).join(', ') || 'none'})`,
        });
      }
    }
  }
  if (commands.length > 0) {
    modules.commands = renderLoweredCommandsRs(commands);
    if (verifiedHook('register_commands')) verifiedHooks.add('register_commands');
    for (const cmd of commands) {
      for (const arg of cmd.args) {
        if (!arg.mapped) {
          unresolvedItems.push({
            kind: 'command-arg',
            source: `${cmd.file}#/${cmd.name}.${arg.name}`,
            reason: `unmapped Brigadier argument type "${arg.brigadierType}" requires manual Horizon command parser wiring`,
          });
        }
      }
    }
  }
  if (keybinds.length > 0) {
    modules.keybinds = renderLoweredKeybindsRs(keybinds, side);
    if (verifiedHook('key_mapping_pre')) verifiedHooks.add('key_mapping_pre');
    if (side === 'server') {
      unresolvedItems.push({
        kind: 'keybind-side',
        source: `horizon-mod.toml#side`,
        reason: 'client KeyMapping registrations detected on a server-only mod; set side = "client" or "both"',
      });
    }
  }

  unresolvedItems.sort((a, b) => comparePaths(a.kind, b.kind) || comparePaths(a.source, b.source));

  return {
    schemaVersion: API_LOWERING_SCHEMA_VERSION,
    configs,
    payloads,
    commands,
    keybinds,
    verifiedHooks: [...verifiedHooks].sort(comparePaths),
    modules,
    unresolvedItems,
  };
}
