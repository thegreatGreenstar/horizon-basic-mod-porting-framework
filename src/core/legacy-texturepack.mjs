// Deterministic pre-1.6 Minecraft Texture Pack -> modern Resource Pack converter.
// Slices terrain.png and gui/items.png using src/core/png-slice.mjs, converts
// pack.txt -> pack.mcmeta, relocates legacy folders, and scraps EOL monoliths
// by default. Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { DEFAULT_TARGET_HORIZON_VERSIONS, resolveTargetVersion } from './mc-version.mjs';
import { decodePng, sliceAtlasGrid } from './png-slice.mjs';
import { DEFAULT_TARGET_PACK_FORMAT } from './resourcepack-migrate.mjs';
import { comparePaths, exists, readText, toPosix, walkFiles } from './shared.mjs';
import { evaluateTranspileGate, PRIVATE_ONLY_DISCLAIMER } from './transpile.mjs';

export const LEGACY_TEXTUREPACK_SCHEMA_VERSION = 1;
export const LEGACY_TEXTUREPACK_KIND = 'horizon-port-legacy-texturepack';

// Representative verified pre-1.6 (1.4.7) 16x16 terrain.png tile coordinates.
export const TERRAIN_TILE_MAP = Object.freeze([
  { col: 0, row: 0, name: 'grass_block_top' },
  { col: 1, row: 0, name: 'stone' },
  { col: 2, row: 0, name: 'dirt' },
  { col: 3, row: 0, name: 'grass_block_side' },
  { col: 4, row: 0, name: 'oak_planks' },
  { col: 5, row: 0, name: 'smooth_stone_slab_side' },
  { col: 6, row: 0, name: 'smooth_stone' },
  { col: 7, row: 0, name: 'bricks' },
  { col: 8, row: 0, name: 'tnt_side' },
  { col: 9, row: 0, name: 'tnt_top' },
  { col: 10, row: 0, name: 'tnt_bottom' },
  { col: 11, row: 0, name: 'cobweb' },
  { col: 12, row: 0, name: 'poppy' },
  { col: 13, row: 0, name: 'dandelion' },
  { col: 15, row: 0, name: 'oak_sapling' },
  { col: 0, row: 1, name: 'cobblestone' },
  { col: 1, row: 1, name: 'bedrock' },
  { col: 2, row: 1, name: 'sand' },
  { col: 3, row: 1, name: 'gravel' },
  { col: 4, row: 1, name: 'oak_log' },
  { col: 5, row: 1, name: 'oak_log_top' },
  { col: 6, row: 1, name: 'iron_block' },
  { col: 7, row: 1, name: 'gold_block' },
  { col: 8, row: 1, name: 'diamond_block' },
  { col: 0, row: 2, name: 'gold_ore' },
  { col: 1, row: 2, name: 'iron_ore' },
  { col: 2, row: 2, name: 'coal_ore' },
  { col: 3, row: 2, name: 'bookshelf' },
  { col: 4, row: 2, name: 'mossy_cobblestone' },
  { col: 5, row: 2, name: 'obsidian' },
  { col: 1, row: 3, name: 'glass' },
  { col: 2, row: 3, name: 'diamond_ore' },
  { col: 3, row: 3, name: 'redstone_ore' },
  { col: 0, row: 4, name: 'white_wool' },
  { col: 2, row: 4, name: 'snow' },
  { col: 3, row: 4, name: 'ice' },
  { col: 8, row: 4, name: 'clay' },
  { col: 7, row: 6, name: 'netherrack' },
  { col: 8, row: 6, name: 'soul_sand' },
  { col: 9, row: 6, name: 'glowstone' },
  { col: 1, row: 8, name: 'red_wool' },
  { col: 2, row: 8, name: 'pink_wool' },
  { col: 1, row: 9, name: 'green_wool' },
  { col: 2, row: 9, name: 'lime_wool' },
  { col: 1, row: 11, name: 'blue_wool' },
  { col: 2, row: 11, name: 'light_blue_wool' },
  { col: 1, row: 12, name: 'yellow_wool' },
  { col: 2, row: 12, name: 'cyan_wool' },
  { col: 1, row: 13, name: 'orange_wool' },
  { col: 2, row: 13, name: 'magenta_wool' },
]);

