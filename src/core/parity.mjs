// Parity plans, evidence comparison and reports.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import crypto from 'node:crypto';
import { HOOK_SOURCE, HOOK_SUMMARY } from '../horizon-hooks.mjs';
import { classifyLicense, inspectMod, missingPortedFromFields, normalizePortedFrom } from './inspect.mjs';
import { classifyInspection, mapJavaToHorizon, normalizeDataMigration, normalizeHookSemantics, normalizeMechanics } from './mapping.mjs';
import { PARITY_COMPARISON_KIND, RESULT_SCHEMA_VERSION, categorySummary, comparePaths, sortedObjectEntries } from './shared.mjs';

const PARITY_PLAN_SCHEMA_VERSION = 1;
const PARITY_PLAN_KIND = 'horizon-port-parity-plan';
const PARITY_MAPPING_STATUSES = ['supported', 'partial', 'unsupported'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// Canonical JSON: object keys sorted at every level, array order preserved.
// The same content always serializes to the same bytes, whatever key order a
// caller built the object with.
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Deterministic identity of a parity plan. The digest field itself is excluded
// so a plan can carry its own digest without changing it.
export function planDigest(plan) {
  if (!isPlainObject(plan)) throw new Error('Invalid parity plan: expected an object');
  const content = { ...plan };
  delete content.planDigest;
  return `sha256:${crypto.createHash('sha256').update(canonicalJson(content)).digest('hex')}`;
}

// Dependency-free checker for the plan schema described in
// docs/parity-plan-schema.md. Returns stable, human-readable errors.
export function validateParityPlan(plan) {
  if (!isPlainObject(plan)) return ['plan must be an object'];
  const errors = [];
  if (plan.schemaVersion !== PARITY_PLAN_SCHEMA_VERSION) errors.push(`schemaVersion must be ${PARITY_PLAN_SCHEMA_VERSION}`);
  if (plan.kind !== PARITY_PLAN_KIND) errors.push(`kind must be "${PARITY_PLAN_KIND}"`);
  if (!isPlainObject(plan.mod)) {
    errors.push('mod must be an object');
  } else {
    for (const key of ['id', 'name', 'version', 'loader', 'license', 'manifest']) {
      if (!Object.prototype.hasOwnProperty.call(plan.mod, key)) errors.push(`mod.${key} is required`);
      else if (plan.mod[key] !== null && typeof plan.mod[key] !== 'string') errors.push(`mod.${key} must be a string or null`);
    }
  }
  if (!nonEmptyString(plan.classification)) errors.push('classification must be a non-empty string');
  if (!Array.isArray(plan.rows)) {
    errors.push('rows must be an array');
  } else {
    if (plan.rows.length === 0) errors.push('rows must contain at least one row');
    const ids = new Set();
    plan.rows.forEach((row, index) => {
      const label = `rows[${index}]`;
      if (!isPlainObject(row)) {
        errors.push(`${label} must be an object`);
        return;
      }
      if (!nonEmptyString(row.id)) errors.push(`${label}.id must be a non-empty string`);
      else if (ids.has(row.id)) errors.push(`${label}.id duplicates ${row.id}`);
      else ids.add(row.id);
      if (!nonEmptyString(row.category)) errors.push(`${label}.category must be a non-empty string`);
      if (!PARITY_MAPPING_STATUSES.includes(row.mappingStatus)) {
        errors.push(`${label}.mappingStatus must be one of ${PARITY_MAPPING_STATUSES.join(', ')}`);
      }
      for (const key of ['requirement', 'horizonTarget', 'verification']) {
        if (!nonEmptyString(row[key])) errors.push(`${label}.${key} must be a non-empty string`);
      }
      if (!Array.isArray(row.originalEvidence) || row.originalEvidence.some((item) => typeof item !== 'string')) {
        errors.push(`${label}.originalEvidence must be an array of strings`);
      }
      if (row.mappingId !== undefined && !nonEmptyString(row.mappingId)) {
        errors.push(`${label}.mappingId must be a non-empty string when present`);
      }
    });
  }
  if (!isPlainObject(plan.summary)) {
    errors.push('summary must be an object');
  } else {
    if (plan.summary.total !== (Array.isArray(plan.rows) ? plan.rows.length : undefined)) {
      errors.push('summary.total must equal rows.length');
    }
    if (!isPlainObject(plan.summary.byMappingStatus)) {
      errors.push('summary.byMappingStatus must be an object');
    } else {
      const counts = { supported: 0, partial: 0, unsupported: 0 };
      if (Array.isArray(plan.rows)) {
        for (const row of plan.rows) {
          if (counts[row?.mappingStatus] !== undefined) counts[row.mappingStatus] += 1;
        }
      }
      for (const status of PARITY_MAPPING_STATUSES) {
        const value = plan.summary.byMappingStatus[status];
        if (!Number.isInteger(value) || value < 0) errors.push(`summary.byMappingStatus.${status} must be a non-negative integer`);
        else if (value !== counts[status]) errors.push(`summary.byMappingStatus.${status} must be ${counts[status]}`);
      }
      for (const key of Object.keys(plan.summary.byMappingStatus)) {
        if (!PARITY_MAPPING_STATUSES.includes(key)) errors.push(`summary.byMappingStatus has unknown key ${key}`);
      }
    }
  }
  if (plan.planDigest !== undefined) {
    if (typeof plan.planDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(plan.planDigest)) {
      errors.push('planDigest must be "sha256:<64 lowercase hex characters>"');
    } else if (plan.planDigest !== planDigest(plan)) {
      errors.push('planDigest does not match plan content (stale or modified plan)');
    }
  }
  return errors;
}

export function createParityPlan(inspection, mapping = mapJavaToHorizon(inspection), options = {}) {
  const metadata = inspection.metadata ?? {};
  const license = classifyLicense(metadata.license);
  const publicationNote = `${license.publication.charAt(0).toUpperCase()}${license.publication.slice(1)}`;
  const portedFrom = normalizePortedFrom(metadata.portedFrom);
  const portedFromMissing = missingPortedFromFields(portedFrom);
  const content = inspection.content ?? { assets: { total: 0, byCategory: {}, namespaces: [] }, data: { total: 0, byCategory: {}, namespaces: [] } };
  const classification = classifyInspection(inspection, mapping);
  const rows = [];

  const addRow = (row) => {
    rows.push({ id: `PAR-${String(rows.length + 1).padStart(3, '0')}`, ...row });
  };

  if (metadata.loader === 'horizon') {
    addRow({
      category: 'metadata',
      mappingStatus: 'supported',
      requirement: 'Verify the existing Horizon manifest, package layout and content inventory. Record ported_from (id, version, license, url) when this package ports another mod.',
      horizonTarget: 'horizon-mod.toml (api 0.2) and a valid .hmod archive',
      originalEvidence: [metadata.manifestPath || 'horizon-mod.toml'],
      verification: 'Run cargo horizon-mod check <file.hmod> --json and compare the manifest fields with this plan.',
    });
  } else {
    addRow({
      category: 'metadata',
      mappingStatus: metadata.loader ? 'supported' : 'unsupported',
      requirement: metadata.loader
        ? `Create horizon-mod.toml for the port with id, name, version, license, side and ported_from = { id, version, license, url }. Licence tier: ${license.tier} (${license.label}). Allowed evidence: ${license.evidenceSources.join(', ')}. ${publicationNote}.`
        : 'Add a recognized mod manifest or document the missing manifest before porting.',
      horizonTarget: 'horizon-mod.toml (api = "0.2", side, license, ported_from)',
      originalEvidence: [metadata.manifestPath || 'no recognized manifest'],
      verification: 'Inspect horizon-mod.toml and run cargo horizon-mod check <file.hmod> --json.',
    });
  }

  for (const [category, count] of sortedObjectEntries(content.assets?.byCategory ?? {})) {
    addRow({
      category: 'assets',
      mappingStatus: 'supported',
      requirement: `Carry over ${count} asset file(s) in assets/.../${category} across namespace(s) ${(content.assets.namespaces ?? []).join(', ') || 'unknown'}.`,
      horizonTarget: `assets/<namespace>/${category}/... in the .hmod`,
      originalEvidence: [`content.assets.byCategory.${category}=${count}`],
      verification: 'Compare extracted asset inventory and SHA-256 digests, then confirm the resource loads in Horizon logs or a client scenario.',
    });
  }
  for (const [category, count] of sortedObjectEntries(content.data?.byCategory ?? {})) {
    addRow({
      category: 'data',
      mappingStatus: 'supported',
      requirement: `Extract ${count} data file(s) in data/.../${category} across namespace(s) ${(content.data.namespaces ?? []).join(', ') || 'unknown'} and validate or migrate them to Horizon 26.3 schema and paths.`,
      horizonTarget: `data/<namespace>/horizon/... or converted 26.3 data files in the .hmod`,
      originalEvidence: [`content.data.byCategory.${category}=${count}`],
      verification: 'Compare extracted data inventory and digests, run the pinned build validation, and execute a content scenario that exercises the data.',
    });
  }

  const skipMappingIds = new Set(['horizon-native', 'loader-manifest', 'content-assets', 'content-data']);
  for (const m of mapping.mappings ?? []) {
    if (skipMappingIds.has(m.id)) continue;
    addRow({
      category: m.category,
      mappingStatus: m.status,
      requirement: `${m.requirement} Detected ${m.count} occurrence(s) of: ${m.java}.`,
      horizonTarget: m.horizon,
      originalEvidence: m.evidence ?? [],
      verification: m.verification,
      mappingId: m.id,
    });
  }

  // Schema migration rows keep extraction and schema/path conversion as
  // separate obligations. They are appended after the existing rows so ids of
  // earlier rows never change.
  const dataMigrationMeta = normalizeDataMigration(
    (mapping.mappings ?? []).find((entry) => entry.id === 'content-data')?.dataMigration,
  );
  const dataNamespaces = [...(content.data?.namespaces ?? [])];
  for (const [category, count] of sortedObjectEntries(content.data?.byCategory ?? {})) {
    const sourceRoot = dataMigrationMeta.sourceRoot.replace('<category>', category);
    const horizonRoot = dataMigrationMeta.horizonRoot.replace('<category>', category);
    addRow({
      category: 'data-migration',
      mappingStatus: 'supported',
      requirement: `Migrate ${count} ${category} data file(s) to ${dataMigrationMeta.schema} (${horizonRoot}) or validate the 26.3 file where Horizon keeps the original layout.`,
      horizonTarget: `${horizonRoot}... or a validated 26.3 file under ${sourceRoot}`,
      originalEvidence: [
        `content.data.byCategory.${category}=${count}`,
        `content.data.namespaces=${dataNamespaces.join(',') || 'unknown'}`,
      ],
      verification: `Diff extracted and migrated ${category} files by SHA-256, run the pinned Horizon build validation, and execute a ${category} content scenario.`,
      dataMigration: {
        schema: dataMigrationMeta.schema,
        action: dataMigrationMeta.action,
        category,
        fileCount: count,
        namespaces: dataNamespaces,
        sourceRoot,
        horizonRoot,
        sources: dataMigrationMeta.sources,
      },
    });
  }

  // Hook semantics rows record contract, cancellation, priority and output
  // fields separately from the mapping requirement they belong to.
  const hookMappings = (mapping.mappings ?? [])
    .filter((entry) => entry.hookSemantics)
    .sort((a, b) => comparePaths(a.id, b.id));
  for (const entry of hookMappings) {
    const semantics = normalizeHookSemantics(entry.hookSemantics);
    addRow({
      category: 'hook-semantics',
      mappingStatus: entry.status,
      requirement: `Match ${entry.id} to Horizon hook semantics: kind(s) ${semantics.kinds.join(', ') || 'unknown'}, contract(s) ${semantics.contracts.join(', ') || 'unknown'}, cancellable=${String(semantics.cancellable)}, priority=${semantics.priority ? 'yes' : 'no'}, receive_cancelled=${semantics.receiveCancelled ? 'yes' : 'no'}${semantics.out.length ? `, out=${semantics.out.join(',')}` : ''}.`,
      horizonTarget: entry.horizon,
      originalEvidence: [...(entry.evidence ?? [])],
      verification: `Record the exact Horizon hook names from the pinned catalog and show ${semantics.contracts.join('/') || 'hook'} behaviour, ordering and cancellation in a scenario test.`,
      sourceMappingId: entry.id,
      hookSemantics: semantics,
    });
  }

  // The licence gate never blocks inspection or planning. It records the
  // evidence sources that are allowed and the publication checkpoint, and it
  // reminds the porter to fill ported_from. It comes before mechanics so the
  // mechanics rows stay the last appended group.
  const portedFromEvidence = portedFrom
    ? Object.entries(portedFrom).map(([key, value]) => `ported_from.${key}=${value}`)
    : ['ported_from=missing'];
  addRow({
    category: 'licence-gate',
    mappingStatus: 'supported',
    requirement: `Record the licence gate for ${license.tier} (${license.label}): allowed evidence ${license.evidenceSources.join(', ')}; ${license.publication}. ${portedFromMissing.length ? `Fill ported_from = { id, version, license, url } in horizon-mod.toml (missing: ${portedFromMissing.join(', ')}).` : 'ported_from is complete.'}`,
    horizonTarget: 'horizon-mod.toml ported_from and port notes with the licence decision',
    originalEvidence: [`license=${metadata.license ?? 'unknown'}`, `tier=${license.tier}`, ...portedFromEvidence],
    verification: 'Read horizon-mod.toml and the port notes, confirm ported_from matches the original mod, and publish only through the gate in this row.',
    licenseGate: {
      tier: license.tier,
      label: license.label,
      evidenceSources: license.evidenceSources,
      publication: license.publication,
      publishable: license.publishable,
      cleanRoom: license.cleanRoom,
      portedFrom,
      portedFromMissing,
    },
  });

  // Mechanics values are sourced claims, never guessed constants in Rust code.
  for (const mechanics of normalizeMechanics(options?.mechanics)) {
    addRow({
      category: 'mechanics',
      mappingStatus: 'supported',
      requirement: `Record and check mechanics value ${mechanics.group}/${mechanics.name} = ${mechanics.value} ${mechanics.unit} from ${mechanics.source}.`,
      horizonTarget: 'Port mechanics sheet entry asserted by a scenario test.',
      originalEvidence: [mechanics.source],
      verification: `Observe ${mechanics.group}/${mechanics.name} in the original and the port under the same scenario and compare both with ${mechanics.value} ${mechanics.unit}.`,
      mechanics: {
        name: mechanics.name,
        group: mechanics.group,
        value: mechanics.value,
        unit: mechanics.unit,
        source: mechanics.source,
      },
    });
  }

  if (options.upgradePlan?.hops?.length) {
    const upgradeHops = options.upgradePlan.hops.filter((h) => h.id !== 'horizon-target');
    for (const hop of upgradeHops) {
      rows.push({
        id: `era-delta-${hop.id}`,
        category: 'era-delta',
        sourceMappingId: hop.id,
        mappingStatus: 'partial',
        requirement: `Verify historical upgrade hop ${hop.id} (${options.upgradePlan.sourceEra} -> ${options.upgradePlan.targetVersion}).`,
        originalEvidence: `Source era ${options.upgradePlan.sourceEra} (${options.upgradePlan.confidence}) requires ${hop.id}.`,
        verification: hop.advisory,
        eraDelta: {
          hopId: hop.id,
          sourceEra: options.upgradePlan.sourceEra,
          targetVersion: options.upgradePlan.targetVersion,
        },
      });
    }
  }

  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) byMappingStatus[row.mappingStatus] = (byMappingStatus[row.mappingStatus] ?? 0) + 1;

  const plan = {
    schemaVersion: PARITY_PLAN_SCHEMA_VERSION,
    kind: PARITY_PLAN_KIND,
    mod: {
      id: metadata.id ?? null,
      name: metadata.name ?? null,
      version: metadata.version ?? null,
      loader: metadata.loader ?? null,
      license: metadata.license ?? null,
      manifest: metadata.manifestPath ?? null,
      licenseTier: license.tier,
      licenseLabel: license.label,
      licenseEvidenceSources: license.evidenceSources,
      licensePublication: license.publication,
      portedFrom,
      portedFromMissing,
    },
    classification: classification.classification,
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
  plan.planDigest = planDigest(plan);
  return plan;
}

export function planToJson(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}

function markdownCell(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function parityPlanToText(plan) {
  const lines = [
    `# Parity Plan: ${plan.mod?.name ?? plan.mod?.id ?? 'unknown'} (${plan.mod?.id ?? 'unknown'}) ${plan.mod?.version ?? ''}`.trim(),
    '',
    `- Classification: ${plan.classification}`,
    `- Plan digest: ${plan.planDigest ?? planDigest(plan)}`,
    `- Loader: ${plan.mod?.loader ?? 'unknown'}`,
    `- License: ${plan.mod?.license ?? 'unknown'}`,
    `- Rows: ${plan.summary?.total ?? plan.rows.length} (supported=${plan.summary?.byMappingStatus?.supported ?? 0}, partial=${plan.summary?.byMappingStatus?.partial ?? 0}, unsupported=${plan.summary?.byMappingStatus?.unsupported ?? 0})`,
    '',
    '| ID | Category | Mapping | Requirement | Horizon target | Verification |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const row of plan.rows) {
    lines.push(`| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.mappingStatus)} | ${markdownCell(row.requirement)} | ${markdownCell(row.horizonTarget)} | ${markdownCell(row.verification)} |`);
  }
  return `${lines.join('\n')}\n`;
}

function normalizeStatus(status) {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'pass' || value === 'passed') return 'pass';
  if (value === 'fail' || value === 'failed') return 'fail';
  if (value === 'blocked' || value === 'block') return 'blocked';
  if (value === 'pending' || value === 'todo') return 'pending';
  return 'invalid';
}

// Evidence authority tiers, strongest first. A plan row can require one with
// `requiredAuthority`, and stronger evidence satisfies a weaker requirement.
export const EVIDENCE_AUTHORITIES = ['shipped-artifact', 'controlled-replay', 'live-observation', 'external'];
const EVIDENCE_AUTHORITY_RANK = new Map(EVIDENCE_AUTHORITIES.map((tier, index) => [tier, EVIDENCE_AUTHORITIES.length - index]));
const EVIDENCE_SHA256 = /^[0-9a-f]{64}$/i;
const EVIDENCE_ATTRIBUTE_KEYS = ['authority', 'artifact', 'sha256', 'plan', 'planDigest'];

function authorityRank(value) {
  return EVIDENCE_AUTHORITY_RANK.get(String(value ?? '').trim().toLowerCase()) ?? 0;
}

// Validate the optional v2 fields shared by evidence lines and JSON entries.
// `label` names the line or entry so errors stay deterministic.
function evidenceMetadata(fields, label, errors) {
  const meta = { authority: null, artifact: null, sha256: null, planDigest: null };
  if (fields.authority !== undefined) {
    const tier = String(fields.authority).trim().toLowerCase();
    if (!EVIDENCE_AUTHORITY_RANK.has(tier)) {
      errors.push(`${label}: unknown authority ${JSON.stringify(fields.authority)} (expected ${EVIDENCE_AUTHORITIES.join(', ')})`);
    } else {
      meta.authority = tier;
    }
  }
  if (fields.artifact !== undefined) {
    const artifact = String(fields.artifact).trim();
    if (!artifact) errors.push(`${label}: artifact must be a non-empty path`);
    else meta.artifact = artifact;
  }
  if (fields.sha256 !== undefined) {
    const digest = String(fields.sha256).trim();
    if (!EVIDENCE_SHA256.test(digest)) errors.push(`${label}: sha256 must be 64 hexadecimal characters`);
    else meta.sha256 = digest.toLowerCase();
  }
  if (fields.plan !== undefined && fields.planDigest !== undefined && fields.plan !== fields.planDigest) {
    errors.push(`${label}: plan digest given twice`);
  }
  const planDigest = fields.planDigest ?? fields.plan;
  if (planDigest !== undefined) {
    const digest = String(planDigest).trim();
    if (!digest) errors.push(`${label}: plan digest must be non-empty`);
    else meta.planDigest = digest;
  }
  if (fields.authority === undefined && (meta.artifact || meta.sha256 || meta.planDigest)) {
    errors.push(`${label}: authority is required when artifact, sha256 or plan digest is given`);
  }
  return meta;
}

// Parse the optional `key=value` attributes that sit between a row id and the
// `|` separator. Values without spaces need no quotes; `artifact="a b.hmod"`
// is accepted for paths with spaces.
function parseEvidenceAttributes(segment, label, errors) {
  const fields = {};
  const pattern = /([A-Za-z][A-Za-z0-9_-]*)=(?:"([^"]*)"|(\S+))/g;
  let match;
  let consumed = 0;
  while ((match = pattern.exec(segment))) {
    const between = segment.slice(consumed, match.index).trim();
    if (between) errors.push(`${label}: unexpected text ${JSON.stringify(between)}`);
    const key = match[1];
    const value = match[2] !== undefined ? match[2] : match[3];
    if (!EVIDENCE_ATTRIBUTE_KEYS.includes(key)) errors.push(`${label}: unknown evidence field ${JSON.stringify(key)}`);
    else if (fields[key] !== undefined) errors.push(`${label}: duplicate evidence field ${JSON.stringify(key)}`);
    else fields[key] = value;
    consumed = pattern.lastIndex;
  }
  const trailing = segment.slice(consumed).trim();
  if (trailing) errors.push(`${label}: unexpected text ${JSON.stringify(trailing)}`);
  return fields;
}

