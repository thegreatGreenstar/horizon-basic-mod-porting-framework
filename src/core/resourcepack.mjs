// Resource pack inspection and Horizon 26.3 compatibility classification.
// Supports standalone `.zip` and directory resource packs (`pack.mcmeta` + `assets/`).
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize } from './archive.mjs';
import { classifyLicense } from './inspect.mjs';
import { comparePaths, executableOnPath, exists, readText, toPosix, walkFiles } from './shared.mjs';

export const RESOURCEPACK_SCHEMA_VERSION = 1;
export const RESOURCEPACK_INSPECTION_KIND = 'horizon-port-resourcepack-inspection';
export const RESOURCEPACK_CLASSIFICATION_KIND = 'horizon-port-resourcepack-classification';
export const RESOURCEPACK_BUDGET_KIND = 'horizon-port-resourcepack-budget';

export const RESOURCEPACK_LIMITS = {
  maxPathLength: 4096,
  maxPathDepth: 64,
  soundEffectMaxBytes: 4 * 1024 * 1024,
  soundEffectMaxDecodedBytes: 16 * 1024 * 1024,
  soundEffectMaxSeconds: 90,
  soundStreamMaxBytes: 24 * 1024 * 1024,
  soundStreamMaxDecodedBytes: 384 * 1024 * 1024,
  soundStreamMaxSeconds: 20 * 60,
  cemArmorMaxWidth: 1024,
  cemArmorMaxHeight: 512,
  emissiveBlockMaxCount: 96,
};

export const VANILLA_ASSET_CATEGORIES = [
  'atlases',
  'blockstates',
  'equipment',
  'font',
  'items',
  'lang',
  'models',
  'particles',
  'post_effect',
  'sounds',
  'texts',
  'textures',
  'waypoint_style',
];

export const POLYTONE_FEATURES = [
  'biome_modifiers',
  'block_modifiers',
  'color.properties',
  'colormaps',
  'colors.json',
  'config_entries',
  'creative_tab_modifiers',
  'custom_particles',
  'dimension_modifiers',
  'entity_modifiers',
  'fluid_modifiers',
  'item_modifiers',
  'overlay_modifiers',
  'particle_modifiers',
  'polytone_condition',
  'post_chains',
  'post_targets',
  'shader_modifiers',
];

export const SUPPORTED_CORE_SHADERS = new Set([
  'core/entity',
  'core/gui',
  'core/item',
  'core/position_color',
  'core/position_tex_color',
  'core/rendertype_lines',
  'core/sky',
  'core/stars',
  'core/text',
]);

