// Minimal, token-budgeted AI modernization handoff bundle and progress evaluator.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { validateHmodLayout } from './hmod.mjs';
import { verifyUpgradedHmod } from './modprofile.mjs';
import { comparePaths, exists } from './shared.mjs';

export const HMOD_UPGRADE_HANDOFF_SCHEMA_VERSION = 1;
export const HMOD_UPGRADE_HANDOFF_KIND = 'horizon-port-hmod-modernize-handoff';
export const DEFAULT_MODERNIZE_HANDOFF_BYTE_BUDGET = 64 * 1024;

export function buildHmodModernizeHandoff(auditResult = {}, codeUpgradeResult = {}, options = {}) {
  const byteBudget = typeof options.byteBudget === 'number' && options.byteBudget > 0
    ? options.byteBudget
    : DEFAULT_MODERNIZE_HANDOFF_BYTE_BUDGET;

  const isWasmOnly = Boolean(
    auditResult?.warnings?.some((w) => w.code === 'WASM_BINARY_ONLY')
    || codeUpgradeResult?.manifestUpgrade?.validation?.markers?.wasm,
  );
  const hasUnresolvedItems = [];

  for (const item of codeUpgradeResult?.handoffItems ?? []) {
    if (item?.status === 'resolved') continue;
    hasUnresolvedItems.push({
      kind: 'code-handoff',
      id: item.id ?? 'unnamed',
      path: item.path ?? null,
      ruleId: item.ruleId ?? null,
      reason: item.reason ?? 'Requires manual or agent refactor',
      parityRowId: item.parityRowId ?? null,
      snippet: typeof item.snippet === 'string' ? item.snippet : null,
    });
  }

  for (const hit of auditResult?.surfaceHits ?? []) {
    if (hit?.classification === 'breaking-removed' && !hit?.replacement) {
      hasUnresolvedItems.push({
        kind: 'surface-break',
        id: `break:${hit.id}`,
        path: hit.file ?? null,
        ruleId: hit.reason ?? 'breaking-removed',
        reason: `Breaking removal "${hit.id}" has no automatic replacement`,
        parityRowId: null,
        snippet: null,
      });
    }
  }

  if (isWasmOnly) {
    hasUnresolvedItems.push({
      kind: 'wasm-clean-room',
      id: 'wasm-binary-only-clean-room',
      path: 'mod.wasm',
      ruleId: 'wasm-clean-room-rebuild',
      reason: 'Wasm-only package lacks Rust source (src/); follow docs/wasm-to-native-conversion.md clean-room rules or rebuild from upstream source',
      parityRowId: null,
      snippet: null,
    });
  }

  hasUnresolvedItems.sort((a, b) => comparePaths(a.kind, b.kind) || comparePaths(a.id, b.id));

  const hotspots = Array.isArray(options.hotspots)
    ? [...options.hotspots].sort((a, b) => (b.totalNs ?? 0) - (a.totalNs ?? 0) || comparePaths(a.hook ?? '', b.hook ?? ''))
    : [];

  const bundle = {
    schemaVersion: HMOD_UPGRADE_HANDOFF_SCHEMA_VERSION,
    kind: HMOD_UPGRADE_HANDOFF_KIND,
    targetHorizon: codeUpgradeResult?.manifestUpgrade?.target?.target ?? auditResult?.target?.target ?? '26.3',
    conversionStatus: codeUpgradeResult?.conversionStatus ?? 'partial',
    wasmOnlyCleanRoomRequired: isWasmOnly,
    omittedDeterministicFiles: (codeUpgradeResult?.filesRewritten ?? []).length,
    totalUnresolvedItems: hasUnresolvedItems.length,
    truncated: false,
    byteBudget,
    items: hasUnresolvedItems,
    hotspots,
  };

  while (Buffer.byteLength(JSON.stringify(bundle), 'utf8') > byteBudget && bundle.items.length > 0) {
    bundle.items.pop();
    bundle.truncated = true;
  }

  return bundle;
}

export function evaluateHmodModernizeProgress(handoffInput, workspaceDir, options = {}) {
  if (!workspaceDir || !exists(workspaceDir)) {
    throw new Error(`Workspace directory does not exist: ${String(workspaceDir)}`);
  }
  const handoff = typeof handoffInput === 'string'
    ? JSON.parse(fs.readFileSync(handoffInput, 'utf8'))
    : handoffInput;
  if (!handoff || typeof handoff !== 'object' || !Array.isArray(handoff.items)) {
    throw new Error('handoff must be an object with an items array');
  }

  const layout = validateHmodLayout(workspaceDir);
  const verification = (options.runBuild || options.runCheck || options.runFits || (options.beforeProfile && options.afterProfile))
    ? verifyUpgradedHmod(workspaceDir, options)
    : null;

  const remainingItems = [];
  for (const item of handoff.items) {
    if (item.kind === 'wasm-clean-room') {
      const hasSrc = exists(path.join(workspaceDir, 'src'));
      if (!hasSrc) remainingItems.push(item.id);
      continue;
    }
    remainingItems.push(item.id);
  }
  remainingItems.sort(comparePaths);

  const layoutOk = layout.valid;
  const verifyOk = verification ? verification.overallStatus === 'passed' : false;
  const parityAchieved = false; // Never claim parity-achieved without explicit verified evidence rows.

  return {
    schemaVersion: HMOD_UPGRADE_HANDOFF_SCHEMA_VERSION,
    kind: 'horizon-port-hmod-modernize-progress',
    layoutValid: layoutOk,
    verificationStatus: verification ? verification.overallStatus : 'not-run',
    remainingItemsCount: remainingItems.length,
    remainingItems,
    parityAchieved,
    readyForParityEvidence: layoutOk && remainingItems.length === 0 && (!verification || verifyOk),
  };
}