export function parseEvidenceText(text) {
  const entries = new Map();
  const errors = [];
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const label = `line ${index + 1}`;
    const match = line.match(/^(PASS|FAIL|BLOCKED|PENDING)\s+([A-Za-z0-9_.-]+)(.*)$/i);
    if (!match) {
      errors.push(`${label}: expected "<PASS|FAIL|BLOCKED|PENDING> <row-id> [authority=<tier> artifact=<path> sha256=<hex> plan=<digest>] | <evidence>"`);
      return;
    }
    const id = match[2];
    if (entries.has(id)) {
      errors.push(`${label}: duplicate evidence for ${id}`);
      return;
    }
    const rest = match[3];
    const pipe = rest.indexOf('|');
    const fields = parseEvidenceAttributes(pipe === -1 ? rest : rest.slice(0, pipe), label, errors);
    const meta = evidenceMetadata(fields, label, errors);
    entries.set(id, {
      id,
      status: normalizeStatus(match[1]),
      evidence: pipe === -1 ? '' : rest.slice(pipe + 1).trim(),
      ...meta,
    });
  });
  return { entries, errors };
}

function evidenceFromObject(input) {
  const entries = new Map();
  const errors = [];
  const add = (id, record, lineLabel) => {
    if (!id) {
      errors.push(`${lineLabel}: missing row id`);
      return;
    }
    if (entries.has(id)) {
      errors.push(`${lineLabel}: duplicate evidence for ${id}`);
      return;
    }
    const status = normalizeStatus(record?.status ?? record);
    let note = '';
    if (typeof record === 'string') note = '';
    else note = String(record?.evidence ?? record?.note ?? '').trim();
    const fields = {};
    if (record && typeof record === 'object') {
      for (const key of EVIDENCE_ATTRIBUTE_KEYS) {
        if (record[key] !== undefined) fields[key] = record[key];
      }
    }
    const meta = evidenceMetadata(fields, lineLabel, errors);
    entries.set(id, { id, status, evidence: note, ...meta });
  };
  if (Array.isArray(input)) {
    input.forEach((record, i) => add(record?.id, record ?? {}, `entry ${i + 1}`));
  } else if (input && typeof input === 'object') {
    for (const [id, record] of Object.entries(input)) add(id, record, `entry ${id}`);
  } else {
    errors.push('evidence JSON must be an object or array');
  }
  return { entries, errors };
}

