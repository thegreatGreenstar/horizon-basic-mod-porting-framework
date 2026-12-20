// Token-budgeted LEGACY_LOADER_HANDOFF.json generator and progress evaluator
// for residual legacy-loader gaps (coremods/ASM, base-edit jars, NMS/Vault,
// and closed-source clean-room legacy ports).
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { classifyLicense } from './inspect.mjs';
import { comparePaths, exists, readJson } from './shared.mjs';

export const LEGACY_LOADER_HANDOFF_SCHEMA_VERSION = 1;
export const LEGACY_LOADER_HANDOFF_KIND = 'horizon-port-legacy-loader-handoff';
export const DEFAULT_LEGACY_HANDOFF_BYTE_BUDGET = 16384;

function buildItems(inspection, lowerResult, { allowSourceSlices = false, vanillaJarSupplied = false } = {}) {
  const meta = inspection?.metadata ?? {};
  const items = [];
  const paperHooks = (lowerResult?.paperHookMatches ?? []).map((h) => h.name).sort(comparePaths);

  for (const coreMod of [...(meta.coreMods ?? [])].sort(comparePaths)) {
    items.push({
      id: `coremod:${coreMod}`,
      bucket: 'coremod-asm',
      summary: `Redesign Forge coremod (${coreMod}) onto Horizon Hooks/Parts or a pinned [[native.mixin]] only as last resort.`,
      horizonCandidates: ['Hooks', 'Parts', '[[native.mixin]]'],
      parityRow: `coremod:${coreMod}`,
      directive: 'Avoid JVM bytecode emulation; observe transformed target behavior and reimplement directly.',
      ...(allowSourceSlices ? { sourceRef: coreMod } : {}),
    });
  }

  for (const tx of [...(meta.classTransformers ?? [])].sort(comparePaths)) {
    items.push({
      id: `transformer:${tx}`,
      bucket: 'coremod-asm',
      summary: `Redesign LiteLoader/legacy class transformer (${tx}) onto Horizon Hooks/Parts.`,
      horizonCandidates: ['Hooks', 'Parts', '[[native.mixin]]'],
      parityRow: `transformer:${tx}`,
      directive: 'Replace bytecode class transformation with native Horizon event hooks.',
      ...(allowSourceSlices ? { sourceRef: tx } : {}),
    });
  }

  if (meta.loader === 'base-edit-jar') {
    items.push({
      id: 'base-edit-jar:root',
      bucket: 'base-edit-jar',
      summary: 'Direct minecraft.jar base-class overwrite archive (no manifest).',
      horizonCandidates: ['Hooks', 'Parts'],
      parityRow: 'base-edit-jar:behavior',
      directive: vanillaJarSupplied
        ? 'Diff against the user-supplied local vanilla JAR outside git and reimplement recovered behavior cleanly.'
        : 'No matching vanilla JAR supplied; use clean-room black-box observation and public docs to reconstruct behavior.',
    });
  }

  for (const note of [...(lowerResult?.portingNotes ?? [])].sort(comparePaths)) {
    if (/Vault\/LuckPerms|BungeeCord\/Velocity|CraftBukkit\/NMS/i.test(note)) {
      items.push({
        id: `server-ecosystem:${items.length + 1}`,
        bucket: 'server-ecosystem',
        summary: note,
        horizonCandidates: paperHooks.length ? paperHooks : ['side=server Hooks', '#[command]', 'register_configs'],
        parityRow: `server-ecosystem:${items.length + 1}`,
        directive: 'Redesign directly against Horizon server APIs without emulating Bukkit/CraftBukkit/proxy internals.',
      });
    }
  }

  return items.sort((a, b) => comparePaths(a.bucket, b.bucket) || comparePaths(a.id, b.id));
}

