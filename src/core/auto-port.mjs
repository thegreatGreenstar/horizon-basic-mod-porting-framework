// End-to-end deterministic auto-port orchestrator for single mods and modpacks.
// Reuses inspect, licence gate, optional remap/decompile, data migration,
// deep transpilation, layout validation, compile-fix, HANDOFF.json and parity plan/evidence.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { applyRustDiagnosticFixes, buildAgentHandoff } from './compile-fix.mjs';
import { inspectMod } from './inspect.mjs';
import { triageModpack } from './modpack.mjs';
import { compareParity, createParityPlan } from './parity.mjs';
import { comparePaths, exists, toPosix } from './shared.mjs';
import { evaluateTranspileGate, transpileMod } from './transpile.mjs';

export const AUTO_PORT_SCHEMA_VERSION = 1;
export const AUTO_PORT_KIND = 'horizon-port-auto-port';
export const AUTO_PORT_MODPACK_KIND = 'horizon-port-auto-port-modpack';

const LIBRARY_ID_HINTS = [
  'fabric-api',
  'fabric-language-kotlin',
  'cloth-config',
  'architectury',
  'geckolib',
  'curios',
  'jei',
  'rei',
  'emi',
  'sodium',
  'iris',
  'lithium',
  'ferritecore',
  'indium',
  'modmenu',
  'placeholder-api',
  'owo-lib',
  'cardinal-components',
  'patchouli',
];

function sanitizeId(raw) {
  return String(raw ?? 'mod')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'mod';
}

function isLibraryOnlyEntry(entry) {
  if (!entry) return false;
  const idLower = String(entry.id ?? '').toLowerCase();
  if (LIBRARY_ID_HINTS.some((hint) => idLower === hint || idLower.startsWith(`${hint}-`))) {
    return true;
  }
  return false;
}

function buildInitialEvidence(parityPlan, transpileResult) {
  const rows = [];
  const evidenceItems = [];
  for (const row of Array.isArray(parityPlan?.rows) ? parityPlan.rows : []) {
    const id = row.id;
    const category = String(row.category ?? '');
    const isMechanicalLayout = category === 'content' || category === 'data' || category === 'manifest';
    if (isMechanicalLayout && transpileResult?.layout?.valid) {
      const note = `Mechanical check verified: ${category} migrated and .hmod layout validated (runtime parity still unverified)`;
      rows.push({
        id,
        category,
        status: 'PENDING',
        verifiedBy: 'mechanical',
        note,
      });
      evidenceItems.push({ id, status: 'PENDING', note });
    } else {
      const note = 'Runtime/gameplay parity not run by auto-port';
      rows.push({
        id,
        category,
        status: 'PENDING',
        verifiedBy: null,
        note,
      });
      evidenceItems.push({ id, status: 'PENDING', note });
    }
  }
  rows.sort((a, b) => comparePaths(a.id, b.id));
  evidenceItems.sort((a, b) => comparePaths(a.id, b.id));
  const comparison = compareParity(parityPlan, evidenceItems);
  return {
    schemaVersion: AUTO_PORT_SCHEMA_VERSION,
    planDigest: parityPlan?.planDigest ?? null,
    rows,
    comparison,
  };
}

function buildTelemetry(transpileResult, handoff) {
  const handoffText = JSON.stringify(handoff, null, 2);
  const handoffBytes = Buffer.byteLength(handoffText, 'utf8');
  const rawTokens = handoff?.tokenEstimateRaw ?? 0;
  const handoffTokens = handoff?.tokenEstimateHandoff ?? Math.ceil(handoffBytes / 4);
  const rawBytes = Math.max(handoffBytes, rawTokens * 4);
  return {
    rawBytes,
    handoffBytes,
    mechanicalCoveragePct: transpileResult?.metrics?.automationCoveragePct ?? 0,
    estimatedTokensSaved: Math.max(0, rawTokens - handoffTokens),
    tokenSavingsRatio: handoff?.tokenSavingsRatio ?? 0,
  };
}