function parseEvidenceInput(input) {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return evidenceFromObject(JSON.parse(trimmed));
      } catch {
        // Fall through to line parser and let it report malformed lines.
      }
    }
    return parseEvidenceText(input);
  }
  if (input && typeof input === 'object') return evidenceFromObject(input);
  return { entries: new Map(), errors: ['evidence input must be text or an object'] };
}

export function compareParity(plan, evidenceInput) {
  if (!isPlainObject(plan) || !Array.isArray(plan.rows)) throw new Error('Invalid parity plan: expected an object with a rows array');
  const planErrors = validateParityPlan(plan);
  const digest = planDigest(plan);
  const parsed = parseEvidenceInput(evidenceInput);
  let planIdentity = null;
  if (plan.planDigest !== undefined) {
    if (typeof plan.planDigest !== 'string' || !plan.planDigest.trim()) {
      parsed.errors.push('plan planDigest must be a non-empty string');
    } else {
      planIdentity = plan.planDigest.trim();
    }
  }
  if (planIdentity) {
    for (const [id, entry] of parsed.entries) {
      if (entry.planDigest && entry.planDigest.toLowerCase() !== planIdentity.toLowerCase()) {
        parsed.errors.push(`evidence for ${id}: plan digest ${entry.planDigest} does not match plan ${planIdentity}`);
      }
    }
  }
  const knownIds = new Set(plan.rows.map((row) => row.id));
  const rows = plan.rows.map((row) => {
    const found = parsed.entries.get(row.id);
    if (!found) {
      return {
        id: row.id,
        category: row.category,
        mappingStatus: row.mappingStatus,
        status: 'missing',
        evidence: '',
        requirement: row.requirement,
        authority: null,
        artifact: null,
        sha256: null,
        planDigest: null,
        requiredAuthority: row.requiredAuthority ?? null,
      };
    }
    let status = found.status;
    if (status === 'pass' && !found.evidence) status = 'invalid';
    let requiredAuthority = null;
    if (row.requiredAuthority !== undefined) {
      const required = String(row.requiredAuthority).trim().toLowerCase();
      if (!EVIDENCE_AUTHORITY_RANK.has(required)) {
        parsed.errors.push(`row ${row.id}: unknown requiredAuthority ${JSON.stringify(row.requiredAuthority)}`);
      } else {
        requiredAuthority = required;
        if (status === 'pass') {
          if (!found.authority) {
            status = 'invalid';
            parsed.errors.push(`row ${row.id}: PASS evidence has no authority but requires ${required}`);
          } else if (authorityRank(found.authority) < authorityRank(required)) {
            status = 'invalid';
            parsed.errors.push(`row ${row.id}: authority ${found.authority} is weaker than required ${required}`);
          }
        }
      }
    }
    return {
      id: row.id,
      category: row.category,
      mappingStatus: row.mappingStatus,
      status,
      evidence: found.evidence,
      requirement: row.requirement,
      authority: found.authority,
      artifact: found.artifact,
      sha256: found.sha256,
      planDigest: found.planDigest,
      requiredAuthority,
    };
  });
  const unplanned = [...parsed.entries.keys()].filter((id) => !knownIds.has(id)).sort();
  const parseErrors = [...parsed.errors].sort();
  const summary = { total: rows.length, pass: 0, fail: 0, blocked: 0, missing: 0, invalid: 0, pending: 0, unplanned: unplanned.length };
  for (const row of rows) summary[row.status] = (summary[row.status] ?? 0) + 1;
  const achieved = planErrors.length === 0
    && parseErrors.length === 0
    && rows.length > 0
    && unplanned.length === 0
    && rows.every((row) => row.status === 'pass');
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: PARITY_COMPARISON_KIND,
    achieved,
    result: achieved ? 'PARITY ACHIEVED' : 'NOT ACHIEVED',
    planDigest: digest,
    planErrors,
    mod: plan.mod ?? null,
    summary,
    rows,
    unplanned,
    parseErrors,
  };
}

