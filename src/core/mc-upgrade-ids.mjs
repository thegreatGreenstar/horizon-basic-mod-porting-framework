// Deterministic pre-1.13 Flattening tables, 1.13-1.20.6 vanilla ID renames,
// and OreDictionary -> convention/vanilla tag upgrader.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

export const MC_ID_UPGRADE_SCHEMA_VERSION = 1;

const WOOL_COLORS = Object.freeze([
  'white', 'orange', 'magenta', 'light_blue',
  'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue',
  'brown', 'green', 'red', 'black',
]);

const LOG_TYPES = Object.freeze(['oak', 'spruce', 'birch', 'jungle']);
const LOG2_TYPES = Object.freeze(['acacia', 'dark_oak']);
const STONE_VARIANTS = Object.freeze([
  'stone', 'granite', 'polished_granite', 'diorite',
  'polished_diorite', 'andesite', 'polished_andesite',
]);
const DYE_ITEMS = Object.freeze([
  'ink_sac', 'red_dye', 'green_dye', 'cocoa_beans',
  'lapis_lazuli', 'purple_dye', 'cyan_dye', 'light_gray_dye',
  'gray_dye', 'pink_dye', 'lime_dye', 'yellow_dye',
  'light_blue_dye', 'magenta_dye', 'orange_dye', 'bone_meal',
]);

const NUMERIC_BLOCK_BASE = Object.freeze({
  1: 'minecraft:stone',
  2: 'minecraft:grass_block',
  3: 'minecraft:dirt',
  4: 'minecraft:cobblestone',
  5: 'minecraft:planks',
  6: 'minecraft:sapling',
  7: 'minecraft:bedrock',
  12: 'minecraft:sand',
  13: 'minecraft:gravel',
  14: 'minecraft:gold_ore',
  15: 'minecraft:iron_ore',
  16: 'minecraft:coal_ore',
  17: 'minecraft:log',
  18: 'minecraft:leaves',
  20: 'minecraft:glass',
  24: 'minecraft:sandstone',
  31: 'minecraft:tallgrass',
  35: 'minecraft:wool',
  41: 'minecraft:gold_block',
  42: 'minecraft:iron_block',
  45: 'minecraft:bricks',
  48: 'minecraft:mossy_cobblestone',
  49: 'minecraft:obsidian',
  50: 'minecraft:torch',
  52: 'minecraft:mob_spawner',
  56: 'minecraft:diamond_ore',
  57: 'minecraft:diamond_block',
  58: 'minecraft:crafting_table',
  61: 'minecraft:furnace',
  73: 'minecraft:redstone_ore',
  79: 'minecraft:ice',
  80: 'minecraft:snow_block',
  82: 'minecraft:clay',
  87: 'minecraft:netherrack',
  88: 'minecraft:soul_sand',
  89: 'minecraft:glowstone',
  98: 'minecraft:stonebrick',
  121: 'minecraft:end_stone',
  159: 'minecraft:stained_hardened_clay',
  162: 'minecraft:log2',
  168: 'minecraft:prismarine',
  172: 'minecraft:hardened_clay',
  173: 'minecraft:coal_block',
});

const NUMERIC_ITEM_BASE = Object.freeze({
  ...NUMERIC_BLOCK_BASE,
  256: 'minecraft:iron_shovel',
  257: 'minecraft:iron_pickaxe',
  258: 'minecraft:iron_axe',
  260: 'minecraft:apple',
  261: 'minecraft:bow',
  262: 'minecraft:arrow',
  263: 'minecraft:coal',
  264: 'minecraft:diamond',
  265: 'minecraft:iron_ingot',
  266: 'minecraft:gold_ingot',
  280: 'minecraft:stick',
  287: 'minecraft:string',
  295: 'minecraft:wheat_seeds',
  296: 'minecraft:wheat',
  297: 'minecraft:bread',
  318: 'minecraft:flint',
  323: 'minecraft:sign',
  331: 'minecraft:redstone',
  332: 'minecraft:snowball',
  334: 'minecraft:leather',
  336: 'minecraft:brick',
  340: 'minecraft:book',
  344: 'minecraft:egg',
  348: 'minecraft:glowstone_dust',
  351: 'minecraft:dye',
  352: 'minecraft:bone',
  353: 'minecraft:sugar',
  368: 'minecraft:ender_pearl',
  369: 'minecraft:blaze_rod',
  371: 'minecraft:gold_nugget',
  388: 'minecraft:emerald',
  405: 'minecraft:nether_brick',
  406: 'minecraft:quartz',
  452: 'minecraft:iron_nugget',
});