// Verified 51-row Horizon 26.3 resource pack compatibility catalog per [HORIZON-RESOURCE-PACKS]
// at commit 73a9de5: 43 works, 7 partly, 1 no.
export const HORIZON_RESOURCEPACK_COMPATIBILITY = [
  // Vanilla pack metadata and layout (6 works)
  { id: 'pack-mcmeta', category: 'metadata', verdict: 'works', note: 'pack.mcmeta pack_format, min_format, max_format, supported_formats and description.' },
  { id: 'pack-overlays', category: 'metadata', verdict: 'works', note: 'overlays.entries[] format-gated overlay directories.' },
  { id: 'pack-filter', category: 'metadata', verdict: 'works', note: 'filter.block[] namespace and path suppression.' },
  { id: 'pack-language', category: 'metadata', verdict: 'works', note: 'Custom language entries in pack.mcmeta.' },
  { id: 'pack-icon', category: 'metadata', verdict: 'works', note: 'Root pack.png icon.' },
  { id: 'pack-namespaces', category: 'metadata', verdict: 'works', note: 'Standard assets/<namespace>/ layout.' },

  // Vanilla asset categories (21 works, 1 partly, 1 no)
  { id: 'blockstates', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/blockstates/*.json.' },
  { id: 'models-block', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/models/block/*.json.' },
  { id: 'models-item', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/models/item/*.json (legacy overrides require migration to items/*.json).' },
  { id: 'items-definition', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/items/*.json item model definitions.' },
  { id: 'textures-block', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/textures/block/*.png.' },
  { id: 'textures-item', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/textures/item/*.png.' },
  { id: 'textures-entity', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/textures/entity/*.png and textures/environment/*.png.' },
  { id: 'textures-gui', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/textures/gui/*.png.' },
  { id: 'textures-animation', category: 'vanilla', verdict: 'works', note: 'Animated texture *.png.mcmeta frames.' },
  { id: 'textures-gui-scaling', category: 'vanilla', verdict: 'partly', note: 'GUI sprite tile and stretch scaling modes are not fully matched in Horizon.' },
  { id: 'textures-villager-hat', category: 'vanilla', verdict: 'no', note: '*.png.mcmeta villager hat hiding is unsupported in Horizon.' },
  { id: 'atlases', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/atlases/*.json.' },
  { id: 'font', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/font/*.json and font textures.' },
  { id: 'lang', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/lang/*.json.' },
  { id: 'sounds-json', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/sounds.json definitions.' },
  { id: 'sounds-ogg', category: 'vanilla', verdict: 'works', note: 'Ogg Vorbis audio within Horizon size and duration budgets.' },
  { id: 'equipment', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/equipment/*.json and textures/entity/equipment/.' },
  { id: 'particles', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/particles/*.json.' },
  { id: 'post-effect', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/post_effect/*.json.' },
  { id: 'waypoint-style', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/waypoint_style/*.json.' },
  { id: 'texts', category: 'vanilla', verdict: 'works', note: 'assets/<ns>/texts/*.txt (splashes, credits, end).' },
  { id: 'colormaps', category: 'vanilla', verdict: 'works', note: 'Vanilla grass/foliage/dry_foliage colormaps.' },

  // Polytone built-in support (14 works)
  { id: 'polytone-colors', category: 'polytone', verdict: 'works', note: 'Polytone colors.json and color.properties.' },
  { id: 'polytone-fluid-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone fluid_modifiers.' },
  { id: 'polytone-biome-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone biome_modifiers.' },
  { id: 'polytone-dimension-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone dimension_modifiers.' },
  { id: 'polytone-colormaps', category: 'polytone', verdict: 'works', note: 'Polytone custom colormaps.' },
  { id: 'polytone-config-entries', category: 'polytone', verdict: 'works', note: 'Polytone config_entries.' },
  { id: 'polytone-custom-particles', category: 'polytone', verdict: 'works', note: 'Polytone custom_particles.' },
  { id: 'polytone-particle-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone particle_modifiers.' },
  { id: 'polytone-block-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone block_modifiers.' },
  { id: 'polytone-entity-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone entity_modifiers.' },
  { id: 'polytone-item-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone item_modifiers.' },
  { id: 'polytone-overlay-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone overlay_modifiers.' },
  { id: 'polytone-creative-tab-modifiers', category: 'polytone', verdict: 'works', note: 'Polytone creative_tab_modifiers.' },
  { id: 'polytone-post-and-condition', category: 'polytone', verdict: 'works', note: 'Polytone post_chains, post_targets, polytone_condition and shader_modifiers.' },

  // OptiFine / EMF / ETF / CIT / CTM / Emissive / Lightmap (2 works, 5 partly)
  { id: 'optifine-cem', category: 'optifine', verdict: 'partly', note: 'CEM/EMF entity models are partly supported; signs, beds and >1024x512 textures may fall back.' },
  { id: 'optifine-etf', category: 'optifine', verdict: 'partly', note: 'ETF random entity textures are partly supported.' },
  { id: 'optifine-ctm', category: 'optifine', verdict: 'partly', note: 'CTM/Continuity connected textures are partly supported; some rules such as name= may fall back.' },
  { id: 'optifine-emissive', category: 'optifine', verdict: 'partly', note: 'Emissive _e.png textures are partly supported and capped at 96 block overlays.' },
  { id: 'optifine-cit', category: 'optifine', verdict: 'partly', note: 'CIT/CIT Resewn is partly supported; pre-1.21.2 armor layer names work inside optifine/cit/, textures >1024x512 fall back.' },
  { id: 'optifine-lightmap', category: 'optifine', verdict: 'works', note: 'OptiFine lightmap properties and textures.' },
  { id: 'optifine-sky', category: 'optifine', verdict: 'works', note: 'OptiFine custom sky definitions.' },

  // Shaders (1 works, 1 partly)
  { id: 'shaders-post', category: 'shaders', verdict: 'works', note: 'shaders/post/ translated via naga.' },
  { id: 'shaders-core', category: 'shaders', verdict: 'partly', note: 'shaders/core/ translated via naga; only gui, position_tex_color, position_color, text, rendertype_lines, sky, stars, ordinary item and ordinary entity passes are supported.' },
];

const COMPAT_BY_ID = new Map(HORIZON_RESOURCEPACK_COMPATIBILITY.map((row) => [row.id, row]));

function findPackRoot(rootDir) {
  const direct = path.join(rootDir, 'pack.mcmeta');
  if (exists(direct)) return { packRoot: rootDir, prefix: '' };
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return { packRoot: rootDir, prefix: '' };
  }
  const dirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
  if (dirs.length === 1) {
    const nestedRoot = path.join(rootDir, dirs[0].name);
    if (exists(path.join(nestedRoot, 'pack.mcmeta'))) {
      return { packRoot: nestedRoot, prefix: `${dirs[0].name}/` };
    }
  }
  return { packRoot: rootDir, prefix: '' };
}

function safeJsonParse(text) {
  if (typeof text !== 'string') return { ok: false, error: 'Unreadable text', value: null };
  try {
    const value = JSON.parse(text);
    return { ok: true, error: null, value };
  } catch (error) {
    return { ok: false, error: error.message, value: null };
  }
}

function normalizeOverlayEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const normalized = {
    directory: typeof entry.directory === 'string' ? entry.directory : null,
  };
  if (entry.formats !== undefined) normalized.formats = entry.formats;
  if (entry.min_format !== undefined) normalized.min_format = entry.min_format;
  if (entry.max_format !== undefined) normalized.max_format = entry.max_format;
  if (entry.polytone_condition !== undefined) normalized.polytone_condition = entry.polytone_condition;
  return normalized;
}

function parsePackMcmeta(packRoot) {
  const file = path.join(packRoot, 'pack.mcmeta');
  if (!exists(file)) {
    return {
      present: false,
      valid: false,
      error: 'Missing pack.mcmeta',
      packFormat: null,
      minFormat: null,
      maxFormat: null,
      supportedFormats: null,
      description: null,
      overlays: [],
      filterBlocks: [],
      languages: [],
      polytoneCondition: null,
      rawKeys: [],
    };
  }
  const text = readText(file);
  const parsed = safeJsonParse(text);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) {
    return {
      present: true,
      valid: false,
      error: parsed.ok ? 'pack.mcmeta root must be a JSON object' : `Malformed pack.mcmeta JSON: ${parsed.error}`,
      packFormat: null,
      minFormat: null,
      maxFormat: null,
      supportedFormats: null,
      description: null,
      overlays: [],
      filterBlocks: [],
      languages: [],
      polytoneCondition: null,
      rawKeys: [],
    };
  }
  const root = parsed.value;
  const pack = root.pack && typeof root.pack === 'object' && !Array.isArray(root.pack) ? root.pack : {};
  const overlaysRaw = root.overlays && typeof root.overlays === 'object' && Array.isArray(root.overlays.entries)
    ? root.overlays.entries
    : [];
  const filterRaw = root.filter && typeof root.filter === 'object' && Array.isArray(root.filter.block)
    ? root.filter.block
    : [];
  const languages = root.language && typeof root.language === 'object' && !Array.isArray(root.language)
    ? Object.keys(root.language).sort(comparePaths)
    : [];

  return {
    present: true,
    valid: true,
    error: null,
    packFormat: typeof pack.pack_format === 'number' ? pack.pack_format : null,
    minFormat: pack.min_format ?? null,
    maxFormat: pack.max_format ?? null,
    supportedFormats: pack.supported_formats ?? null,
    description: pack.description ?? null,
    overlays: overlaysRaw.map(normalizeOverlayEntry).filter(Boolean),
    filterBlocks: filterRaw
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        namespace: typeof item.namespace === 'string' ? item.namespace : null,
        path: typeof item.path === 'string' ? item.path : null,
      })),
    languages,
    polytoneCondition: root.polytone_condition ?? root.polytone ?? null,
    rawKeys: Object.keys(root).sort(comparePaths),
  };
}

function readPackLicense(packRoot) {
  for (const name of ['LICENSE', 'LICENSE.txt', 'LICENSE.md', 'LICENCE', 'COPYING']) {
    const file = path.join(packRoot, name);
    if (exists(file)) {
      const text = readText(file) ?? '';
      const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
      const cls = classifyLicense(text.slice(0, 4096));
      return {
        file: name,
        summary: firstLine.slice(0, 120) || null,
        ...cls,
      };
    }
  }
  return {
    file: null,
    summary: null,
    ...classifyLicense(''),
  };
}

function increment(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

function sortedCounts(obj) {
  const out = {};
  for (const key of Object.keys(obj).sort(comparePaths)) {
    out[key] = obj[key];
  }
  return out;
}

export function inspectResourcePack(input, options = {}) {
  const mat = materialize(input, options.limits);
  try {
    const { packRoot, prefix } = findPackRoot(mat.root);
    const mcmeta = parsePackMcmeta(packRoot);
    const license = readPackLicense(packRoot);
    const packIcon = exists(path.join(packRoot, 'pack.png'));

    const allFiles = [];
    walkFiles(packRoot, (full) => {
      allFiles.push(toPosix(path.relative(packRoot, full)));
    });
    allFiles.sort(comparePaths);

    const namespaces = new Set();
    const vanillaCounts = {};
    const polytoneCounts = {};
    const optifine = {
      cem: [],
      etf: [],
      ctm: [],
      cit: [],
      emissive: [],
      lightmap: [],
      sky: [],
      other: [],
    };
    const shaders = {
      core: [],
      post: [],
      include: [],
      postEffect: [],
    };
    const legacySignals = {
      itemModelOverrides: [],
      legacyArmorTextures: [],
    };
    const mcmetaWarnings = {
      villagerHat: [],
      guiScaling: [],
    };

    for (const rel of allFiles) {
      const lower = rel.toLowerCase();
      if (rel.startsWith('assets/')) {
        const parts = rel.split('/');
        const ns = parts[1];
        if (ns) namespaces.add(ns);
        const sub = parts[2] ?? '';
        const rest = parts.slice(3).join('/');

        if (VANILLA_ASSET_CATEGORIES.includes(sub)) {
          increment(vanillaCounts, sub);
        }

        if (sub === 'polytone') {
          const polyHead = parts[3] ?? 'root';
          increment(polytoneCounts, polyHead);
        }

        if (sub === 'optifine' || sub === 'emf' || sub === 'etf') {
          const ofHead = parts[3] ?? '';
          if (sub === 'emf' || ofHead === 'cem') optifine.cem.push(rel);
          else if (sub === 'etf' || (ofHead === 'random' && lower.includes('entity'))) optifine.etf.push(rel);
          else if (ofHead === 'ctm') optifine.ctm.push(rel);
          else if (ofHead === 'cit') optifine.cit.push(rel);
          else if (ofHead === 'lightmap') optifine.lightmap.push(rel);
          else if (ofHead === 'sky') optifine.sky.push(rel);
          else if (ofHead === 'emissive.properties') optifine.emissive.push(rel);
          else optifine.other.push(rel);
        }

        if (sub === 'textures' && /_e\.png$/i.test(rel)) {
          optifine.emissive.push(rel);
        }

        if (sub === 'textures' && /^models\/armor\/.+_layer_[12]\.png$/i.test(rest)) {
          legacySignals.legacyArmorTextures.push(rel);
        }

        if (sub === 'models' && rest.startsWith('item/') && lower.endsWith('.json')) {
          const parsed = safeJsonParse(readText(path.join(packRoot, rel)));
          if (parsed.ok && parsed.value && Array.isArray(parsed.value.overrides) && parsed.value.overrides.length > 0) {
            legacySignals.itemModelOverrides.push(rel);
          }
        }

        if (sub === 'shaders') {
          if (rest.startsWith('core/')) shaders.core.push(rel);
          else if (rest.startsWith('post/')) shaders.post.push(rel);
          else if (rest.startsWith('include/')) shaders.include.push(rel);
        }

        if (sub === 'post_effect' && lower.endsWith('.json')) {
          shaders.postEffect.push(rel);
        }

        if (lower.endsWith('.png.mcmeta')) {
          const parsed = safeJsonParse(readText(path.join(packRoot, rel)));
          if (parsed.ok && parsed.value && typeof parsed.value === 'object') {
            if (parsed.value.villager && typeof parsed.value.villager === 'object' && 'hat' in parsed.value.villager) {
              mcmetaWarnings.villagerHat.push(rel);
            }
            const scaling = parsed.value.gui && parsed.value.gui.scaling;
            if (scaling && typeof scaling === 'object' && (scaling.type === 'tile' || scaling.type === 'stretch')) {
              mcmetaWarnings.guiScaling.push(rel);
            }
          }
        }
      }
    }

    const coreTargets = [...new Set(
      shaders.core
        .map((rel) => {
          const match = rel.match(/\/shaders\/(core\/[^/.]+)/);
          return match ? match[1] : null;
        })
        .filter(Boolean),
    )].sort(comparePaths);

    const unsupportedCoreTargets = coreTargets.filter((target) => !SUPPORTED_CORE_SHADERS.has(target));

    const detectedFeatures = new Set();
    if (mcmeta.present && mcmeta.valid) detectedFeatures.add('pack-mcmeta');
    if (mcmeta.overlays.length) detectedFeatures.add('pack-overlays');
    if (mcmeta.filterBlocks.length) detectedFeatures.add('pack-filter');
    if (mcmeta.languages.length) detectedFeatures.add('pack-language');
    if (packIcon) detectedFeatures.add('pack-icon');
    if (namespaces.size) detectedFeatures.add('pack-namespaces');

    if (vanillaCounts.blockstates) detectedFeatures.add('blockstates');
    if (vanillaCounts.items) detectedFeatures.add('items-definition');
    if (vanillaCounts.atlases) detectedFeatures.add('atlases');
    if (vanillaCounts.font) detectedFeatures.add('font');
    if (vanillaCounts.lang) detectedFeatures.add('lang');
    if (vanillaCounts.sounds) detectedFeatures.add('sounds-json');
    if (vanillaCounts.equipment) detectedFeatures.add('equipment');
    if (vanillaCounts.particles) detectedFeatures.add('particles');
    if (vanillaCounts.post_effect) detectedFeatures.add('post-effect');
    if (vanillaCounts.waypoint_style) detectedFeatures.add('waypoint-style');
    if (vanillaCounts.texts) detectedFeatures.add('texts');

    if (allFiles.some((f) => /^assets\/[^/]+\/models\/block\//.test(f))) detectedFeatures.add('models-block');
    if (allFiles.some((f) => /^assets\/[^/]+\/models\/item\//.test(f))) detectedFeatures.add('models-item');
    if (allFiles.some((f) => /^assets\/[^/]+\/textures\/block\//.test(f))) detectedFeatures.add('textures-block');
    if (allFiles.some((f) => /^assets\/[^/]+\/textures\/item\//.test(f))) detectedFeatures.add('textures-item');
    if (allFiles.some((f) => /^assets\/[^/]+\/textures\/(entity|environment)\//.test(f))) detectedFeatures.add('textures-entity');
    if (allFiles.some((f) => /^assets\/[^/]+\/textures\/gui\//.test(f))) detectedFeatures.add('textures-gui');
    if (allFiles.some((f) => /^assets\/[^/]+\/textures\/colormap\//.test(f))) detectedFeatures.add('colormaps');
    if (allFiles.some((f) => /\.ogg$/i.test(f))) detectedFeatures.add('sounds-ogg');
    if (allFiles.some((f) => /\.png\.mcmeta$/i.test(f))) detectedFeatures.add('textures-animation');
    if (mcmetaWarnings.guiScaling.length) detectedFeatures.add('textures-gui-scaling');
    if (mcmetaWarnings.villagerHat.length) detectedFeatures.add('textures-villager-hat');

    const polyKeys = Object.keys(polytoneCounts);
    if (polyKeys.includes('colors.json') || polyKeys.includes('color.properties')) detectedFeatures.add('polytone-colors');
    if (polyKeys.includes('fluid_modifiers')) detectedFeatures.add('polytone-fluid-modifiers');
    if (polyKeys.includes('biome_modifiers')) detectedFeatures.add('polytone-biome-modifiers');
    if (polyKeys.includes('dimension_modifiers')) detectedFeatures.add('polytone-dimension-modifiers');
    if (polyKeys.includes('colormaps')) detectedFeatures.add('polytone-colormaps');
    if (polyKeys.includes('config_entries')) detectedFeatures.add('polytone-config-entries');
    if (polyKeys.includes('custom_particles')) detectedFeatures.add('polytone-custom-particles');
    if (polyKeys.includes('particle_modifiers')) detectedFeatures.add('polytone-particle-modifiers');
    if (polyKeys.includes('block_modifiers')) detectedFeatures.add('polytone-block-modifiers');
    if (polyKeys.includes('entity_modifiers')) detectedFeatures.add('polytone-entity-modifiers');
    if (polyKeys.includes('item_modifiers')) detectedFeatures.add('polytone-item-modifiers');
    if (polyKeys.includes('overlay_modifiers')) detectedFeatures.add('polytone-overlay-modifiers');
    if (polyKeys.includes('creative_tab_modifiers')) detectedFeatures.add('polytone-creative-tab-modifiers');
    if (
      polyKeys.includes('post_chains')
      || polyKeys.includes('post_targets')
      || polyKeys.includes('shader_modifiers')
      || mcmeta.polytoneCondition !== null
    ) {
      detectedFeatures.add('polytone-post-and-condition');
    }

    if (optifine.cem.length) detectedFeatures.add('optifine-cem');
    if (optifine.etf.length) detectedFeatures.add('optifine-etf');
    if (optifine.ctm.length) detectedFeatures.add('optifine-ctm');
    if (optifine.emissive.length) detectedFeatures.add('optifine-emissive');
    if (optifine.cit.length) detectedFeatures.add('optifine-cit');
    if (optifine.lightmap.length) detectedFeatures.add('optifine-lightmap');
    if (optifine.sky.length) detectedFeatures.add('optifine-sky');

    if (shaders.post.length) detectedFeatures.add('shaders-post');
    if (shaders.core.length) detectedFeatures.add('shaders-core');

    return {
      schemaVersion: RESOURCEPACK_SCHEMA_VERSION,
      kind: RESOURCEPACK_INSPECTION_KIND,
      sourceType: mat.sourceType,
      name: path.basename(path.resolve(String(input))),
      rootPrefix: prefix,
      fileCount: allFiles.length,
      packIcon,
      mcmeta,
      license,
      namespaces: [...namespaces].sort(comparePaths),
      vanilla: sortedCounts(vanillaCounts),
      polytone: sortedCounts(polytoneCounts),
      optifine: {
        cem: optifine.cem.sort(comparePaths),
        etf: optifine.etf.sort(comparePaths),
        ctm: optifine.ctm.sort(comparePaths),
        cit: optifine.cit.sort(comparePaths),
        emissive: [...new Set(optifine.emissive)].sort(comparePaths),
        lightmap: optifine.lightmap.sort(comparePaths),
        sky: optifine.sky.sort(comparePaths),
        other: optifine.other.sort(comparePaths),
      },
      shaders: {
        core: shaders.core.sort(comparePaths),
        post: shaders.post.sort(comparePaths),
        include: shaders.include.sort(comparePaths),
        postEffect: shaders.postEffect.sort(comparePaths),
        coreTargets,
        unsupportedCoreTargets,
      },
      legacySignals: {
        itemModelOverrides: legacySignals.itemModelOverrides.sort(comparePaths),
        legacyArmorTextures: legacySignals.legacyArmorTextures.sort(comparePaths),
      },
      mcmetaWarnings: {
        villagerHat: mcmetaWarnings.villagerHat.sort(comparePaths),
        guiScaling: mcmetaWarnings.guiScaling.sort(comparePaths),
      },
      detectedFeatures: [...detectedFeatures].sort(comparePaths),
    };
  } finally {
    mat.cleanup();
  }
}

export function classifyResourcePack(inspection) {
  if (!inspection || typeof inspection !== 'object') {
    throw new Error('classifyResourcePack requires an inspection object');
  }
  const features = Array.isArray(inspection.detectedFeatures) ? inspection.detectedFeatures : [];
  const rows = [];
  const counts = { works: 0, partly: 0, no: 0, 'n/a': 0 };
  const gaps = [];

  for (const featureId of [...features].sort(comparePaths)) {
    const spec = COMPAT_BY_ID.get(featureId);
    if (!spec) {
      rows.push({ id: featureId, category: 'unknown', verdict: 'n/a', note: 'Unrecognized resource pack feature.' });
      counts['n/a'] += 1;
      continue;
    }
    rows.push({
      id: spec.id,
      category: spec.category,
      verdict: spec.verdict,
      note: spec.note,
    });
    counts[spec.verdict] = (counts[spec.verdict] ?? 0) + 1;
    if (spec.verdict === 'partly' || spec.verdict === 'no') {
      gaps.push(`${spec.id} (${spec.verdict}): ${spec.note}`);
    }
  }

  const unsupportedCoreTargets = inspection.shaders?.unsupportedCoreTargets ?? [];
  if (unsupportedCoreTargets.length) {
    gaps.push(`shaders/core unsupported target(s): ${unsupportedCoreTargets.join(', ')}`);
  }

  let verdict = 'Works';
  if (!inspection.mcmeta?.present || !inspection.mcmeta?.valid) {
    verdict = "Doesn't-run";
    gaps.unshift(inspection.mcmeta?.error ?? 'Missing or invalid pack.mcmeta');
  } else if (counts.no > 0 || unsupportedCoreTargets.length > 0 || counts.partly > 0) {
    verdict = 'Partly';
  }

  const total = counts.works + counts.partly + counts.no;
  const score = total > 0 ? Math.round((100 * (counts.works + 0.5 * counts.partly)) / total) : 0;

  return {
    schemaVersion: RESOURCEPACK_SCHEMA_VERSION,
    kind: RESOURCEPACK_CLASSIFICATION_KIND,
    name: inspection.name ?? null,
    verdict,
    score,
    counts,
    catalogSize: HORIZON_RESOURCEPACK_COMPATIBILITY.length,
    catalogSummary: {
      works: HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'works').length,
      partly: HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'partly').length,
      no: HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'no').length,
    },
    rows,
    gaps: [...new Set(gaps)].sort(comparePaths),
  };
}

// ---------------------------------------------------------------------------
// Budget validator, path safety and pure-JS PNG / Ogg Vorbis header readers
// ---------------------------------------------------------------------------

const WINDOWS_RESERVED_RE = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\..*)?$/i;
const BAD_PATH_CHAR_RE = /[\x00-\x1f\\:*?"<>|]/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function checkResourcePackPath(relPath) {
  const issues = [];
  if (typeof relPath !== 'string' || !relPath.length) {
    return ['empty path'];
  }
  if (relPath.length > RESOURCEPACK_LIMITS.maxPathLength) {
    issues.push(`path exceeds max length ${RESOURCEPACK_LIMITS.maxPathLength}`);
  }
  const segments = relPath.split('/');
  if (segments.length > RESOURCEPACK_LIMITS.maxPathDepth) {
    issues.push(`path exceeds max depth ${RESOURCEPACK_LIMITS.maxPathDepth}`);
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      issues.push(`unsafe segment ${JSON.stringify(seg)}`);
      continue;
    }
    if (BAD_PATH_CHAR_RE.test(seg)) {
      issues.push(`forbidden character in segment ${JSON.stringify(seg)}`);
    }
    if (seg.endsWith('.') || seg.endsWith(' ')) {
      issues.push(`trailing dot or space in segment ${JSON.stringify(seg)}`);
    }
    if (WINDOWS_RESERVED_RE.test(seg)) {
      issues.push(`Windows reserved name ${JSON.stringify(seg)}`);
    }
  }
  return issues;
}

export function readPngDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) {
    return { ok: false, error: 'PNG buffer too short', width: null, height: null };
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { ok: false, error: 'Invalid PNG signature', width: null, height: null };
  }
  const ihdrLen = buffer.readUInt32BE(8);
  const ihdrType = buffer.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR' || ihdrLen < 13) {
    return { ok: false, error: 'Missing or invalid PNG IHDR chunk', width: null, height: null };
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width === 0 || height === 0) {
    return { ok: false, error: 'PNG dimensions must be positive', width: null, height: null };
  }
  return { ok: true, error: null, width, height };
}

const PNG_COLOR_TYPE_NAMES = Object.freeze({
  0: 'grayscale',
  2: 'rgb',
  3: 'indexed',
  4: 'grayscale-alpha',
  6: 'rgba',
});

// Pure-Node PNG IHDR metadata reader (width, height, bitDepth, colorType, interlace).
export function readPngInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 29) {
    return {
      ok: false, error: 'PNG buffer too short',
      width: null, height: null, bitDepth: null, colorType: null, colorTypeName: null, interlace: null,
      source: 'pure-js',
    };
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return {
      ok: false, error: 'Invalid PNG signature',
      width: null, height: null, bitDepth: null, colorType: null, colorTypeName: null, interlace: null,
      source: 'pure-js',
    };
  }
  const ihdrLen = buffer.readUInt32BE(8);
  const ihdrType = buffer.subarray(12, 16).toString('ascii');
  if (ihdrType !== 'IHDR' || ihdrLen < 13) {
    return {
      ok: false, error: 'Missing or invalid PNG IHDR chunk',
      width: null, height: null, bitDepth: null, colorType: null, colorTypeName: null, interlace: null,
      source: 'pure-js',
    };
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width === 0 || height === 0) {
    return {
      ok: false, error: 'PNG dimensions must be positive',
      width: null, height: null, bitDepth: null, colorType: null, colorTypeName: null, interlace: null,
      source: 'pure-js',
    };
  }
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const interlace = buffer[28];
  return {
    ok: true,
    error: null,
    width,
    height,
    bitDepth,
    colorType,
    colorTypeName: PNG_COLOR_TYPE_NAMES[colorType] ?? 'unknown',
    interlace,
    source: 'pure-js',
  };
}

export function readOggVorbisInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 27) {
    return { ok: false, error: 'Ogg buffer too short', channels: null, sampleRate: null, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
  }
  if (buffer.subarray(0, 4).toString('ascii') !== 'OggS') {
    return { ok: false, error: 'Invalid Ogg capture pattern', channels: null, sampleRate: null, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
  }

  let offset = 0;
  let channels = null;
  let sampleRate = null;
  let lastGranule = null;
  const serials = new Set();

  while (offset + 27 <= buffer.length) {
    if (buffer.subarray(offset, offset + 4).toString('ascii') !== 'OggS') {
      break;
    }
    const headerType = buffer[offset + 5];
    const granule = buffer.readBigInt64LE(offset + 6);
    const serial = buffer.readUInt32LE(offset + 14);
    serials.add(serial);
    const segCount = buffer[offset + 26];
    const segTableEnd = offset + 27 + segCount;
    if (segTableEnd > buffer.length) {
      return { ok: false, error: 'Truncated Ogg segment table', channels: null, sampleRate: null, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
    }
    let bodyLen = 0;
    for (let i = 0; i < segCount; i += 1) {
      bodyLen += buffer[offset + 27 + i];
    }
    const bodyStart = segTableEnd;
    const bodyEnd = bodyStart + bodyLen;
    if (bodyEnd > buffer.length) {
      return { ok: false, error: 'Truncated Ogg page body', channels: null, sampleRate: null, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
    }

    if (channels === null && bodyLen >= 16) {
      const body = buffer.subarray(bodyStart, bodyEnd);
      if (body[0] === 0x01 && body.subarray(1, 7).toString('ascii') === 'vorbis') {
        channels = body[11];
        sampleRate = body.readUInt32LE(12);
      }
    }
    if (granule >= 0n) {
      lastGranule = granule;
    }
    // Check BOS/chained multi-stream
    if (serials.size > 1) {
      return { ok: true, error: null, channels, sampleRate, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
    }
    offset = bodyEnd;
    if ((headerType & 0x04) !== 0 && offset >= buffer.length) break;
  }

  if (channels === null || !sampleRate) {
    return { ok: false, error: 'Missing Vorbis identification header', channels: null, sampleRate: null, granulePosition: null, durationSeconds: 'unknown', source: 'pure-js' };
  }

  let durationSeconds = 'unknown';
  let granulePosition = null;
  if (lastGranule !== null && lastGranule >= 0n) {
    granulePosition = Number(lastGranule);
    durationSeconds = Number((Number(lastGranule) / sampleRate).toFixed(3));
  }

  return { ok: true, error: null, channels, sampleRate, granulePosition, durationSeconds, source: 'pure-js' };
}

function probeFfprobeDuration(filePath, env, timeoutMs = 5000) {
  const ffprobe = executableOnPath('ffprobe', env);
  if (!ffprobe) return null;
  try {
    const res = spawnSync(
      ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      { encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 64 * 1024 },
    );
    if (res.status !== 0) return null;
    const value = Number.parseFloat(String(res.stdout ?? '').trim());
    return Number.isFinite(value) && value >= 0 ? Number(value.toFixed(3)) : null;
  } catch {
    return null;
  }
}

function parseEmissiveSuffix(text) {
  if (typeof text !== 'string') return '_e';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^suffix\.emissive\s*=\s*(.+)$/);
    if (match && match[1].trim()) return match[1].trim();
  }
  return '_e';
}

function parseSoundStreamMap(packRoot, allFiles) {
  const streamBySound = new Map();
  for (const rel of allFiles) {
    const match = rel.match(/^assets\/([^/]+)\/sounds\.json$/);
    if (!match) continue;
    const ns = match[1];
    const parsed = safeJsonParse(readText(path.join(packRoot, rel)));
    if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object' || Array.isArray(parsed.value)) continue;
    for (const entry of Object.values(parsed.value)) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.sounds)) continue;
      for (const sound of entry.sounds) {
        if (!sound || typeof sound !== 'object' || typeof sound.name !== 'string') continue;
        const name = sound.name;
        const colon = name.indexOf(':');
        const soundNs = colon >= 0 ? name.slice(0, colon) : ns;
        const soundPath = colon >= 0 ? name.slice(colon + 1) : name;
        const relOgg = `assets/${soundNs}/sounds/${soundPath}.ogg`;
        if (sound.stream === true) streamBySound.set(relOgg, true);
        else if (!streamBySound.has(relOgg)) streamBySound.set(relOgg, false);
      }
    }
  }
  return streamBySound;
}

function formatRangeToTuple(entry) {
  const raw = entry.formats ?? (entry.min_format !== undefined ? [entry.min_format, entry.max_format ?? entry.min_format] : null);
  const toNum = (v) => (Array.isArray(v) ? Number(v[0]) : Number(v));
  if (typeof raw === 'number') return [raw, raw];
  if (Array.isArray(raw) && raw.length >= 2) return [toNum(raw[0]), toNum(raw[1])];
  if (raw && typeof raw === 'object' && raw.min_inclusive !== undefined && raw.max_inclusive !== undefined) {
    return [toNum(raw.min_inclusive), toNum(raw.max_inclusive)];
  }
  return null;
}

export function validateResourcePackBudgets(input, options = {}) {
  const mat = materialize(input, options.limits);
  try {
    const { packRoot } = findPackRoot(mat.root);
    const mcmeta = parsePackMcmeta(packRoot);
    const useFfprobe = Boolean(options.useFfprobe);
    const env = options.env ?? process.env;

    const allFiles = [];
    walkFiles(packRoot, (full) => {
      allFiles.push(toPosix(path.relative(packRoot, full)));
    });
    allFiles.sort(comparePaths);

    const errors = [];
    const warnings = [];
    const hints = [];

    // 1. Cross-platform path safety & case-collision detection
    const lowerMap = new Map();
    for (const rel of allFiles) {
      const pathIssues = checkResourcePackPath(rel);
      for (const issue of pathIssues) {
        errors.push({ code: 'unsafe-path', path: rel, message: issue });
      }
      const lower = rel.toLowerCase();
      if (lowerMap.has(lower) && lowerMap.get(lower) !== rel) {
        errors.push({
          code: 'case-collision',
          path: rel,
          message: `Case collision with ${lowerMap.get(lower)}`,
        });
      } else {
        lowerMap.set(lower, rel);
      }
    }

    // 2. Emissive suffix & 96-block cap
    let emissiveSuffix = '_e';
    for (const rel of allFiles) {
      if (/^assets\/[^/]+\/optifine\/emissive\.properties$/i.test(rel)) {
        emissiveSuffix = parseEmissiveSuffix(readText(path.join(packRoot, rel)));
        break;
      }
    }
    const emissiveSuffixPng = `${emissiveSuffix}.png`.toLowerCase();
    const emissiveBlocks = allFiles.filter(
      (rel) => /^assets\/[^/]+\/textures\/block\//i.test(rel) && rel.toLowerCase().endsWith(emissiveSuffixPng),
    );
    if (emissiveBlocks.length > RESOURCEPACK_LIMITS.emissiveBlockMaxCount) {
      warnings.push({
        code: 'emissive-cap-exceeded',
        path: 'assets/*/textures/block/',
        message: `Found ${emissiveBlocks.length} emissive block textures (suffix ${emissiveSuffix}), exceeding Horizon cap of ${RESOURCEPACK_LIMITS.emissiveBlockMaxCount}.`,
      });
    }

    // 3. PNG dimension checks (CEM / CIT armor <= 1024x512, pack.png validity)
    const armorOrCemPngs = allFiles.filter((rel) => {
      const lower = rel.toLowerCase();
      if (!lower.endsWith('.png')) return false;
      if (lower === 'pack.png') return true;
      return /^assets\/[^/]+\/(?:optifine|emf)\/cem\//i.test(rel)
        || /^assets\/[^/]+\/optifine\/cit\/.*armor/i.test(rel)
        || /^assets\/[^/]+\/textures\/(?:models\/armor|entity\/equipment)\//i.test(rel);
    });
    const checkedImages = [];
    for (const rel of armorOrCemPngs) {
      const buf = fs.readFileSync(path.join(packRoot, rel));
      const info = readPngDimensions(buf);
      if (!info.ok) {
        errors.push({ code: 'corrupt-png', path: rel, message: info.error });
        checkedImages.push({ path: rel, ok: false, width: null, height: null, error: info.error });
        continue;
      }
      checkedImages.push({ path: rel, ok: true, width: info.width, height: info.height, error: null });
      if (rel.toLowerCase() !== 'pack.png') {
        if (info.width > RESOURCEPACK_LIMITS.cemArmorMaxWidth || info.height > RESOURCEPACK_LIMITS.cemArmorMaxHeight) {
          warnings.push({
            code: 'armor-cem-texture-oversized',
            path: rel,
            message: `Texture is ${info.width}x${info.height}, exceeding Horizon's ${RESOURCEPACK_LIMITS.cemArmorMaxWidth}x${RESOURCEPACK_LIMITS.cemArmorMaxHeight} entity atlas limit.`,
          });
        }
      }
    }

    // 4. Ogg Vorbis size & duration budgets
    const streamMap = parseSoundStreamMap(packRoot, allFiles);
    const checkedSounds = [];
    for (const rel of allFiles) {
      if (!rel.toLowerCase().endsWith('.ogg')) continue;
      const absFile = path.join(packRoot, rel);
      const buf = fs.readFileSync(absFile);
      const bytes = buf.length;
      const isStream = streamMap.get(rel) === true;
      const info = readOggVorbisInfo(buf);
      let durationSeconds = info.durationSeconds;
      let durationSource = info.source;

      if (useFfprobe) {
        const probed = probeFfprobeDuration(absFile, env);
        if (probed !== null) {
          durationSeconds = probed;
          durationSource = 'ffprobe';
        }
      }

      if (!info.ok) {
        errors.push({ code: 'corrupt-ogg', path: rel, message: info.error });
      }

      const maxBytes = isStream ? RESOURCEPACK_LIMITS.soundStreamMaxBytes : RESOURCEPACK_LIMITS.soundEffectMaxBytes;
      const maxDecoded = isStream ? RESOURCEPACK_LIMITS.soundStreamMaxDecodedBytes : RESOURCEPACK_LIMITS.soundEffectMaxDecodedBytes;
      const maxSec = isStream ? RESOURCEPACK_LIMITS.soundStreamMaxSeconds : RESOURCEPACK_LIMITS.soundEffectMaxSeconds;
      const estDecoded = (typeof durationSeconds === 'number' && info.sampleRate && info.channels)
        ? Math.round(durationSeconds * info.sampleRate * info.channels * 2)
        : null;

      checkedSounds.push({
        path: rel,
        bytes,
        stream: isStream,
        channels: info.channels,
        sampleRate: info.sampleRate,
        durationSeconds,
        durationSource,
        estimatedDecodedBytes: estDecoded,
        ok: info.ok,
      });

      const exceedsBytes = bytes > maxBytes;
      const exceedsSec = typeof durationSeconds === 'number' && durationSeconds > maxSec;
      const exceedsDecoded = typeof estDecoded === 'number' && estDecoded > maxDecoded;

      if (exceedsBytes || exceedsSec || exceedsDecoded) {
        const detail = [
          exceedsBytes ? `size ${bytes} > ${maxBytes}` : null,
          exceedsSec ? `duration ${durationSeconds}s > ${maxSec}s` : null,
          exceedsDecoded ? `decoded ~${estDecoded} > ${maxDecoded}` : null,
        ].filter(Boolean).join(', ');
        warnings.push({
          code: isStream ? 'sound-stream-budget-exceeded' : 'sound-effect-budget-exceeded',
          path: rel,
          message: `Sound exceeds Horizon ${isStream ? 'stream' : 'effect'} budget (${detail}).`,
        });
        if (!isStream && bytes <= RESOURCEPACK_LIMITS.soundStreamMaxBytes && (typeof durationSeconds !== 'number' || durationSeconds <= RESOURCEPACK_LIMITS.soundStreamMaxSeconds)) {
          hints.push({
            code: 'suggest-stream-true',
            path: rel,
            message: 'Set "stream": true in sounds.json so this file uses Horizon stream budgets (24 MiB / 20m).',
          });
        }
      }
    }

    // 5. *.png.mcmeta checks
    for (const rel of allFiles) {
      if (!rel.toLowerCase().endsWith('.png.mcmeta')) continue;
      const parsed = safeJsonParse(readText(path.join(packRoot, rel)));
      if (!parsed.ok || !parsed.value || typeof parsed.value !== 'object') {
        errors.push({ code: 'malformed-mcmeta', path: rel, message: parsed.error ?? 'Invalid mcmeta JSON object' });
        continue;
      }
      if (parsed.value.villager && typeof parsed.value.villager === 'object' && 'hat' in parsed.value.villager) {
        warnings.push({ code: 'unsupported-villager-hat', path: rel, message: 'villager.hat metadata is unsupported in Horizon.' });
      }
      const scaling = parsed.value.gui && parsed.value.gui.scaling;
      if (scaling && typeof scaling === 'object' && (scaling.type === 'tile' || scaling.type === 'stretch')) {
        warnings.push({ code: 'partial-gui-scaling', path: rel, message: `gui.scaling.type="${scaling.type}" is only partly supported in Horizon.` });
      }
      const anim = parsed.value.animation;
      if (anim && typeof anim === 'object') {
        if ((anim.width !== undefined && (typeof anim.width !== 'number' || anim.width <= 0))
          || (anim.height !== undefined && (typeof anim.height !== 'number' || anim.height <= 0))) {
          errors.push({ code: 'invalid-animation-size', path: rel, message: 'animation width/height must be positive numbers.' });
        }
      }
    }

    // 6. Overlay format overlap audit
    const overlayRanges = [];
    for (const entry of mcmeta.overlays) {
      const tuple = formatRangeToTuple(entry);
      if (!tuple || !Number.isFinite(tuple[0]) || !Number.isFinite(tuple[1])) continue;
      for (const prev of overlayRanges) {
        if (tuple[0] <= prev.max && prev.min <= tuple[1]) {
          warnings.push({
            code: 'overlay-format-overlap',
            path: 'pack.mcmeta',
            message: `Overlay ${entry.directory} ([${tuple[0]}, ${tuple[1]}]) overlaps ${prev.directory} ([${prev.min}, ${prev.max}]).`,
          });
        }
      }
      overlayRanges.push({ directory: entry.directory, min: tuple[0], max: tuple[1] });
    }

    const status = errors.length > 0 ? 'failed' : warnings.length > 0 ? 'warning' : 'passed';
    return {
      schemaVersion: RESOURCEPACK_SCHEMA_VERSION,
      kind: RESOURCEPACK_BUDGET_KIND,
      status,
      valid: errors.length === 0,
      summary: {
        fileCount: allFiles.length,
        emissiveBlockCount: emissiveBlocks.length,
        emissiveSuffix,
        checkedImageCount: checkedImages.length,
        checkedSoundCount: checkedSounds.length,
        errorCount: errors.length,
        warningCount: warnings.length,
        hintCount: hints.length,
      },
      errors,
      warnings,
      hints,
      checkedImages,
      checkedSounds,
    };
  } finally {
    mat.cleanup();
  }
}