function evidenceCell(row) {
  const meta = [
    row.authority ? `authority=${row.authority}` : '',
    row.artifact ? `artifact=${row.artifact}` : '',
    row.sha256 ? `sha256=${row.sha256}` : '',
    row.planDigest ? `plan=${row.planDigest}` : '',
  ].filter(Boolean);
  const prefix = meta.length ? `[${meta.join(' ')}] ` : '';
  return `${prefix}${row.evidence || '(none)'}`;
}

export function compareParityToText(result) {
  const lines = [
    `# Parity Comparison: ${result.mod?.name ?? result.mod?.id ?? 'unknown'} (${result.mod?.id ?? 'unknown'}) ${result.mod?.version ?? ''}`.trim(),
    '',
    `Result: ${result.result}`,
    `Plan digest: ${result.planDigest}`,
    `Rows: total=${result.summary.total} pass=${result.summary.pass} fail=${result.summary.fail} blocked=${result.summary.blocked} missing=${result.summary.missing} invalid=${result.summary.invalid} pending=${result.summary.pending} unplanned=${result.summary.unplanned}`,
    '',
    '| ID | Category | Status | Evidence |',
    '| --- | --- | --- | --- |',
  ];
  for (const row of result.rows) {
    lines.push(`| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.status)} | ${markdownCell(evidenceCell(row))} |`);
  }
  if (result.planErrors?.length) {
    lines.push('', 'Plan validation errors:', ...result.planErrors.map((e) => `- ${e}`));
  }
  if (result.unplanned.length) {
    lines.push('', `Unplanned evidence ids: ${result.unplanned.join(', ')}`);
  }
  if (result.parseErrors.length) {
    lines.push('', 'Evidence parse errors:', ...result.parseErrors.map((e) => `- ${e}`));
  }
  return `${lines.join('\n')}\n`;
}

