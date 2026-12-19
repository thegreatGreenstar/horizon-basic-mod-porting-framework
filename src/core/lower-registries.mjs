// Deterministic lowering of Fabric/Quilt/Forge/NeoForge registries and
// Block/Item/BlockEntity/Menu/Fluid/Entity subclasses to Horizon content JSON
// and #[mod_api::horizon_part] Rust stubs.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { toPascalCase, toScreamingSnake, toSnakeCase } from './java-ast.mjs';
import { comparePaths } from './shared.mjs';

export const REGISTRY_LOWERING_SCHEMA_VERSION = 1;

export const REGISTRY_FOLDER_MAP = Object.freeze({
  block: 'block',
  blocks: 'block',
  item: 'item',
  items: 'item',
  creative_tab: 'creative_tab',
  creative_mode_tab: 'creative_tab',
  creative_mode_tabs: 'creative_tab',
  item_group: 'creative_tab',
  item_groups: 'creative_tab',
  mob_effect: 'mob_effect',
  mob_effects: 'mob_effect',
  effect: 'mob_effect',
  status_effect: 'mob_effect',
  entity_type: 'entity_type',
  entity_types: 'entity_type',
  entity: 'entity_type',
  menu: 'menu',
  menus: 'menu',
  menu_type: 'menu',
  menu_types: 'menu',
  screen_handler: 'menu',
  fluid: 'fluid',
  fluids: 'fluid',
});

const REGISTRY_TO_PART_TRAIT = Object.freeze({
  block: 'BlockPart',
  item: 'ItemPart',
  block_entity: 'BlockEntityPart',
  block_entity_type: 'BlockEntityPart',
  block_entity_types: 'BlockEntityPart',
  menu: 'MenuPart',
  fluid: 'FluidPart',
  entity_type: 'EntityPart',
});

export const PART_BEHAVIOR_METHODS = Object.freeze({
  BlockPart: Object.freeze([
    'attack',
    'entityInside',
    'getAnalogOutputSignal',
    'getStateForPlacement',
    'hasAnalogOutputSignal',
    'neighborChanged',
    'onPlace',
    'onRemove',
    'playerWillDestroy',
    'randomTick',
    'stepOn',
    'tick',
    'use',
    'useItemOn',
    'useWithoutItem',
  ]),
  BlockEntityPart: Object.freeze([
    'clientTick',
    'getUpdatePacket',
    'getUpdateTag',
    'load',
    'loadAdditional',
    'saveAdditional',
    'serverTick',
    'tick',
  ]),
  ItemPart: Object.freeze([
    'appendHoverText',
    'finishUsingItem',
    'getUseDuration',
    'hurtEnemy',
    'interactLivingEntity',
    'inventoryTick',
    'mineBlock',
    'use',
    'useOn',
  ]),
  MenuPart: Object.freeze([
    'clickMenuButton',
    'quickMoveStack',
    'removed',
    'slotsChanged',
    'stillValid',
  ]),
  FluidPart: Object.freeze([
    'animateTick',
    'getAmount',
    'isSame',
    'randomTick',
    'tick',
  ]),
  EntityPart: Object.freeze([
    'addAdditionalSaveData',
    'baseTick',
    'defineSynchedData',
    'die',
    'hurt',
    'interact',
    'mobInteract',
    'readAdditionalSaveData',
    'registerGoals',
    'tick',
  ]),
});

const ALL_KNOWN_OVERRIDES = new Map();
for (const [trait, methods] of Object.entries(PART_BEHAVIOR_METHODS)) {
  for (const methodName of methods) {
    if (!ALL_KNOWN_OVERRIDES.has(methodName)) ALL_KNOWN_OVERRIDES.set(methodName, []);
    ALL_KNOWN_OVERRIDES.get(methodName).push(trait);
  }
}

const HORIZON_METHOD_HINT = Object.freeze({
  getAnalogOutputSignal: 'analog_output',
  hasAnalogOutputSignal: 'has_analog_output',
  entityInside: 'entity_inside',
});

function stripCommentsPreserveStrings(source) {
  const text = String(source ?? '');
  let out = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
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
    out += ch;
    i += 1;
  }
  return out;
}

