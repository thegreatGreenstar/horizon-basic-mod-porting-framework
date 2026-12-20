// Historical Minecraft era detection, shared target-version resolution,
// and deterministic multi-hop upgrade planner (pre-1.21 -> target Horizon).
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

export const MC_ERA_SCHEMA_VERSION = 1;

export const MC_ERAS = Object.freeze([
  'pre-1.6',
  '1.6-1.12.2',
  '1.13-1.16.5',
  '1.17-1.20.4',
  '1.20.5-1.20.6',
  '1.21-26.2',
  '26.3',
]);

export const DEFAULT_TARGET_HORIZON_VERSIONS = Object.freeze(['26.3']);

const ERA_ORDER = Object.freeze(new Map(MC_ERAS.map((era, idx) => [era, idx])));

const SNAPSHOT_RE = /^\d{2}w\d{2}[a-z]$/i;
const PRERELEASE_RE = /-(?:pre|rc|snapshot|alpha|beta|nightly)/i;
const NIGHTLY_LABEL_RE = /(?:^|[-_.])(?:nightly|snapshot|alpha|beta|pre|rc|dev|canary)(?:$|[-_.\d])/i;
const SEMVER_MC_RE = /\b(\d+)\.(\d+)(?:\.(\d+))?(?:-(?:pre|rc|snapshot)[\w.-]*)?\b/gi;
const PACK_FORMAT_TO_ERA = Object.freeze([
  { min: 1, max: 3, era: '1.6-1.12.2', versionHint: '1.12.2' },
  { min: 4, max: 6, era: '1.13-1.16.5', versionHint: '1.16.5' },
  { min: 7, max: 22, era: '1.17-1.20.4', versionHint: '1.20.4' },
  { min: 23, max: 32, era: '1.20.5-1.20.6', versionHint: '1.20.6' },
  { min: 33, max: 96, era: '1.21-26.2', versionHint: '1.21.1' },
  { min: 97, max: 999, era: '26.3', versionHint: '26.3' },
]);

const HOP_DEFS = Object.freeze([
  {
    id: 'flattening-1.13',
    fromEraMax: '1.6-1.12.2',
    title: 'Pre-1.13 Flattening (numeric IDs, metadata, OreDictionary, .lang)',
    steps: [
      'Map legacy numeric block/item IDs and 4-bit damage metadata to flat namespaced IDs.',
      'Convert OreDictionary entries to JSON item/block tags.',
      'Convert key=value .lang files to JSON language files.',
    ],
    advisory: 'Combat cooldowns (1.9), swimming/water physics (1.13), and removed vanilla mechanics require manual parity review.',
  },
  {
    id: 'worldgen-api-1.17-1.20',
    fromEraMax: '1.13-1.16.5',
    title: '1.13-1.16.5 to 1.17-1.20.4 API, package & world-height migration',
    steps: [
      'Rewrite legacy class/package names (World -> Level, TileEntity -> BlockEntity, EntityPlayer -> Player).',
      'Audit world height assumptions (0..255 -> -64..319 introduced in 1.18).',
      'Migrate Java 8 bytecode/API idioms toward modern Java/Horizon contracts.',
    ],
    advisory: 'World height expansion (-64..319 in 1.18) and biome/worldgen noise changes alter terrain behavior.',
  },
  {
    id: 'data-components-1.20.5',
    fromEraMax: '1.17-1.20.4',
    title: '1.20.4 to 1.20.5+ Item NBT to Data Components',
    steps: [
      'Convert item {tag:{...}} NBT into structured Data Components (custom_name, enchantments, custom_data).',
      'Update recipe result shapes, loot functions, and command item syntax for Data Components.',
    ],
    advisory: 'Custom NBT semantics without a vanilla component mapping fall back to minecraft:custom_data and need review.',
  },
  {
    id: 'plural-folders-1.21',
    fromEraMax: '1.20.5-1.20.6',
    title: '1.20.6 to 1.21+ plural-to-singular data folders',
    steps: [
      'Rename plural data pack folders (recipes, loot_tables, advancements, tags/items, etc.) to singular equivalents.',
      'Verify 26.1+ de-obfuscation boundary where applicable.',
    ],
    advisory: 'Data pack folder renames are deterministic; custom loader event names still map to Horizon hooks.',
  },
  {
    id: 'horizon-target',
    fromEraMax: '26.3',
    title: 'Target Horizon API 0.2 & content layout lowering',
    steps: [
      'Target Horizon content layout under data/<id>/horizon/ and Rust Hooks/Parts.',
      'Emit deterministic parity plan rows covering any era-delta advisories.',
    ],
    advisory: 'Pre-1.21 JARs never run directly on Horizon launcher without completing the upgrade pipeline.',
  },
]);

