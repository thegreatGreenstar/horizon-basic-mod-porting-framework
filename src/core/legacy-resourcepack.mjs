// Deterministic 1.6-1.20.6 resource pack upgrader (Flattening paths, .lang -> .json,
// mcpatcher -> optifine, painting/particle & GUI sprite atlas splits), chaining into
// migrateResourcePack() for target-version completion. Scraps EOL layouts by default.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { upgradeLegacyLangFile } from './mc-upgrade-data.mjs';
import { upgradeBlockId, upgradeItemId } from './mc-upgrade-ids.mjs';
import { DEFAULT_TARGET_HORIZON_VERSIONS, detectMinecraftEra, resolveTargetVersion } from './mc-version.mjs';
import { cropRgba, decodePng, encodePngRgba, isFullyTransparent } from './png-slice.mjs';
import { DEFAULT_TARGET_PACK_FORMAT, migrateResourcePack } from './resourcepack-migrate.mjs';
import { comparePaths, exists, readJson, readText, toPosix, walkFiles } from './shared.mjs';
import { evaluateTranspileGate, PRIVATE_ONLY_DISCLAIMER } from './transpile.mjs';

export const LEGACY_RESOURCEPACK_SCHEMA_VERSION = 1;
export const LEGACY_RESOURCEPACK_KIND = 'horizon-port-legacy-resourcepack';

const FLATTENING_TEXTURE_RENAMES = Object.freeze(new Map([
  ['wool_colored_white', 'white_wool'],
  ['wool_colored_orange', 'orange_wool'],
  ['wool_colored_magenta', 'magenta_wool'],
  ['wool_colored_light_blue', 'light_blue_wool'],
  ['wool_colored_yellow', 'yellow_wool'],
  ['wool_colored_lime', 'lime_wool'],
  ['wool_colored_pink', 'pink_wool'],
  ['wool_colored_gray', 'gray_wool'],
  ['wool_colored_silver', 'light_gray_wool'],
  ['wool_colored_cyan', 'cyan_wool'],
  ['wool_colored_purple', 'purple_wool'],
  ['wool_colored_blue', 'blue_wool'],
  ['wool_colored_brown', 'brown_wool'],
  ['wool_colored_green', 'green_wool'],
  ['wool_colored_red', 'red_wool'],
  ['wool_colored_black', 'black_wool'],
  ['log_oak', 'oak_log'],
  ['log_oak_top', 'oak_log_top'],
  ['log_spruce', 'spruce_log'],
  ['log_spruce_top', 'spruce_log_top'],
  ['log_birch', 'birch_log'],
  ['log_birch_top', 'birch_log_top'],
  ['log_jungle', 'jungle_log'],
  ['log_jungle_top', 'jungle_log_top'],
  ['log_acacia', 'acacia_log'],
  ['log_acacia_top', 'acacia_log_top'],
  ['log_big_oak', 'dark_oak_log'],
  ['log_big_oak_top', 'dark_oak_log_top'],
  ['planks_oak', 'oak_planks'],
  ['planks_spruce', 'spruce_planks'],
  ['planks_birch', 'birch_planks'],
  ['planks_jungle', 'jungle_planks'],
  ['planks_acacia', 'acacia_planks'],
  ['planks_big_oak', 'dark_oak_planks'],
  ['cobblestone_mossy', 'mossy_cobblestone'],
  ['stonebrick', 'stone_bricks'],
  ['stonebrick_mossy', 'mossy_stone_bricks'],
  ['stonebrick_cracked', 'cracked_stone_bricks'],
  ['stonebrick_carved', 'chiseled_stone_bricks'],
  ['hardened_clay', 'terracotta'],
  ['grass_top', 'grass_block_top'],
  ['grass_side', 'grass_block_side'],
  ['grass_side_snowed', 'grass_block_snow'],
]));