const BLOCK_RENAMES = Object.freeze({
  'minecraft:brick_block': 'minecraft:bricks',
  'minecraft:grass': 'minecraft:short_grass',
  'minecraft:hardened_clay': 'minecraft:terracotta',
  'minecraft:lit_furnace': 'minecraft:furnace',
  'minecraft:mob_spawner': 'minecraft:spawner',
  'minecraft:noteblock': 'minecraft:note_block',
  'minecraft:red_flower': 'minecraft:poppy',
  'minecraft:reeds': 'minecraft:sugar_cane',
  'minecraft:sign': 'minecraft:oak_sign',
  'minecraft:snow_layer': 'minecraft:snow',
  'minecraft:standing_sign': 'minecraft:oak_sign',
  'minecraft:tallgrass': 'minecraft:short_grass',
  'minecraft:wall_sign': 'minecraft:oak_wall_sign',
  'minecraft:web': 'minecraft:cobweb',
  'minecraft:workbench': 'minecraft:crafting_table',
  'minecraft:yellow_flower': 'minecraft:dandelion',
});

const ITEM_RENAMES = Object.freeze({
  ...BLOCK_RENAMES,
  'minecraft:record_13': 'minecraft:music_disc_13',
  'minecraft:scute': 'minecraft:turtle_scute',
  'minecraft:speckled_melon': 'minecraft:glistering_melon_slice',
  'minecraft:wooden_door': 'minecraft:oak_door',
});

const ENTITY_RENAMES = Object.freeze({
  'minecraft:boat': 'minecraft:oak_boat',
  'minecraft:chest_boat': 'minecraft:oak_chest_boat',
  'minecraft:ender_crystal': 'minecraft:end_crystal',
  'minecraft:evocation_illager': 'minecraft:evoker',
  'minecraft:falling_sand': 'minecraft:falling_block',
  'minecraft:fireworks_rocket': 'minecraft:firework_rocket',
  'minecraft:illusion_illager': 'minecraft:illusioner',
  'minecraft:vindication_illager': 'minecraft:vindicator',
  'minecraft:xp_bottle': 'minecraft:experience_bottle',
  'minecraft:xp_orb': 'minecraft:experience_orb',
  'minecraft:zombie_pigman': 'minecraft:zombified_piglin',
});

const BIOME_RENAMES = Object.freeze({
  'minecraft:extreme_hills': 'minecraft:windswept_hills',
  'minecraft:extreme_hills_with_trees': 'minecraft:windswept_forest',
  'minecraft:gravelly_mountains': 'minecraft:windswept_gravelly_hills',
  'minecraft:hell': 'minecraft:nether_wastes',
  'minecraft:jungle_edge': 'minecraft:sparse_jungle',
  'minecraft:mesa': 'minecraft:badlands',
  'minecraft:mountains': 'minecraft:windswept_hills',
  'minecraft:mutated_plains': 'minecraft:sunflower_plains',
  'minecraft:redwood_taiga': 'minecraft:old_growth_pine_taiga',
  'minecraft:sky': 'minecraft:the_end',
  'minecraft:swampland': 'minecraft:swamp',
  'minecraft:wooded_badlands_plateau': 'minecraft:wooded_badlands',
});

