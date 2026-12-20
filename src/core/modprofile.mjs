// /modprofile regression comparison and upgraded .hmod rebuild verification.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import { runHorizonModCommand } from './build.mjs';
import { validateHmodLayout } from './hmod.mjs';
import { parseModProfile } from './hmod-modernize-rules.mjs';
import { runHorizonSurfaceCommand } from './hmod-upgrade-audit.mjs';
import { comparePaths, exists } from './shared.mjs';

export const MODPROFILE_COMPARE_SCHEMA_VERSION = 1;
export const MODPROFILE_COMPARE_KIND = 'horizon-port-modprofile-compare';
export const MODPROFILE_MAX_BYTES = 8 * 1024 * 1024;
export const VERIFY_UPGRADED_HMOD_KIND = 'horizon-port-hmod-verify';

function loadProfileInput(input, label) {
  if (typeof input === 'string') {
    if (exists(input)) {
      const stat = fs.statSync(input);
      if (stat.size > MODPROFILE_MAX_BYTES) {
        throw new Error(`${label} exceeds ${MODPROFILE_MAX_BYTES} byte limit (${stat.size} bytes)`);
      }
      const raw = fs.readFileSync(input, 'utf8');
      return parseModProfile(raw);
    }
    if (Buffer.byteLength(input, 'utf8') > MODPROFILE_MAX_BYTES) {
      throw new Error(`${label} exceeds ${MODPROFILE_MAX_BYTES} byte limit`);
    }
    return parseModProfile(input);
  }
  const serialized = JSON.stringify(input);
  if (typeof serialized !== 'string') {
    throw new Error(`${label} must be a JSON object, JSON string, or file path`);
  }
  if (Buffer.byteLength(serialized, 'utf8') > MODPROFILE_MAX_BYTES) {
    throw new Error(`${label} exceeds ${MODPROFILE_MAX_BYTES} byte limit`);
  }
  return parseModProfile(input);
}