export function buildReport(input, options = {}) {
  const inspection = inspectMod(input);
  const mapping = mapJavaToHorizon(inspection);
  const classification = classifyInspection(inspection, mapping);
  const plan = createParityPlan(inspection, mapping, options);
  return { inspection, mapping, classification, plan };
}

export function renderReport(parts) {
  const { inspection, mapping, classification, plan } = parts;
  const metadata = inspection.metadata ?? {};
  const license = classifyLicense(metadata.license);
  const portedFrom = normalizePortedFrom(metadata.portedFrom);
  const content = inspection.content ?? { assets: { total: 0, byCategory: {}, namespaces: [] }, data: { total: 0, byCategory: {}, namespaces: [] } };
  const deps = sortedObjectEntries(metadata.depends ?? {}).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ') || 'none';
  const mixinTargets = (inspection.mixins ?? []).reduce((sum, config) => sum + (config.mixins?.length ?? 0), 0);
  const assetCats = categorySummary(content.assets?.byCategory) || 'none';
  const dataCats = categorySummary(content.data?.byCategory) || 'none';
  const lines = [
    `# Horizon Port Report: ${metadata.name ?? 'unknown'} (${metadata.id ?? 'unknown'}) ${metadata.version ?? ''}`.trim(),
    '',
    '## Source',
    `- Loader: ${metadata.loader ?? 'unknown'}`,
    `- Manifest: ${metadata.manifestPath ?? 'none'}`,
    `- License: ${metadata.license ?? 'unknown'}`,
    `- Licence tier: ${license.tier} (${license.label})`,
    `- Allowed evidence: ${license.evidenceSources.join(', ')}`,
    `- Publication gate: ${license.publication}`,
    `- Clean-room: ${license.cleanRoom ? 'required' : 'not required for this licence tier'}`,
    `- Ported from: ${portedFrom ? Object.entries(portedFrom).map(([key, value]) => `${key}=${value}`).join(', ') : 'missing from horizon-mod.toml (required fields: id, version, license, url)'}`,
    `- Environment: ${metadata.environment ?? 'unknown'}`,
    `- Dependencies: ${deps}`,
    `- Input type: ${inspection.sourceType}`,
    `- Resource root: ${inspection.resourceRoot}`,
    '',
    '## Classification',
    `- Result: ${classification.classification}`,
    `- Score: ${classification.score}`,
    `- Counts: supported=${classification.counts.supported}, partial=${classification.counts.partial}, unsupported=${classification.counts.unsupported}, blocking=${classification.counts.blocking}, total=${classification.counts.total}`,
    ...classification.reasons.map((reason) => `- Reason: ${reason}`),
    '',
    '## Inventory',
    `- Java files: ${inspection.source?.javaFiles ?? 0}`,
    `- Kotlin files: ${inspection.source?.kotlinFiles ?? 0}`,
    `- Class/source files scanned: ${inspection.classes?.total ?? 0}`,
    `- Mixin configs: ${(inspection.mixins ?? []).length} (declared mixin targets: ${mixinTargets})`,
    `- Assets: ${content.assets?.total ?? 0} (namespaces: ${(content.assets?.namespaces ?? []).join(', ') || 'none'}; categories: ${assetCats})`,
    `- Data: ${content.data?.total ?? 0} (namespaces: ${(content.data?.namespaces ?? []).join(', ') || 'none'}; categories: ${dataCats})`,
    '',
    '## API Mapping',
    '| ID | Category | Status | Java source | Horizon target | Count |',
    '| --- | --- | --- | --- | --- | --- |',
    ...mapping.mappings.map((m) => `| ${markdownCell(m.id)} | ${markdownCell(m.category)} | ${markdownCell(m.status)} | ${markdownCell(m.java)} | ${markdownCell(m.horizon)} | ${m.count} |`),
    '',
    '## Horizon Hook Reference',
    `- Source: ${HOOK_SOURCE.repository} @ ${HOOK_SOURCE.commit}`,
    `- Catalog: ${HOOK_SUMMARY.sourceFiles} hook source files, ${HOOK_SUMMARY.hookDeclarations} hook declarations; ${HOOK_SUMMARY.withNeoForgeCounterpart} declare a NeoForge counterpart`,
    `- Verified mapping groups: ${HOOK_SUMMARY.groupedFamilies} families covering ${HOOK_SUMMARY.groupedHooks} hooks; call listHookMappings() for the table`,
    `- NeoForge counterparts: ${HOOK_SOURCE.neoforgeCounterpartsPath}`,
    '',
    '## Parity Plan',
    `- Rows: ${plan.summary.total} (supported=${plan.summary.byMappingStatus.supported}, partial=${plan.summary.byMappingStatus.partial}, unsupported=${plan.summary.byMappingStatus.unsupported})`,
    '| ID | Category | Mapping | Requirement |',
    '| --- | --- | --- | --- |',
    ...plan.rows.map((row) => `| ${markdownCell(row.id)} | ${markdownCell(row.category)} | ${markdownCell(row.mappingStatus)} | ${markdownCell(row.requirement)} |`),
    '',
    '## Next Steps',
    `- Review the licence gate in docs/policy.md (tier ${license.tier}) before converting code, and record ported_from in horizon-mod.toml.`,
    '- Run `horizon-port extract <input> --out <dir>` to carry over content files.',
    '- Run `horizon-port parity plan <input> --out <plan.json>` and record evidence for every row.',
    '- Follow skills/triage, skills/convert, skills/build-verify and skills/parity.',
    '',
  ];
  return lines.join('\n');
}

