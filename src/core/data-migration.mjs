// Deterministic data-pack and NeoForge content JSON migration helper.
// Rules are verified against pinned Horizon commit 54699dc:
// - [HORIZON-CONTENT]: docs/modding/src/how-to/content-mods.md
//   Horizon registry declarations live under data/<ns>/horizon/<category>/
//   (block, item, creative_tab, mob_effect, entity_type, menu, fluid,
//   vanilla_block_shapes). Standard 26.3 data-pack files live under singular
//   directories at data/<ns>/<category>/ (recipe, loot_table, advancement,
//   tags/block, tags/item, etc.) and data/<ns>/worldgen/{feature,carver}/.
// - [HORIZON-NEOFORGE-DATA]: docs/design/mod-api/neoforge-data.md
//   Documents convention item tags, tag remove lists, the six built-in
//   entity_type data maps, neoforge:conditions, holder sets, and explicitly
//   records that structure modifiers and global loot modifiers are not loaded.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { materialize, resolveArchiveLimits } from './archive.mjs';
import { portablePathProblem } from './extract.mjs';
import { resourceRoot } from './inspect.mjs';
import { comparePaths, exists, relative, walkFiles } from './shared.mjs';

export const DATA_MIGRATION_SCHEMA_VERSION = 1;
export const DATA_MIGRATION_KIND = 'horizon-port-data-migration';

const VERIFICATION_NOTE = 'Path and schema audit only. Migrated files are not verified to load unchanged until checked with cargo horizon-mod check or a Horizon run.';

// Table-driven migration rules citing pinned docs at commit 54699dc.
export const DATA_MIGRATION_RULES = Object.freeze({
  horizonCategories: Object.freeze([
    'block',
    'creative_tab',
    'entity_type',
    'fluid',
    'item',
    'menu',
    'mob_effect',
    'vanilla_block_shapes',
  ]),
  pluralToSingular: Object.freeze({
    advancements: 'advancement',
    item_modifiers: 'item_modifier',
    loot_tables: 'loot_table',
    predicates: 'predicate',
    recipes: 'recipe',
  }),
  carriedCategories: Object.freeze([
    'advancement',
    'damage_type',
    'enchantment',
    'instrument',
    'item_modifier',
    'jukebox_song',
    'loot_table',
    'predicate',
    'recipe',
    'trim_material',
    'trim_pattern',
  ]),
  tagPluralToSingular: Object.freeze({
    blocks: 'block',
    damage_types: 'damage_type',
    enchantments: 'enchantment',
    entity_types: 'entity_type',
    fluids: 'fluid',
    functions: 'function',
    game_events: 'game_event',
    items: 'item',
    'worldgen/biomes': 'worldgen/biome',
    'worldgen/structures': 'worldgen/structure',
  }),
  carriedTagCategories: Object.freeze([
    'block',
    'damage_type',
    'enchantment',
    'entity_type',
    'fluid',
    'function',
    'game_event',
    'item',
    'worldgen/biome',
    'worldgen/structure',
  ]),
  worldgenRenames: Object.freeze({
    configured_carver: 'carver',
    configured_feature: 'feature',
  }),
  carriedWorldgenCategories: Object.freeze([
    'biome',
    'carver',
    'feature',
    'placed_feature',
    'processor_list',
    'structure',
    'structure_set',
    'template_pool',
  ]),
  neoforgeEntityDataMaps: Object.freeze([
    'acceptable_villager_distances',
    'parrot_imitations',
    'raid_hero_gifts',
    'vibration_frequencies',
    'villager_compostables',
    'villager_types',
  ]),
  supportedRecipeTypes: Object.freeze([
    'minecraft:blasting',
    'minecraft:campfire_cooking',
    'minecraft:crafting_decorated_pot',
    'minecraft:crafting_shaped',
    'minecraft:crafting_shapeless',
    'minecraft:crafting_transmute',
    'minecraft:smelting',
    'minecraft:smithing_transform',
    'minecraft:smithing_trim',
    'minecraft:smoking',
    'minecraft:stonecutting',
  ]),
  supportedBiomeModifierTypes: Object.freeze([
    'forge:add_carvers',
    'forge:add_features',
    'forge:add_spawn_costs',
    'forge:add_spawns',
    'forge:none',
    'forge:remove_carvers',
    'forge:remove_features',
    'forge:remove_spawn_costs',
    'forge:remove_spawns',
    'horizon:modify_biome',
    'neoforge:add_carvers',
    'neoforge:add_features',
    'neoforge:add_spawn_costs',
    'neoforge:add_spawns',
    'neoforge:none',
    'neoforge:remove_carvers',
    'neoforge:remove_features',
    'neoforge:remove_spawn_costs',
    'neoforge:remove_spawns',
  ]),
  supportedLoadConditions: Object.freeze([
    'neoforge:and',
    'neoforge:mod_loaded',
    'neoforge:not',
    'neoforge:or',
    'neoforge:true',
  ]),
  supportedHolderSetTypes: Object.freeze([
    'neoforge:and',
    'neoforge:any',
    'neoforge:not',
    'neoforge:or',
  ]),
});