export function buildLegacyLoaderHandoff(inspection, lowerResult = {}, options = {}) {
  const meta = inspection?.metadata ?? {};
  const licenseInfo = classifyLicense(meta.license);
  const personalAccepted = options.usage === 'personal' && Boolean(options.acceptResponsibility);
  const cleanRoomOnly = Boolean(licenseInfo.cleanRoom && !personalAccepted);
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : DEFAULT_LEGACY_HANDOFF_BYTE_BUDGET;

  const allItems = buildItems(inspection, lowerResult, {
    allowSourceSlices: !cleanRoomOnly,
    vanillaJarSupplied: Boolean(options.vanillaJarSupplied),
  });

  if (cleanRoomOnly) {
    allItems.push({
      id: 'clean-room:licence-gate',
      bucket: 'clean-room-black-box',
      summary: `Licence tier "${licenseInfo.tier}" restricts public ports to clean-room metadata, docs and black-box observation.`,
      horizonCandidates: ['Hooks', 'Parts', 'data/<id>/horizon/'],
      parityRow: 'clean-room:observed-behavior',
      directive: 'Record observed inputs, outputs and mechanics sheets only; do not include or copy third-party source code.',
    });
  }

  const kept = [];
  let droppedItemsCount = 0;
  let truncated = false;

  const base = {
    schemaVersion: LEGACY_LOADER_HANDOFF_SCHEMA_VERSION,
    kind: LEGACY_LOADER_HANDOFF_KIND,
    modId: lowerResult?.modId ?? meta.id ?? null,
    loader: meta.loader ?? null,
    targetVersion: lowerResult?.targetVersion ?? null,
    eolPolicy: lowerResult?.eolPolicy ?? 'replace-eol',
    licenseTier: licenseInfo.tier,
    cleanRoomOnly,
    sourceSlicesIncluded: !cleanRoomOnly,
    byteBudget: maxBytes,
    truncated: false,
    droppedItemsCount: 0,
    totalItemsCount: allItems.length,
    items: [],
  };

  for (const item of allItems) {
    const candidate = { ...base, items: [...kept, item], truncated: droppedItemsCount > 0, droppedItemsCount };
    const size = Buffer.byteLength(`${JSON.stringify(candidate, null, 2)}\n`, 'utf8');
    if (size <= maxBytes) {
      kept.push(item);
    } else {
      truncated = true;
      droppedItemsCount += 1;
    }
  }

  return {
    ...base,
    truncated,
    droppedItemsCount,
    items: kept,
  };
}

export function evaluateLegacyLoaderHandoffProgress(handoffPath, workspaceDir) {
  const handoff = readJson(handoffPath);
  if (!handoff || typeof handoff !== 'object' || !Array.isArray(handoff.items)) {
    throw new Error(`Invalid legacy loader handoff JSON: ${path.basename(String(handoffPath))}`);
  }
  const absWs = path.resolve(String(workspaceDir));
  const layoutValid = exists(path.join(absWs, 'horizon-mod.toml'));
  const resolvedIds = new Set();
  const statusFile = path.join(absWs, 'LEGACY_HANDOFF_STATUS.json');
  if (exists(statusFile)) {
    const statusDoc = readJson(statusFile);
    if (Array.isArray(statusDoc?.resolvedIds)) {
      for (const id of statusDoc.resolvedIds) resolvedIds.add(String(id));
    }
  }
  const remainingItems = handoff.items
    .filter((item) => !resolvedIds.has(String(item.id)))
    .map((item) => item.id)
    .sort(comparePaths);
  return {
    schemaVersion: LEGACY_LOADER_HANDOFF_SCHEMA_VERSION,
    kind: 'horizon-port-legacy-loader-handoff-status',
    layoutValid,
    totalItemsCount: handoff.items.length,
    resolvedItemsCount: handoff.items.length - remainingItems.length,
    remainingItemsCount: remainingItems.length,
    remainingItems,
    // Fail-closed: parity requires external runtime verification evidence.
    parityAchieved: false,
  };
}