export function isStableVersion(version) {
  if (typeof version !== 'string') return false;
  const trimmed = version.trim();
  if (!trimmed) return false;
  if (SNAPSHOT_RE.test(trimmed)) return false;
  if (NIGHTLY_LABEL_RE.test(trimmed)) return false;
  return /^\d+\.\d+(?:\.\d+)?$/.test(trimmed);
}

export function parseMcVersion(version) {
  if (typeof version !== 'string') return null;
  const trimmed = version.trim();
  if (!trimmed) return null;
  if (SNAPSHOT_RE.test(trimmed)) {
    return { raw: trimmed, major: null, minor: null, patch: null, snapshot: true, prerelease: true };
  }
  const m = trimmed.match(/^(\d+)\.(\d+)(?:\.(\d+))?(.*)$/);
  if (!m) return null;
  const rest = m[4] || '';
  return {
    raw: trimmed,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: m[3] ? Number(m[3]) : 0,
    snapshot: false,
    prerelease: PRERELEASE_RE.test(rest) || (rest.length > 0 && !/^\s*$/.test(rest)),
  };
}

export function compareMcVersions(a, b) {
  const pa = parseMcVersion(a);
  const pb = parseMcVersion(b);
  if (!pa && !pb) return String(a).localeCompare(String(b));
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.snapshot && pb.snapshot) return pa.raw.localeCompare(pb.raw);
  if (pa.snapshot) return -1;
  if (pb.snapshot) return 1;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease !== pb.prerelease) return pa.prerelease ? -1 : 1;
  return pa.raw.localeCompare(pb.raw);
}

export function eraForVersion(version) {
  const parsed = parseMcVersion(version);
  if (!parsed || parsed.snapshot) return null;
  const { major, minor, patch } = parsed;
  if (major >= 26) {
    if (major === 26 && minor < 3) return '1.21-26.2';
    return '26.3';
  }
  if (major !== 1) return null;
  if (minor <= 5) return 'pre-1.6';
  if (minor <= 12) return '1.6-1.12.2';
  if (minor <= 16) return '1.13-1.16.5';
  if (minor < 20 || (minor === 20 && patch <= 4)) return '1.17-1.20.4';
  if (minor === 20 && patch <= 6) return '1.20.5-1.20.6';
  return '1.21-26.2';
}

function eraForMajorClassVersion(majorVersion) {
  if (!Number.isInteger(majorVersion)) return null;
  if (majorVersion <= 50) return 'pre-1.6';
  if (majorVersion === 51) return '1.6-1.12.2';
  if (majorVersion === 52) return '1.13-1.16.5';
  if (majorVersion === 60 || majorVersion === 61) return '1.17-1.20.4';
  if (majorVersion === 65) return '1.21-26.2';
  if (majorVersion >= 69) return '26.3';
  return null;
}

function eraForPackFormat(packFormat) {
  if (!Number.isInteger(packFormat)) return null;
  for (const row of PACK_FORMAT_TO_ERA) {
    if (packFormat >= row.min && packFormat <= row.max) return row.era;
  }
  return null;
}

function extractDeclaredVersions(inspection) {
  const found = [];
  const push = (val) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed) return;
    if (SNAPSHOT_RE.test(trimmed)) {
      found.push(trimmed);
      return;
    }
    const matches = [...trimmed.matchAll(SEMVER_MC_RE)];
    for (const m of matches) {
      found.push(m[0]);
    }
  };

  const deps = inspection?.metadata?.dependencies ?? [];
  for (const dep of deps) {
    if (typeof dep?.id === 'string' && /^(?:minecraft|mc)$/i.test(dep.id)) {
      if (typeof dep.version === 'string') push(dep.version);
      if (Array.isArray(dep.versions)) dep.versions.forEach(push);
      if (typeof dep.range === 'string') push(dep.range);
    }
  }
  if (inspection?.metadata?.minecraftVersion) push(inspection.metadata.minecraftVersion);
  return [...new Set(found)].sort(compareMcVersions);
}

