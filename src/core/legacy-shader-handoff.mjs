// Minimal token-budgeted LEGACY_SHADER_HANDOFF.json builder and progress evaluator
// for non-deterministic shader rearchitecture gaps (deferred multi-pass pipelines,
// gl_Fog/alphaTestRef state, API 0.1 sRGB->linear conversions, and compiler errors).
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import path from 'node:path';
import { comparePaths, exists, readJson } from './shared.mjs';

export const LEGACY_SHADER_HANDOFF_SCHEMA_VERSION = 1;
export const LEGACY_SHADER_HANDOFF_KIND = 'horizon-port-legacy-shader-handoff';
export const DEFAULT_LEGACY_SHADER_HANDOFF_BYTE_BUDGET = 16384;

function stageHintForMessage(msg) {
  const m = String(msg ?? '').toLowerCase();
  if (m.includes('srgb') || m.includes('linear') || m.includes('0.1')) {
    return 'Convert sRGB lighting math to linear space for Horizon Shader API 0.2 [tonemap]/[frame].';
  }
  if (m.includes('fog')) {
    return 'Replace implicit gl_Fog state with explicit fog uniforms in Horizon Shader API 0.2 [material]/[sky].';
  }
  if (m.includes('alphatest')) {
    return 'Map legacy alphaTestRef to explicit discard thresholds in Horizon Shader API 0.2 [material].';
  }
  if (m.includes('drawbuffers') || m.includes('colortex') || m.includes('composite')) {
    return 'Rearchitect deferred passes onto Horizon Shader API 0.2 stages ([shadow], [material], [[post]], [tonemap]).';
  }
  return 'Resolve WGSL/naga or horizon-shader check diagnostic without using @group/@binding/horizon_ prefixes.';
}

export function buildLegacyShaderHandoff(shaderUpgradeResult, checkResult = null, options = {}) {
  const byteBudget = options.byteBudget ?? DEFAULT_LEGACY_SHADER_HANDOFF_BYTE_BUDGET;
  const items = [];

  // Deferred pipeline directives requiring stage rearchitecture
  const directives = shaderUpgradeResult?.directives ?? {};
  for (const [file, info] of Object.entries(directives).sort(([a], [b]) => comparePaths(a, b))) {
    if (info?.drawBuffers) {
      items.push({
        id: `deferred:${file}`,
        bucket: 'deferred-pipeline',
        detail: `${file}: DRAWBUFFERS:${info.drawBuffers}`,
        horizonHint: stageHintForMessage('drawbuffers'),
        parityRowId: 'legacy-shaderpack-runtime-verify',
      });
    }
  }

  // Advisories (gl_Fog, alphaTestRef, sRGB->linear)
  for (const adv of shaderUpgradeResult?.advisories ?? []) {
    items.push({
      id: `advisory:${items.length + 1}`,
      bucket: /srgb|linear|0\.1/i.test(adv) ? 'color-space' : 'fixed-function-state',
      detail: String(adv).slice(0, 220),
      horizonHint: stageHintForMessage(adv),
      parityRowId: 'legacy-shaderpack-runtime-verify',
    });
  }

  // Exact compiler diagnostics from horizon-shader check --json / naga
  const diagnostics = checkResult?.diagnostics ?? checkResult?.errors ?? [];
  for (const diag of diagnostics) {
    const loc = diag?.file ? `${diag.file}:${diag.line ?? 1}:${diag.col ?? 1}` : 'shader';
    const msg = typeof diag === 'string' ? diag : (diag?.message ?? 'compiler error');
    items.push({
      id: `diag:${loc}:${items.length + 1}`,
      bucket: 'compiler-diagnostic',
      detail: `${loc}: ${String(msg).slice(0, 200)}`,
      horizonHint: stageHintForMessage(msg),
      parityRowId: 'legacy-shaderpack-runtime-verify',
    });
  }

  items.sort((a, b) => comparePaths(a.id, b.id));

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
    schemaVersion: LEGACY_SHADER_HANDOFF_SCHEMA_VERSION,
    kind: LEGACY_SHADER_HANDOFF_KIND,
    targetVersion: shaderUpgradeResult?.targetResolution?.target ?? null,
    targetApi: '0.2',
    byteBudget,
    omittedItemsCount: omitted,
    remainingItemsCount: kept.length,
    items: kept,
  };
}

export function evaluateLegacyShaderHandoffProgress(handoffPath, workspaceDir) {
  const handoffAbs = path.resolve(handoffPath);
  const wsAbs = path.resolve(workspaceDir);
  if (!exists(handoffAbs)) {
    throw new Error(`Shader handoff file not found: ${handoffPath}`);
  }
  const handoff = readJson(handoffAbs);
  const items = Array.isArray(handoff?.items) ? handoff.items : [];
  const wsExists = exists(wsAbs);
  const resolvedIds = new Set();

  if (wsExists && exists(path.join(wsAbs, 'SHADER_HANDOFF_RESOLVED.json'))) {
    const doc = readJson(path.join(wsAbs, 'SHADER_HANDOFF_RESOLVED.json'));
    for (const id of doc?.resolvedIds ?? []) resolvedIds.add(String(id));
  }

  const remaining = items.filter((it) => !resolvedIds.has(String(it.id)));
  return {
    schemaVersion: LEGACY_SHADER_HANDOFF_SCHEMA_VERSION,
    kind: LEGACY_SHADER_HANDOFF_KIND,
    workspaceExists: wsExists,
    totalItemsCount: items.length,
    resolvedItemsCount: items.length - remaining.length,
    remainingItemsCount: remaining.length,
    parityAchieved: wsExists && remaining.length === 0,
  };
}