export function autoPortMod(input, outDir, options = {}) {
  if (!input || typeof input !== 'string') {
    throw new Error('autoPortMod requires an input path string');
  }
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('autoPortMod requires an outDir path string');
  }

  const inspection = inspectMod(input, options.limits);
  const gate = evaluateTranspileGate(inspection.metadata?.license ?? inspection.license ?? null, options);
  const modSummary = {
    id: inspection.metadata?.id ?? null,
    version: inspection.metadata?.version ?? null,
    loader: inspection.metadata?.loader ?? null,
    license: inspection.metadata?.license ?? null,
  };

  if (!gate.allowed) {
    return {
      schemaVersion: AUTO_PORT_SCHEMA_VERSION,
      kind: AUTO_PORT_KIND,
      status: 'blocked',
      mod: modSummary,
      gate,
      transpile: null,
      compileFix: null,
      handoff: null,
      telemetry: null,
      parityPlanDigest: null,
      evidenceVerdict: 'NOT ACHIEVED',
    };
  }

  const outAbs = path.resolve(String(outDir));
  const transpileResult = transpileMod(input, outAbs, {
    ...options,
    force: Boolean(options.force),
  });

  if (transpileResult.status !== 'converted') {
    return {
      schemaVersion: AUTO_PORT_SCHEMA_VERSION,
      kind: AUTO_PORT_KIND,
      status: transpileResult.status,
      mod: transpileResult.mod ?? modSummary,
      gate: transpileResult.gate ?? gate,
      transpile: transpileResult,
      compileFix: null,
      handoff: null,
      telemetry: null,
      parityPlanDigest: null,
      evidenceVerdict: 'NOT ACHIEVED',
    };
  }

  let compileFix;
  if (transpileResult.target === 'content' || options.skipCompileFix) {
    compileFix = {
      schemaVersion: 1,
      kind: 'horizon-port-compile-fix',
      status: 'not-applicable',
      converged: false,
      blockedReason: options.skipCompileFix ? 'skipped by option' : 'content-only mod',
      stopReason: options.skipCompileFix ? 'skipped' : 'content-only',
      iterations: 0,
      appliedFixes: [],
      remainingErrors: [],
    };
  } else {
    compileFix = applyRustDiagnosticFixes(outAbs, {
      cargoPath: options.cargoPath,
      env: options.env,
      maxIterations: options.maxIterations,
      timeout: options.timeout,
      checkSdk: options.checkSdk,
    });
  }

  const handoffPath = path.join(outAbs, 'HANDOFF.json');
  const handoff = buildAgentHandoff(transpileResult, compileFix, {
    projectDir: outAbs,
    env: options.env,
    maxSnippetLines: options.maxSnippetLines,
    outPath: handoffPath,
  });

  const parityPlan = createParityPlan(inspection, {
    portedFrom: {
      id: inspection.metadata?.id ?? null,
      version: inspection.metadata?.version ?? null,
      license: inspection.metadata?.license ?? null,
    },
  });
  fs.writeFileSync(path.join(outAbs, 'parity-plan.json'), `${JSON.stringify(parityPlan, null, 2)}\n`, 'utf8');

  const initialEvidence = buildInitialEvidence(parityPlan, transpileResult);
  fs.writeFileSync(path.join(outAbs, 'evidence-initial.json'), `${JSON.stringify(initialEvidence, null, 2)}\n`, 'utf8');

  const telemetry = buildTelemetry(transpileResult, handoff);

  return {
    schemaVersion: AUTO_PORT_SCHEMA_VERSION,
    kind: AUTO_PORT_KIND,
    status: 'converted',
    mod: transpileResult.mod,
    gate: transpileResult.gate,
    transpile: {
      status: transpileResult.status,
      conversionStatus: transpileResult.conversionStatus,
      target: transpileResult.target,
      outDir: transpileResult.outDir,
      layoutValid: transpileResult.layout?.valid ?? false,
      fileCount: transpileResult.files?.length ?? 0,
      planDigest: transpileResult.planDigest,
    },
    compileFix: {
      status: compileFix.status,
      converged: compileFix.converged,
      blockedReason: compileFix.blockedReason,
      stopReason: compileFix.stopReason,
      iterations: compileFix.iterations,
      appliedFixCount: compileFix.appliedFixes.length,
      remainingErrorCount: compileFix.remainingErrors.length,
    },
    handoff: {
      path: 'HANDOFF.json',
      itemCount: handoff.items.length,
      tokenEstimateRaw: handoff.tokenEstimateRaw,
      tokenEstimateHandoff: handoff.tokenEstimateHandoff,
      tokenSavingsRatio: handoff.tokenSavingsRatio,
    },
    telemetry,
    parityPlanDigest: parityPlan.planDigest,
    evidenceVerdict: initialEvidence.comparison.result,
  };
}