const OREDICT_TO_TAG = Object.freeze({
  cobblestone: '#c:cobblestones',
  cropWheat: '#c:crops/wheat',
  dustGlowstone: '#c:dusts/glowstone',
  dustRedstone: '#c:dusts/redstone',
  gemDiamond: '#c:gems/diamond',
  gemEmerald: '#c:gems/emerald',
  gemLapis: '#c:gems/lapis',
  gemQuartz: '#c:gems/quartz',
  glass: '#c:glass_blocks',
  ingotCopper: '#c:ingots/copper',
  ingotGold: '#c:ingots/gold',
  ingotIron: '#c:ingots/iron',
  leather: '#c:leathers',
  logWood: '#minecraft:logs',
  nuggetGold: '#c:nuggets/gold',
  nuggetIron: '#c:nuggets/iron',
  oreCoal: '#c:ores/coal',
  oreDiamond: '#c:ores/diamond',
  oreEmerald: '#c:ores/emerald',
  oreGold: '#c:ores/gold',
  oreIron: '#c:ores/iron',
  oreLapis: '#c:ores/lapis',
  oreRedstone: '#c:ores/redstone',
  plankWood: '#minecraft:planks',
  sand: '#minecraft:sand',
  saplingTree: '#minecraft:saplings',
  slimeball: '#c:slime_balls',
  stickWood: '#c:rods/wooden',
  stone: '#c:stones',
  treeLeaves: '#minecraft:leaves',
});

function normalizeNamespaced(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return '';
  return s.includes(':') ? s : `minecraft:${s}`;
}

