// End-to-end deterministic historical Minecraft upgrade orchestrator.
// Single implementation shared by CLI (`upgrade-mc`) and MCP (`upgrade_mc`).
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';
import { materialize } from './archive.mjs';
import { inspectMod, classifyLicense } from './inspect.mjs';
import { classifyInspection, mapJavaToHorizon } from './mapping.mjs';
import { evaluateTranspileGate } from './transpile.mjs';
import { detectMinecraftEra, resolveTargetVersion, planVersionUpgradeHops } from './mc-version.mjs';
import { upgradeModDataTree } from './mc-upgrade-data.mjs';
import { upgradeLegacyModSources } from './mc-upgrade-api.mjs';
import { buildHistoricalUpgradeHandoff } from './mc-upgrade-handoff.mjs';
import { createParityPlan } from './parity.mjs';

export const MC_UPGRADE_SCHEMA_VERSION = 1;
export const MC_UPGRADE_KIND = 'horizon-port-mc-upgrade';

export function upgradeHistoricalMod(input, outDir, options = {}) {
  const inspection = inspectMod(input);
  const mapping = mapJavaToHorizon(inspection);
  const classification = classifyInspection(inspection, mapping);
  const licenseInfo = classifyLicense(inspection.metadata?.license);
  const gate = evaluateTranspileGate(licenseInfo, {
    usage: options.usage ?? null,
    acceptResponsibility: Boolean(options.acceptResponsibility),
    writtenPermission: options.writtenPermission ?? null,
    optOut: Boolean(options.optOut),
  });

  const eraInfo = detectMinecraftEra(inspection, {
    fromMc: options.fromMc ?? null,
    packFormat: options.packFormat ?? null,
  });
  const targetResolution = resolveTargetVersion(
    eraInfo.supportedVersions,
    options.horizonSupportedVersions ?? ['26.3'],
    {
      targetHorizon: options.targetHorizon ?? null,
      targetMc: options.targetMc ?? null,
      allowUnstable: Boolean(options.allowUnstable),
    },
  );
  const upgradePlan = planVersionUpgradeHops(eraInfo, targetResolution);

  const baseResult = {
    schemaVersion: MC_UPGRADE_SCHEMA_VERSION,
    kind: MC_UPGRADE_KIND,
    mod: {
      id: inspection.metadata?.id ?? null,
      name: inspection.metadata?.name ?? null,
      version: inspection.metadata?.version ?? null,
      loader: inspection.metadata?.loader ?? null,
      licenseTier: licenseInfo.tier ?? 'unknown',
    },
    era: eraInfo,
    target: targetResolution,
    upgradePlan,
    gate,
    classification: classification.classification,
  };

  if (!gate.allowed) {
    return {
      ...baseResult,
      status: 'blocked',
      reason: gate.reason ?? 'licence-gate-blocked',
      dataUpgrade: null,
      apiUpgrade: null,
      parityPlan: createParityPlan(inspection, mapping, { eraInfo, upgradePlan }),
    };
  }

  let dataUpgrade = null;
  let apiUpgrade = null;
  const mat = materialize(input);
  try {
    if (outDir) {
      const resolvedOut = path.resolve(outDir);
      dataUpgrade = upgradeModDataTree(mat.root, resolvedOut, {
        force: Boolean(options.force),
        customIdMap: options.customIdMap ?? {},
      });
      apiUpgrade = upgradeLegacyModSources(mat.root, eraInfo, {
        annotateTodos: options.annotateTodos !== false,
      });
      const reportPath = path.join(resolvedOut, 'UPGRADE_REPORT.md');
      fs.writeFileSync(reportPath, apiUpgrade.reportMarkdown);
    } else {
      apiUpgrade = upgradeLegacyModSources(mat.root, eraInfo, {
        annotateTodos: options.annotateTodos !== false,
      });
    }
  } finally {
    mat.cleanup();
  }

  // Strip raw rewrittenSource blobs from summary JSON to keep output compact and bounded.
  const apiSummary = {
    schemaVersion: apiUpgrade.schemaVersion,
    era: apiUpgrade.era,
    files: apiUpgrade.files.map((f) => ({
      file: f.file,
      rewriteCount: f.rewriteCount,
      deltaCount: f.deltaCount,
      blockerCount: f.blockerCount,
    })),
    deltas: apiUpgrade.deltas,
    totalRewrites: apiUpgrade.totalRewrites,
    totalDeltas: apiUpgrade.totalDeltas,
    blockerCount: apiUpgrade.blockerCount,
  };

  const parityPlan = createParityPlan(inspection, mapping, { eraInfo, upgradePlan });

  const result = {
    ...baseResult,
    status: apiUpgrade.blockerCount > 0 ? 'partial' : 'upgraded',
    reason: null,
    dataUpgrade,
    apiUpgrade: apiSummary,
    parityPlan,
  };

  if (options.emitHandoff) {
    const handoff = buildHistoricalUpgradeHandoff(result, { maxBytes: options.handoffMaxBytes });
    result.handoff = handoff;
    if (outDir) {
      fs.writeFileSync(path.join(path.resolve(outDir), 'UPGRADE_HANDOFF.json'), `${JSON.stringify(handoff, null, 2)}\n`);
    }
  }

  return result;
}

export function upgradeHistoricalModToText(result) {
  const lines = [
    `Historical upgrade: ${result.status}`,
    `Mod: ${result.mod.id ?? 'unknown'} (${result.mod.version ?? 'unknown'}) [${result.mod.licenseTier}]`,
    `Source era: ${result.era.era} (${result.era.version ?? 'unknown'}, ${result.era.confidence})`,
    `Target version: ${result.target.target} (${result.target.reason})`,
    `Hops: ${result.upgradePlan.hops.map((h) => h.id).join(' -> ')}`,
  ];
  if (result.status === 'blocked') {
    lines.push(`Blocked: ${result.reason}`);
  }
  if (result.apiUpgrade) {
    lines.push(`API rewrites: ${result.apiUpgrade.totalRewrites}, deltas: ${result.apiUpgrade.totalDeltas}, blockers: ${result.apiUpgrade.blockerCount}`);
  }
  if (result.dataUpgrade) {
    lines.push(`Data files converted: ${result.dataUpgrade.convertedFiles.length}`);
  }
  lines.push(`Parity plan rows: ${result.parityPlan.summary.total}`);
  return `${lines.join('\n')}\n`;
}