const PAINTING_TILES = Object.freeze([
  { name: 'kebab', x: 0, y: 0, w: 1, h: 1 },
  { name: 'aztec', x: 1, y: 0, w: 1, h: 1 },
  { name: 'alban', x: 2, y: 0, w: 1, h: 1 },
  { name: 'aztec2', x: 3, y: 0, w: 1, h: 1 },
  { name: 'bomb', x: 4, y: 0, w: 1, h: 1 },
  { name: 'plant', x: 5, y: 0, w: 1, h: 1 },
  { name: 'wasteland', x: 6, y: 0, w: 1, h: 1 },
  { name: 'pool', x: 0, y: 2, w: 2, h: 1 },
  { name: 'courbet', x: 2, y: 2, w: 2, h: 1 },
  { name: 'sea', x: 4, y: 2, w: 2, h: 1 },
  { name: 'sunset', x: 6, y: 2, w: 2, h: 1 },
  { name: 'creebet', x: 8, y: 2, w: 2, h: 1 },
  { name: 'wanderer', x: 0, y: 4, w: 1, h: 2 },
  { name: 'graham', x: 1, y: 4, w: 1, h: 2 },
]);

const WIDGET_SPRITES = Object.freeze([
  { name: 'widget/button_disabled', x: 0, y: 46, w: 200, h: 20 },
  { name: 'widget/button', x: 0, y: 66, w: 200, h: 20 },
  { name: 'widget/button_highlighted', x: 0, y: 86, w: 200, h: 20 },
  { name: 'hud/hotbar', x: 0, y: 0, w: 182, h: 22 },
  { name: 'hud/hotbar_selection', x: 0, y: 22, w: 24, h: 24 },
]);

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function ensureNoOverlap(inputAbs, outAbs) {
  const inNorm = path.resolve(inputAbs);
  const outNorm = path.resolve(outAbs);
  if (inNorm === outNorm) {
    throw new Error('Output directory must not match input resource pack path.');
  }
  const rel = path.relative(inNorm, outNorm);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    throw new Error('Output directory must not be inside input resource pack directory.');
  }
}