function flattenWithMeta(baseId, meta, kind) {
  if (meta === 32767) {
    return { id: baseId, wildcard: true, warning: `Wildcard metadata 32767 on ${baseId}; replace with a tag or explicit item list.` };
  }
  const m = Number.isInteger(meta) ? meta : null;
  if (m === null) return { id: baseId, wildcard: false, warning: null };

  if (baseId === 'minecraft:wool' && WOOL_COLORS[m]) {
    return { id: `minecraft:${WOOL_COLORS[m]}_wool`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:stained_hardened_clay' && WOOL_COLORS[m]) {
    return { id: `minecraft:${WOOL_COLORS[m]}_terracotta`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:log' && LOG_TYPES[m & 3]) {
    return { id: `minecraft:${LOG_TYPES[m & 3]}_log`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:log2' && LOG2_TYPES[m & 1]) {
    return { id: `minecraft:${LOG2_TYPES[m & 1]}_log`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:planks' && (LOG_TYPES[m] || LOG2_TYPES[m - 4])) {
    const wood = LOG_TYPES[m] ?? LOG2_TYPES[m - 4];
    return { id: `minecraft:${wood}_planks`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:sapling' && (LOG_TYPES[m] || LOG2_TYPES[m - 4])) {
    const wood = LOG_TYPES[m] ?? LOG2_TYPES[m - 4];
    return { id: `minecraft:${wood}_sapling`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:stone' && STONE_VARIANTS[m]) {
    return { id: `minecraft:${STONE_VARIANTS[m]}`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:dye' && DYE_ITEMS[m] && kind === 'item') {
    return { id: `minecraft:${DYE_ITEMS[m]}`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:coal' && kind === 'item') {
    return { id: m === 1 ? 'minecraft:charcoal' : 'minecraft:coal', wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:dirt') {
    if (m === 1) return { id: 'minecraft:coarse_dirt', wildcard: false, warning: null };
    if (m === 2) return { id: 'minecraft:podzol', wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:sand' && m === 1) {
    return { id: 'minecraft:red_sand', wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:stonebrick') {
    const variants = ['stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks'];
    if (variants[m]) return { id: `minecraft:${variants[m]}`, wildcard: false, warning: null };
  }
  if (baseId === 'minecraft:prismarine') {
    const variants = ['prismarine', 'prismarine_bricks', 'dark_prismarine'];
    if (variants[m]) return { id: `minecraft:${variants[m]}`, wildcard: false, warning: null };
  }

  return { id: baseId, wildcard: false, warning: null };
}

function upgradeRegistryId(id, meta, kind, numericTable, renameTable, options = {}) {
  const customIdMap = options.customIdMap ?? {};
  const key = meta !== undefined && meta !== null ? `${id}:${meta}` : String(id);
  const warnings = [];

  if (customIdMap[key]) {
    return { original: key, id: String(customIdMap[key]), changed: true, source: 'custom-override', warnings };
  }
  if (customIdMap[String(id)]) {
    return { original: key, id: String(customIdMap[String(id)]), changed: true, source: 'custom-override', warnings };
  }

  let base = null;
  let source = 'vanilla-table';
  const rawStr = String(id ?? '').trim();
  const isNumeric = /^\d+$/.test(rawStr);
  if (isNumeric) {
    const num = Number(rawStr);
    if (numericTable[num]) {
      base = numericTable[num];
    } else {
      warnings.push(`Unknown numeric ${kind} ID ${rawStr}; supply customIdMap override or verify manually.`);
      return { original: key, id: null, changed: false, source: 'unknown-numeric', warnings };
    }
  } else {
    base = normalizeNamespaced(rawStr);
  }

  const parsedMeta = typeof meta === 'number' ? meta : (meta !== undefined && meta !== null && /^\d+$/.test(String(meta)) ? Number(meta) : null);
  const flattened = flattenWithMeta(base, parsedMeta, kind);
  if (flattened.warning) warnings.push(flattened.warning);
  const renamed = renameTable[flattened.id] ?? flattened.id;
  const changed = renamed !== normalizeNamespaced(rawStr) || isNumeric || parsedMeta !== null;

  return {
    original: key,
    id: renamed,
    changed,
    wildcard: flattened.wildcard,
    source,
    warnings,
  };
}

export function upgradeBlockId(id, meta = null, options = {}) {
  return upgradeRegistryId(id, meta, 'block', NUMERIC_BLOCK_BASE, BLOCK_RENAMES, options);
}

export function upgradeItemId(id, meta = null, options = {}) {
  return upgradeRegistryId(id, meta, 'item', NUMERIC_ITEM_BASE, ITEM_RENAMES, options);
}

export function upgradeEntityId(id, options = {}) {
  const customIdMap = options.customIdMap ?? {};
  const raw = String(id ?? '').trim();
  if (customIdMap[raw]) {
    return { original: raw, id: String(customIdMap[raw]), changed: true, source: 'custom-override', warnings: [] };
  }
  const normalized = normalizeNamespaced(raw);
  const renamed = ENTITY_RENAMES[normalized] ?? normalized;
  return { original: raw, id: renamed, changed: renamed !== normalized, source: 'vanilla-table', warnings: [] };
}

export function upgradeBiomeId(id, options = {}) {
  const customIdMap = options.customIdMap ?? {};
  const raw = String(id ?? '').trim();
  if (customIdMap[raw]) {
    return { original: raw, id: String(customIdMap[raw]), changed: true, source: 'custom-override', warnings: [] };
  }
  const normalized = normalizeNamespaced(raw);
  const renamed = BIOME_RENAMES[normalized] ?? normalized;
  return { original: raw, id: renamed, changed: renamed !== normalized, source: 'vanilla-table', warnings: [] };
}

export function upgradeOreDictToTag(oreName) {
  const name = String(oreName ?? '').trim();
  if (OREDICT_TO_TAG[name]) {
    return { original: name, tag: OREDICT_TO_TAG[name], mapped: true, warnings: [] };
  }
  return {
    original: name,
    tag: null,
    mapped: false,
    warnings: [`Unmapped OreDictionary entry "${name}"; add a c: convention tag manually.`],
  };
}

export function upgradeIdentifierMap(entries = [], options = {}) {
  const upgraded = [];
  for (const entry of entries) {
    const kind = entry?.kind ?? 'item';
    if (kind === 'block') upgraded.push({ kind, ...upgradeBlockId(entry.id, entry.meta ?? null, options) });
    else if (kind === 'entity') upgraded.push({ kind, ...upgradeEntityId(entry.id, options) });
    else if (kind === 'biome') upgraded.push({ kind, ...upgradeBiomeId(entry.id, options) });
    else if (kind === 'oredict') upgraded.push({ kind, ...upgradeOreDictToTag(entry.id) });
    else upgraded.push({ kind: 'item', ...upgradeItemId(entry.id, entry.meta ?? null, options) });
  }
  upgraded.sort((a, b) => a.kind.localeCompare(b.kind) || String(a.original).localeCompare(String(b.original)));
  return {
    schemaVersion: MC_ID_UPGRADE_SCHEMA_VERSION,
    entries: upgraded,
    unmappedCount: upgraded.filter((e) => (e.kind === 'oredict' ? !e.mapped : e.id === null)).length,
    wildcardCount: upgraded.filter((e) => Boolean(e.wildcard)).length,
  };
}
