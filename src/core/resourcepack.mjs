// Resource pack inspection and Horizon 26.3 compatibility classification.
// Supports standalone `.zip` and directory resource packs (`pack.mcmeta` + `assets/`).
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { classifyLicense } from './inspect.mjs';
import { comparePaths, exists, readText, toPosix, walkFiles } from './shared.mjs';

export const RESOURCEPACK_SCHEMA_VERSION = 1;
export const RESOURCEPACK_INSPECTION_KIND = 'horizon-port-resourcepack-inspection';
export const RESOURCEPACK_CLASSIFICATION_KIND = 'horizon-port-resourcepack-classification';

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