function writeOut(outAbs, relPosix, content) {
  const full = path.join(outAbs, ...relPosix.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function renameFlatteningStem(stem) {
  return FLATTENING_TEXTURE_RENAMES.get(stem) ?? stem;
}

function rewriteFlatteningJsonRefs(text) {
  let out = text;
  let changed = false;
  const next1 = out.replace(/((?:^|["\/:])(?:textures\/)?)blocks\//g, '$1block/');
  if (next1 !== out) { out = next1; changed = true; }
  const next2 = out.replace(/((?:^|["\/:])(?:textures\/)?)items\//g, '$1item/');
  if (next2 !== out) { out = next2; changed = true; }
  for (const [oldStem, newStem] of FLATTENING_TEXTURE_RENAMES) {
    const re = new RegExp(`(["/:])${oldStem}(")`, 'g');
    const replaced = out.replace(re, `$1${newStem}$2`);
    if (replaced !== out) {
      out = replaced;
      changed = true;
    }
  }
  return { text: out, changed };
}

function upgradeOptiFineProperties(content) {
  const changes = [];
  const lines = String(content ?? '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(\s*(?:matchBlocks|matchItems)\s*=\s*)(.+)$/);
    if (!m) {
      out.push(line);
      continue;
    }
    const isItems = m[1].includes('matchItems');
    const tokens = m[2].trim().split(/\s+/);
    const mapped = tokens.map((tok) => {
      if (!/^\d+(?::\d+)?$/.test(tok)) return tok;
      const [num, meta] = tok.split(':');
      const res = isItems
        ? upgradeItemId(Number(num), meta !== undefined ? Number(meta) : null)
        : upgradeBlockId(Number(num), meta !== undefined ? Number(meta) : null);
      if (res && res.id) {
        changes.push(`${tok} -> ${res.id}`);
        return res.id;
      }
      return tok;
    });
    out.push(`${m[1]}${mapped.join(' ')}`);
  }
  return { text: `${out.join('\n')}\n`, changes };
}

function slicePaintingsAtlas(buf) {
  const img = decodePng(buf);
  const cellW = Math.floor(img.width / 16);
  const cellH = Math.floor(img.height / 16);
  if (cellW <= 0 || cellH <= 0) return [];
  const out = [];
  for (const tile of PAINTING_TILES) {
    const x = tile.x * cellW;
    const y = tile.y * cellH;
    const w = tile.w * cellW;
    const h = tile.h * cellH;
    if (x + w > img.width || y + h > img.height) continue;
    const cropped = cropRgba(img, x, y, w, h);
    if (isFullyTransparent(cropped)) continue;
    out.push({
      dest: `assets/minecraft/textures/painting/${tile.name}.png`,
      png: encodePngRgba(w, h, cropped.rgba),
    });
  }
  return out;
}

function sliceWidgetsAtlas(buf) {
  const img = decodePng(buf);
  const scaleX = img.width / 256;
  const scaleY = img.height / 256;
  if (scaleX < 1 || scaleY < 1) return [];
  const out = [];
  for (const s of WIDGET_SPRITES) {
    const x = Math.round(s.x * scaleX);
    const y = Math.round(s.y * scaleY);
    const w = Math.round(s.w * scaleX);
    const h = Math.round(s.h * scaleY);
    if (x + w > img.width || y + h > img.height) continue;
    const cropped = cropRgba(img, x, y, w, h);
    if (isFullyTransparent(cropped)) continue;
    out.push({
      dest: `assets/minecraft/textures/gui/sprites/${s.name}.png`,
      png: encodePngRgba(w, h, cropped.rgba),
    });
  }
  return out;
}

function findPackRoot(rootDir) {
  if (exists(path.join(rootDir, 'pack.mcmeta'))) return rootDir;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
  } catch {
    return rootDir;
  }
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.'));
  if (dirs.length === 1) {
    const nested = path.join(rootDir, dirs[0].name);
    if (exists(path.join(nested, 'pack.mcmeta'))) return nested;
  }
  return rootDir;
}

function renderUpgradeMarkdown(result) {
  const lines = [
    '# Legacy Resource Pack Upgrade Report',
    '',
    `- Source pack_format: \`${result.sourcePackFormat ?? 'unknown'}\``,
    `- Source era: \`${result.sourceEra}\``,
    `- Resolved target version: \`${result.targetResolution.target}\` (${result.targetResolution.reason})`,
    `- Target pack_format: \`${result.targetPackFormat}\``,
    `- Replace EOL default: \`${result.replaceEol}\``,
    `- Renamed files: ${result.renamed.length}`,
    `- Converted .lang files: ${result.convertedLang.length}`,
    `- Sliced atlas sprites: ${result.slicedSprites.length}`,
    `- Rewritten JSON files: ${result.rewrittenJson.length}`,
    `- Upgraded OptiFine .properties: ${result.upgradedProperties.length}`,
    `- Scrapped EOL files: ${result.scrapped.length}`,
    '',
  ];
  if (result.privateUseOnly) {
    lines.push(`> ${PRIVATE_ONLY_DISCLAIMER}`, '');
  }
  if (result.scrapped.length > 0) {
    lines.push('## Scrapped EOL files', '');
    for (const s of result.scrapped) lines.push(`- \`${s}\``);
    lines.push('');
  }
  if (result.advisories.length > 0) {
    lines.push('## Advisories', '');
    for (const a of result.advisories) lines.push(`- ${a}`);
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

export function upgradeLegacyResourcePack(input, outDir, options = {}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('upgradeLegacyResourcePack requires an explicit external outDir.');
  }
  const inputAbs = path.resolve(input);
  const outAbs = path.resolve(outDir);
  ensureNoOverlap(inputAbs, outAbs);

  const license = options.license ?? 'unknown';
  const gate = evaluateTranspileGate(license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  if (!gate.allowed) {
    return {
      schemaVersion: LEGACY_RESOURCEPACK_SCHEMA_VERSION,
      kind: LEGACY_RESOURCEPACK_KIND,
      status: 'blocked',
      gate,
      error: gate.reason || 'Licence gate blocked legacy resource pack upgrade.',
    };
  }

  if (exists(outAbs) && fs.readdirSync(outAbs).length > 0 && !options.force) {
    throw new Error('Output directory is not empty. Pass force: true to overwrite.');
  }

  const replaceEol = options.replaceEol !== false;
  const targetPackFormat = options.targetPackFormat ?? DEFAULT_TARGET_PACK_FORMAT;
  const mat = materialize(input);
  try {
    const root = findPackRoot(mat.root);
    const mcmetaPath = path.join(root, 'pack.mcmeta');
    const mcmeta = exists(mcmetaPath) ? readJson(mcmetaPath) : { pack: { description: 'Upgraded pack', pack_format: 1 } };
    const sourcePackFormat = Number.isInteger(mcmeta?.pack?.pack_format) ? mcmeta.pack.pack_format : null;
    const sourceEra = sourcePackFormat !== null ? (detectMinecraftEra(null, { packFormat: sourcePackFormat }).era ?? '1.6-1.12.2') : '1.6-1.12.2';
    const targetResolution = resolveTargetVersion(
      options.modSupportedVersions ?? [],
      options.horizonVersions ?? DEFAULT_TARGET_HORIZON_VERSIONS,
      options,
    );

    const stageDir = fs.mkdtempSync(path.join(path.dirname(outAbs), '.hp-rp-stage-'));
    try {
      fs.mkdirSync(stageDir, { recursive: true });
      const renamed = [];
      const convertedLang = [];
      const slicedSprites = [];
      const rewrittenJson = [];
      const upgradedProperties = [];
      const scrapped = [];
      const advisories = [];

      const updatedMeta = {
        ...mcmeta,
        pack: {
          ...(mcmeta.pack ?? {}),
          pack_format: targetPackFormat,
        },
      };
      writeOut(stageDir, 'pack.mcmeta', stableJson(updatedMeta));

      const files = [];
      walkFiles(root, (full) => { files.push(full); });
      files.sort(comparePaths);

      for (const full of files) {
        const rel = toPosix(path.relative(root, full));
        if (rel === 'pack.mcmeta') continue;

        // 1.14 painting atlas split
        if (rel === 'assets/minecraft/textures/painting/paintings_kristoffer_zetterstrand.png' && (sourcePackFormat === null || sourcePackFormat <= 4)) {
          const buf = fs.readFileSync(full);
          const sprites = slicePaintingsAtlas(buf);
          for (const sp of sprites) {
            writeOut(stageDir, sp.dest, sp.png);
            slicedSprites.push(sp.dest);
          }
          if (replaceEol) scrapped.push(rel);
          else writeOut(stageDir, rel, buf);
          continue;
        }

        // 1.20.2 widgets.png sprite split
        if (rel === 'assets/minecraft/textures/gui/widgets.png' && (sourcePackFormat === null || sourcePackFormat <= 15)) {
          const buf = fs.readFileSync(full);
          const sprites = sliceWidgetsAtlas(buf);
          for (const sp of sprites) {
            writeOut(stageDir, sp.dest, sp.png);
            slicedSprites.push(sp.dest);
          }
          if (replaceEol) scrapped.push(rel);
          else writeOut(stageDir, rel, buf);
          advisories.push('Sliced textures/gui/widgets.png into gui/sprites/; custom nine-slice .png.mcmeta metadata should be visually checked.');
          continue;
        }

        // 1.15 chest/shulker UV advisory
        if (rel.includes('textures/entity/chest/') && (sourcePackFormat === null || sourcePackFormat <= 4)) {
          advisories.push(`1.15 chest UV layout change advisory for ${rel}: verify top/bottom face orientation in-game.`);
        }

        // Relocate mcpatcher -> optifine and blocks/items -> block/item
        let dest = rel;
        if (dest.startsWith('assets/minecraft/mcpatcher/')) {
          const nextDest = dest.replace(/^assets\/minecraft\/mcpatcher\//, 'assets/minecraft/optifine/');
          renamed.push(`${rel} -> ${nextDest}`);
          if (replaceEol) scrapped.push(rel);
          dest = nextDest;
        }
        if (dest.includes('/textures/blocks/')) {
          const nextDest = dest.replace('/textures/blocks/', '/textures/block/');
          const parsed = path.posix.parse(nextDest);
          const renamedStem = renameFlatteningStem(parsed.name);
          const finalDest = path.posix.join(parsed.dir, `${renamedStem}${parsed.ext}`);
          renamed.push(`${rel} -> ${finalDest}`);
          dest = finalDest;
        } else if (dest.includes('/textures/items/')) {
          const nextDest = dest.replace('/textures/items/', '/textures/item/');
          const parsed = path.posix.parse(nextDest);
          const renamedStem = renameFlatteningStem(parsed.name);
          const finalDest = path.posix.join(parsed.dir, `${renamedStem}${parsed.ext}`);
          renamed.push(`${rel} -> ${finalDest}`);
          dest = finalDest;
        }

        // .lang -> .json
        if (/^assets\/[^/]+\/lang\/[^/]+\.lang$/i.test(dest)) {
          const parts = dest.split('/');
          const ns = parts[1];
          const base = path.posix.basename(dest, path.posix.extname(dest)).toLowerCase();
          const outLang = `assets/${ns}/lang/${base}.json`;
          const converted = upgradeLegacyLangFile(readText(full), ns);
          writeOut(stageDir, outLang, stableJson(converted.entries));
          convertedLang.push(`${rel} -> ${outLang}`);
          if (replaceEol) scrapped.push(rel);
          else writeOut(stageDir, rel, fs.readFileSync(full));
          continue;
        }

        // OptiFine .properties ID upgrade
        if (dest.startsWith('assets/minecraft/optifine/') && dest.endsWith('.properties')) {
          const upgraded = upgradeOptiFineProperties(readText(full));
          writeOut(stageDir, dest, upgraded.text);
          if (upgraded.changes.length > 0) upgradedProperties.push(`${dest} (${upgraded.changes.length} IDs)`);
          continue;
        }

        // JSON model/blockstate reference rewrites
        if (dest.endsWith('.json') && (dest.includes('/models/') || dest.includes('/blockstates/'))) {
          const rewritten = rewriteFlatteningJsonRefs(readText(full));
          writeOut(stageDir, dest, rewritten.text);
          if (rewritten.changed) rewrittenJson.push(dest);
          continue;
        }

        writeOut(stageDir, dest, fs.readFileSync(full));
      }

      // Propagate caller-declared licence to staging only when pack lacks a LICENSE file
      // so chained migrateResourcePack() evaluates the same gate decision.
      if (options.license && !exists(path.join(stageDir, 'LICENSE'))) {
        writeOut(stageDir, 'LICENSE', `${String(options.license).trim()}\n`);
      }

      // Chain into Phase 3 migrateResourcePack()
      fs.mkdirSync(outAbs, { recursive: true });
      const chained = migrateResourcePack(stageDir, outAbs, {
        license,
        usage: options.usage,
        acceptResponsibility: options.acceptResponsibility,
        writtenPermission: options.writtenPermission,
        optOut: options.optOut,
        targetPackFormat,
        force: true,
      });

      renamed.sort(comparePaths);
      convertedLang.sort(comparePaths);
      slicedSprites.sort(comparePaths);
      rewrittenJson.sort(comparePaths);
      upgradedProperties.sort(comparePaths);
      scrapped.sort(comparePaths);
      advisories.sort(comparePaths);

      const privateUseOnly = Boolean(gate.privateOnlyMarker);
      const result = {
        schemaVersion: LEGACY_RESOURCEPACK_SCHEMA_VERSION,
        kind: LEGACY_RESOURCEPACK_KIND,
        status: chained.status === 'blocked' ? 'blocked' : 'upgraded',
        sourcePackFormat,
        sourceEra,
        targetResolution,
        targetPackFormat,
        replaceEol,
        privateUseOnly,
        renamed,
        convertedLang,
        slicedSprites,
        rewrittenJson,
        upgradedProperties,
        scrapped,
        advisories,
        downstreamMigration: {
          status: chained.status,
          kind: chained.kind,
        },
        gate,
      };

      writeOut(outAbs, 'RESOURCEPACK_UPGRADE.md', renderUpgradeMarkdown(result));
      return result;
    } finally {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  } finally {
    mat.cleanup();
  }
}