function log2Bucket(ns) {
  if (!Number.isFinite(ns) || ns <= 0) return 0;
  return Math.floor(Math.log2(ns));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function compareModProfiles(beforeInput, afterInput, options = {}) {
  const before = loadProfileInput(beforeInput, 'beforeProfile');
  const after = loadProfileInput(afterInput, 'afterProfile');
  const thresholdPct = typeof options.regressionThresholdPct === 'number' && Number.isFinite(options.regressionThresholdPct)
    ? options.regressionThresholdPct
    : null;

  const beforeMap = new Map(before.hooks.map((h) => [h.key, h]));
  const afterMap = new Map(after.hooks.map((h) => [h.key, h]));
  const keys = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort(comparePaths);

  const deltas = [];
  let totalBeforeNs = 0;
  let totalAfterNs = 0;

  for (const key of keys) {
    const b = beforeMap.get(key) ?? null;
    const a = afterMap.get(key) ?? null;
    const beforeCalls = b?.calls ?? 0;
    const afterCalls = a?.calls ?? 0;
    const beforeNs = b?.totalNs ?? 0;
    const afterNs = a?.totalNs ?? 0;
    totalBeforeNs += beforeNs;
    totalAfterNs += afterNs;

    const beforeMeanNs = beforeCalls > 0 ? round2(beforeNs / beforeCalls) : 0;
    const afterMeanNs = afterCalls > 0 ? round2(afterNs / afterCalls) : 0;
    const totalNsDelta = afterNs - beforeNs;
    const pctChange = beforeNs > 0 ? round2(((afterNs - beforeNs) / beforeNs) * 100) : null;
    const log2Shift = log2Bucket(afterMeanNs) - log2Bucket(beforeMeanNs);

    let status = 'unchanged';
    if (b && !a) status = 'removed';
    else if (!b && a) status = 'added';
    else if (totalNsDelta < 0) status = 'improved';
    else if (totalNsDelta > 0) status = 'regressed';

    deltas.push({
      key,
      mod: a?.mod ?? b?.mod ?? null,
      hook: a?.hook ?? b?.hook ?? key,
      status,
      beforeCalls,
      afterCalls,
      callDelta: afterCalls - beforeCalls,
      beforeTotalNs: beforeNs,
      afterTotalNs: afterNs,
      totalNsDelta,
      beforeMeanNs,
      afterMeanNs,
      pctChange,
      log2Shift,
    });
  }

  const regressedOverThreshold = thresholdPct === null
    ? []
    : deltas
      .filter((d) => d.status === 'regressed' && d.pctChange !== null && d.pctChange > thresholdPct)
      .map((d) => d.key);

  const overallPctChange = totalBeforeNs > 0 ? round2(((totalAfterNs - totalBeforeNs) / totalBeforeNs) * 100) : null;

  return {
    schemaVersion: MODPROFILE_COMPARE_SCHEMA_VERSION,
    kind: MODPROFILE_COMPARE_KIND,
    summary: {
      hooksCompared: deltas.length,
      improved: deltas.filter((d) => d.status === 'improved').length,
      regressed: deltas.filter((d) => d.status === 'regressed').length,
      unchanged: deltas.filter((d) => d.status === 'unchanged').length,
      added: deltas.filter((d) => d.status === 'added').length,
      removed: deltas.filter((d) => d.status === 'removed').length,
      totalBeforeNs,
      totalAfterNs,
      totalNsDelta: totalAfterNs - totalBeforeNs,
      overallPctChange,
      regressionThresholdPct: thresholdPct,
      withinThreshold: regressedOverThreshold.length === 0,
      regressedOverThreshold,
    },
    deltas,
  };
}

export function modProfileCompareToText(result) {
  const s = result.summary;
  const lines = [
    `modprofile compare: ${s.totalBeforeNs}ns -> ${s.totalAfterNs}ns (${s.totalNsDelta >= 0 ? '+' : ''}${s.totalNsDelta}ns${s.overallPctChange !== null ? `, ${s.overallPctChange >= 0 ? '+' : ''}${s.overallPctChange}%` : ''})`,
    `hooks: ${s.hooksCompared} (improved: ${s.improved}, regressed: ${s.regressed}, added: ${s.added}, removed: ${s.removed})`,
    `threshold: ${s.regressionThresholdPct === null ? 'none' : `${s.regressionThresholdPct}% (${s.withinThreshold ? 'PASS' : 'FAIL'})`}`,
  ];
  for (const d of result.deltas) {
    lines.push(`  [${d.status}] ${d.key}: ${d.beforeTotalNs}ns -> ${d.afterTotalNs}ns (calls ${d.beforeCalls} -> ${d.afterCalls}, log2 shift ${d.log2Shift >= 0 ? '+' : ''}${d.log2Shift})`);
  }
  return `${lines.join('\n')}\n`;
}

export function verifyUpgradedHmod(outDir, options = {}) {
  const layout = validateHmodLayout(outDir);
  const checks = {
    layout: { status: layout.valid ? 'passed' : 'failed', errors: layout.errors.length },
  };

  if (options.runBuild) {
    checks.build = runHorizonModCommand(
      'build',
      { projectDir: outDir, wasm: Boolean(options.wasm) },
      options.buildOptions ?? {},
    );
  } else {
    checks.build = { status: 'not-run', reason: 'runBuild not requested' };
  }

  if (options.runCheck) {
    checks.check = runHorizonModCommand(
      'check',
      { projectDir: outDir, target: options.checkTarget ?? outDir },
      options.buildOptions ?? {},
    );
  } else {
    checks.check = { status: 'not-run', reason: 'runCheck not requested' };
  }

  if (options.runFits) {
    checks.fits = runHorizonSurfaceCommand(
      'fits',
      { target: options.fitsTarget ?? outDir, uses: options.usesPath ?? null },
      options.commandOptions ?? {},
    );
  } else {
    checks.fits = { status: 'not-run', reason: 'runFits not requested' };
  }

  const profileComparison = options.beforeProfile && options.afterProfile
    ? compareModProfiles(options.beforeProfile, options.afterProfile, {
      regressionThresholdPct: options.regressionThresholdPct,
    })
    : null;

  const statuses = [checks.layout.status, checks.build.status, checks.check.status, checks.fits.status];
  let overallStatus = 'passed';
  if (statuses.includes('failed') || (profileComparison && !profileComparison.summary.withinThreshold)) {
    overallStatus = 'failed';
  } else if (statuses.includes('blocked')) {
    overallStatus = 'blocked';
  }

  return {
    schemaVersion: MODPROFILE_COMPARE_SCHEMA_VERSION,
    kind: VERIFY_UPGRADED_HMOD_KIND,
    overallStatus,
    layout,
    checks,
    profileComparison,
  };
}
