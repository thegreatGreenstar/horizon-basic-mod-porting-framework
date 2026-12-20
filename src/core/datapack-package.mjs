// Horizon content .hmod packaging and fail-closed parity plan generation for
// standalone upgraded Minecraft data packs.
// References: [HORIZON-DATAPACK-UPGRADE], [HORIZON-MODPACKS-DOC], [HORIZON-CONTENT].
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { DATAPACK_SCHEMA_VERSION, inspectDataPack } from './datapack.mjs';
import { validateHmodLayout } from './hmod.mjs';
import { planDigest } from './parity.mjs';
import { evaluateTranspileGate } from './transpile.mjs';
import { comparePaths, copyTree, exists, relative, walkFiles } from './shared.mjs';

export const DATAPACK_PACKAGE_KIND = 'horizon-port-datapack-package';
export const DATAPACK_PARITY_PLAN_KIND = 'horizon-port-parity-plan';

function sanitizeModId(raw) {
  const cleaned = String(raw ?? 'datapack')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'datapack';
}

function escapeTomlString(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Package an upgraded 26.3 data pack directory into a validated Horizon content
 * mod directory (`horizon-mod.toml` + `data/<ns>/`).
 */
export function packageDataPackAsHmod(upgradedDir, outDir, options = {}) {
  if (!upgradedDir) throw new Error('packageDataPackAsHmod requires an input directory');
  if (!outDir) throw new Error('packageDataPackAsHmod requires an output directory');

  const inputAbs = path.resolve(String(upgradedDir));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) {
    throw new Error('Refusing to use a filesystem root as the output directory');
  }
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs) || isPathInside(inputAbs, outAbs)) {
    throw new Error('Output directory must not overlap the input directory');
  }
  if (fs.existsSync(outAbs) && !options.force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const inspection = inspectDataPack(inputAbs, { limits: options.limits });
  const gate = evaluateTranspileGate(inspection.license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  if (!gate.allowed) {
    return {
      schemaVersion: DATAPACK_SCHEMA_VERSION,
      kind: DATAPACK_PACKAGE_KIND,
      status: 'blocked',
      gate,
      modId: null,
      layout: null,
    };
  }

  const modId = sanitizeModId(options.id ?? (inspection.namespaces[0] && inspection.namespaces[0] !== 'minecraft' ? inspection.namespaces[0] : inspection.source.name));
  const name = options.name ?? modId;
  const version = options.version ?? '1.0.0';
  const license = inspection.license?.raw ?? inspection.license?.tier ?? 'unknown';
  const namespaces = inspection.namespaces.length > 0 ? inspection.namespaces : [modId];

  if (fs.existsSync(outAbs) && options.force) {
    fs.rmSync(outAbs, { recursive: true, force: true });
  }
  fs.mkdirSync(outAbs, { recursive: true });

  const dataSrc = path.join(inputAbs, 'data');
  if (exists(dataSrc)) {
    copyTree(dataSrc, path.join(outAbs, 'data'));
  }

  const tomlLines = [
    `id = "${escapeTomlString(modId)}"`,
    `name = "${escapeTomlString(name)}"`,
    `version = "${escapeTomlString(version)}"`,
    `license = "${escapeTomlString(license)}"`,
    'api = "0.2"',
    'side = "server"',
    `namespaces = [${namespaces.map((ns) => `"${escapeTomlString(ns)}"`).join(', ')}]`,
    '',
    '[ported_from]',
    `id = "${escapeTomlString(inspection.source.name)}"`,
    `version = "${escapeTomlString(String(inspection.packMcmeta.packFormat ?? 'unknown'))}"`,
    `license = "${escapeTomlString(license)}"`,
    '',
  ];
  fs.writeFileSync(path.join(outAbs, 'horizon-mod.toml'), tomlLines.join('\n'), 'utf8');

  const files = [];
  walkFiles(outAbs, (file) => files.push(relative(outAbs, file)));
  files.sort(comparePaths);

  const layout = validateHmodLayout(outAbs);
  return {
    schemaVersion: DATAPACK_SCHEMA_VERSION,
    kind: DATAPACK_PACKAGE_KIND,
    status: layout.valid ? 'packaged' : 'invalid',
    gate,
    modId,
    namespaces,
    fileCount: files.length,
    layout,
  };
}

/**
 * Create a deterministic, fail-closed parity plan for a data pack port.
 * Includes an explicit server-fidelity row that remains PENDING until
 * vanilla 26.2 vs 26.3 chunk comparison runs outside CI.
 */
export function createDataPackParityPlan(inspection, upgradeResult = null) {
  if (!inspection || typeof inspection !== 'object') {
    throw new Error('createDataPackParityPlan requires a data pack inspection object');
  }
  const mcmetaOk = Boolean(inspection.packMcmeta?.valid);
  const licenceOpen = inspection.license?.tier === 'permissive' || inspection.license?.tier === 'copyleft';
  const rows = [
    {
      id: 'dp-meta-format',
      category: 'metadata',
      mappingStatus: mcmetaOk ? 'supported' : 'unsupported',
      requirement: 'Validate pack.mcmeta declares a valid pack object targeting Horizon pack_format 121.',
      horizonTarget: 'pack.mcmeta',
      verification: 'Run `horizon-port datapack inspect <path> --json` and confirm packMcmeta.valid: true.',
      originalEvidence: [`packFormat: ${inspection.packMcmeta?.packFormat ?? 'none'}`],
    },
    {
      id: 'dp-licence-gate',
      category: 'policy',
      mappingStatus: licenceOpen ? 'supported' : 'partial',
      requirement: 'Enforce fail-closed licence gating and redistribution rules for the data pack.',
      horizonTarget: 'evaluateTranspileGate()',
      verification: 'Confirm detected licence tier and operator approval before upgrading or publishing.',
      originalEvidence: [`license: ${inspection.license?.tier ?? 'unknown'}`],
    },
    {
      id: 'dp-plural-paths',
      category: 'layout',
      mappingStatus: (inspection.pluralRenamesNeeded?.length > 0 || inspection.worldgenRenamesNeeded?.length > 0)
        ? 'partial'
        : 'supported',
      requirement: 'Migrate plural data directories and configured_feature/configured_carver to singular 26.3 paths.',
      horizonTarget: 'data/<ns>/',
      verification: 'Run `horizon-port datapack upgrade <path> --out <dir> --json` and confirm singular paths.',
      originalEvidence: [`pluralRenames: ${inspection.pluralRenamesNeeded?.length ?? 0}, worldgenRenames: ${inspection.worldgenRenamesNeeded?.length ?? 0}`],
    },
    {
      id: 'dp-worldgen-upgrade',
      category: 'worldgen',
      mappingStatus: upgradeResult
        ? (upgradeResult.summary?.notFaithful > 0 ? 'partial' : 'supported')
        : (inspection.needsWorldgenUpgrade ? 'partial' : 'supported'),
      requirement: 'Upgrade 26.2 worldgen JSON schemas to 26.3 and review all notFaithful findings.',
      horizonTarget: 'upgradeDataPack()',
      verification: 'Inspect DATAPACK_UPGRADE.md and verify every notFaithful and leftAsIs item.',
      originalEvidence: [upgradeResult
        ? `rewritten: ${upgradeResult.summary.rewritten}, notFaithful: ${upgradeResult.summary.notFaithful}`
        : `needsWorldgenUpgrade: ${Boolean(inspection.needsWorldgenUpgrade)}`],
    },
  ];

  if (inspection.worldPresets?.length > 0) {
    rows.push({
      id: 'dp-world-preset',
      category: 'compatibility',
      mappingStatus: 'unsupported',
      requirement: 'Document unsupported world_preset files excluded from Horizon output.',
      horizonTarget: 'Horizon 26.3 data pack compatibility notes',
      verification: 'Confirm world_preset entries appear under unsupported in DATAPACK_UPGRADE.md.',
      originalEvidence: inspection.worldPresets,
    });
  }

  if (inspection.mcfunctions?.length > 0) {
    rows.push({
      id: 'dp-mcfunction-audit',
      category: 'functions',
      mappingStatus: 'partial',
      requirement: 'Audit .mcfunction commands, dynamic $() macros, legacy item NBT, and dangling calls.',
      horizonTarget: 'auditDataPackFunctions()',
      verification: 'Run `auditDataPackFunctions()` and resolve manual-review and dangling-call entries.',
      originalEvidence: [`mcfunctions: ${inspection.mcfunctions.length}`],
    });
  }

  rows.push({
    id: 'dp-server-fidelity',
    category: 'runtime',
    mappingStatus: 'unsupported',
    requirement: 'Verify chunk-generation fidelity against vanilla 26.2 and 26.3 dedicated servers outside CI.',
    horizonTarget: 'external vanilla 26.2/26.3 servers',
    verification: 'Run dedicated-server worldgen comparison outside CI; stays BLOCKED/PENDING until observed.',
    originalEvidence: ['vanilla dedicated servers not available in CI'],
  });

  rows.sort((a, b) => comparePaths(a.id, b.id));
  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) byMappingStatus[row.mappingStatus] += 1;

  const plan = {
    schemaVersion: 1,
    kind: DATAPACK_PARITY_PLAN_KIND,
    mod: {
      id: sanitizeModId(inspection.namespaces?.[0] ?? inspection.source?.name ?? 'datapack'),
      name: inspection.source?.name ?? 'datapack',
      version: String(inspection.packMcmeta?.packFormat ?? 'unknown'),
      loader: 'datapack',
      license: inspection.license?.tier ?? 'unknown',
      manifest: mcmetaOk ? 'pack.mcmeta' : null,
    },
    classification: inspection.schemaEra === '26.3' && !inspection.worldPresets?.length ? 'Works' : 'Partly',
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
  return {
    ...plan,
    planDigest: planDigest(plan),
  };
}

export function datapackUpgradeToText(result) {
  const lines = [
    `Data pack upgrade: status=${result.status}`,
    `Summary: total=${result.summary.total}, rewritten=${result.summary.rewritten}, notFaithful=${result.summary.notFaithful}, leftAsIs=${result.summary.leftAsIs}, unsupported=${result.summary.unsupported}`,
  ];
  if (result.notFaithful?.length) {
    lines.push('Not faithful:');
    for (const item of result.notFaithful) {
      lines.push(`- ${item.from} -> ${item.to}: ${(item.reasons ?? []).join('; ')}`);
    }
  }
  if (result.unsupported?.length) {
    lines.push('Unsupported:');
    for (const item of result.unsupported) {
      lines.push(`- ${item.path}: ${item.reason}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
