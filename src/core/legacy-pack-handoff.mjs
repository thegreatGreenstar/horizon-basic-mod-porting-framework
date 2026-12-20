// Minimal token-budgeted LEGACY_PACK_HANDOFF.json builder and progress evaluator
// for non-deterministic gaps left after deterministic legacy pack/script/schematic
// upgraders run. Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { comparePaths, exists, readJson } from './shared.mjs';

export const LEGACY_PACK_HANDOFF_SCHEMA_VERSION = 1;
export const LEGACY_PACK_HANDOFF_KIND = 'horizon-port-legacy-pack-handoff';
export const DEFAULT_LEGACY_PACK_HANDOFF_BYTE_BUDGET = 16384;

function classifyGapBucket(message) {
  const m = String(message ?? '').toLowerCase();
  if (m.includes('noise_settings') || m.includes('noise_router') || m.includes('worldgen')) return 'pre-1.18-worldgen';
  if (m.includes('/stats') || m.includes('scoreboard')) return 'legacy-commands';
  if (m.includes('tileentit')) return 'schematic-tile-entities';
  if (m.includes('chest') || m.includes('uv') || m.includes('nine-slice') || m.includes('widgets')) return 'uv-gui-review';
  return 'imperative-scripts';
}

function horizonHintForBucket(bucket) {
  switch (bucket) {
    case 'imperative-scripts': return 'Lift imperative logic into a companion .hmod crate using horizon-mod-api Hooks/Parts.';
    case 'pre-1.18-worldgen': return 'Rewrite noise_settings to 26.3 noise_router density functions per docs/datapack-upgrade.md.';
    case 'legacy-commands': return 'Replace /stats or legacy scoreboard NBT hacks with modern /execute store commands.';
    case 'schematic-tile-entities': return 'Migrate legacy TileEntities NBT fields to 26.3 block entity component schemas.';
    case 'uv-gui-review': return 'Verify texture UV orientation and nine-slice .png.mcmeta metadata in-game.';
    default: return 'Review gap manually and attach parity evidence.';
  }
}

export function buildLegacyPackHandoff(upgradeResult, options = {}) {
  const byteBudget = options.byteBudget ?? DEFAULT_LEGACY_PACK_HANDOFF_BYTE_BUDGET;
  const items = [];
  const kind = upgradeResult?.packKind ?? upgradeResult?.format ?? 'legacy-pack';

  if (Array.isArray(upgradeResult?.imperative)) {
    for (const stmt of upgradeResult.imperative) {
      items.push({
        id: `${kind}:imperative:${stmt.line}`,
        bucket: 'imperative-scripts',
        detail: `Line ${stmt.line}: ${String(stmt.text ?? '').slice(0, 180)}`,
        horizonHint: horizonHintForBucket('imperative-scripts'),
        parityRowId: `legacy-${kind}-runtime-verify`,
      });
    }
  }

  for (const list of [upgradeResult?.warnings, upgradeResult?.advisories]) {
    if (!Array.isArray(list)) continue;
    for (const msg of list) {
      const bucket = classifyGapBucket(msg);
      items.push({
        id: `${kind}:${bucket}:${items.length + 1}`,
        bucket,
        detail: String(msg).slice(0, 220),
        horizonHint: horizonHintForBucket(bucket),
        parityRowId: `legacy-${kind}-runtime-verify`,
      });
    }
  }

  items.sort((a, b) => comparePaths(a.id, b.id));

  // Enforce deterministic byte budget
  const kept = [];
  let omitted = 0;
  let usedBytes = 0;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item), 'utf8');
    if (usedBytes + size > byteBudget) {
      omitted += 1;
      continue;
    }
    kept.push(item);
    usedBytes += size;
  }

  return {
    schemaVersion: LEGACY_PACK_HANDOFF_SCHEMA_VERSION,
    kind: LEGACY_PACK_HANDOFF_KIND,
    packKind: kind,
    targetVersion: upgradeResult?.targetResolution?.target ?? null,
    byteBudget,
    omittedItemsCount: omitted,
    remainingItemsCount: kept.length,
    items: kept,
    executedScripts: false,
  };
}

export function evaluateLegacyPackHandoffProgress(handoffPath, workspaceDir) {
  const handoffAbs = path.resolve(handoffPath);
  const wsAbs = path.resolve(workspaceDir);
  if (!exists(handoffAbs)) {
    throw new Error(`Handoff file not found: ${handoffPath}`);
  }
  const handoff = readJson(handoffAbs);
  const items = Array.isArray(handoff?.items) ? handoff.items : [];
  const wsExists = exists(wsAbs);
  const resolvedIds = new Set();

  if (wsExists && exists(path.join(wsAbs, 'HANDOFF_RESOLVED.json'))) {
    const resolvedDoc = readJson(path.join(wsAbs, 'HANDOFF_RESOLVED.json'));
    for (const id of resolvedDoc?.resolvedIds ?? []) resolvedIds.add(String(id));
  }

  const remaining = items.filter((it) => !resolvedIds.has(String(it.id)));
  return {
    schemaVersion: LEGACY_PACK_HANDOFF_SCHEMA_VERSION,
    kind: LEGACY_PACK_HANDOFF_KIND,
    workspaceExists: wsExists,
    totalItemsCount: items.length,
    resolvedItemsCount: items.length - remaining.length,
    remainingItemsCount: remaining.length,
    parityAchieved: wsExists && remaining.length === 0 && items.length >= 0,
  };
}