const HORIZON_CATEGORIES = new Set(DATA_MIGRATION_RULES.horizonCategories);
const CARRIED_CATEGORIES = new Set(DATA_MIGRATION_RULES.carriedCategories);
const CARRIED_TAG_CATEGORIES = new Set(DATA_MIGRATION_RULES.carriedTagCategories);
const CARRIED_WORLDGEN_CATEGORIES = new Set(DATA_MIGRATION_RULES.carriedWorldgenCategories);
const NEOFORGE_ENTITY_DATA_MAPS = new Set(DATA_MIGRATION_RULES.neoforgeEntityDataMaps);
const SUPPORTED_RECIPE_TYPES = new Set(DATA_MIGRATION_RULES.supportedRecipeTypes);
const SUPPORTED_BIOME_MODIFIER_TYPES = new Set(DATA_MIGRATION_RULES.supportedBiomeModifierTypes);
const SUPPORTED_LOAD_CONDITIONS = new Set(DATA_MIGRATION_RULES.supportedLoadConditions);
const SUPPORTED_HOLDER_SET_TYPES = new Set(DATA_MIGRATION_RULES.supportedHolderSetTypes);

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function resolveOutputPath(root, rel) {
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck === '..' || relCheck.startsWith(`..${path.sep}`) || path.isAbsolute(relCheck)) {
    throw new Error(`Refusing to write outside the migration directory: ${JSON.stringify(rel)}`);
  }
  return full;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normalizeId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
}

function createPathClaims() {
  const exact = new Map();
  const folded = new Map();
  return {
    claim(targetRel, sourceRel) {
      const exactOwner = exact.get(targetRel);
      if (exactOwner !== undefined && exactOwner !== sourceRel) {
        throw new Error(`Migration output path collision: ${JSON.stringify(exactOwner)} and ${JSON.stringify(sourceRel)} both map to ${JSON.stringify(targetRel)}`);
      }
      const key = targetRel.normalize('NFC').toLowerCase();
      const foldedOwner = folded.get(key);
      if (foldedOwner !== undefined && foldedOwner.target !== targetRel) {
        throw new Error(`Migration output paths collide on case-insensitive filesystems: ${JSON.stringify(foldedOwner.target)} (from ${JSON.stringify(foldedOwner.source)}) and ${JSON.stringify(targetRel)} (from ${JSON.stringify(sourceRel)})`);
      }
      exact.set(targetRel, sourceRel);
      folded.set(key, { target: targetRel, source: sourceRel });
    },
  };
}

function findUnsupportedLoadCondition(value) {
  if (!Array.isArray(value)) return 'non-array neoforge:conditions';
  for (const item of value) {
    const issue = checkConditionObject(item);
    if (issue) return issue;
  }
  return null;
}

function checkConditionObject(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return 'non-object condition entry';
  }
  const type = typeof item.type === 'string' ? item.type.trim() : '';
  if (!SUPPORTED_LOAD_CONDITIONS.has(type)) {
    return type || '(missing type)';
  }
  if (type === 'neoforge:not') {
    return checkConditionObject(item.value);
  }
  if (type === 'neoforge:and' || type === 'neoforge:or') {
    if (!Array.isArray(item.values)) return `${type} (non-array values)`;
    for (const child of item.values) {
      const issue = checkConditionObject(child);
      if (issue) return issue;
    }
  }
  return null;
}

