// Deterministic auxiliary content converters: legacy MCEdit .schematic NBT -> modern
// structure .nbt, plus static declarative CraftTweaker (.zs) and KubeJS recipe/tag
// extraction. Never executes script inputs. Pure JS, zero third-party deps.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { upgradeBlockId, upgradeOreDictToTag } from './mc-upgrade-ids.mjs';
import { NBT_TAG, nbt, parseNbt, serializeNbt } from './nbt.mjs';

export const LEGACY_AUX_SCHEMA_VERSION = 1;
export const LEGACY_AUX_KIND = 'horizon-port-legacy-aux';
const TARGET_DATA_VERSION_26_3 = 5023;

function sanitizeRecipeName(raw) {
  return String(raw ?? 'recipe')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'recipe';
}

export function convertLegacySchematicToStructureNbt(input, outPath, options = {}) {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(path.resolve(input));
  const { root } = parseNbt(buf, options);
  const fields = root.value;

  const width = fields.Width?.value;
  const height = fields.Height?.value;
  const length = fields.Length?.value;
  const blocksArr = fields.Blocks?.value;
  const dataArr = fields.Data?.value;
  const addBlocksArr = fields.AddBlocks?.value ?? null;

  if (!Number.isInteger(width) || !Number.isInteger(height) || !Number.isInteger(length) || !blocksArr || !dataArr) {
    throw new Error('Invalid .schematic NBT: missing Width, Height, Length, Blocks, or Data.');
  }

  const total = width * height * length;
  if (blocksArr.length < total || dataArr.length < total) {
    throw new Error(`Invalid .schematic NBT: array length smaller than ${total}.`);
  }

  const paletteIndex = new Map();
  const paletteList = [];
  const blockNodes = [];
  const warnings = [];
  const unmappedIds = new Set();

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * length + z) * width + x;
        let blockId = blocksArr[idx] & 0xff;
        if (addBlocksArr) {
          const byteIdx = idx >> 1;
          if (byteIdx < addBlocksArr.length) {
            const nibble = (idx & 1) === 0
              ? ((addBlocksArr[byteIdx] & 0xf0) >> 4)
              : (addBlocksArr[byteIdx] & 0x0f);
            blockId |= nibble << 8;
          }
        }
        const meta = dataArr[idx] & 0x0f;
        let modernName;
        if (blockId === 0) {
          modernName = 'minecraft:air';
        } else {
          const upgraded = upgradeBlockId(blockId, meta);
          if (upgraded?.id && !upgraded.id.startsWith('unknown')) {
            modernName = upgraded.id;
          } else {
            modernName = `minecraft:unknown_${blockId}_${meta}`;
            unmappedIds.add(`${blockId}:${meta}`);
          }
        }
        let pIdx = paletteIndex.get(modernName);
        if (pIdx === undefined) {
          pIdx = paletteList.length;
          paletteIndex.set(modernName, pIdx);
          paletteList.push(nbt.compound({ Name: nbt.string(modernName) }));
        }
        blockNodes.push(nbt.compound({
          pos: nbt.list(NBT_TAG.INT, [nbt.int(x), nbt.int(y), nbt.int(z)]),
          state: nbt.int(pIdx),
        }));
      }
    }
  }

  if (unmappedIds.size > 0) {
    warnings.push(`Unmapped legacy block IDs: ${[...unmappedIds].sort().join(', ')}`);
  }
  const tileEntities = fields.TileEntities?.value ?? [];
  if (tileEntities.length > 0) {
    warnings.push(`Legacy TileEntities (${tileEntities.length}) require manual block-entity NBT migration.`);
  }

  const dataVersion = options.dataVersion ?? TARGET_DATA_VERSION_26_3;
  const structure = nbt.compound({
    DataVersion: nbt.int(dataVersion),
    size: nbt.list(NBT_TAG.INT, [nbt.int(width), nbt.int(height), nbt.int(length)]),
    palette: nbt.list(NBT_TAG.COMPOUND, paletteList),
    blocks: nbt.list(NBT_TAG.COMPOUND, blockNodes),
    entities: nbt.list(NBT_TAG.COMPOUND, []),
  });

  const outBuf = serializeNbt('', structure, { gzip: options.gzip !== false });
  if (outPath) {
    const outAbs = path.resolve(outPath);
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, outBuf);
  }

  return {
    schemaVersion: LEGACY_AUX_SCHEMA_VERSION,
    kind: LEGACY_AUX_KIND,
    size: [width, height, length],
    paletteCount: paletteList.length,
    blockCount: blockNodes.length,
    dataVersion,
    unmappedIds: [...unmappedIds].sort(),
    tileEntityCount: tileEntities.length,
    warnings,
    bytes: outBuf.length,
    buffer: outPath ? undefined : outBuf,
  };
}