function findMatchingDelim(text, openIdx, openChar, closeChar) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(raw) {
  const parts = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let depthAngle = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < raw.length) {
        if (raw[i] === '\\') { i += 2; continue; }
        if (raw[i] === quote) break;
        i += 1;
      }
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen -= 1;
    else if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace -= 1;
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket -= 1;
    else if (ch === '<') depthAngle += 1;
    else if (ch === '>') depthAngle = Math.max(0, depthAngle - 1);
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0 && depthAngle === 0) {
      const piece = raw.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = raw.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseNumberLiteral(raw) {
  const cleaned = String(raw ?? '').trim().replace(/[fFdDlL]$/, '');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseStringLiteral(raw) {
  const match = String(raw ?? '').trim().match(/^"((?:\\.|[^"\\])*)"$/);
  return match ? match[1] : null;
}

function canonicalizeRegistryKind(raw) {
  const lower = String(raw ?? '').trim().toLowerCase();
  if (REGISTRY_FOLDER_MAP[lower]) return REGISTRY_FOLDER_MAP[lower];
  if (lower.startsWith('block_entity')) return 'block_entity';
  return lower;
}

function extractChainedCalls(expr) {
  const calls = [];
  const re = /\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
  let match;
  while ((match = re.exec(expr)) !== null) {
    const name = match[1];
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingDelim(expr, openIdx, '(', ')');
    if (closeIdx === -1) continue;
    const argsRaw = expr.slice(openIdx + 1, closeIdx).trim();
    calls.push({ name, argsRaw });
    re.lastIndex = closeIdx + 1;
  }
  return calls;
}

const IGNORED_BUILDER_CALLS = new Set([
  'Properties',
  'Settings',
  'Builder',
  'of',
  'create',
  'copy',
  'ofFullCopy',
  'ofLegacyCopy',
  'register',
  'fromNamespaceAndPath',
  'parse',
  'tryParse',
  'literal',
  'translatable',
]);

/**
 * Parse chained BlockBehaviour.Properties / Item.Properties / FabricBlockSettings
 * builders into deterministic Horizon properties + unmapped setter records.
 */