// Representative verified pre-1.6 (1.4.7) 16x16 gui/items.png tile coordinates.
export const ITEMS_TILE_MAP = Object.freeze([
  { col: 0, row: 0, name: 'leather_helmet' },
  { col: 1, row: 0, name: 'chainmail_helmet' },
  { col: 2, row: 0, name: 'iron_helmet' },
  { col: 3, row: 0, name: 'diamond_helmet' },
  { col: 4, row: 0, name: 'golden_helmet' },
  { col: 5, row: 0, name: 'flint_and_steel' },
  { col: 6, row: 0, name: 'flint' },
  { col: 7, row: 0, name: 'coal' },
  { col: 8, row: 0, name: 'string' },
  { col: 9, row: 0, name: 'wheat_seeds' },
  { col: 10, row: 0, name: 'apple' },
  { col: 12, row: 0, name: 'egg' },
  { col: 0, row: 1, name: 'leather_chestplate' },
  { col: 2, row: 1, name: 'iron_chestplate' },
  { col: 3, row: 1, name: 'diamond_chestplate' },
  { col: 4, row: 1, name: 'golden_chestplate' },
  { col: 5, row: 1, name: 'bow' },
  { col: 6, row: 1, name: 'brick' },
  { col: 7, row: 1, name: 'iron_ingot' },
  { col: 8, row: 1, name: 'feather' },
  { col: 9, row: 1, name: 'wheat' },
  { col: 0, row: 2, name: 'leather_leggings' },
  { col: 2, row: 2, name: 'iron_leggings' },
  { col: 3, row: 2, name: 'diamond_leggings' },
  { col: 4, row: 2, name: 'golden_leggings' },
  { col: 5, row: 2, name: 'arrow' },
  { col: 7, row: 2, name: 'gold_ingot' },
  { col: 9, row: 2, name: 'bread' },
  { col: 0, row: 3, name: 'leather_boots' },
  { col: 2, row: 3, name: 'iron_boots' },
  { col: 3, row: 3, name: 'diamond_boots' },
  { col: 4, row: 3, name: 'golden_boots' },
  { col: 5, row: 3, name: 'stick' },
  { col: 7, row: 3, name: 'diamond' },
  { col: 8, row: 3, name: 'redstone' },
  { col: 0, row: 4, name: 'wooden_sword' },
  { col: 1, row: 4, name: 'stone_sword' },
  { col: 2, row: 4, name: 'iron_sword' },
  { col: 3, row: 4, name: 'diamond_sword' },
  { col: 4, row: 4, name: 'golden_sword' },
  { col: 11, row: 3, name: 'book' },
  { col: 14, row: 0, name: 'snowball' },
  { col: 9, row: 4, name: 'glowstone_dust' },
]);

const LEGACY_FOLDER_MAP = Object.freeze([
  ['mob/', 'assets/minecraft/textures/entity/'],
  ['armor/', 'assets/minecraft/textures/models/armor/'],
  ['environment/', 'assets/minecraft/textures/environment/'],
  ['font/', 'assets/minecraft/textures/font/'],
  ['misc/', 'assets/minecraft/textures/misc/'],
  ['title/', 'assets/minecraft/textures/gui/title/'],
  ['art/', 'assets/minecraft/textures/painting/'],
]);

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function ensureNoOverlap(inputAbs, outAbs) {
  const inNorm = path.resolve(inputAbs);
  const outNorm = path.resolve(outAbs);
  if (inNorm === outNorm) {
    throw new Error('Output directory must not match input texture pack path.');
  }
  const rel = path.relative(inNorm, outNorm);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('Output directory must not be inside input texture pack directory.');
  }
}

function findTexturePackRoot(rootDir) {
  const markers = ['pack.txt', 'terrain.png', 'gui/items.png'];
  if (markers.some((m) => exists(path.join(rootDir, m)))) return rootDir;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return rootDir;
  }
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (dirs.length === 1) {
    const nested = path.join(rootDir, dirs[0].name);
    if (markers.some((m) => exists(path.join(nested, m)))) return nested;
  }
  return rootDir;
}