export function reportMod(input, options = {}) {
  return renderReport(buildReport(input, options));
}

export function generateUpgradeParityPlan(beforeInspection = {}, upgradeResult = {}, options = {}) {
  const rows = [];
  const modId = upgradeResult?.manifestUpgrade?.target?.target
    ? (beforeInspection?.manifest?.id ?? beforeInspection?.metadata?.id ?? 'horizon_mod')
    : 'horizon_mod';
  const targetVersion = upgradeResult?.manifestUpgrade?.target?.target ?? options.targetHorizon ?? '26.3';

  rows.push({
    id: 'upgrade-manifest-layout',
    category: 'manifest-upgrade',
    mappingStatus: 'supported',
    requirement: `Upgrade Horizon mod manifest and layout to target version ${targetVersion}`,
    horizonTarget: `horizon-mod.toml api = "${upgradeResult?.manifestUpgrade?.targetApi ?? '0.2'}"`,
    verification: 'validateHmodLayout() passes and upgraded manifest preserves ported_from',
    originalEvidence: [`target:${targetVersion}`],
  });

  const scrapped = Array.isArray(upgradeResult?.manifestUpgrade?.scrappedFiles)
    ? [...upgradeResult.manifestUpgrade.scrappedFiles].sort(comparePaths)
    : [];
  for (const file of scrapped) {
    rows.push({
      id: `scrapped-${file.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      category: 'retired-layout',
      mappingStatus: 'supported',
      requirement: `Scrap retired file ${file} and replace with target Horizon layout`,
      horizonTarget: 'horizon-mod.toml [native] table',
      verification: `Confirm ${file} is absent from upgraded output`,
      originalEvidence: [file],
    });
  }

  const applied = Array.isArray(upgradeResult?.appliedRules) ? upgradeResult.appliedRules : [];
  applied.forEach((rule, idx) => {
    const id = `rewrite-${idx + 1}-${String(rule.ruleId ?? 'rule').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    rows.push({
      id,
      category: 'rewrite-rule',
      mappingStatus: 'supported',
      requirement: rule.detail ?? `Apply rewrite rule ${rule.ruleId}`,
      horizonTarget: `${rule.path ?? 'src/'} (${rule.ruleId ?? 'rewrite'})`,
      verification: 'Verify rebuilt mod matches pre-upgrade scenario behavior',
      originalEvidence: [`${rule.path ?? 'src/'}:${rule.ruleId ?? 'rewrite'}`],
    });
  });

  const handoff = Array.isArray(upgradeResult?.handoffItems) ? upgradeResult.handoffItems : [];
  handoff.forEach((item, idx) => {
    rows.push({
      id: `handoff-${idx + 1}-${String(item.id ?? 'item').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      category: 'unresolved-handoff',
      mappingStatus: 'partial',
      requirement: item.reason ?? `Resolve handoff item ${item.id}`,
      horizonTarget: item.path ?? 'HANDOFF.json',
      verification: 'Manual or agent refactor verified with build/fits and scenario test',
      originalEvidence: [`handoff:${item.id ?? idx + 1}`],
    });
  });

  rows.push({
    id: 'upgrade-perf-threshold',
    category: 'performance',
    mappingStatus: 'partial',
    requirement: 'Confirm upgraded mod meets /modprofile or external tick-time threshold',
    horizonTarget: 'modprofile compare (native) or external benchmark (Wasm)',
    verification: 'No hook regresses beyond configured regressionThresholdPct',
    originalEvidence: ['modprofile:before-after'],
  });

  const byMappingStatus = { supported: 0, partial: 0, unsupported: 0 };
  for (const row of rows) {
    byMappingStatus[row.mappingStatus] += 1;
  }

  const plan = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: 'horizon-port-parity-plan',
    mod: {
      id: modId,
      name: beforeInspection?.manifest?.name ?? beforeInspection?.metadata?.name ?? modId,
      version: beforeInspection?.manifest?.version ?? beforeInspection?.metadata?.version ?? '0.0.0',
      loader: 'horizon',
      license: beforeInspection?.manifest?.license ?? beforeInspection?.metadata?.license ?? 'unknown',
      manifest: 'horizon-mod.toml',
    },
    classification: upgradeResult?.conversionStatus === 'automatic' ? 'Works' : 'Partly',
    targetHorizon: targetVersion,
    rows,
    summary: {
      total: rows.length,
      byMappingStatus,
    },
  };
  plan.planDigest = planDigest(plan);
  return plan;
}