function findUnsupportedHolderSetType(value, { allowClimate = false } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const issue = findUnsupportedHolderSetType(item, { allowClimate });
      if (issue) return issue;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  const type = typeof value.type === 'string' ? value.type.trim() : '';
  if (!type) return null;
  if (allowClimate && type === 'horizon:climate') return null;
  if (!SUPPORTED_HOLDER_SET_TYPES.has(type)) return type;
  if (type === 'neoforge:not') {
    return findUnsupportedHolderSetType(value.value, { allowClimate });
  }
  if (type === 'neoforge:and' || type === 'neoforge:or') {
    if (Array.isArray(value.values)) {
      for (const child of value.values) {
        const issue = findUnsupportedHolderSetType(child, { allowClimate });
        if (issue) return issue;
      }
    }
  }
  return null;
}

function inspectJsonSemantics(json, { category, tagCategory, worldgenCategory, isBiomeModifier }) {
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    if (Object.prototype.hasOwnProperty.call(json, 'neoforge:conditions')) {
      const badCondition = findUnsupportedLoadCondition(json['neoforge:conditions']);
      if (badCondition) {
        return {
          code: 'unsupported-load-condition',
          reason: `Unsupported neoforge:conditions entry "${badCondition}" requires manual handling.`,
          citation: '[HORIZON-NEOFORGE-DATA]',
        };
      }
    }
    if (category === 'recipe') {
      const typeId = normalizeId(json.type);
      if (!typeId) {
        return {
          code: 'missing-recipe-type',
          reason: 'Recipe JSON has no type field and cannot be verified as a supported 26.3 recipe.',
          citation: '[HORIZON-CONTENT]',
        };
      }
      if (!SUPPORTED_RECIPE_TYPES.has(typeId)) {
        return {
          code: 'unsupported-recipe-serializer',
          reason: `Recipe serializer "${typeId}" is not a documented vanilla 26.3 serializer and needs manual porting.`,
          citation: '[HORIZON-CONTENT]',
        };
      }
    }
    if (isBiomeModifier) {
      const type = typeof json.type === 'string' ? json.type.trim() : '';
      if (!type || !SUPPORTED_BIOME_MODIFIER_TYPES.has(type)) {
        return {
          code: 'unsupported-biome-modifier-type',
          reason: `Biome modifier type "${type || '(missing)'}" is not a supported Horizon/NeoForge modifier type.`,
          citation: '[HORIZON-CONTENT]',
        };
      }
      const badBiomeSet = findUnsupportedHolderSetType(json.biomes, { allowClimate: true });
      if (badBiomeSet) {
        return {
          code: 'unsupported-holder-set-type',
          reason: `Custom holder set type "${badBiomeSet}" in biomes selector is not supported by Horizon yet.`,
          citation: '[HORIZON-NEOFORGE-DATA]',
        };
      }
      for (const field of ['features', 'entity_types', 'carvers']) {
        const badSet = findUnsupportedHolderSetType(json[field], { allowClimate: false });
        if (badSet) {
          return {
            code: 'unsupported-holder-set-type',
            reason: `Custom holder set type "${badSet}" in ${field} selector is not supported by Horizon yet.`,
            citation: '[HORIZON-NEOFORGE-DATA]',
          };
        }
      }
    }
    if (category === 'enchantment') {
      for (const field of ['supported_items', 'primary_items', 'exclusive_set']) {
        const badSet = findUnsupportedHolderSetType(json[field], { allowClimate: false });
        if (badSet) {
          return {
            code: 'unsupported-holder-set-type',
            reason: `Custom holder set type "${badSet}" in ${field} is not supported by Horizon yet.`,
            citation: '[HORIZON-NEOFORGE-DATA]',
          };
        }
      }
    }
    if (worldgenCategory === 'structure') {
      const badBiomeSet = findUnsupportedHolderSetType(json.biomes, { allowClimate: false });
      if (badBiomeSet) {
        return {
          code: 'unsupported-holder-set-type',
          reason: `Custom holder set type "${badBiomeSet}" in structure biomes is not supported by Horizon yet.`,
          citation: '[HORIZON-NEOFORGE-DATA]',
        };
      }
    }
    if (tagCategory && Array.isArray(json.remove) && json.values !== undefined && !Array.isArray(json.values)) {
      return {
        code: 'malformed-tag-values',
        reason: 'Tag JSON has a non-array values field and requires manual review.',
        citation: '[HORIZON-NEOFORGE-DATA]',
      };
    }
  }
  return null;
}