export function parsePropertiesBuilder(expr) {
  const properties = {};
  const unmappedProperties = [];
  const sourceExpr = String(expr ?? '');
  if (!/Properties|Settings|stacksTo|durability|strength|lightLevel|luminance|noOcclusion|fireResistant|rarity|maxCount|maxDamage|food|sounds|sound/.test(sourceExpr)) {
    return { properties, unmappedProperties };
  }

  for (const call of extractChainedCalls(sourceExpr)) {
    if (IGNORED_BUILDER_CALLS.has(call.name)) continue;
    const args = call.argsRaw ? splitTopLevelArgs(call.argsRaw) : [];

    switch (call.name) {
      case 'strength': {
        const hardness = parseNumberLiteral(args[0]);
        if (hardness !== null) properties.hardness = hardness;
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        if (args.length >= 2) {
          const resistance = parseNumberLiteral(args[1]);
          if (resistance !== null) properties.explosion_resistance = resistance;
          else unmappedProperties.push({ setter: 'strength(resistance)', raw: args[1] });
        }
        break;
      }
      case 'hardness':
      case 'destroyTime': {
        const hardness = parseNumberLiteral(args[0]);
        if (hardness !== null) properties.hardness = hardness;
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'explosionResistance':
      case 'resistance': {
        const resistance = parseNumberLiteral(args[0]);
        if (resistance !== null) properties.explosion_resistance = resistance;
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'instabreak':
      case 'breakInstantly':
        properties.hardness = 0;
        break;
      case 'lightLevel':
      case 'luminance': {
        const direct = parseNumberLiteral(args[0]);
        const lambdaMatch = args[0]?.match(/->\s*(-?\d+(?:\.\d+)?)\s*$/);
        if (direct !== null) properties.light_level = direct;
        else if (lambdaMatch) properties.light_level = Number(lambdaMatch[1]);
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'noOcclusion':
      case 'nonOpaque':
        properties.no_occlusion = true;
        break;
      case 'noCollission':
      case 'noCollision':
        properties.no_collision = true;
        break;
      case 'requiresCorrectToolForDrops':
      case 'requiresTool':
        properties.requires_tool = true;
        break;
      case 'stacksTo':
      case 'maxCount': {
        const maxStack = parseNumberLiteral(args[0]);
        if (maxStack !== null) properties.max_stack_size = Math.trunc(maxStack);
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'durability':
      case 'maxDamage': {
        const maxDamage = parseNumberLiteral(args[0]);
        if (maxDamage !== null) properties.max_damage = Math.trunc(maxDamage);
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'fireResistant':
      case 'fireproof':
        properties.fire_resistant = true;
        break;
      case 'rarity': {
        const rarityMatch = args[0]?.match(/([A-Z_]+)$/);
        if (rarityMatch) properties.rarity = rarityMatch[1].toLowerCase();
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      case 'food': {
        properties.is_food = true;
        const nutritionMatch = call.argsRaw.match(/\.nutrition\(\s*(\d+)\s*\)/);
        const satMatch = call.argsRaw.match(/\.saturationMod(?:ifier)?\(\s*(\d+(?:\.\d+)?)[fF]?\s*\)/);
        if (nutritionMatch) properties.nutrition = Number(nutritionMatch[1]);
        if (satMatch) properties.saturation = Number(satMatch[1]);
        if (!nutritionMatch && !satMatch) {
          unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        }
        break;
      }
      case 'sound':
      case 'sounds': {
        const soundMatch = args[0]?.match(/([A-Z_]+)$/);
        if (soundMatch) properties.sound = soundMatch[1].toLowerCase();
        else unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
      default: {
        // Record unmapped builder setters explicitly instead of dropping them silently.
        unmappedProperties.push({ setter: call.name, raw: call.argsRaw });
        break;
      }
    }
  }

  const sortedProps = {};
  for (const key of Object.keys(properties).sort(comparePaths)) {
    sortedProps[key] = properties[key];
  }
  unmappedProperties.sort((a, b) => comparePaths(a.setter, b.setter) || comparePaths(a.raw, b.raw));
  return { properties: sortedProps, unmappedProperties };
}

function extractInstantiatedClass(expr) {
  const newMatch = String(expr ?? '').match(/\bnew\s+([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(/);
  if (newMatch) return newMatch[1];
  const refMatch = String(expr ?? '').match(/\b([A-Z][A-Za-z0-9_]*)::new\b/);
  if (refMatch) return refMatch[1];
  return null;
}

function parseResourceIdArg(argRaw, fallbackModId) {
  const arg = String(argRaw ?? '').trim();
  const twoArg = arg.match(/(?:new\s+(?:ResourceLocation|Identifier)|(?:ResourceLocation|Identifier)\.(?:fromNamespaceAndPath|of))\s*\(\s*([^,]+),\s*([^)]+)\)/);
  if (twoArg) {
    const nsLit = parseStringLiteral(twoArg[1]);
    const idLit = parseStringLiteral(twoArg[2]);
    return {
      namespace: nsLit ?? fallbackModId ?? null,
      id: idLit ?? null,
    };
  }
  const oneArg = arg.match(/(?:ResourceLocation|Identifier)\.(?:parse|tryParse|withDefaultNamespace)\s*\(\s*"([^"]+)"\s*\)/);
  if (oneArg) {
    const parts = oneArg[1].split(':');
    if (parts.length === 2) return { namespace: parts[0], id: parts[1] };
    return { namespace: fallbackModId ?? null, id: parts[0] };
  }
  return { namespace: fallbackModId ?? null, id: null };
}

/**
 * Extract Fabric, Quilt, Forge, and NeoForge registry entries plus chained
 * Properties builder fields from a single Java or Kotlin source file.
 */
export function extractRegistryEntries(source, relPath, options = {}) {
  const clean = stripCommentsPreserveStrings(source);
  const fallbackModId = options.modId ?? null;
  const entries = [];
  const seenKeys = new Set();

  const pushEntry = (entry) => {
    const key = `${entry.registry}:${entry.namespace ?? ''}:${entry.id}:${entry.file}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    entries.push(entry);
  };

  // 1. Fabric / Quilt: Registry.register(BuiltInRegistries.<REG>, <idExpr>, <valueExpr>)
  const regCallRe = /Registry\.register\s*\(/g;
  let match;
  while ((match = regCallRe.exec(clean)) !== null) {
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingDelim(clean, openIdx, '(', ')');
    if (closeIdx === -1) continue;
    const args = splitTopLevelArgs(clean.slice(openIdx + 1, closeIdx));
    if (args.length < 3) continue;
    const regMatch = args[0].match(/(?:BuiltInRegistries|Registries|Registry)\.([A-Z_]+)/);
    if (!regMatch) continue;
    const registry = canonicalizeRegistryKind(regMatch[1]);
    const parsedId = parseResourceIdArg(args[1], fallbackModId);
    if (!parsedId.id) continue;
    const valueExpr = args[2];
    const className = extractInstantiatedClass(valueExpr);
    const { properties, unmappedProperties } = parsePropertiesBuilder(valueExpr);
    const loader = /quilt/i.test(clean) ? 'quilt' : 'fabric';
    pushEntry({
      file: relPath,
      loader,
      registry,
      namespace: parsedId.namespace,
      id: parsedId.id,
      className,
      properties,
      unmappedProperties,
    });
  }

  // 2. Forge / NeoForge: DeferredRegister.create(...) / createBlocks(...) / createItems(...)
  const deferredKinds = new Map();
  for (const def of clean.matchAll(/([A-Za-z0-9_]+)\s*=\s*DeferredRegister\.create(?:Blocks|Items)?\s*\(([^)]*)\)/g)) {
    const varName = def[1];
    const full = def[0];
    if (/createBlocks/.test(full)) {
      deferredKinds.set(varName, 'block');
    } else if (/createItems/.test(full)) {
      deferredKinds.set(varName, 'item');
    } else {
      const kindMatch = def[2].match(/(?:Registries|ForgeRegistries|BuiltInRegistries)\.([A-Z_]+)/);
      if (kindMatch) deferredKinds.set(varName, canonicalizeRegistryKind(kindMatch[1]));
    }
  }

  if (deferredKinds.size > 0) {
    const defCallRe = /\b([A-Za-z0-9_]+)\.(register|registerBlock|registerSimpleBlock|registerItem|registerSimpleItem)\s*\(/g;
    while ((match = defCallRe.exec(clean)) !== null) {
      const varName = match[1];
      const helper = match[2];
      if (!deferredKinds.has(varName)) continue;
      const openIdx = match.index + match[0].length - 1;
      const closeIdx = findMatchingDelim(clean, openIdx, '(', ')');
      if (closeIdx === -1) continue;
      const args = splitTopLevelArgs(clean.slice(openIdx + 1, closeIdx));
      if (args.length < 1) continue;
      const id = parseStringLiteral(args[0]);
      if (!id) continue;
      const valueExpr = args.slice(1).join(', ');
      const className = helper === 'registerSimpleBlock' || helper === 'registerSimpleItem'
        ? null
        : extractInstantiatedClass(valueExpr);
      const { properties, unmappedProperties } = parsePropertiesBuilder(valueExpr);
      const registry = helper.includes('Block')
        ? 'block'
        : helper.includes('Item')
          ? 'item'
          : deferredKinds.get(varName);
      pushEntry({
        file: relPath,
        loader: 'forge-neoforge',
        registry,
        namespace: fallbackModId,
        id,
        className,
        properties,
        unmappedProperties,
      });
    }
  }

  entries.sort((a, b) => comparePaths(`${a.registry}:${a.id}:${a.file}`, `${b.registry}:${b.id}:${b.file}`));
  return entries;
}

/**
 * Extract behavior override methods declared inside `className` within `source`.
 */
export function extractClassOverrides(source, className) {
  if (!source || !className) return [];
  const clean = stripCommentsPreserveStrings(source);
  const classRe = new RegExp(`\\bclass\\s+${className}\\b[^{]*\\{`);
  const classMatch = classRe.exec(clean);
  if (!classMatch) return [];
  const openIdx = classMatch.index + classMatch[0].length - 1;
  const closeIdx = findMatchingDelim(clean, openIdx, '{', '}');
  if (closeIdx === -1) return [];
  const body = clean.slice(openIdx + 1, closeIdx);

  const overrides = [];
  const seen = new Set();
  const methodRe = /(@Override\s+)?(?:public|protected|private)\s+(?:static\s+|final\s+)*[A-Za-z0-9_.<>[\]?,\s]+?\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*\{/g;
  for (const m of body.matchAll(methodRe)) {
    const isAnnotated = Boolean(m[1]);
    const name = m[2];
    if (['if', 'for', 'while', 'switch', 'catch', 'super', 'this'].includes(name)) continue;
    if (seen.has(name)) continue;
    const knownTraits = ALL_KNOWN_OVERRIDES.get(name) ?? [];
    if (isAnnotated || knownTraits.length > 0) {
      seen.add(name);
      overrides.push({
        name,
        knownTraits,
        horizonHint: HORIZON_METHOD_HINT[name] ?? toSnakeCase(name),
        annotatedOverride: isAnnotated,
      });
    }
  }
  overrides.sort((a, b) => comparePaths(a.name, b.name));
  return overrides;
}

export function renderContentJson(entry, fallbackModId) {
  const folder = REGISTRY_FOLDER_MAP[entry.registry];
  if (!folder) return null;
  const ns = entry.namespace || fallbackModId;
  if (!ns || !entry.id) return null;
  const fullId = `${ns}:${entry.id}`;
  const doc = {
    id: fullId,
    kind: folder,
  };
  if (entry.properties && Object.keys(entry.properties).length > 0) {
    doc.properties = entry.properties;
  }
  if (entry.className && !['Block', 'Item', 'Fluid', 'CreativeModeTab', 'MobEffect', 'EntityType'].includes(entry.className)) {
    doc.behavior_class = entry.className;
  }
  return {
    rel: `data/${ns}/horizon/${folder}/${entry.id}.json`,
    folder,
    fullId,
    content: `${JSON.stringify(doc, null, 2)}\n`,
  };
}

export function renderPartRs(partInfo) {
  const structName = toPascalCase(partInfo.structBaseName);
  const lines = [
    '// Generated by horizon-port lower-registries.',
    `// Source class: ${partInfo.fqn ?? partInfo.className} (${partInfo.file})`,
    '// Verify exact Horizon Part trait method signatures against the local horizon-mod-api SDK.',
    '',
    'use mod_api::horizon_part;',
    '',
    `pub struct ${structName};`,
    '',
  ];

  // BlockEntityPart extends BlockPart: both traits must be annotated and implemented.
  const traits = new Set(partInfo.traits ?? []);
  if (traits.has('BlockEntityPart')) traits.add('BlockPart');
  const orderedTraits = [...traits].sort(comparePaths);

  for (const trait of orderedTraits) {
    lines.push('#[horizon_part]');
    lines.push(`impl ${trait} for ${structName} {`);
    const matchingOverrides = (partInfo.overrides ?? []).filter(
      (ov) => (ov.knownTraits ?? []).length === 0 || ov.knownTraits.includes(trait),
    );
    if (matchingOverrides.length === 0) {
      lines.push(`    // TODO: implement ${trait} behavior for ${partInfo.registryId}.`);
    } else {
      for (const ov of matchingOverrides) {
        lines.push(`    // Override \`${ov.name}\` -> Horizon \`${ov.horizonHint}\` (manual body required).`);
      }
    }
    lines.push('}', '');
  }

  return `${lines.join('\n')}`;
}

export function renderRegistriesWithPartsRs(modId, entries, parts) {
  const lines = [
    '// Mechanically extracted registry identifiers (paired with data/<id>/horizon/ JSON).',
    '',
  ];
  const seen = new Set();
  for (const r of entries) {
    const constName = toScreamingSnake(`${r.registry}_${r.id}`);
    if (seen.has(constName)) continue;
    seen.add(constName);
    const ns = r.namespace || modId;
    lines.push(`pub const ${constName}: &str = ${JSON.stringify(`${ns}:${r.id}`)};`);
  }
  if (parts.length > 0) {
    lines.push('', '// Part attachment helpers invoked from Hooks::register:');
    lines.push('pub fn attach_parts() {');
    for (const part of parts) {
      const structName = toPascalCase(part.structBaseName);
      lines.push(`    // Register crate::parts::${part.moduleName}::${structName} for ${part.registryId}`);
    }
    lines.push('}');
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Orchestrate deterministic registry + horizon_part lowering across all parsed
 * source files and raw source texts.
 */
export function lowerRegistries({
  modId,
  parsedFiles = [],
  sourceTextsByFile = {},
  symbolTable = null,
  fallbackRegistries = [],
} = {}) {
  const entries = [];
  const seenEntryKeys = new Set();

  for (const parsed of parsedFiles) {
    const rel = parsed.file;
    const rawText = sourceTextsByFile[rel];
    if (!rawText) continue;
    for (const entry of extractRegistryEntries(rawText, rel, { modId })) {
      const key = `${entry.registry}:${entry.namespace ?? modId}:${entry.id}`;
      if (seenEntryKeys.has(key)) continue;
      seenEntryKeys.add(key);
      entries.push(entry);
    }
  }

  // Merge any fallback registries extracted by java-ast that weren't matched above.
  for (const reg of fallbackRegistries) {
    const registry = canonicalizeRegistryKind(reg.registry);
    const key = `${registry}:${reg.namespace ?? modId}:${reg.id}`;
    if (seenEntryKeys.has(key)) continue;
    seenEntryKeys.add(key);
    entries.push({
      file: reg.file,
      loader: reg.loader,
      registry,
      namespace: reg.namespace ?? modId,
      id: reg.id,
      className: null,
      properties: {},
      unmappedProperties: [],
    });
  }

  entries.sort((a, b) => comparePaths(`${a.registry}:${a.id}:${a.file}`, `${b.registry}:${b.id}:${b.file}`));

  const contentFiles = [];
  const parts = [];
  const seenPartModules = new Set();
  const unresolvedItems = [];

  // Map simple class name -> symbol table records for fast lookup.
  const typesBySimple = new Map();
  if (symbolTable?.types) {
    for (const rec of Object.values(symbolTable.types)) {
      if (!typesBySimple.has(rec.simpleName)) typesBySimple.set(rec.simpleName, []);
      typesBySimple.get(rec.simpleName).push(rec);
    }
  }

  for (const entry of entries) {
    const rendered = renderContentJson(entry, modId);
    if (rendered) {
      contentFiles.push(rendered);
    }

    for (const unmapped of entry.unmappedProperties ?? []) {
      unresolvedItems.push({
        kind: 'registry-property',
        source: `${entry.file}#${entry.registry}:${entry.id}.${unmapped.setter}`,
        reason: `property setter "${unmapped.setter}(${unmapped.raw})" has no deterministic Horizon JSON mapping yet`,
      });
    }

    if (entry.className) {
      const candidates = typesBySimple.get(entry.className) ?? [];
      const typeRec = candidates.find((c) => c.file === entry.file) ?? candidates[0] ?? null;
      const classFile = typeRec?.file ?? entry.file;
      const classSource = sourceTextsByFile[classFile] ?? '';
      const overrides = extractClassOverrides(classSource, entry.className);
      const symbolTraits = typeRec && symbolTable?.inheritance?.[typeRec.fqn]?.horizonParts
        ? symbolTable.inheritance[typeRec.fqn].horizonParts.filter((t) => Object.prototype.hasOwnProperty.call(PART_BEHAVIOR_METHODS, t))
        : [];
      const traitSet = new Set(symbolTraits);
      const defaultTrait = REGISTRY_TO_PART_TRAIT[entry.registry];
      if (overrides.length > 0) {
        if (defaultTrait) traitSet.add(defaultTrait);
        for (const ov of overrides) {
          for (const tr of ov.knownTraits) {
            if (tr === defaultTrait || (defaultTrait === 'BlockPart' && tr === 'BlockEntityPart')) {
              traitSet.add(tr);
            }
          }
        }
      }

      if (overrides.length > 0 || symbolTraits.length > 0) {
        const moduleName = toSnakeCase(entry.className);
        if (!seenPartModules.has(moduleName)) {
          seenPartModules.add(moduleName);
          const ns = entry.namespace || modId;
          const partInfo = {
            moduleName,
            file: classFile,
            className: entry.className,
            structBaseName: `${entry.className}Part`,
            fqn: typeRec?.fqn ?? entry.className,
            registryId: `${ns}:${entry.id}`,
            traits: [...traitSet].sort(comparePaths),
            overrides,
          };
          parts.push({
            ...partInfo,
            rel: `src/parts/${moduleName}.rs`,
            content: renderPartRs(partInfo),
          });
          for (const ov of overrides) {
            unresolvedItems.push({
              kind: 'part-override',
              source: `${classFile}#${entry.className}.${ov.name}`,
              reason: `behavior override lowered to #[horizon_part] stub (${partInfo.traits.join(', ')}); implement body manually`,
            });
          }
        }
      }
    }
  }

  parts.sort((a, b) => comparePaths(a.moduleName, b.moduleName));
  contentFiles.sort((a, b) => comparePaths(a.rel, b.rel));
  unresolvedItems.sort((a, b) => comparePaths(a.kind, b.kind) || comparePaths(a.source, b.source));

  return {
    schemaVersion: REGISTRY_LOWERING_SCHEMA_VERSION,
    entries,
    contentFiles,
    parts,
    hasRegistries: entries.length > 0 || parts.length > 0,
    unresolvedItems,
  };
}
