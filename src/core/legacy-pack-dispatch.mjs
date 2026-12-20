// Unified deterministic dispatcher for Phase 4 legacy pack, shader, schematic,
// and recipe-script upgraders. Shared single implementation for CLI and MCP.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { convertLegacySchematicToStructureNbt, extractCraftTweakerRecipes, extractKubeJsRecipes } from './legacy-aux-packs.mjs';
import { upgradeLegacyDataPack } from './legacy-datapack.mjs';
import { upgradeLegacyResourcePack } from './legacy-resourcepack.mjs';
import { detectLegacyShaderPack, upgradeLegacyShaderPack } from './legacy-shaderpack.mjs';
import { convertLegacyTexturePack, detectLegacyTexturePack } from './legacy-texturepack.mjs';
import { comparePaths, exists, readText } from './shared.mjs';
import { evaluateTranspileGate } from './transpile.mjs';

export const LEGACY_PACK_DISPATCH_SCHEMA_VERSION = 1;
export const LEGACY_PACK_KINDS = Object.freeze([
  'auto',
  'texturepack',
  'resourcepack',
  'datapack',
  'shaderpack',
  'schematic',
  'crafttweaker',
  'kubejs',
]);

export function detectLegacyPackKind(input) {
  const inputAbs = path.resolve(input);
  if (!exists(inputAbs)) {
    throw new Error(`Input path not found: ${input}`);
  }
  const stat = fs.statSync(inputAbs);
  if (stat.isFile()) {
    const ext = path.extname(inputAbs).toLowerCase();
    if (ext === '.schematic') return 'schematic';
    if (ext === '.zs') return 'crafttweaker';
    if (ext === '.js') return 'kubejs';
  }
  if (detectLegacyTexturePack(inputAbs).isLegacyTexturePack) return 'texturepack';
  if (detectLegacyShaderPack(inputAbs).isLegacyShaderPack) return 'shaderpack';
  if (stat.isDirectory()) {
    if (exists(path.join(inputAbs, 'data/functions')) || exists(path.join(inputAbs, 'data/loot_tables')) || exists(path.join(inputAbs, 'data'))) {
      if (!exists(path.join(inputAbs, 'assets'))) return 'datapack';
    }
    if (exists(path.join(inputAbs, 'assets'))) return 'resourcepack';
  }
  return 'resourcepack';
}

export function createLegacyPackParityPlan(upgradeResult) {
  const kind = upgradeResult?.packKind ?? 'unknown';
  const rows = [
    {
      id: `legacy-${kind}-licence-gate`,
      category: 'policy',
      requirement: `Licence gate resolved (${upgradeResult?.gate?.tier ?? 'unknown'}).`,
      status: upgradeResult?.status === 'blocked' ? 'BLOCKED' : 'PENDING',
    },
    {
      id: `legacy-${kind}-eol-scrapped`,
      category: 'upgrade',
      requirement: 'Deprecated EOL formats replaced by target-version equivalents.',
      status: 'PENDING',
    },
    {
      id: `legacy-${kind}-runtime-verify`,
      category: 'verification',
      requirement: 'In-game or runtime verification captured for target Horizon version.',
      status: 'PENDING',
    },
  ];
  rows.sort((a, b) => comparePaths(a.id, b.id));
  return {
    schemaVersion: LEGACY_PACK_DISPATCH_SCHEMA_VERSION,
    packKind: kind,
    targetVersion: upgradeResult?.targetResolution?.target ?? null,
    rows,
  };
}

export function upgradeLegacyPack(input, outDir, options = {}) {
  const requestedKind = String(options.kind ?? 'auto').toLowerCase();
  if (!LEGACY_PACK_KINDS.includes(requestedKind)) {
    throw new Error(`Invalid legacy pack kind ${JSON.stringify(requestedKind)}: expected ${LEGACY_PACK_KINDS.join(', ')}`);
  }
  const kind = requestedKind === 'auto' ? detectLegacyPackKind(input) : requestedKind;

  if (kind === 'texturepack') {
    const res = convertLegacyTexturePack(input, outDir, options);
    return { ...res, packKind: kind };
  }
  if (kind === 'resourcepack') {
    const res = upgradeLegacyResourcePack(input, outDir, options);
    return { ...res, packKind: kind };
  }
  if (kind === 'datapack') {
    const res = upgradeLegacyDataPack(input, outDir, options);
    return { ...res, packKind: kind };
  }
  if (kind === 'shaderpack') {
    const res = upgradeLegacyShaderPack(input, outDir, options);
    return { ...res, packKind: kind };
  }
  if (kind === 'schematic') {
    const outPath = outDir.endsWith('.nbt') ? outDir : path.join(outDir, `${path.basename(input, path.extname(input))}.nbt`);
    const res = convertLegacySchematicToStructureNbt(input, outPath, options);
    return { ...res, status: 'converted', packKind: kind };
  }

  // Script extractors (crafttweaker / kubejs) enforce licence gate statically
  const gate = evaluateTranspileGate(options.license ?? 'unknown', {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  if (!gate.allowed) {
    return {
      schemaVersion: LEGACY_PACK_DISPATCH_SCHEMA_VERSION,
      packKind: kind,
      status: 'blocked',
      gate,
      error: gate.reason || `Licence gate blocked ${kind} extraction.`,
    };
  }
  const text = readText(path.resolve(input));
  const res = kind === 'crafttweaker'
    ? extractCraftTweakerRecipes(text, options)
    : extractKubeJsRecipes(text, options);
  const outAbs = path.resolve(outDir);
  fs.mkdirSync(outAbs, { recursive: true });
  fs.writeFileSync(path.join(outAbs, 'extracted-recipes.json'), `${JSON.stringify(res, null, 2)}\n`);
  return { ...res, status: 'extracted', packKind: kind, gate };
}