function classifyDataPath(relPath) {
  const parts = relPath.split('/');
  // Expected: data/<namespace>/<category>/<...rest>
  if (parts[0] !== 'data' || parts.length < 4) {
    return {
      status: 'unmapped',
      code: 'invalid-data-layout',
      reason: 'File is not under data/<namespace>/<category>/<file>.',
      citation: '[HORIZON-CONTENT]',
    };
  }
  const ns = parts[1];
  const category = parts[2];
  const rest = parts.slice(3);

  // Enforce documented namespace fences for minecraft, c and horizon.
  if (ns === 'minecraft' && category !== 'tags') {
    return {
      status: 'unmapped',
      code: 'namespace-fence',
      reason: 'Only data/minecraft/tags/ is documented as allowed in the minecraft namespace for Horizon content mods.',
      citation: '[HORIZON-CONTENT]',
    };
  }
  if (ns === 'c' && category !== 'tags') {
    return {
      status: 'unmapped',
      code: 'namespace-fence',
      reason: 'Only convention tags under data/c/tags/ are documented as loaded in the c namespace.',
      citation: '[HORIZON-NEOFORGE-DATA]',
    };
  }
  if (ns === 'horizon') {
    const isSecondaryPoi = category === 'tags' && rest[0] === 'block' && rest[1] === 'villager_secondary_poi';
    const isGolemHeads = category === 'tags' && rest.length === 2 && rest[0] === 'block' && rest[1] === 'golem_heads.json';
    if (!isSecondaryPoi && !isGolemHeads) {
      return {
        status: 'unmapped',
        code: 'namespace-fence',
        reason: 'Only villager_secondary_poi and golem_heads.json under data/horizon/tags/block/ are documented as allowed.',
        citation: '[HORIZON-CONTENT]',
      };
    }
    return {
      status: 'carried',
      targetPath: relPath,
      rule: 'horizon-namespace-tag',
      citation: '[HORIZON-CONTENT]',
      category: 'tags',
      tagCategory: 'block',
    };
  }

  // Horizon-specific registry declarations under data/<ns>/horizon/<category>/
  if (category === 'horizon') {
    if (rest.length < 2 || !HORIZON_CATEGORIES.has(rest[0])) {
      return {
        status: 'unmapped',
        code: 'unknown-horizon-category',
        reason: `Unrecognized Horizon declaration category "${rest[0] ?? '(missing)'}" under data/${ns}/horizon/.`,
        citation: '[HORIZON-CONTENT]',
      };
    }
    return {
      status: 'carried',
      targetPath: relPath,
      rule: 'horizon-registry-declaration',
      citation: '[HORIZON-CONTENT]',
      category: 'horizon',
    };
  }

  // Tags (including plural-to-singular normalization)
  if (category === 'tags') {
    if (rest.length < 2) {
      return {
        status: 'unmapped',
        code: 'invalid-tag-layout',
        reason: 'Tag file is not under data/<namespace>/tags/<registry>/<file>.',
        citation: '[HORIZON-CONTENT]',
      };
    }
    if (rest[0] === 'worldgen' && rest.length >= 3) {
      const wgTagKey = `${rest[0]}/${rest[1]}`;
      const mappedWgTag = DATA_MIGRATION_RULES.tagPluralToSingular[wgTagKey];
      if (mappedWgTag) {
        return {
          status: 'migrated',
          targetPath: ['data', ns, 'tags', ...mappedWgTag.split('/'), ...rest.slice(2)].join('/'),
          rule: 'tag-plural-to-singular',
          citation: '[HORIZON-CONTENT]',
          category: 'tags',
          tagCategory: mappedWgTag,
        };
      }
      if (CARRIED_TAG_CATEGORIES.has(wgTagKey)) {
        return {
          status: 'carried',
          targetPath: relPath,
          rule: 'tag-singular',
          citation: '[HORIZON-CONTENT]',
          category: 'tags',
          tagCategory: wgTagKey,
        };
      }
      return {
        status: 'unmapped',
        code: 'unverified-tag-category',
        reason: `Worldgen tag category "${wgTagKey}" is not verified in [HORIZON-CONTENT].`,
        citation: '[HORIZON-CONTENT]',
      };
    }
    const mappedTag = DATA_MIGRATION_RULES.tagPluralToSingular[rest[0]];
    if (mappedTag) {
      return {
        status: 'migrated',
        targetPath: ['data', ns, 'tags', mappedTag, ...rest.slice(1)].join('/'),
        rule: 'tag-plural-to-singular',
        citation: '[HORIZON-CONTENT]',
        category: 'tags',
        tagCategory: mappedTag,
      };
    }
    if (CARRIED_TAG_CATEGORIES.has(rest[0])) {
      return {
        status: 'carried',
        targetPath: relPath,
        rule: 'tag-singular',
        citation: '[HORIZON-CONTENT]',
        category: 'tags',
        tagCategory: rest[0],
      };
    }
    return {
      status: 'unmapped',
      code: 'unverified-tag-category',
      reason: `Tag category "${rest[0]}" is not verified in [HORIZON-CONTENT].`,
      citation: '[HORIZON-CONTENT]',
    };
  }

  // Worldgen (including 26.3 configured_feature -> feature and configured_carver -> carver)
  if (category === 'worldgen') {
    if (rest.length < 2) {
      return {
        status: 'unmapped',
        code: 'invalid-worldgen-layout',
        reason: 'Worldgen file is not under data/<namespace>/worldgen/<category>/<file>.',
        citation: '[HORIZON-CONTENT]',
      };
    }
    const renamed = DATA_MIGRATION_RULES.worldgenRenames[rest[0]];
    if (renamed) {
      return {
        status: 'migrated',
        targetPath: ['data', ns, 'worldgen', renamed, ...rest.slice(1)].join('/'),
        rule: 'worldgen-rename',
        citation: '[HORIZON-CONTENT]',
        category: 'worldgen',
        worldgenCategory: renamed,
      };
    }
    if (CARRIED_WORLDGEN_CATEGORIES.has(rest[0])) {
      return {
        status: 'carried',
        targetPath: relPath,
        rule: 'worldgen-carried',
        citation: '[HORIZON-CONTENT]',
        category: 'worldgen',
        worldgenCategory: rest[0],
      };
    }
    return {
      status: 'unmapped',
      code: 'unverified-worldgen-category',
      reason: `Worldgen category "${rest[0]}" is not verified in [HORIZON-CONTENT].`,
      citation: '[HORIZON-CONTENT]',
    };
  }

  // Built-in NeoForge mob, villager and game event data maps at data/neoforge/data_maps/entity_type/<name>.json
  if (category === 'data_maps') {
    if (ns === 'neoforge' && rest.length === 2 && rest[0] === 'entity_type') {
      const mapName = rest[1].replace(/\.json$/i, '');
      if (NEOFORGE_ENTITY_DATA_MAPS.has(mapName)) {
        return {
          status: 'carried',
          targetPath: relPath,
          rule: 'neoforge-entity-data-map',
          citation: '[HORIZON-NEOFORGE-DATA]',
          category: 'data_maps',
        };
      }
    }
    return {
      status: 'unmapped',
      code: 'unverified-data-map',
      reason: `Data map "${relPath}" is not one of the six built-in entity_type maps documented in [HORIZON-NEOFORGE-DATA].`,
      citation: '[HORIZON-NEOFORGE-DATA]',
    };
  }

  // NeoForge and legacy Forge loader data directories (e.g. data/<ns>/neoforge/biome_modifier/)
  if (category === 'neoforge' || category === 'forge') {
    const sub = rest[0];
    if (sub === 'biome_modifier' && rest.length >= 2) {
      return {
        status: 'carried',
        targetPath: relPath,
        rule: 'neoforge-biome-modifier',
        citation: '[HORIZON-CONTENT]',
        category,
        isBiomeModifier: true,
      };
    }
    if (sub === 'loot_modifiers') {
      return {
        status: 'unmapped',
        code: 'unsupported-global-loot-modifier',
        reason: 'Global loot modifiers are not loaded by Horizon (tracked in arismoko/horizon#1270). Copying does not apply them.',
        citation: '[HORIZON-NEOFORGE-DATA]',
      };
    }
    if (sub === 'structure_modifier') {
      return {
        status: 'unmapped',
        code: 'unsupported-structure-modifier',
        reason: 'Structure modifiers are not loaded by Horizon (tracked in arismoko/horizon#1269). Copying does not apply them.',
        citation: '[HORIZON-NEOFORGE-DATA]',
      };
    }
    if (sub === 'data_maps') {
      return {
        status: 'unmapped',
        code: 'unverified-data-map',
        reason: `Data map "${relPath}" is not one of the six built-in entity_type maps documented in [HORIZON-NEOFORGE-DATA].`,
        citation: '[HORIZON-NEOFORGE-DATA]',
      };
    }
    return {
      status: 'unmapped',
      code: 'unverified-loader-data',
      reason: `Loader data category "${category}/${sub ?? '(missing)'}" is not documented as supported by Horizon.`,
      citation: '[HORIZON-NEOFORGE-DATA]',
    };
  }

  if (category === 'structure_modifier') {
    return {
      status: 'unmapped',
      code: 'unsupported-structure-modifier',
      reason: 'Structure modifiers are not loaded by Horizon (tracked in arismoko/horizon#1269). Copying does not apply them.',
      citation: '[HORIZON-NEOFORGE-DATA]',
    };
  }

  if (category === 'loot_modifiers') {
    return {
      status: 'unmapped',
      code: 'unsupported-global-loot-modifier',
      reason: 'Global loot modifiers are not loaded by Horizon (tracked in arismoko/horizon#1270). Copying does not apply them.',
      citation: '[HORIZON-NEOFORGE-DATA]',
    };
  }

  // Standard data-pack plural -> singular renames
  const singular = DATA_MIGRATION_RULES.pluralToSingular[category];
  if (singular) {
    return {
      status: 'migrated',
      targetPath: ['data', ns, singular, ...rest].join('/'),
      rule: 'plural-to-singular',
      citation: '[HORIZON-CONTENT]',
      category: singular,
    };
  }

  // Standard singular data-pack categories
  if (CARRIED_CATEGORIES.has(category)) {
    return {
      status: 'carried',
      targetPath: relPath,
      rule: 'data-carried',
      citation: '[HORIZON-CONTENT]',
      category,
    };
  }

  return {
    status: 'unmapped',
    code: 'unverified-data-category',
    reason: `Data category "${category}" is not verified in [HORIZON-CONTENT] or [HORIZON-NEOFORGE-DATA].`,
    citation: '[HORIZON-CONTENT]',
  };
}