function parseBracketToken(token) {
  const t = token.trim();
  const oreMatch = t.match(/^<ore:([^>]+)>$/);
  if (oreMatch) {
    const mapped = upgradeOreDictToTag(oreMatch[1]);
    return { tag: (mapped.tag || `c:${oreMatch[1]}`).replace(/^#/, '') };
  }
  const itemMatch = t.match(/^<([^:>]+:[^>]+)>$/);
  if (itemMatch) {
    const id = itemMatch[1].replace(/:\*$/, '').replace(/:\d+$/, '');
    return { item: id };
  }
  if (t.startsWith('#')) return { tag: t.slice(1) };
  if (/^[a-z0-9_]+:[a-z0-9_]+$/i.test(t)) return { item: t };
  return null;
}

export function extractCraftTweakerRecipes(zsText, options = {}) {
  const ns = options.namespace ?? 'pack_recipes';
  const recipes = [];
  const removals = [];
  const imperative = [];
  const lines = String(zsText ?? '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('//') || line.startsWith('#') || line.startsWith('import ')) continue;

    // recipes.remove(<ns:item>);
    const rem = line.match(/^recipes\.remove\(\s*(<[^>]+>)\s*\)\s*;?$/);
    if (rem) {
      const parsed = parseBracketToken(rem[1]);
      if (parsed?.item) removals.push(parsed.item);
      continue;
    }

    // recipes.addShapeless("name", <out>, [<in1>, <in2>]);
    const sl = line.match(/^recipes\.addShapeless\(\s*"([^"]+)"\s*,\s*(<[^>]+>)\s*,\s*\[([^\]]+)\]\s*\)\s*;?$/);
    if (sl) {
      const [, rawName, outTok, ingList] = sl;
      const result = parseBracketToken(outTok);
      const ingredients = ingList.split(',').map(parseBracketToken).filter(Boolean);
      if (result?.item && ingredients.length > 0) {
        recipes.push({
          id: `${ns}:${sanitizeRecipeName(rawName)}`,
          json: {
            type: 'minecraft:crafting_shapeless',
            ingredients,
            result: { id: result.item, count: 1 },
          },
        });
        continue;
      }
    }

    // furnace.addRecipe(<out>, <in>);
    const furn = line.match(/^furnace\.addRecipe\(\s*(<[^>]+>)\s*,\s*(<[^>]+>)(?:\s*,\s*[\d.]+)?\s*\)\s*;?$/);
    if (furn) {
      const result = parseBracketToken(furn[1]);
      const ing = parseBracketToken(furn[2]);
      if (result?.item && ing) {
        recipes.push({
          id: `${ns}:smelt_${sanitizeRecipeName(result.item.split(':')[1])}_${i + 1}`,
          json: {
            type: 'minecraft:smelting',
            ingredient: ing,
            result: { id: result.item },
            experience: 0.1,
            cookingtime: 200,
          },
        });
        continue;
      }
    }

    // Any remaining statement is flagged honestly as imperative / non-declarative
    imperative.push({ line: i + 1, text: line.slice(0, 200) });
  }

  return {
    schemaVersion: LEGACY_AUX_SCHEMA_VERSION,
    format: 'crafttweaker',
    recipes,
    removals: removals.sort(),
    imperative,
    executedScripts: false,
  };
}

export function extractKubeJsRecipes(jsText, options = {}) {
  const ns = options.namespace ?? 'pack_recipes';
  const recipes = [];
  const removals = [];
  const tags = [];
  const imperative = [];
  const lines = String(jsText ?? '').split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('//') || line.startsWith('/*') || line.startsWith('*')) continue;

    // event.remove({ output: 'ns:item' })
    const rem = line.match(/^event\.remove\(\s*\{\s*output\s*:\s*['"]([^'"]+)['"]\s*\}\s*\)\s*;?$/);
    if (rem) {
      removals.push(rem[1]);
      continue;
    }

    // event.smelting('out', 'in') / blasting / smoking / stonecutting
    const simple = line.match(/^event\.(smelting|blasting|smoking|stonecutting)\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*;?$/);
    if (simple) {
      const [, kind, outId, inTok] = simple;
      const ingredient = parseBracketToken(inTok) ?? { item: inTok };
      recipes.push({
        id: `${ns}:${kind}_${sanitizeRecipeName(outId.split(':')[1] ?? outId)}_${i + 1}`,
        json: {
          type: `minecraft:${kind}`,
          ingredient,
          result: { id: outId },
        },
      });
      continue;
    }

    // event.shapeless('out', ['in1', 'in2'])
    const sl = line.match(/^event\.shapeless\(\s*['"]([^'"]+)['"]\s*,\s*\[([^\]]+)\]\s*\)\s*;?$/);
    if (sl) {
      const [, outId, rawIngs] = sl;
      const ingredients = rawIngs
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .map((s) => parseBracketToken(s))
        .filter(Boolean);
      if (ingredients.length > 0) {
        recipes.push({
          id: `${ns}:shapeless_${sanitizeRecipeName(outId.split(':')[1] ?? outId)}_${i + 1}`,
          json: {
            type: 'minecraft:crafting_shapeless',
            ingredients,
            result: { id: outId, count: 1 },
          },
        });
        continue;
      }
    }

    // event.add('c:tag', 'ns:item')
    const tag = line.match(/^event\.add\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)\s*;?$/);
    if (tag) {
      tags.push({ tag: tag[1].replace(/^#/, ''), value: tag[2] });
      continue;
    }

    // Wrapper headers are harmless; everything else is imperative
    if (/^(?:ServerEvents\.recipes|onEvent)\s*\(/.test(line) || line === '})' || line === '});' || line === '}') continue;
    imperative.push({ line: i + 1, text: line.slice(0, 200) });
  }

  return {
    schemaVersion: LEGACY_AUX_SCHEMA_VERSION,
    format: 'kubejs',
    recipes,
    removals: removals.sort(),
    tags,
    imperative,
    executedScripts: false,
  };
}