function writeOut(outAbs, relPosix, content) {
  const full = path.join(outAbs, ...relPosix.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function renderReportMarkdown(result) {
  const lines = [
    '# Legacy Texture Pack Upgrade Report',
    '',
    `- Era: \`${result.sourceEra}\``,
    `- Resolved target version: \`${result.targetResolution.target}\` (${result.targetResolution.reason})`,
    `- Target pack format: \`${result.targetPackFormat}\``,
    `- Replace EOL default: \`${result.replaceEol}\``,
    `- Sliced block textures: ${result.slicedBlocks.length}`,
    `- Sliced item textures: ${result.slicedItems.length}`,
    `- Relocated files: ${result.relocated.length}`,
    `- Scrapped EOL files: ${result.scrapped.length}`,
    '',
  ];
  if (result.privateUseOnly) {
    lines.push(`> ${PRIVATE_ONLY_DISCLAIMER}`, '');
  }
  if (result.scrapped.length > 0) {
    lines.push('## Scrapped EOL files', '');
    for (const item of result.scrapped) lines.push(`- \`${item}\``);
    lines.push('');
  }
  if (result.warnings.length > 0) {
    lines.push('## Warnings', '');
    for (const w of result.warnings) lines.push(`- ${w}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function detectLegacyTexturePack(input) {
  const mat = materialize(input);
  try {
    const root = findTexturePackRoot(mat.root);
    const hasPackTxt = exists(path.join(root, 'pack.txt'));
    const hasTerrainPng = exists(path.join(root, 'terrain.png'));
    const hasItemsPng = exists(path.join(root, 'gui/items.png'));
    const hasPackMcmeta = exists(path.join(root, 'pack.mcmeta'));
    const hasAssets = exists(path.join(root, 'assets'));
    const signals = [];
    if (hasPackTxt) signals.push('pack.txt');
    if (hasTerrainPng) signals.push('terrain.png');
    if (hasItemsPng) signals.push('gui/items.png');
    const packDescription = hasPackTxt ? readText(path.join(root, 'pack.txt')).trim().split(/\r?\n/)[0] || '' : '';
    const isLegacyTexturePack = !hasPackMcmeta && !hasAssets && (hasPackTxt || hasTerrainPng || hasItemsPng);
    return {
      schemaVersion: LEGACY_TEXTUREPACK_SCHEMA_VERSION,
      isLegacyTexturePack,
      hasPackTxt,
      hasTerrainPng,
      hasItemsPng,
      hasPackMcmeta,
      hasAssets,
      era: isLegacyTexturePack ? 'pre-1.6' : null,
      signals,
      packDescription,
    };
  } finally {
    mat.cleanup();
  }
}

export function convertLegacyTexturePack(input, outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('convertLegacyTexturePack requires an explicit external outDir.');
  }
  const inputAbs = path.resolve(input);
  const outAbs = path.resolve(outDir);
  ensureNoOverlap(inputAbs, outAbs);

  const license = options.license ?? 'unknown';
  const gate = evaluateTranspileGate(
    license,
    {
      usage: options.usage,
      acceptResponsibility: options.acceptResponsibility,
      writtenPermission: options.writtenPermission,
      optOut: options.optOut,
    },
  );
  if (!gate.allowed) {
    return {
      schemaVersion: LEGACY_TEXTUREPACK_SCHEMA_VERSION,
      kind: LEGACY_TEXTUREPACK_KIND,
      status: 'blocked',
      gate,
      error: gate.reason || 'Licence gate blocked legacy texture pack conversion.',
    };
  }

  if (exists(outAbs)) {
    const entries = fs.readdirSync(outAbs);
    if (entries.length > 0 && !options.force) {
      throw new Error('Output directory is not empty. Pass force: true to overwrite.');
    }
  }

  const replaceEol = options.replaceEol !== false;
  const targetResolution = resolveTargetVersion(
    ['1.4.7'],
    options.horizonVersions ?? DEFAULT_TARGET_HORIZON_VERSIONS,
    options,
  );
  const targetPackFormat = options.targetPackFormat ?? DEFAULT_TARGET_PACK_FORMAT;

  const mat = materialize(input);
  try {
    const root = findTexturePackRoot(mat.root);
    const hasPackTxt = exists(path.join(root, 'pack.txt'));
    const hasTerrainPng = exists(path.join(root, 'terrain.png'));
    const hasItemsPng = exists(path.join(root, 'gui/items.png'));
    const hasPackMcmeta = exists(path.join(root, 'pack.mcmeta'));
    if (!hasPackTxt && !hasTerrainPng && !hasItemsPng) {
      throw new Error('Input does not look like a pre-1.6 texture pack (missing pack.txt, terrain.png, and gui/items.png).');
    }
    if (hasPackMcmeta && !options.force) {
      throw new Error('Input already contains pack.mcmeta; use upgradeLegacyResourcePack instead.');
    }

    fs.mkdirSync(outAbs, { recursive: true });
    const description = hasPackTxt
      ? (readText(path.join(root, 'pack.txt')).trim().split(/\r?\n/)[0] || 'Converted legacy texture pack')
      : 'Converted legacy texture pack';

    const mcmeta = {
      pack: {
        description,
        pack_format: targetPackFormat,
      },
    };
    writeOut(outAbs, 'pack.mcmeta', stableJson(mcmeta));

    const slicedBlocks = [];
    const slicedItems = [];
    const relocated = [];
    const scrapped = [];
    const warnings = [];

    if (hasPackTxt) {
      if (replaceEol) scrapped.push('pack.txt');
      else writeOut(outAbs, 'pack.txt', fs.readFileSync(path.join(root, 'pack.txt')));
    }

    if (exists(path.join(root, 'pack.png'))) {
      writeOut(outAbs, 'pack.png', fs.readFileSync(path.join(root, 'pack.png')));
      relocated.push('pack.png -> pack.png');
    }

    if (hasTerrainPng) {
      const terrainBuf = fs.readFileSync(path.join(root, 'terrain.png'));
      const terrainImg = decodePng(terrainBuf);
      const tiles = sliceAtlasGrid(terrainImg, {
        cols: 16,
        rows: 16,
        tileMap: options.terrainTileMap ?? TERRAIN_TILE_MAP,
        skipEmpty: true,
      });
      for (const tile of tiles) {
        const dest = `assets/minecraft/textures/block/${tile.name}.png`;
        writeOut(outAbs, dest, tile.png);
        slicedBlocks.push(dest);
      }
      if (replaceEol) scrapped.push('terrain.png');
      else writeOut(outAbs, 'terrain.png', terrainBuf);
    }

    if (hasItemsPng) {
      const itemsBuf = fs.readFileSync(path.join(root, 'gui/items.png'));
      const itemsImg = decodePng(itemsBuf);
      const tiles = sliceAtlasGrid(itemsImg, {
        cols: 16,
        rows: 16,
        tileMap: options.itemsTileMap ?? ITEMS_TILE_MAP,
        skipEmpty: true,
      });
      for (const tile of tiles) {
        const dest = `assets/minecraft/textures/item/${tile.name}.png`;
        writeOut(outAbs, dest, tile.png);
        slicedItems.push(dest);
      }
      if (replaceEol) scrapped.push('gui/items.png');
      else writeOut(outAbs, 'gui/items.png', itemsBuf);
    }

    const files = [];
    walkFiles(root, (fullPath) => { files.push(fullPath); });
    files.sort(comparePaths);
    for (const fullPath of files) {
      const rel = toPosix(path.relative(root, fullPath));
      if (rel === 'pack.txt' || rel === 'pack.png' || rel === 'terrain.png' || rel === 'gui/items.png') continue;
      let dest = null;
      for (const [srcPrefix, dstPrefix] of LEGACY_FOLDER_MAP) {
        if (rel.startsWith(srcPrefix)) {
          dest = dstPrefix + rel.slice(srcPrefix.length);
          break;
        }
      }
      if (dest) {
        writeOut(outAbs, dest, fs.readFileSync(fullPath));
        relocated.push(`${rel} -> ${dest}`);
      } else {
        warnings.push(`Unmapped legacy file not relocated: ${rel}`);
      }
    }

    slicedBlocks.sort(comparePaths);
    slicedItems.sort(comparePaths);
    relocated.sort(comparePaths);
    scrapped.sort(comparePaths);
    warnings.sort(comparePaths);

    const privateUseOnly = Boolean(gate.privateOnlyMarker);
    const result = {
      schemaVersion: LEGACY_TEXTUREPACK_SCHEMA_VERSION,
      kind: LEGACY_TEXTUREPACK_KIND,
      status: 'converted',
      sourceEra: 'pre-1.6',
      targetResolution,
      targetPackFormat,
      replaceEol,
      privateUseOnly,
      slicedBlocks,
      slicedItems,
      relocated,
      scrapped,
      warnings,
      gate,
    };

    writeOut(outAbs, 'TEXTUREPACK_UPGRADE.md', renderReportMarkdown(result));
    return result;
  } finally {
    mat.cleanup();
  }
}
