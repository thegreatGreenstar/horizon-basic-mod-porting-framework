import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  crc32,
  decodePng,
  encodePngRgba,
  cropRgba,
  isFullyTransparent,
  sliceAtlasGrid,
  detectLegacyTexturePack,
  convertLegacyTexturePack,
  upgradeLegacyResourcePack,
  upgradeLegacyMcfunctionLine,
  upgradeLegacyDataPack,
  NBT_TAG,
  nbt,
  parseNbt,
  serializeNbt,
  convertLegacySchematicToStructureNbt,
  extractCraftTweakerRecipes,
  extractKubeJsRecipes,
  detectLegacyShaderPack,
  modernizeLegacyGlsl120,
  upgradeLegacyBlockProperties,
  upgradeLegacyShaderPack,
  detectLegacyPackKind,
  upgradeLegacyPack,
  createLegacyPackParityPlan,
  buildLegacyPackHandoff,
  evaluateLegacyPackHandoffProgress,
  buildLegacyShaderHandoff,
  evaluateLegacyShaderHandoffProgress,
} from '../src/core.mjs';
import { spawnSync } from 'node:child_process';

function makeTempDir(prefix = 'hp-legacy-packs-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildFilteredPng(width, height, colorType, rawPixels, filterByte, extraChunks = []) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = width * bpp;
  const scanlines = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    const inRow = y * stride;
    scanlines[outRow] = filterByte;
    for (let x = 0; x < stride; x++) {
      const cur = rawPixels[inRow + x];
      const a = x >= bpp ? rawPixels[inRow + x - bpp] : 0;
      const b = y > 0 ? rawPixels[inRow - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? rawPixels[inRow - stride + x - bpp] : 0;
      let pred = 0;
      if (filterByte === 1) pred = a;
      else if (filterByte === 2) pred = b;
      else if (filterByte === 3) pred = (a + b) >> 1;
      else if (filterByte === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      scanlines[outRow + 1 + x] = (cur - pred) & 0xff;
    }
  }
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    ...extraChunks,
    makePngChunk('IDAT', zlib.deflateSync(scanlines)),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeSyntheticAtlas(tileSize, markers) {
  const size = tileSize * 16;
  const rgba = new Uint8Array(size * size * 4);
  for (const { col, row, color } of markers) {
    for (let y = 0; y < tileSize; y++) {
      for (let x = 0; x < tileSize; x++) {
        const idx = (((row * tileSize + y) * size) + (col * tileSize + x)) * 4;
        rgba[idx] = color[0];
        rgba[idx + 1] = color[1];
        rgba[idx + 2] = color[2];
        rgba[idx + 3] = color[3];
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

test('png-slice decodes RGBA, RGB, grayscale, indexed PLTE+tRNS, and all 5 scanline filters', () => {
  const rgba = new Uint8Array([
    10, 20, 30, 255,   40, 50, 60, 128,
    70, 80, 90, 200,   100, 110, 120, 255,
  ]);
  for (const filter of [0, 1, 2, 3, 4]) {
    const png = buildFilteredPng(2, 2, 6, rgba, filter);
    const decoded = decodePng(png);
    assert.equal(decoded.width, 2);
    assert.equal(decoded.height, 2);
    assert.deepEqual(Array.from(decoded.rgba), Array.from(rgba));
  }

  // Indexed PLTE + tRNS
  const plte = makePngChunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0]));
  const trns = makePngChunk('tRNS', Buffer.from([0, 255]));
  const indexedPng = buildFilteredPng(2, 1, 3, Buffer.from([0, 1]), 0, [plte, trns]);
  const indexedDecoded = decodePng(indexedPng);
  assert.deepEqual(Array.from(indexedDecoded.rgba), [255, 0, 0, 0, 0, 255, 0, 255]);

  // Round-trip encode -> decode
  const reencoded = encodePngRgba(2, 2, rgba);
  assert.deepEqual(Array.from(decodePng(reencoded).rgba), Array.from(rgba));
  assert.equal(isFullyTransparent(cropRgba({ width: 2, height: 1, rgba: indexedDecoded.rgba }, 0, 0, 1, 1)), true);
  assert.equal(isFullyTransparent(cropRgba({ width: 2, height: 1, rgba: indexedDecoded.rgba }, 1, 0, 1, 1)), false);
});

test('png-slice fails closed on bad signature, CRC mismatch, interlaced, and 16-bit PNGs', () => {
  assert.throws(() => decodePng(Buffer.from('not a png')), /signature/i);

  const valid = encodePngRgba(1, 1, new Uint8Array([1, 2, 3, 255]));
  const badCrc = Buffer.from(valid);
  badCrc[badCrc.length - 1] ^= 0xff;
  assert.throws(() => decodePng(badCrc), /CRC/i);

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrInterlaced = Buffer.alloc(13);
  ihdrInterlaced.writeUInt32BE(1, 0);
  ihdrInterlaced.writeUInt32BE(1, 4);
  ihdrInterlaced[8] = 8;
  ihdrInterlaced[9] = 6;
  ihdrInterlaced[12] = 1;
  assert.throws(() => decodePng(Buffer.concat([sig, makePngChunk('IHDR', ihdrInterlaced), makePngChunk('IEND', Buffer.alloc(0))])), /interlaced/i);

  const ihdr16 = Buffer.alloc(13);
  ihdr16.writeUInt32BE(1, 0);
  ihdr16.writeUInt32BE(1, 4);
  ihdr16[8] = 16;
  ihdr16[9] = 6;
  assert.throws(() => decodePng(Buffer.concat([sig, makePngChunk('IHDR', ihdr16), makePngChunk('IEND', Buffer.alloc(0))])), /bit depth/i);
});

test('sliceAtlasGrid supports 16px and 32px atlases and skips transparent tiles', () => {
  for (const tileSize of [16, 32]) {
    const atlasBuf = makeSyntheticAtlas(tileSize, [
      { col: 1, row: 0, color: [120, 121, 122, 255] },
      { col: 2, row: 0, color: [130, 80, 40, 255] },
    ]);
    const atlas = decodePng(atlasBuf);
    const tiles = sliceAtlasGrid(atlas, {
      cols: 16,
      rows: 16,
      tileMap: [
        { col: 0, row: 0, name: 'empty_tile' },
        { col: 1, row: 0, name: 'stone' },
        { col: 2, row: 0, name: 'dirt' },
      ],
      skipEmpty: true,
    });
    assert.equal(tiles.length, 2);
    assert.equal(tiles[0].name, 'stone');
    const stoneDecoded = decodePng(tiles[0].png);
    assert.equal(stoneDecoded.width, tileSize);
    assert.equal(stoneDecoded.height, tileSize);
    assert.deepEqual(Array.from(stoneDecoded.rgba.subarray(0, 4)), [120, 121, 122, 255]);
  }
});

test('convertLegacyTexturePack slices atlases, converts pack.txt, scraps EOL files, and is deterministic', () => {
  const dir = makeTempDir();
  try {
    const packDir = path.join(dir, 'classic-pack');
    fs.mkdirSync(path.join(packDir, 'gui'), { recursive: true });
    fs.mkdirSync(path.join(packDir, 'mob'), { recursive: true });
    fs.writeFileSync(path.join(packDir, 'pack.txt'), 'Synthetic Classic Pack\n');
    fs.writeFileSync(
      path.join(packDir, 'terrain.png'),
      makeSyntheticAtlas(16, [
        { col: 1, row: 0, color: [100, 100, 100, 255] },
        { col: 2, row: 0, color: [120, 70, 30, 255] },
      ]),
    );
    fs.writeFileSync(
      path.join(packDir, 'gui/items.png'),
      makeSyntheticAtlas(16, [{ col: 7, row: 3, color: [80, 220, 240, 255] }]),
    );
    fs.writeFileSync(path.join(packDir, 'mob/zombie.png'), encodePngRgba(1, 1, new Uint8Array([0, 180, 0, 255])));

    const detection = detectLegacyTexturePack(packDir);
    assert.equal(detection.isLegacyTexturePack, true);
    assert.equal(detection.era, 'pre-1.6');
    assert.equal(detection.packDescription, 'Synthetic Classic Pack');

    // Fail-closed licence gate without usage/acceptResponsibility
    const blocked = convertLegacyTexturePack(packDir, path.join(dir, 'out-blocked'));
    assert.equal(blocked.status, 'blocked');

    // Permissive licence succeeds deterministically
    const out1 = path.join(dir, 'out1');
    const out2 = path.join(dir, 'out2');
    const res1 = convertLegacyTexturePack(packDir, out1, { license: 'MIT' });
    const res2 = convertLegacyTexturePack(packDir, out2, { license: 'MIT' });

    assert.equal(res1.status, 'converted');
    assert.equal(res1.targetResolution.target, '26.3');
    assert.equal(res1.replaceEol, true);
    assert.deepEqual(res1.scrapped, ['gui/items.png', 'pack.txt', 'terrain.png']);
    assert.equal(fs.existsSync(path.join(out1, 'pack.txt')), false);
    assert.equal(fs.existsSync(path.join(out1, 'terrain.png')), false);
    assert.equal(fs.existsSync(path.join(out1, 'gui/items.png')), false);
    assert.equal(fs.existsSync(path.join(out1, 'assets/minecraft/textures/block/stone.png')), true);
    assert.equal(fs.existsSync(path.join(out1, 'assets/minecraft/textures/item/diamond.png')), true);
    assert.equal(fs.existsSync(path.join(out1, 'assets/minecraft/textures/entity/zombie.png')), true);

    const mcmeta = JSON.parse(fs.readFileSync(path.join(out1, 'pack.mcmeta'), 'utf8'));
    assert.equal(mcmeta.pack.description, 'Synthetic Classic Pack');
    assert.deepEqual(
      fs.readFileSync(path.join(out1, 'TEXTUREPACK_UPGRADE.md')),
      fs.readFileSync(path.join(out2, 'TEXTUREPACK_UPGRADE.md')),
    );
    assert.deepEqual(res1.slicedBlocks, res2.slicedBlocks);

    // Personal use sets privateUseOnly marker
    const outPersonal = path.join(dir, 'out-personal');
    const resPersonal = convertLegacyTexturePack(packDir, outPersonal, {
      license: 'All Rights Reserved',
      usage: 'personal',
      acceptResponsibility: true,
    });
    assert.equal(resPersonal.status, 'converted');
    assert.equal(resPersonal.privateUseOnly, true);
    assert.match(fs.readFileSync(path.join(outPersonal, 'TEXTUREPACK_UPGRADE.md'), 'utf8'), /PRIVATE-USE-ONLY/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upgradeLegacyResourcePack upgrades 1.12.2 mcpatcher, .lang, Flattening paths, and JSON refs (#255)', () => {
  const dir = makeTempDir();
  try {
    const rpDir = path.join(dir, 'rp-1-12');
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/textures/blocks'), { recursive: true });
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/models/block'), { recursive: true });
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/lang'), { recursive: true });
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/mcpatcher/ctm/stone'), { recursive: true });

    fs.writeFileSync(path.join(rpDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 3, description: 'Synthetic 1.12' } }));
    fs.writeFileSync(
      path.join(rpDir, 'assets/minecraft/textures/blocks/wool_colored_red.png'),
      encodePngRgba(2, 2, new Uint8Array(2 * 2 * 4).fill(200)),
    );
    fs.writeFileSync(
      path.join(rpDir, 'assets/minecraft/models/block/red_wool.json'),
      JSON.stringify({ parent: 'block/cube_all', textures: { all: 'blocks/wool_colored_red' } }),
    );
    fs.writeFileSync(path.join(rpDir, 'assets/minecraft/lang/en_US.lang'), 'tile.wool.red.name=Red Wool\n');
    fs.writeFileSync(path.join(rpDir, 'assets/minecraft/mcpatcher/ctm/stone/stone.properties'), 'matchBlocks=1 35:14\n');

    // Fail-closed licence check
    const blocked = upgradeLegacyResourcePack(rpDir, path.join(dir, 'out-blocked'));
    assert.equal(blocked.status, 'blocked');

    const outDir = path.join(dir, 'out-1-12');
    const res = upgradeLegacyResourcePack(rpDir, outDir, { license: 'MIT' });
    assert.equal(res.status, 'upgraded');
    assert.equal(res.sourcePackFormat, 3);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/block/red_wool.png')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/blocks/wool_colored_red.png')), false);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/lang/en_us.json')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/lang/en_US.lang')), false);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/optifine/ctm/stone/stone.properties')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/mcpatcher/ctm/stone/stone.properties')), false);

    const lang = JSON.parse(fs.readFileSync(path.join(outDir, 'assets/minecraft/lang/en_us.json'), 'utf8'));
    assert.equal(lang['block.minecraft.wool.red'], 'Red Wool');

    const model = JSON.parse(fs.readFileSync(path.join(outDir, 'assets/minecraft/models/block/red_wool.json'), 'utf8'));
    assert.equal(model.textures.all, 'block/red_wool');

    const props = fs.readFileSync(path.join(outDir, 'assets/minecraft/optifine/ctm/stone/stone.properties'), 'utf8');
    assert.match(props, /minecraft:stone/);
    assert.match(props, /minecraft:red_wool/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upgradeLegacyResourcePack slices 1.13 paintings and 1.20.1 widgets atlases (#255)', () => {
  const dir = makeTempDir();
  try {
    const rpDir = path.join(dir, 'rp-atlases');
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/textures/painting'), { recursive: true });
    fs.mkdirSync(path.join(rpDir, 'assets/minecraft/textures/gui'), { recursive: true });
    fs.writeFileSync(path.join(rpDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 4, description: 'Synthetic atlases' } }));

    // Painting atlas 256x256 with top-left kebab (16x16) filled
    const paintRgba = new Uint8Array(256 * 256 * 4);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const idx = (y * 256 + x) * 4;
        paintRgba[idx] = 220;
        paintRgba[idx + 3] = 255;
      }
    }
    fs.writeFileSync(
      path.join(rpDir, 'assets/minecraft/textures/painting/paintings_kristoffer_zetterstrand.png'),
      encodePngRgba(256, 256, paintRgba),
    );

    // Widgets atlas 256x256 with button rect filled (0,66,200,20)
    const widgetRgba = new Uint8Array(256 * 256 * 4);
    for (let y = 66; y < 86; y++) {
      for (let x = 0; x < 200; x++) {
        const idx = (y * 256 + x) * 4;
        widgetRgba[idx + 1] = 200;
        widgetRgba[idx + 3] = 255;
      }
    }
    fs.writeFileSync(path.join(rpDir, 'assets/minecraft/textures/gui/widgets.png'), encodePngRgba(256, 256, widgetRgba));

    const outDir = path.join(dir, 'out-atlases');
    const res = upgradeLegacyResourcePack(rpDir, outDir, { license: 'MIT' });
    assert.equal(res.status, 'upgraded');
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/painting/kebab.png')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/painting/paintings_kristoffer_zetterstrand.png')), false);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/gui/sprites/widget/button.png')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'assets/minecraft/textures/gui/widgets.png')), false);
    assert.equal(res.advisories.length >= 1, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upgradeLegacyMcfunctionLine and upgradeLegacyDataPack handle pre-1.13 and 1.13-1.20.4 packs (#257)', () => {
  // Pre-1.13 commands
  assert.equal(
    upgradeLegacyMcfunctionLine('/execute @a ~ ~ ~ detect ~ ~-1 ~ 35 14 say hi', '1.6-1.12.2').line,
    '/execute as @a at @s if block ~ ~-1 ~ minecraft:red_wool run say hi',
  );
  assert.equal(
    upgradeLegacyMcfunctionLine('testfor @e[type=zombie]', '1.6-1.12.2').line,
    'execute if entity @e[type=zombie]',
  );
  assert.equal(
    upgradeLegacyMcfunctionLine('replaceitem entity @p slot.weapon.mainhand diamond_sword', '1.6-1.12.2').line,
    'item replace entity @p slot.weapon.mainhand diamond_sword',
  );
  const statsRes = upgradeLegacyMcfunctionLine('stats entity @p set AffectedBlocks @p count', '1.6-1.12.2');
  assert.match(statsRes.line, /^# \[UNSUPPORTED \/stats\]/);
  assert.equal(statsRes.warnings.length, 1);

  // 1.13-1.20.4 item{NBT} -> components + grass -> short_grass
  const nbtLine = upgradeLegacyMcfunctionLine('give @p minecraft:diamond_sword{Enchantments:[{id:"sharpness",lvl:1}]}', '1.17-1.20.4');
  assert.match(nbtLine.line, /minecraft:diamond_sword\[/);
  assert.equal(
    upgradeLegacyMcfunctionLine('setblock 0 0 0 minecraft:grass', '1.17-1.20.4').line,
    'setblock 0 0 0 minecraft:short_grass',
  );

  const dir = makeTempDir();
  try {
    // 1.12.2 world data format
    const worldDir = path.join(dir, 'world-1-12');
    fs.mkdirSync(path.join(worldDir, 'data/functions/sample'), { recursive: true });
    fs.mkdirSync(path.join(worldDir, 'data/loot_tables/sample'), { recursive: true });
    fs.writeFileSync(path.join(worldDir, 'data/functions/sample/tick.mcfunction'), 'execute @a ~ ~ ~ say ok\nstats entity @a clear AffectedBlocks\n');
    fs.writeFileSync(path.join(worldDir, 'data/loot_tables/sample/chest.json'), JSON.stringify({
      pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'minecraft:stone', functions: [{ function: 'minecraft:set_nbt', tag: '{k:1}' }] }] }],
    }));

    assert.equal(upgradeLegacyDataPack(worldDir, path.join(dir, 'blocked')).status, 'blocked');

    const outWorld = path.join(dir, 'out-world');
    const res = upgradeLegacyDataPack(worldDir, outWorld, { license: 'MIT' });
    assert.equal(res.status, 'upgraded');
    assert.equal(res.sourceFormat, 'pre-1.13-world-data');
    assert.equal(fs.existsSync(path.join(outWorld, 'pack.mcmeta')), true);
    assert.equal(fs.existsSync(path.join(outWorld, 'data/sample/function/tick.mcfunction')), true);
    assert.equal(fs.existsSync(path.join(outWorld, 'data/functions/sample/tick.mcfunction')), false);
    const loot = JSON.parse(fs.readFileSync(path.join(outWorld, 'data/sample/loot_table/chest.json'), 'utf8'));
    assert.equal(loot.pools[0].entries[0].functions[0].function, 'minecraft:set_components');
    assert.equal(res.warnings.length >= 1, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('nbt round-trips all key tag types and rejects oversized gzip payloads (#258)', () => {
  const sample = nbt.compound({
    b: nbt.byte(5),
    s: nbt.short(-123),
    i: nbt.int(98765),
    l: nbt.long(1234567890123n),
    f: nbt.float(1.5),
    d: nbt.double(2.25),
    ba: nbt.byteArray([1, 2, 3]),
    str: nbt.string('horizon'),
    ia: nbt.intArray([10, 20]),
    la: nbt.longArray([100n, 200n]),
    list: nbt.list(NBT_TAG.STRING, [nbt.string('a'), nbt.string('b')]),
  });
  const gz = serializeNbt('root', sample, { gzip: true });
  const parsed = parseNbt(gz);
  assert.equal(parsed.name, 'root');
  assert.equal(parsed.root.value.str.value, 'horizon');
  assert.equal(parsed.root.value.l.value, 1234567890123n);
  assert.equal(parsed.root.value.list.value.length, 2);

  // Oversized gzip rejection via maxOutputLength
  assert.throws(() => parseNbt(gz, { maxOutputLength: 8 }), /gzip decompression failed/i);
});

test('convertLegacySchematicToStructureNbt converts numeric blocks+data to modern palette (#258)', () => {
  const dir = makeTempDir();
  try {
    const schematic = nbt.compound({
      Width: nbt.short(2),
      Height: nbt.short(1),
      Length: nbt.short(1),
      Blocks: nbt.byteArray([1, 35]),
      Data: nbt.byteArray([0, 14]),
      TileEntities: nbt.list(NBT_TAG.COMPOUND, [nbt.compound({ id: nbt.string('minecraft:chest') })]),
    });
    const inPath = path.join(dir, 'sample.schematic');
    const outPath = path.join(dir, 'sample.nbt');
    fs.writeFileSync(inPath, serializeNbt('Schematic', schematic, { gzip: true }));

    const res = convertLegacySchematicToStructureNbt(inPath, outPath);
    assert.deepEqual(res.size, [2, 1, 1]);
    assert.equal(res.blockCount, 2);
    assert.equal(res.tileEntityCount, 1);
    assert.equal(res.warnings.length >= 1, true);

    const parsed = parseNbt(fs.readFileSync(outPath));
    const names = parsed.root.value.palette.value.map((p) => p.value.Name.value);
    assert.equal(names.includes('minecraft:stone'), true);
    assert.equal(names.includes('minecraft:red_wool'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('extractCraftTweakerRecipes and extractKubeJsRecipes parse declaratively without executing (#258)', () => {
  const zs = [
    'import crafttweaker.item.IItemStack;',
    'recipes.remove(<minecraft:stick>);',
    'recipes.addShapeless("custom_planks", <minecraft:oak_planks>, [<minecraft:oak_log>]);',
    'furnace.addRecipe(<minecraft:stone>, <minecraft:cobblestone>);',
    'events.onPlayerTick(function(e) { e.player.sendChat("pwn"); });',
  ].join('\n');
  const zsRes = extractCraftTweakerRecipes(zs);
  assert.equal(zsRes.executedScripts, false);
  assert.equal(zsRes.recipes.length, 2);
  assert.deepEqual(zsRes.removals, ['minecraft:stick']);
  assert.equal(zsRes.imperative.length, 1);

  const kjs = [
    "ServerEvents.recipes(event => {",
    "  event.remove({ output: 'minecraft:bread' });",
    "  event.smelting('minecraft:iron_ingot', 'minecraft:raw_iron');",
    "  event.shapeless('minecraft:stick', ['minecraft:oak_planks']);",
    "  event.add('c:ingots/iron', 'minecraft:iron_ingot');",
    "  if (Math.random() > 0.5) { process.exit(99); }",
    "});",
  ].join('\n');
  const kjsRes = extractKubeJsRecipes(kjs);
  assert.equal(kjsRes.executedScripts, false);
  assert.equal(kjsRes.recipes.length, 2);
  assert.deepEqual(kjsRes.removals, ['minecraft:bread']);
  assert.equal(kjsRes.tags.length, 1);
  assert.equal(kjsRes.imperative.length, 1);
});

test('legacy-shaderpack modernizes GLSL 120, block.properties, and retired API 0.1 manifests (#260)', () => {
  const vsh = [
    '#version 120',
    'attribute vec4 mc_Entity;',
    'varying vec2 texcoord;',
    'void main() {',
    '  texcoord = (gl_TextureMatrix[0] * gl_MultiTexCoord0).xy;',
    '  gl_Position = gl_ModelViewProjectionMatrix * gl_Vertex;',
    '}',
  ].join('\n');
  const vRes = modernizeLegacyGlsl120(vsh, 'vertex');
  assert.match(vRes.source, /^#version 330 core/m);
  assert.match(vRes.source, /\bin vec4 mc_Entity;/);
  assert.match(vRes.source, /\bout vec2 texcoord;/);
  assert.match(vRes.source, /gbufferProjection/);
  assert.doesNotMatch(vRes.source, /@group|@binding|horizon_/);

  const fsh = [
    '#version 120',
    '/* DRAWBUFFERS:01 */',
    'const int shadowMapResolution = 2048;',
    'uniform sampler2D texture;',
    'varying vec2 texcoord;',
    'void main() {',
    '  gl_FragData[0] = texture2D(texture, texcoord);',
    '  gl_FragData[1] = vec4(gl_Fog.density);',
    '}',
  ].join('\n');
  const fRes = modernizeLegacyGlsl120(fsh, 'fragment');
  assert.equal(fRes.directives.drawBuffers, '01');
  assert.equal(fRes.directives.shadowMapResolution, 2048);
  assert.match(fRes.source, /layout\(location = 0\) out vec4 outColor0;/);
  assert.match(fRes.source, /texture\(/);
  assert.equal(fRes.advisories.length >= 1, true);

  const bp = upgradeLegacyBlockProperties('block.10008 = 1 35:14\n');
  assert.match(bp.text, /minecraft:stone/);
  assert.match(bp.text, /minecraft:red_wool/);

  const dir = makeTempDir();
  try {
    const spDir = path.join(dir, 'shader-01');
    fs.mkdirSync(path.join(spDir, 'shaders'), { recursive: true });
    fs.writeFileSync(path.join(spDir, 'horizon-shaders.toml'), 'id = "legacy_sp"\napi = "0.1"\n');
    fs.writeFileSync(path.join(spDir, 'shaders/gbuffers_terrain.vsh'), vsh);
    fs.writeFileSync(path.join(spDir, 'shaders/gbuffers_terrain.fsh'), fsh);
    fs.writeFileSync(path.join(spDir, 'shaders/block.properties'), 'block.10008 = 1 35:14\n');

    const det = detectLegacyShaderPack(spDir);
    assert.equal(det.isLegacyShaderPack, true);
    assert.equal(det.hasGlsl120, true);
    assert.equal(det.hasApi01, true);

    assert.equal(upgradeLegacyShaderPack(spDir, path.join(dir, 'blocked')).status, 'blocked');

    const outDir = path.join(dir, 'out-sp');
    const res = upgradeLegacyShaderPack(spDir, outDir, { license: 'MIT' });
    assert.equal(res.status, 'upgraded');
    assert.deepEqual(res.upgradedManifests, ['horizon-shaders.toml']);
    assert.match(fs.readFileSync(path.join(outDir, 'horizon-shaders.toml'), 'utf8'), /api = "0\.2"/);
    assert.equal(fs.existsSync(path.join(outDir, 'SHADER_UPGRADE.md')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('upgrade-legacy-pack CLI --json deep-equals MCP upgrade_legacy_pack output (#261)', () => {
  const dir = makeTempDir();
  try {
    const zsPath = path.join(dir, 'sample.zs');
    fs.writeFileSync(zsPath, 'recipes.addShapeless("p", <minecraft:oak_planks>, [<minecraft:oak_log>]);\n');
    assert.equal(detectLegacyPackKind(zsPath), 'crafttweaker');

    const outCli = path.join(dir, 'out-cli');
    const outMcp = path.join(dir, 'out-mcp');

    const cliRes = spawnSync(process.execPath, [
      path.resolve('src/cli.mjs'),
      'upgrade-legacy-pack',
      zsPath,
      '--out',
      outCli,
      '--license',
      'MIT',
      '--json',
    ], { encoding: 'utf8' });
    assert.equal(cliRes.status, 0, cliRes.stderr);
    const cliJson = JSON.parse(cliRes.stdout);

    const mcpInput = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'upgrade_legacy_pack', arguments: { input: zsPath, outDir: outMcp, license: 'MIT' } } }),
    ].join('\n') + '\n';
    const mcpRes = spawnSync(process.execPath, [path.resolve('src/mcp.mjs')], { input: mcpInput, encoding: 'utf8' });
    assert.equal(mcpRes.status, 0, mcpRes.stderr);
    const lines = mcpRes.stdout.trim().split('\n').map((l) => JSON.parse(l));
    const mcpJson = JSON.parse(lines[1].result.content[0].text);

    assert.deepEqual(cliJson, mcpJson);
    assert.equal(cliJson.packKind, 'crafttweaker');
    assert.equal(cliJson.status, 'extracted');

    const plan = createLegacyPackParityPlan(cliJson);
    assert.equal(plan.rows.length, 3);
    assert.equal(plan.rows.every((r) => r.status === 'PENDING'), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildLegacyPackHandoff and evaluateLegacyPackHandoffProgress track only unresolved gaps (#265)', () => {
  const dir = makeTempDir();
  try {
    const handoff = buildLegacyPackHandoff({
      packKind: 'datapack',
      targetResolution: { target: '26.3' },
      imperative: [{ line: 4, text: 'events.onTick(() => {});' }],
      warnings: [
        'Pre-1.18 noise_settings lacks noise_router density functions: data/x/worldgen/noise_settings/a.json',
        'Unsupported pre-1.13 /stats command requires manual scoreboard rewrite.',
      ],
      advisories: ['1.15 chest UV layout change advisory for chest.png'],
    });
    assert.equal(handoff.remainingItemsCount, 4);
    assert.equal(handoff.executedScripts, false);
    const buckets = new Set(handoff.items.map((i) => i.bucket));
    assert.equal(buckets.has('imperative-scripts'), true);
    assert.equal(buckets.has('pre-1.18-worldgen'), true);
    assert.equal(buckets.has('legacy-commands'), true);
    assert.equal(buckets.has('uv-gui-review'), true);

    const handoffPath = path.join(dir, 'LEGACY_PACK_HANDOFF.json');
    fs.writeFileSync(handoffPath, JSON.stringify(handoff, null, 2));

    const before = evaluateLegacyPackHandoffProgress(handoffPath, dir);
    assert.equal(before.remainingItemsCount, 4);
    assert.equal(before.parityAchieved, false);

    fs.writeFileSync(path.join(dir, 'HANDOFF_RESOLVED.json'), JSON.stringify({
      resolvedIds: handoff.items.map((i) => i.id),
    }));
    const after = evaluateLegacyPackHandoffProgress(handoffPath, dir);
    assert.equal(after.remainingItemsCount, 0);
    assert.equal(after.parityAchieved, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildLegacyShaderHandoff and evaluateLegacyShaderHandoffProgress track deferred passes and diagnostics (#266)', () => {
  const dir = makeTempDir();
  try {
    const handoff = buildLegacyShaderHandoff(
      {
        targetResolution: { target: '26.3' },
        directives: { 'shaders/composite.fsh': { drawBuffers: '012' } },
        advisories: [
          'Uses legacy gl_Fog state; replace with explicit fog uniforms.',
          'Upgraded retired Horizon Shader API 0.1 to 0.2: review sRGB-to-linear light conversions.',
        ],
      },
      {
        diagnostics: [{ file: 'shaders/composite.fsh', line: 12, col: 4, message: 'unknown identifier foo' }],
      },
    );
    assert.equal(handoff.remainingItemsCount, 4);
    assert.equal(handoff.targetApi, '0.2');
    const buckets = new Set(handoff.items.map((i) => i.bucket));
    assert.equal(buckets.has('deferred-pipeline'), true);
    assert.equal(buckets.has('fixed-function-state'), true);
    assert.equal(buckets.has('color-space'), true);
    assert.equal(buckets.has('compiler-diagnostic'), true);

    const handoffPath = path.join(dir, 'LEGACY_SHADER_HANDOFF.json');
    fs.writeFileSync(handoffPath, JSON.stringify(handoff, null, 2));

    const before = evaluateLegacyShaderHandoffProgress(handoffPath, dir);
    assert.equal(before.remainingItemsCount, 4);
    assert.equal(before.parityAchieved, false);

    fs.writeFileSync(path.join(dir, 'SHADER_HANDOFF_RESOLVED.json'), JSON.stringify({
      resolvedIds: handoff.items.map((i) => i.id),
    }));
    const after = evaluateLegacyShaderHandoffProgress(handoffPath, dir);
    assert.equal(after.remainingItemsCount, 0);
    assert.equal(after.parityAchieved, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