function detectObfuscationScheme(inspection, era) {
  const obf = inspection?.classes?.bytecode?.obfuscation;
  const prefixes = inspection?.classes?.bytecode?.packagePrefixes ?? [];
  if (prefixes.some((p) => p.includes('calamus'))) return 'calamus';
  if (obf) {
    if (obf.intermediary > 0) return 'intermediary';
    if (obf.srg > 0) return 'mcp-srg';
    if (obf.unobfuscated > 0 && era === '26.3') return 'unobfuscated';
    if (obf.unobfuscated > 0) return 'mojmap';
  }
  if (era === '26.3') return 'unobfuscated';
  if (era === 'pre-1.6' || era === '1.6-1.12.2') return 'mcp-srg';
  if (era === '1.13-1.16.5') return 'mcp-srg';
  if (era === '1.17-1.20.4' || era === '1.20.5-1.20.6') return 'intermediary';
  return 'obfuscated';
}

export function detectMinecraftEra(inspection, options = {}) {
  const signals = [];
  let era = null;
  let version = null;
  let confidence = 'inferred';
  const declaredVersions = extractDeclaredVersions(inspection);

  if (options.fromMc && typeof options.fromMc === 'string') {
    const override = options.fromMc.trim();
    const overrideEra = eraForVersion(override);
    signals.push({ kind: 'explicit-override', value: override });
    version = override;
    era = overrideEra ?? '1.6-1.12.2';
    confidence = overrideEra ? 'explicit' : 'inferred';
  } else if (declaredVersions.length > 0) {
    const stableDeclared = declaredVersions.filter((v) => !SNAPSHOT_RE.test(v) && !PRERELEASE_RE.test(v));
    const chosen = stableDeclared.length > 0
      ? stableDeclared[stableDeclared.length - 1]
      : declaredVersions[declaredVersions.length - 1];
    version = chosen;
    const mappedEra = eraForVersion(chosen);
    signals.push({ kind: 'manifest-dependency', value: chosen });
    if (mappedEra && !SNAPSHOT_RE.test(chosen) && !PRERELEASE_RE.test(chosen)) {
      era = mappedEra;
      confidence = 'declared';
    } else if (mappedEra) {
      era = mappedEra;
      confidence = 'inferred';
    }
  }

  const packFormat = options.packFormat ?? inspection?.packFormat ?? inspection?.pack?.packFormat ?? null;
  if (Number.isInteger(packFormat)) {
    const pfEra = eraForPackFormat(packFormat);
    signals.push({ kind: 'pack-format', value: packFormat, era: pfEra });
    if (!era && pfEra) era = pfEra;
  }

  const cfVersion = inspection?.classes?.bytecode?.classfileVersion ?? null;
  const maxMajor = cfVersion?.max ?? options.classfileMajorVersion ?? null;
  if (Number.isInteger(maxMajor)) {
    const cfEra = eraForMajorClassVersion(maxMajor);
    signals.push({ kind: 'classfile-major-version', value: maxMajor, era: cfEra });
    if (!era && cfEra) era = cfEra;
  }

  const prefixes = inspection?.classes?.bytecode?.packagePrefixes ?? [];
  if (prefixes.length > 0) {
    signals.push({ kind: 'package-prefixes', value: [...prefixes].sort() });
    if (!era) {
      if (prefixes.includes('cpw/mods/fml/') || prefixes.includes('net/minecraft/block/state/') || prefixes.includes('net/minecraft/tileentity/')) {
        era = '1.6-1.12.2';
      } else if (prefixes.includes('net/minecraft/util/math/')) {
        era = '1.13-1.16.5';
      } else if (prefixes.includes('net/minecraft/world/level/') || prefixes.includes('net/minecraft/core/')) {
        era = '1.17-1.20.4';
      }
    }
  }

  if (!era) {
    era = '1.6-1.12.2';
    signals.push({ kind: 'fallback', value: 'unknown-source-era' });
  }

  const obfuscation = detectObfuscationScheme(inspection, era);
  const supportedVersions = declaredVersions.length > 0
    ? declaredVersions
    : (version ? [version] : []);

  return {
    schemaVersion: MC_ERA_SCHEMA_VERSION,
    era,
    version,
    confidence,
    obfuscation,
    supportedVersions,
    signals,
    requiresUpgrade: ERA_ORDER.get(era) < ERA_ORDER.get('1.21-26.2'),
  };
}