export function dataMigrationToText(result) {
  const lines = [
    '# Horizon port kit data migration report',
    '# Deterministic output: sorted relative paths and SHA-256 digests, no timestamps.',
    `Note: ${result.note}`,
    `Summary: total=${result.summary.total}, migrated=${result.summary.migrated}, carried=${result.summary.carried}, unmapped=${result.summary.unmapped}`,
  ];
  if (result.migrated.length) {
    lines.push('', 'Migrated:');
    for (const entry of result.migrated) {
      lines.push(`- ${entry.from} -> ${entry.to} [${entry.rule}] ${entry.citation} old=${entry.oldSha256} new=${entry.newSha256}`);
    }
  }
  if (result.carried.length) {
    lines.push('', 'Carried:');
    for (const entry of result.carried) {
      lines.push(`- ${entry.path} [${entry.rule}] ${entry.citation} sha256=${entry.sha256}`);
    }
  }
  if (result.unmapped.length) {
    lines.push('', 'Unmapped (not copied, manual work required):');
    for (const entry of result.unmapped) {
      lines.push(`- ${entry.path} [${entry.code}] ${entry.citation} sha256=${entry.sha256}: ${entry.reason}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function migrateData(input, outDir, { force = false, limits = {} } = {}) {
  if (!outDir) throw new Error('migrateData requires an output directory');
  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) throw new Error('Refusing to use a filesystem root as the output directory');
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to migrate into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to migrate into a directory inside the input');
  }
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const resolvedLimits = resolveArchiveLimits(limits);
  const mat = materialize(inputAbs, resolvedLimits);
  let staging = null;
  let staged = false;
  try {
    const resRoot = resourceRoot(mat.root);
    const dataDir = path.join(resRoot, 'data');
    const sourceFiles = [];
    if (exists(dataDir)) {
      walkFiles(dataDir, (file) => {
        sourceFiles.push({
          file,
          rel: `data/${relative(dataDir, file)}`,
        });
      });
    }
    sourceFiles.sort((a, b) => comparePaths(a.rel, b.rel));

    const claims = createPathClaims();
    const jsonErrors = [];
    const migrated = [];
    const carried = [];
    const unmapped = [];
    const writes = [];

    // Validate all paths, case-collisions and JSON before writing anything.
    for (const entry of sourceFiles) {
      const problem = portablePathProblem(entry.rel);
      if (problem) {
        throw new Error(`Source data path ${JSON.stringify(entry.rel)} is not portable: ${problem}`);
      }
      const bytes = fs.readFileSync(entry.file);
      const oldSha256 = sha256Buffer(bytes);
      const isJson = entry.rel.toLowerCase().endsWith('.json');
      let parsed = null;
      if (isJson) {
        try {
          parsed = JSON.parse(bytes.toString('utf8'));
        } catch (err) {
          jsonErrors.push(`${entry.rel}: ${err.message}`);
          continue;
        }
      }

      const plan = classifyDataPath(entry.rel);
      if (plan.status === 'unmapped') {
        unmapped.push({
          path: entry.rel,
          code: plan.code,
          reason: plan.reason,
          citation: plan.citation,
          sha256: oldSha256,
        });
        continue;
      }

      if (!isJson) {
        unmapped.push({
          path: entry.rel,
          code: 'non-json-data-file',
          reason: 'Non-JSON file under data/ is left for manual review instead of claiming migration.',
          citation: plan.citation,
          sha256: oldSha256,
        });
        continue;
      }

      const semanticIssue = inspectJsonSemantics(parsed, plan);
      if (semanticIssue) {
        unmapped.push({
          path: entry.rel,
          code: semanticIssue.code,
          reason: semanticIssue.reason,
          citation: semanticIssue.citation,
          sha256: oldSha256,
        });
        continue;
      }

      const targetProblem = portablePathProblem(plan.targetPath);
      if (targetProblem) {
        throw new Error(`Migration target path ${JSON.stringify(plan.targetPath)} is not portable: ${targetProblem}`);
      }
      claims.claim(plan.targetPath, entry.rel);

      writes.push({ targetPath: plan.targetPath, bytes });
      if (plan.status === 'migrated') {
        migrated.push({
          from: entry.rel,
          to: plan.targetPath,
          rule: plan.rule,
          citation: plan.citation,
          transformed: false,
          oldSha256,
          newSha256: oldSha256,
        });
      } else {
        carried.push({
          path: entry.rel,
          rule: plan.rule,
          citation: plan.citation,
          sha256: oldSha256,
        });
      }
    }

    if (jsonErrors.length) {
      jsonErrors.sort(comparePaths);
      throw new Error(`Malformed JSON in source data:\n${jsonErrors.map((line) => `- ${line}`).join('\n')}`);
    }

    migrated.sort((a, b) => comparePaths(a.from, b.from) || comparePaths(a.to, b.to));
    carried.sort((a, b) => comparePaths(a.path, b.path));
    unmapped.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.code, b.code));

    const reportData = {
      schemaVersion: DATA_MIGRATION_SCHEMA_VERSION,
      kind: DATA_MIGRATION_KIND,
      note: VERIFICATION_NOTE,
      summary: {
        total: migrated.length + carried.length + unmapped.length,
        migrated: migrated.length,
        carried: carried.length,
        unmapped: unmapped.length,
      },
      migrated,
      carried,
      unmapped,
    };
    const reportText = dataMigrationToText(reportData);
    const reportJson = `${JSON.stringify(reportData, null, 2)}\n`;

    // Stage output in a sibling temp directory so failures never leave partial output.
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    staging = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
    staged = true;
    for (const item of writes) {
      const dest = resolveOutputPath(staging, item.targetPath);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, item.bytes);
    }
    fs.writeFileSync(resolveOutputPath(staging, 'migration-report.json'), reportJson, 'utf8');
    fs.writeFileSync(resolveOutputPath(staging, 'migration-report.txt'), reportText, 'utf8');

    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(staging, outAbs);
    staged = false;

    return {
      ...reportData,
      outDir: outAbs,
      reportPath: path.join(outAbs, 'migration-report.txt'),
      reportJsonPath: path.join(outAbs, 'migration-report.json'),
      report: reportText,
    };
  } finally {
    if (staged && staging) fs.rmSync(staging, { recursive: true, force: true });
    mat.cleanup();
  }
}
