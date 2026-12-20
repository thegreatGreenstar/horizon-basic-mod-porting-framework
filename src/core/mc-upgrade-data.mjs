// Deterministic pre-1.20.5 item NBT -> Data Components, recipe, loot table,
// and pre-1.13 .lang -> .json upgrader.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { upgradeItemId, upgradeOreDictToTag } from './mc-upgrade-ids.mjs';

export const MC_DATA_UPGRADE_SCHEMA_VERSION = 1;

function sortObject(obj) {
  if (Array.isArray(obj)) return obj.map(sortObject);
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const key of Object.keys(obj).sort()) {
    out[key] = sortObject(obj[key]);
  }
  return out;
}

export function convertItemNbtToComponents(nbtObject) {
  const src = nbtObject && typeof nbtObject === 'object' && !Array.isArray(nbtObject) ? nbtObject : {};
  const components = {};
  const customData = {};
  const warnings = [];
  const convertedKeys = [];

  for (const [key, value] of Object.entries(src)) {
    if (key === 'display' && value && typeof value === 'object') {
      if (value.Name !== undefined) {
        components['minecraft:custom_name'] = value.Name;
        convertedKeys.push('display.Name -> minecraft:custom_name');
      }
      if (value.Lore !== undefined) {
        components['minecraft:lore'] = Array.isArray(value.Lore) ? value.Lore : [value.Lore];
        convertedKeys.push('display.Lore -> minecraft:lore');
      }
      if (value.color !== undefined) {
        components['minecraft:dyed_color'] = { rgb: value.color };
        convertedKeys.push('display.color -> minecraft:dyed_color');
      }
      for (const dk of Object.keys(value)) {
        if (dk !== 'Name' && dk !== 'Lore' && dk !== 'color') {
          customData[`display_${dk}`] = value[dk];
        }
      }
    } else if (key === 'Enchantments' && Array.isArray(value)) {
      const levels = {};
      for (const ench of value) {
        if (ench && typeof ench === 'object' && ench.id) {
          levels[String(ench.id)] = Number(ench.lvl ?? 1);
        }
      }
      components['minecraft:enchantments'] = { levels: sortObject(levels) };
      convertedKeys.push('Enchantments -> minecraft:enchantments');
    } else if (key === 'StoredEnchantments' && Array.isArray(value)) {
      const levels = {};
      for (const ench of value) {
        if (ench && typeof ench === 'object' && ench.id) {
          levels[String(ench.id)] = Number(ench.lvl ?? 1);
        }
      }
      components['minecraft:stored_enchantments'] = { levels: sortObject(levels) };
      convertedKeys.push('StoredEnchantments -> minecraft:stored_enchantments');
    } else if (key === 'Damage') {
      components['minecraft:damage'] = value;
      convertedKeys.push('Damage -> minecraft:damage');
    } else if (key === 'Unbreakable') {
      components['minecraft:unbreakable'] = value ? {} : { show_in_tooltip: false };
      convertedKeys.push('Unbreakable -> minecraft:unbreakable');
    } else if (key === 'CustomModelData') {
      components['minecraft:custom_model_data'] = value;
      convertedKeys.push('CustomModelData -> minecraft:custom_model_data');
    } else if (key === 'Potion') {
      components['minecraft:potion_contents'] = { potion: value };
      convertedKeys.push('Potion -> minecraft:potion_contents');
    } else if (key === 'CustomPotionEffects') {
      const prev = components['minecraft:potion_contents'] ?? {};
      components['minecraft:potion_contents'] = { ...prev, custom_effects: value };
      convertedKeys.push('CustomPotionEffects -> minecraft:potion_contents.custom_effects');
    } else if (key === 'AttributeModifiers') {
      components['minecraft:attribute_modifiers'] = value;
      convertedKeys.push('AttributeModifiers -> minecraft:attribute_modifiers');
    } else if (key === 'HideFlags') {
      components['minecraft:tooltip_display'] = { legacy_hide_flags: value };
      warnings.push('HideFlags mapped to minecraft:tooltip_display.legacy_hide_flags; verify per-component visibility for 26.3.');
      convertedKeys.push('HideFlags -> minecraft:tooltip_display');
    } else {
      customData[key] = value;
    }
  }

  if (Object.keys(customData).length > 0) {
    components['minecraft:custom_data'] = sortObject(customData);
    convertedKeys.push('custom -> minecraft:custom_data');
  }

  return {
    schemaVersion: MC_DATA_UPGRADE_SCHEMA_VERSION,
    components: sortObject(components),
    convertedKeys: convertedKeys.sort(),
    preservedCustomKeys: Object.keys(customData).sort(),
    warnings,
  };
}