export function resolveTargetVersion(modSupportedVersions = [], horizonSupportedVersions = [], options = {}) {
  const explicitTarget = options.targetHorizon ?? options.targetMc ?? null;
  if (explicitTarget && typeof explicitTarget === 'string' && explicitTarget.trim()) {
    const target = explicitTarget.trim();
    return {
      schemaVersion: MC_ERA_SCHEMA_VERSION,
      target,
      reason: 'explicit',
      era: eraForVersion(target) ?? '26.3',
      isStable: isStableVersion(target),
      consideredHorizonVersions: [...new Set((horizonSupportedVersions ?? []).filter(Boolean))].sort(compareMcVersions),
      consideredModVersions: [...new Set((modSupportedVersions ?? []).filter(Boolean))].sort(compareMcVersions),
    };
  }

  const allowUnstable = Boolean(options.allowUnstable);
  const modList = [...new Set((modSupportedVersions ?? []).filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))]
    .sort(compareMcVersions);
  const rawHorizon = [...new Set((horizonSupportedVersions ?? []).filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))]
    .sort(compareMcVersions);
  const horizonPool = rawHorizon.length > 0 ? rawHorizon : [...DEFAULT_TARGET_HORIZON_VERSIONS];
  const eligibleHorizon = allowUnstable ? horizonPool : horizonPool.filter(isStableVersion);
  const finalHorizonPool = eligibleHorizon.length > 0 ? eligibleHorizon : [...DEFAULT_TARGET_HORIZON_VERSIONS];

  const modSet = new Set(modList);
  const shared = finalHorizonPool.filter((v) => modSet.has(v)).sort(compareMcVersions);
  if (shared.length > 0) {
    const target = shared[shared.length - 1];
    return {
      schemaVersion: MC_ERA_SCHEMA_VERSION,
      target,
      reason: 'latest-shared',
      era: eraForVersion(target) ?? '26.3',
      isStable: isStableVersion(target),
      consideredHorizonVersions: finalHorizonPool,
      consideredModVersions: modList,
    };
  }

  const target = finalHorizonPool[finalHorizonPool.length - 1];
  return {
    schemaVersion: MC_ERA_SCHEMA_VERSION,
    target,
    reason: 'latest-stable-horizon',
    era: eraForVersion(target) ?? '26.3',
    isStable: isStableVersion(target),
    consideredHorizonVersions: finalHorizonPool,
    consideredModVersions: modList,
  };
}

export function planVersionUpgradeHops(eraInfo, targetResolution) {
  const sourceEra = eraInfo?.era ?? '1.6-1.12.2';
  const targetVersion = targetResolution?.target ?? '26.3';
  const targetEra = targetResolution?.era ?? eraForVersion(targetVersion) ?? '26.3';
  const sourceIdx = ERA_ORDER.get(sourceEra) ?? 1;
  const targetIdx = ERA_ORDER.get(targetEra) ?? ERA_ORDER.get('26.3');

  const hops = [];
  const advisories = [];

  for (const def of HOP_DEFS) {
    const maxIdx = ERA_ORDER.get(def.fromEraMax) ?? 0;
    if (def.id === 'horizon-target' || (sourceIdx <= maxIdx && targetIdx > maxIdx)) {
      hops.push({
        id: def.id,
        title: def.title,
        steps: [...def.steps],
        advisory: def.advisory,
      });
      if (def.id !== 'horizon-target' || sourceIdx < ERA_ORDER.get('1.21-26.2')) {
        advisories.push(def.advisory);
      }
    }
  }

  return {
    schemaVersion: MC_ERA_SCHEMA_VERSION,
    sourceEra,
    sourceVersion: eraInfo?.version ?? null,
    confidence: eraInfo?.confidence ?? 'inferred',
    obfuscation: eraInfo?.obfuscation ?? 'obfuscated',
    targetVersion,
    targetEra,
    targetReason: targetResolution?.reason ?? 'latest-stable-horizon',
    hops,
    advisories,
    requiresUpgrade: hops.some((h) => h.id !== 'horizon-target'),
  };
}
