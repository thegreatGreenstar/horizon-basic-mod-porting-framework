// Token-budgeted historical-upgrade agent handoff bundle (UPGRADE_HANDOFF.json)
// and deterministic progress re-evaluator.
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';

export const MC_UPGRADE_HANDOFF_SCHEMA_VERSION = 1;
export const MC_UPGRADE_HANDOFF_KIND = 'horizon-port-mc-upgrade-handoff';
export const DEFAULT_HANDOFF_BYTE_BUDGET = 16384;

const DELTA_TO_HORIZON_CANDIDATES = Object.freeze({
  'opengl-immediate-mode': ['client_render_hooks', 'entity_renderer_registration'],
  'legacy-int-coords': ['BlockPos', 'LevelHost'],
  'null-itemstack': ['ItemStack::is_empty'],
  'game-registry-call': ['data/<id>/horizon/', 'Hooks::register'],
  'registry-event': ['data/<id>/horizon/', 'Hooks::register'],
  'forge-config': ['register_configs'],
  'fml-lifecycle': ['Hooks::setup', 'Hooks::config', 'Hooks::world'],
});

const DELTA_TO_PARITY_ROW = Object.freeze({
  'opengl-immediate-mode': 'era-delta-worldgen-api-1.17-1.20',
  'legacy-int-coords': 'era-delta-flattening-1.13',
  'null-itemstack': 'era-delta-flattening-1.13',
  'game-registry-call': 'era-delta-flattening-1.13',
  'registry-event': 'era-delta-flattening-1.13',
  'forge-config': 'era-delta-worldgen-api-1.17-1.20',
  'fml-lifecycle': 'era-delta-worldgen-api-1.17-1.20',
});

export function buildHistoricalUpgradeHandoff(upgradeResult, options = {}) {
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : DEFAULT_HANDOFF_BYTE_BUDGET;
  const deltas = [...(upgradeResult?.apiUpgrade?.deltas ?? [])]
    .sort((a, b) => String(a.file).localeCompare(String(b.file)) || (a.line - b.line) || String(a.id).localeCompare(String(b.id)));
  const licenseTier = upgradeResult?.mod?.licenseTier ?? 'unknown';
  const cleanRoomRequired = ['all-rights-reserved', 'no-derivatives', 'non-commercial', 'unknown'].includes(licenseTier);

  const items = [];
  let usedBytes = 0;
  let truncatedCount = 0;

  for (const d of deltas) {
    const item = {
      id: `${d.file}:${d.line}:${d.id}`,
      file: d.file,
      line: d.line,
      deltaId: d.id,
      severity: d.severity,
      message: d.message,
      horizonCandidates: [...(DELTA_TO_HORIZON_CANDIDATES[d.id] ?? ['Hooks'])],
      parityRowId: DELTA_TO_PARITY_ROW[d.id] ?? 'era-delta-flattening-1.13',
    };
    const itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8');
    if (usedBytes + itemBytes > maxBytes) {
      truncatedCount += 1;
      continue;
    }
    usedBytes += itemBytes;
    items.push(item);
  }

  return {
    schemaVersion: MC_UPGRADE_HANDOFF_SCHEMA_VERSION,
    kind: MC_UPGRADE_HANDOFF_KIND,
    modId: upgradeResult?.mod?.id ?? null,
    sourceEra: upgradeResult?.era?.era ?? null,
    targetVersion: upgradeResult?.target?.target ?? null,
    licenseTier,
    cleanRoomRequired,
    completedFileCount: (upgradeResult?.dataUpgrade?.convertedFiles?.length ?? 0)
      + (upgradeResult?.apiUpgrade?.files?.filter((f) => f.deltaCount === 0).length ?? 0),
    items,
    truncatedCount,
    byteBudget: maxBytes,
    bytesUsed: usedBytes,
  };
}

export function evaluateHistoricalHandoffProgress(handoffInput, workspaceDir) {
  const handoff = typeof handoffInput === 'string'
    ? JSON.parse(fs.readFileSync(handoffInput, 'utf8'))
    : handoffInput;
  const root = path.resolve(workspaceDir);
  const resolved = [];
  const open = [];

  for (const item of handoff?.items ?? []) {
    const filePath = path.join(root, item.file);
    if (!fs.existsSync(filePath)) {
      open.push({ ...item, status: 'missing-file' });
      continue;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    const stillHasTodo = content.includes(`TODO(mc-upgrade:`) && content.includes(`[${item.deltaId}]`);
    if (stillHasTodo) {
      open.push({ ...item, status: 'open' });
    } else {
      resolved.push({ ...item, status: 'resolved' });
    }
  }

  return {
    schemaVersion: MC_UPGRADE_HANDOFF_SCHEMA_VERSION,
    kind: MC_UPGRADE_HANDOFF_KIND,
    modId: handoff?.modId ?? null,
    totalItems: (handoff?.items ?? []).length,
    resolvedCount: resolved.length,
    openCount: open.length,
    complete: open.length === 0 && (handoff?.truncatedCount ?? 0) === 0,
    resolved,
    open,
  };
}