export function upgradeLegacyLangFile(langText, namespace = 'minecraft') {
  const ns = String(namespace ?? 'minecraft').trim().toLowerCase() || 'minecraft';
  const out = {};
  const convertedKeys = [];
  const lines = String(langText ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const rawKey = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1);
    let newKey = rawKey;
    const tileMatch = rawKey.match(/^tile\.(.+)\.name$/);
    const itemMatch = rawKey.match(/^item\.(.+)\.name$/);
    const entityMatch = rawKey.match(/^entity\.(.+)\.name$/);
    if (tileMatch) newKey = `block.${ns}.${tileMatch[1]}`;
    else if (itemMatch) newKey = `item.${ns}.${itemMatch[1]}`;
    else if (entityMatch) newKey = `entity.${ns}.${entityMatch[1]}`;
    out[newKey] = val;
    if (newKey !== rawKey) convertedKeys.push(`${rawKey} -> ${newKey}`);
  }

  return {
    schemaVersion: MC_DATA_UPGRADE_SCHEMA_VERSION,
    namespace: ns,
    entries: sortObject(out),
    convertedKeys: convertedKeys.sort(),
    entryCount: Object.keys(out).length,
  };
}

function upgradeIngredient(ing, options) {
  if (!ing || typeof ing !== 'object') return ing;
  if (Array.isArray(ing)) return ing.map((item) => upgradeIngredient(item, options));
  if (ing.type === 'forge:ore_dict' && ing.ore) {
    const mapped = upgradeOreDictToTag(ing.ore);
    if (mapped.mapped) {
      return { tag: mapped.tag.replace(/^#/, '') };
    }
    return { ...ing };
  }
  const out = { ...ing };
  if (out.item !== undefined) {
    const upgraded = upgradeItemId(out.item, out.data ?? null, options);
    if (upgraded.id) out.item = upgraded.id;
    delete out.data;
  }
  return out;
}

export function upgradeLegacyRecipeJson(recipe, options = {}) {
  const src = recipe && typeof recipe === 'object' ? JSON.parse(JSON.stringify(recipe)) : {};
  const changes = [];
  const warnings = [];

  if (src.key && typeof src.key === 'object') {
    for (const [k, v] of Object.entries(src.key)) {
      const next = upgradeIngredient(v, options);
      if (JSON.stringify(next) !== JSON.stringify(v)) {
        src.key[k] = next;
        changes.push(`key.${k}`);
      }
    }
  }
  if (Array.isArray(src.ingredients)) {
    src.ingredients = src.ingredients.map((ing, idx) => {
      const next = upgradeIngredient(ing, options);
      if (JSON.stringify(next) !== JSON.stringify(ing)) changes.push(`ingredients[${idx}]`);
      return next;
    });
  }
  if (src.ingredient) {
    const next = upgradeIngredient(src.ingredient, options);
    if (JSON.stringify(next) !== JSON.stringify(src.ingredient)) {
      src.ingredient = next;
      changes.push('ingredient');
    }
  }
  if (src.result && typeof src.result === 'object') {
    if (src.result.item !== undefined) {
      const upgraded = upgradeItemId(src.result.item, src.result.data ?? null, options);
      src.result.id = upgraded.id ?? src.result.item;
      delete src.result.item;
      if (src.result.data !== undefined) delete src.result.data;
      changes.push('result.item -> result.id');
    }
    if (src.result.nbt && typeof src.result.nbt === 'object') {
      const conv = convertItemNbtToComponents(src.result.nbt);
      src.result.components = { ...(src.result.components ?? {}), ...conv.components };
      delete src.result.nbt;
      warnings.push(...conv.warnings);
      changes.push('result.nbt -> result.components');
    }
  }

  return {
    schemaVersion: MC_DATA_UPGRADE_SCHEMA_VERSION,
    recipe: sortObject(src),
    changes: changes.sort(),
    warnings,
  };
}

export function upgradeLegacyLootTableJson(loot, options = {}) {
  const src = loot && typeof loot === 'object' ? JSON.parse(JSON.stringify(loot)) : {};
  const changes = [];
  const warnings = [];

  const walkFunctions = (fns, prefix) => {
    if (!Array.isArray(fns)) return;
    for (let i = 0; i < fns.length; i += 1) {
      const fn = fns[i];
      if (!fn || typeof fn !== 'object') continue;
      if (fn.function === 'minecraft:set_nbt' || fn.function === 'set_nbt') {
        fn.function = 'minecraft:set_components';
        if (fn.tag && typeof fn.tag === 'object') {
          const conv = convertItemNbtToComponents(fn.tag);
          fn.components = conv.components;
          delete fn.tag;
          warnings.push(...conv.warnings);
        }
        changes.push(`${prefix}[${i}]:set_nbt -> set_components`);
      } else if (fn.function === 'minecraft:set_data' || fn.function === 'set_data') {
        warnings.push(`${prefix}[${i}] uses legacy set_data metadata; replace with flattened item IDs.`);
      }
    }
  };

  if (Array.isArray(src.pools)) {
    for (let p = 0; p < src.pools.length; p += 1) {
      const pool = src.pools[p];
      if (Array.isArray(pool?.entries)) {
        for (let e = 0; e < pool.entries.length; e += 1) {
          const entry = pool.entries[e];
          if (entry?.name && typeof entry.name === 'string') {
            const up = upgradeItemId(entry.name, null, options);
            if (up.changed && up.id) {
              entry.name = up.id;
              changes.push(`pools[${p}].entries[${e}].name`);
            }
          }
          walkFunctions(entry?.functions, `pools[${p}].entries[${e}].functions`);
        }
      }
      walkFunctions(pool?.functions, `pools[${p}].functions`);
    }
  }

  return {
    schemaVersion: MC_DATA_UPGRADE_SCHEMA_VERSION,
    lootTable: sortObject(src),
    changes: changes.sort(),
    warnings,
  };
}

export function upgradeModDataTree(inputDir, outDir, options = {}) {
  const srcRoot = path.resolve(inputDir);
  const dstRoot = path.resolve(outDir);
  if (srcRoot === dstRoot) {
    throw new Error('upgradeModDataTree refuses overlapping input and output directories');
  }
  if (fs.existsSync(dstRoot) && !options.force) {
    throw new Error(`upgradeModDataTree output already exists (pass force: true to overwrite): ${path.basename(dstRoot)}`);
  }
  fs.rmSync(dstRoot, { recursive: true, force: true });
  fs.mkdirSync(dstRoot, { recursive: true });

  const convertedFiles = [];
  const warnings = [];

  const visit = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(srcRoot, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (/^assets\/([^/]+)\/lang\/([^/]+)\.lang$/i.test(rel)) {
        const m = rel.match(/^assets\/([^/]+)\/lang\/([^/]+)\.lang$/i);
        const ns = m[1];
        const langName = m[2].toLowerCase();
        const outRel = `assets/${ns}/lang/${langName}.json`;
        const up = upgradeLegacyLangFile(fs.readFileSync(full, 'utf8'), ns);
        const outFile = path.join(dstRoot, outRel);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, `${JSON.stringify(up.entries, null, 2)}\n`);
        convertedFiles.push({ from: rel, to: outRel, kind: 'lang', changes: up.convertedKeys.length });
      } else if (/^data\/([^/]+)\/recipes?\/.+\.json$/i.test(rel)) {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const up = upgradeLegacyRecipeJson(parsed, options);
        const outRel = rel.replace(/\/recipes\//, '/recipe/');
        const outFile = path.join(dstRoot, outRel);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, `${JSON.stringify(up.recipe, null, 2)}\n`);
        warnings.push(...up.warnings);
        convertedFiles.push({ from: rel, to: outRel, kind: 'recipe', changes: up.changes.length });
      } else if (/^data\/([^/]+)\/loot_tables?\/.+\.json$/i.test(rel)) {
        const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
        const up = upgradeLegacyLootTableJson(parsed, options);
        const outRel = rel.replace(/\/loot_tables\//, '/loot_table/');
        const outFile = path.join(dstRoot, outRel);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.writeFileSync(outFile, `${JSON.stringify(up.lootTable, null, 2)}\n`);
        warnings.push(...up.warnings);
        convertedFiles.push({ from: rel, to: outRel, kind: 'loot_table', changes: up.changes.length });
      } else {
        const outFile = path.join(dstRoot, rel);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.copyFileSync(full, outFile);
      }
    }
  };

  visit(srcRoot);
  convertedFiles.sort((a, b) => a.to.localeCompare(b.to));

  return {
    schemaVersion: MC_DATA_UPGRADE_SCHEMA_VERSION,
    convertedFiles,
    warnings: [...new Set(warnings)].sort(),
  };
}