function findPackArchivePath(packRoot, relPath) {
  const clean = toPosix(String(relPath ?? '')).replace(/^\.?\//, '');
  if (!clean || clean.startsWith('/') || clean.split('/').includes('..')) return null;
  const candidates = [
    path.join(packRoot, clean),
    path.join(packRoot, 'overrides', clean),
    path.join(packRoot, 'client-overrides', clean),
    path.join(packRoot, 'server-overrides', clean),
  ];
  for (const candidate of candidates) {
    if (exists(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

export function autoPortModpack(packInput, outDir, options = {}) {
  if (!packInput || typeof packInput !== 'string') {
    throw new Error('autoPortModpack requires a packInput path string');
  }
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('autoPortModpack requires an outDir path string');
  }

  const outAbs = path.resolve(String(outDir));
  fs.mkdirSync(outAbs, { recursive: true });
  const packRoot = path.resolve(String(packInput));
  const triage = triageModpack(packRoot, options.limits);

  const results = [];
  const counts = { total: 0, ported: 0, blocked: 0, skipped: 0, failed: 0 };
  const telemetry = {
    rawBytes: 0,
    handoffBytes: 0,
    estimatedTokensSaved: 0,
    mechanicalCoveragePct: 0,
  };
  let coverageSum = 0;
  let coverageCount = 0;

  const sortedMods = [...(triage.entries ?? [])].sort((a, b) => comparePaths(String(a.id ?? ''), String(b.id ?? '')));
  for (const entry of sortedMods) {
    counts.total += 1;
    if (entry.status !== 'inspected') {
      counts.skipped += 1;
      results.push({ id: entry.id, status: 'skipped', reason: entry.status, classification: entry.classification });
      continue;
    }
    if (entry.classification === "Doesn't-run") {
      counts.skipped += 1;
      results.push({ id: entry.id, status: 'skipped', reason: 'not-portable', classification: entry.classification });
      continue;
    }
    if (isLibraryOnlyEntry(entry)) {
      counts.skipped += 1;
      results.push({ id: entry.id, status: 'skipped', reason: 'library-mod', classification: entry.classification });
      continue;
    }

    const archivePath = findPackArchivePath(packRoot, entry.path);
    if (!archivePath) {
      counts.skipped += 1;
      results.push({ id: entry.id, status: 'skipped', reason: 'archive-missing', classification: entry.classification });
      continue;
    }

    const modOut = path.join(outAbs, sanitizeId(entry.id));
    try {
      const res = autoPortMod(archivePath, modOut, options);
      if (res.status === 'converted') {
        counts.ported += 1;
        telemetry.rawBytes += res.telemetry.rawBytes;
        telemetry.handoffBytes += res.telemetry.handoffBytes;
        telemetry.estimatedTokensSaved += res.telemetry.estimatedTokensSaved;
        coverageSum += res.telemetry.mechanicalCoveragePct;
        coverageCount += 1;
      } else if (res.status === 'blocked') {
        counts.blocked += 1;
      } else {
        counts.failed += 1;
      }
      results.push({
        id: entry.id,
        status: res.status,
        reason: res.gate?.reason ?? null,
        classification: entry.classification,
        target: res.transpile?.target ?? null,
        compileStatus: res.compileFix?.status ?? null,
        evidenceVerdict: res.evidenceVerdict,
      });
    } catch (err) {
      counts.failed += 1;
      results.push({
        id: entry.id,
        status: 'failed',
        reason: err.message,
        classification: entry.classification,
      });
    }
  }

  telemetry.mechanicalCoveragePct = coverageCount > 0 ? Math.round(coverageSum / coverageCount) : 0;

  const summary = {
    schemaVersion: AUTO_PORT_SCHEMA_VERSION,
    kind: AUTO_PORT_MODPACK_KIND,
    counts,
    telemetry,
    results,
  };
  fs.writeFileSync(path.join(outAbs, 'auto-port-modpack.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  return summary;
}

export function autoPortToText(result) {
  if (result.kind === AUTO_PORT_MODPACK_KIND) {
    const { counts, telemetry } = result;
    const lines = [
      `# Horizon auto-port modpack`,
      `Total: ${counts.total} (ported=${counts.ported}, blocked=${counts.blocked}, skipped=${counts.skipped}, failed=${counts.failed})`,
      `Coverage avg: ${telemetry.mechanicalCoveragePct}%`,
      `Telemetry: rawBytes=${telemetry.rawBytes}, handoffBytes=${telemetry.handoffBytes}, estimatedTokensSaved=${telemetry.estimatedTokensSaved}`,
      ...result.results.map((r) => `- ${r.id}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`),
    ];
    return `${lines.join('\n')}\n`;
  }
  const lines = [
    `# Horizon auto-port: ${result.mod?.id ?? '(unknown)'} [${result.status}]`,
    `Licence tier: ${result.gate?.tier ?? 'unknown'}`,
  ];
  if (result.status !== 'converted') {
    if (result.gate?.reason) lines.push(`Reason: ${result.gate.reason}`);
    return `${lines.join('\n')}\n`;
  }
  lines.push(
    `Target: ${result.transpile.target} (${result.transpile.conversionStatus})`,
    `Compile fix: ${result.compileFix.status} (iterations=${result.compileFix.iterations}, applied=${result.compileFix.appliedFixCount}, remaining=${result.compileFix.remainingErrorCount})`,
    `Handoff: ${result.handoff.itemCount} items, raw=${result.telemetry.rawBytes}B, handoff=${result.telemetry.handoffBytes}B, saved=${result.telemetry.estimatedTokensSaved} tokens`,
    `Evidence verdict: ${result.evidenceVerdict}`,
  );
  return `${lines.join('\n')}\n`;
}
