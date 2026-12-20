// Pure-JS deterministic Minecraft 26.2 -> 26.3 data pack worldgen upgrader.
// Implements the rewrite rules documented in [HORIZON-DATAPACK-UPGRADE]
// independently in JavaScript with zero external dependencies.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { materialize, resolveArchiveLimits } from './archive.mjs';
import { DATAPACK_TARGET_PACK_FORMAT, inspectDataPack } from './datapack.mjs';
import { evaluateTranspileGate } from './transpile.mjs';
import { comparePaths, exists, readText, relative, walkFiles } from './shared.mjs';

export const DATAPACK_UPGRADE_SCHEMA_VERSION = 1;
export const DATAPACK_UPGRADE_KIND = 'horizon-port-datapack-upgrade';

export const MAX_NORMAL_NOISE_OCTAVES = 32;

const Y_DEPENDENT_TYPES = new Set([
  'minecraft:y_clamped_gradient',
  'minecraft:gradient',
  'minecraft:noise',
  'minecraft:shifted_noise',
  'minecraft:old_blended_noise',
  'minecraft:weird_scaled_sampler',
  'minecraft:beardifier',
  'minecraft:end_islands',
  'minecraft:end_outer_islands',
  'y_clamped_gradient',
  'gradient',
  'noise',
  'shifted_noise',
  'old_blended_noise',
  'weird_scaled_sampler',
  'beardifier',
  'end_islands',
  'end_outer_islands',
]);

const KNOWN_DENSITY_TYPES = new Set([
  'minecraft:abs',
  'minecraft:add',
  'minecraft:beardifier',
  'minecraft:blend_alpha',
  'minecraft:blend_density',
  'minecraft:blend_offset',
  'minecraft:cache',
  'minecraft:cache_2d',
  'minecraft:cache_all_in_cell',
  'minecraft:cache_once',
  'minecraft:clamp',
  'minecraft:constant',
  'minecraft:cube',
  'minecraft:end_islands',
  'minecraft:end_outer_islands',
  'minecraft:find_top_surface',
  'minecraft:flat_cache',
  'minecraft:gradient',
  'minecraft:half_negative',
  'minecraft:interpolated',
  'minecraft:invert',
  'minecraft:max',
  'minecraft:min',
  'minecraft:mul',
  'minecraft:noise',
  'minecraft:old_blended_noise',
  'minecraft:quarter_negative',
  'minecraft:range_choice',
  'minecraft:reciprocal',
  'minecraft:shift',
  'minecraft:shift_a',
  'minecraft:shift_b',
  'minecraft:shifted_noise',
  'minecraft:slice',
  'minecraft:spline',
  'minecraft:square',
  'minecraft:squeeze',
  'minecraft:weird_scaled_sampler',
  'minecraft:y_clamped_gradient',
]);

function normalizeTypeId(type) {
  if (typeof type !== 'string') return '';
  const trimmed = type.trim();
  if (!trimmed) return '';
  return trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function makeVerdict(status, value, { notFaithful = [], leftAsIs = [], notes = [] } = {}) {
  return {
    status,
    value,
    notFaithful,
    leftAsIs,
    notes,
  };
}

/**
 * Upgrade pack.mcmeta to Horizon target pack_format (121).
 */
export function upgradePackMcmetaJson(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return makeVerdict('leftAsIs', json, { leftAsIs: ['pack.mcmeta is not a JSON object'] });
  }
  const pack = json.pack && typeof json.pack === 'object' && !Array.isArray(json.pack) ? { ...json.pack } : {};
  const changed = pack.pack_format !== DATAPACK_TARGET_PACK_FORMAT;
  pack.pack_format = DATAPACK_TARGET_PACK_FORMAT;
  const out = { ...json, pack };
  return makeVerdict(changed ? 'rewritten' : 'leftAsIs', out, {
    notes: changed ? [`Set pack.pack_format to ${DATAPACK_TARGET_PACK_FORMAT}`] : [],
  });
}

/**
 * Upgrade a 26.2 NormalNoise JSON definition ({ firstOctave, amplitudes })
 * to the 26.3 schema ({ base_octave, octave_count, amplitude_modifiers, base_amplitude }).
 * Uses vanilla NormalNoise.createParity expected-deviation scaling:
 *   expectedDeviation(span) = 0.1 * (1 + 1 / span)
 *   valueFactor = (1 / 6) / expectedDeviation(span)
 */
export function upgradeNoiseJson(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return makeVerdict('leftAsIs', json, { leftAsIs: ['noise definition is not a JSON object'] });
  }
  if (Object.prototype.hasOwnProperty.call(json, 'base_octave')
    && Object.prototype.hasOwnProperty.call(json, 'octave_count')
    && !Object.prototype.hasOwnProperty.call(json, 'firstOctave')
    && !Object.prototype.hasOwnProperty.call(json, 'amplitudes')) {
    return makeVerdict('leftAsIs', json, { notes: ['Already in 26.3 noise format'] });
  }
  if (typeof json.firstOctave !== 'number' || !Array.isArray(json.amplitudes)) {
    return makeVerdict('leftAsIs', json, { leftAsIs: ['Missing numeric firstOctave or array amplitudes'] });
  }

  const notFaithful = [];
  const amplitudes = json.amplitudes.map((a) => (typeof a === 'number' && Number.isFinite(a) ? a : 0));
  if (amplitudes.length > MAX_NORMAL_NOISE_OCTAVES) {
    notFaithful.push(`octave_count ${amplitudes.length} exceeds 32-octave parity limit`);
  }
  if (amplitudes.some((a) => a < 0)) {
    notFaithful.push('negative amplitude cannot be represented faithfully in 26.3 noise schema');
  }

  let firstNonZero = -1;
  let lastNonZero = -1;
  for (let i = 0; i < amplitudes.length; i += 1) {
    if (amplitudes[i] !== 0) {
      if (firstNonZero === -1) firstNonZero = i;
      lastNonZero = i;
    }
  }

  let baseAmplitude = 0;
  let amplitudeModifiers = amplitudes.map(() => 0);
  if (firstNonZero !== -1) {
    const span = lastNonZero - firstNonZero + 1;
    const expectedDeviation = 0.1 * (1 + 1 / span);
    const valueFactor = (1 / 6) / expectedDeviation;
    let maxAbs = 0;
    for (const a of amplitudes) {
      if (Math.abs(a) > maxAbs) maxAbs = Math.abs(a);
    }
    baseAmplitude = valueFactor * maxAbs;
    amplitudeModifiers = amplitudes.map((a) => (maxAbs === 0 ? 0 : a / maxAbs));
  }

  const upgraded = {
    base_octave: Math.trunc(json.firstOctave),
    octave_count: amplitudes.length,
    amplitude_modifiers: amplitudeModifiers,
    base_amplitude: baseAmplitude,
  };
  return makeVerdict(notFaithful.length > 0 ? 'notFaithful' : 'rewritten', upgraded, {
    notFaithful,
    notes: ['Converted NormalNoise firstOctave/amplitudes using NormalNoise.createParity scaling'],
  });
}

function isYDependent(node, seen = new WeakSet()) {
  if (!node || typeof node !== 'object') return false;
  if (seen.has(node)) return false;
  seen.add(node);
  if (Array.isArray(node)) return node.some((item) => isYDependent(item, seen));
  const type = normalizeTypeId(node.type);
  if (type === 'minecraft:gradient' && node.axis && node.axis !== 'y') {
    return false;
  }
  if (Y_DEPENDENT_TYPES.has(type)) {
    if (type === 'minecraft:noise' && node.y_scale === 0) return false;
    if (type === 'minecraft:shifted_noise' && node.y_scale === 0 && !isYDependent(node.shift_y, seen)) {
      return false;
    }
    return true;
  }
  for (const [key, val] of Object.entries(node)) {
    if (key === 'type') continue;
    if (isYDependent(val, seen)) return true;
  }
  return false;
}

/**
 * Upgrade a 26.2 density function JSON tree to 26.3 schema.
 * Options: { cellSizeXz = 4, cellSizeY = 4 } derived from owning noise_settings.
 */
export function upgradeDensityFunctionJson(node, options = {}) {
  const cellSizeXz = options.cellSizeXz ?? 4;
  const cellSizeY = options.cellSizeY ?? 4;
  const notFaithful = [];
  const leftAsIs = [];
  let changed = false;
  const active = new WeakSet();

  function walk(value) {
    if (value === null || typeof value !== 'object') return value;
    if (active.has(value)) {
      notFaithful.push('cyclic density function object reference encountered');
      return value;
    }
    active.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map(walk);
      }
      const rawType = typeof value.type === 'string' ? value.type : null;
      if (!rawType) {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
          out[k] = walk(v);
        }
        return out;
      }
      const type = normalizeTypeId(rawType);
      if (!KNOWN_DENSITY_TYPES.has(type)) {
        leftAsIs.push(`unknown density function type "${rawType}"`);
        const out = {};
        for (const [k, v] of Object.entries(value)) {
          out[k] = walk(v);
        }
        return out;
      }

      if (type === 'minecraft:constant') {
        if (typeof value.argument === 'number') {
          changed = true;
          return value.argument;
        }
        return value;
      }

      if (type === 'minecraft:end_islands') {
        changed = true;
        return { ...cloneExcept(value, ['type']), type: 'minecraft:end_outer_islands' };
      }

      if (type === 'minecraft:invert') {
        changed = true;
        const input = walk(value.input ?? value.argument);
        return { type: 'minecraft:reciprocal', input };
      }

      if (type === 'minecraft:y_clamped_gradient') {
        changed = true;
        if (value.from_y === value.to_y) {
          notFaithful.push(`y_clamped_gradient has degenerate range from_y == to_y (${value.from_y})`);
        }
        return {
          type: 'minecraft:gradient',
          axis: 'y',
          from_coordinate: value.from_y,
          to_coordinate: value.to_y,
          from_value: value.from_value,
          to_value: value.to_value,
        };
      }

      if (type === 'minecraft:shifted_noise') {
        changed = true;
        return {
          type: 'minecraft:noise',
          noise: value.noise,
          xz_scale: value.xz_scale,
          y_scale: value.y_scale,
          shift_x: walk(value.shift_x ?? 0),
          shift_y: walk(value.shift_y ?? 0),
          shift_z: walk(value.shift_z ?? 0),
        };
      }

      if (type === 'minecraft:flat_cache') {
        changed = true;
        const innerRaw = value.input ?? value.argument;
        const yDep = isYDependent(innerRaw);
        const inner = walk(innerRaw);
        return {
          type: 'minecraft:cache',
          input: yDep
            ? { type: 'minecraft:slice', axis: 'y', at: 0, input: inner }
            : inner,
        };
      }

      if (type === 'minecraft:cache_2d' || type === 'minecraft:cache_once' || type === 'minecraft:cache_all_in_cell') {
        changed = true;
        const innerRaw = value.input ?? value.argument;
        if (type === 'minecraft:cache_2d' && isYDependent(innerRaw)) {
          notFaithful.push('cache_2d over y-dependent density function cannot be faithfully lowered to cache');
        }
        return {
          type: 'minecraft:cache',
          input: walk(innerRaw),
        };
      }

      if (type === 'minecraft:interpolated') {
        changed = true;
        const input = walk(value.input ?? value.argument);
        return {
          type: 'minecraft:interpolated',
          cell_size_xz: value.cell_size_xz ?? cellSizeXz,
          cell_size_y: value.cell_size_y ?? cellSizeY,
          input,
        };
      }

      const out = { type };
      for (const [k, v] of Object.entries(value)) {
        if (k === 'type') continue;
        if (k === 'argument') {
          changed = true;
          out.input = walk(v);
        } else if (k === 'argument1') {
          changed = true;
          out.left = walk(v);
        } else if (k === 'argument2') {
          changed = true;
          out.right = walk(v);
        } else {
          out[k] = walk(v);
        }
      }
      return out;
    } finally {
      active.delete(value);
    }
  }

  const upgraded = walk(node);
  const status = notFaithful.length > 0
    ? 'notFaithful'
    : (changed ? 'rewritten' : 'leftAsIs');
  return makeVerdict(status, upgraded, {
    notFaithful: [...new Set(notFaithful)],
    leftAsIs: [...new Set(leftAsIs)],
  });
}

function cloneExcept(obj, keys) {
  const drop = new Set(keys);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!drop.has(k)) out[k] = v;
  }
  return out;
}

/**
 * Upgrade a 26.2 worldgen/noise_settings JSON object to 26.3 schema.
 */
export function upgradeNoiseSettingsJson(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return makeVerdict('leftAsIs', json, { leftAsIs: ['noise_settings is not a JSON object'] });
  }
  const notFaithful = [];
  const leftAsIs = [];
  const notes = [];
  let changed = false;

  const out = { ...json };
  let cellSizeXz = 4;
  let cellSizeY = 4;

  if (out.noise && typeof out.noise === 'object' && !Array.isArray(out.noise)) {
    const noise = { ...out.noise };
    if (typeof noise.size_horizontal === 'number') {
      cellSizeXz = noise.size_horizontal * 4;
      delete noise.size_horizontal;
      changed = true;
    }
    if (typeof noise.size_vertical === 'number') {
      cellSizeY = noise.size_vertical * 4;
      delete noise.size_vertical;
      changed = true;
    }
    out.noise = noise;
  }

  const dfOpts = { cellSizeXz, cellSizeY };
  const upgradeField = (field) => {
    const res = upgradeDensityFunctionJson(field, dfOpts);
    if (res.status === 'rewritten' || res.status === 'notFaithful') changed = true;
    notFaithful.push(...res.notFaithful);
    leftAsIs.push(...res.leftAsIs);
    return res.value;
  };

  let oreVeinRules = [];
  if (out.noise_router && typeof out.noise_router === 'object' && !Array.isArray(out.noise_router)) {
    const router = { ...out.noise_router };

    // Upgrade every remaining density function in the router.
    for (const key of Object.keys(router)) {
      if (['barrier', 'fluid_level_floodedness', 'fluid_level_spread', 'lava', 'vein_toggle', 'vein_ridged', 'vein_gap'].includes(key)) {
        continue;
      }
      router[key] = upgradeField(router[key]);
    }

    // Wrap final_density with add(final_density, beardifier) if not already wrapped.
    if (router.final_density !== undefined) {
      const fd = router.final_density;
      const alreadyWrapped = fd && typeof fd === 'object'
        && normalizeTypeId(fd.type) === 'minecraft:add'
        && (normalizeTypeId(fd.right?.type) === 'minecraft:beardifier'
          || normalizeTypeId(fd.left?.type) === 'minecraft:beardifier');
      if (!alreadyWrapped) {
        router.final_density = {
          type: 'minecraft:add',
          left: fd,
          right: { type: 'minecraft:beardifier' },
        };
        changed = true;
        notes.push('Wrapped final_density with add(final_density, beardifier)');
      }
    }

    // Lower aquifers fields into out.aquifers with documented exclusion rule.
    const hasAquiferFields = ['barrier', 'fluid_level_floodedness', 'fluid_level_spread', 'lava']
      .some((k) => Object.prototype.hasOwnProperty.call(router, k));
    if (hasAquiferFields || Object.prototype.hasOwnProperty.call(out, 'aquifers_enabled')) {
      const enabled = out.aquifers_enabled !== false;
      const aquifers = {
        enabled,
        exclusion: {
          type: 'minecraft:all_of',
          conditions: [
            { field: 'erosion', operator: 'lt', value: -0.225 },
            { field: 'depth', operator: 'gt', value: 0.9 },
          ],
        },
      };
      if (router.barrier !== undefined) aquifers.barrier = upgradeField(router.barrier);
      if (router.fluid_level_floodedness !== undefined) aquifers.fluid_level_floodedness = upgradeField(router.fluid_level_floodedness);
      if (router.fluid_level_spread !== undefined) aquifers.fluid_level_spread = upgradeField(router.fluid_level_spread);
      if (router.lava !== undefined) aquifers.lava = upgradeField(router.lava);
      delete router.barrier;
      delete router.fluid_level_floodedness;
      delete router.fluid_level_spread;
      delete router.lava;
      delete out.aquifers_enabled;
      out.aquifers = aquifers;
      changed = true;
      notes.push('Lowered legacy aquifer router fields into aquifers');
    }

    // Lower preliminary_surface_level into chunk_surface_level (interpolated 16x1).
    if (Object.prototype.hasOwnProperty.call(router, 'preliminary_surface_level')) {
      const surfaceDf = router.preliminary_surface_level;
      delete router.preliminary_surface_level;
      router.chunk_surface_level = {
        type: 'minecraft:interpolated',
        cell_size_xz: 16,
        cell_size_y: 1,
        input: surfaceDf,
      };
      changed = true;
      notes.push('Lowered preliminary_surface_level to chunk_surface_level (interpolated 16x1)');
    }

    // Lower ore_vein fields into copper & iron ore_vein material rules.
    const hasVeinFields = ['vein_toggle', 'vein_ridged', 'vein_gap']
      .some((k) => Object.prototype.hasOwnProperty.call(router, k));
    if (hasVeinFields) {
      const oreEnabled = out.ore_veins_enabled !== false;
      const veinToggle = router.vein_toggle !== undefined ? upgradeField(router.vein_toggle) : 0;
      const veinRidged = router.vein_ridged !== undefined ? upgradeField(router.vein_ridged) : 0;
      const veinGap = router.vein_gap !== undefined ? upgradeField(router.vein_gap) : 0;
      delete router.vein_toggle;
      delete router.vein_ridged;
      delete router.vein_gap;
      delete out.ore_veins_enabled;
      if (oreEnabled) {
        oreVeinRules = [
          {
            type: 'minecraft:ore_vein',
            vein: 'minecraft:copper',
            vein_toggle: veinToggle,
            vein_ridged: veinRidged,
            vein_gap: veinGap,
          },
          {
            type: 'minecraft:ore_vein',
            vein: 'minecraft:iron',
            vein_toggle: veinToggle,
            vein_ridged: veinRidged,
            vein_gap: veinGap,
          },
        ];
      }
      changed = true;
      notes.push('Lowered vein_toggle/vein_ridged/vein_gap into copper and iron ore_vein material rules');
    } else if (Object.prototype.hasOwnProperty.call(out, 'ore_veins_enabled')) {
      delete out.ore_veins_enabled;
      changed = true;
    }

    out.noise_router = router;
  }

  // Rename surface_rule -> material_rule and prepend ore_vein rules when present.
  if (Object.prototype.hasOwnProperty.call(out, 'surface_rule')) {
    out.material_rule = out.surface_rule;
    delete out.surface_rule;
    changed = true;
    notes.push('Renamed surface_rule to material_rule');
  }
  if (oreVeinRules.length > 0) {
    const existingRule = out.material_rule;
    out.material_rule = existingRule
      ? { type: 'minecraft:sequence', sequence: [...oreVeinRules, existingRule] }
      : { type: 'minecraft:sequence', sequence: oreVeinRules };
  }

  // Drop legacy depth/offset fields from spawn_target entries.
  if (Array.isArray(out.spawn_target)) {
    out.spawn_target = out.spawn_target.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const next = { ...entry };
      if (Object.prototype.hasOwnProperty.call(next, 'depth')) {
        delete next.depth;
        changed = true;
      }
      if (Object.prototype.hasOwnProperty.call(next, 'offset')) {
        delete next.offset;
        changed = true;
      }
      return next;
    });
  }

  const status = notFaithful.length > 0
    ? 'notFaithful'
    : (changed ? 'rewritten' : 'leftAsIs');
  return makeVerdict(status, out, {
    notFaithful: [...new Set(notFaithful)],
    leftAsIs: [...new Set(leftAsIs)],
    notes,
  });
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * Upgrade a standalone 26.2 data pack directory or zip into an external outDir.
 * Enforces the fail-closed licence gate for restrictive/unknown licences.
 */
export function upgradeDataPack(input, outDir, options = {}) {
  if (!input) throw new Error('upgradeDataPack requires an input path');
  if (!outDir) throw new Error('upgradeDataPack requires an output directory');

  const inputAbs = path.resolve(String(input));
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) {
    throw new Error('Refusing to use a filesystem root as the output directory');
  }
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs) || isPathInside(inputAbs, outAbs)) {
    throw new Error('Output directory must not overlap the input data pack');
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
      schemaVersion: DATAPACK_UPGRADE_SCHEMA_VERSION,
      kind: DATAPACK_UPGRADE_KIND,
      status: 'blocked',
      gate,
      targetPackFormat: DATAPACK_TARGET_PACK_FORMAT,
      summary: { total: 0, rewritten: 0, notFaithful: 0, leftAsIs: 0, unsupported: inspection.worldPresets.length },
      rewritten: [],
      notFaithful: [],
      leftAsIs: [],
      unsupported: inspection.worldPresets.map((p) => ({ path: p, reason: 'world_preset is unsupported in Horizon' })),
    };
  }

  const limits = resolveArchiveLimits(options.limits ?? {});
  const mat = materialize(inputAbs, limits);
  const rewritten = [];
  const notFaithful = [];
  const leftAsIs = [];
  const unsupported = [];
  const writes = [];
  const hookResults = options.extraFileUpgraders ?? [];

  try {
    const files = [];
    walkFiles(mat.root, (file) => {
      files.push({ file, rel: relative(mat.root, file) });
    });
    files.sort((a, b) => comparePaths(a.rel, b.rel));

    for (const entry of files) {
      const rawBytes = fs.readFileSync(entry.file);
      const oldSha256 = sha256(rawBytes);

      // Flag unsupported world_preset files without copying silently.
      if (/^data\/[^/]+\/worldgen\/world_preset\//.test(entry.rel)) {
        unsupported.push({
          path: entry.rel,
          reason: 'world_preset is unsupported in Horizon',
          sha256: oldSha256,
        });
        continue;
      }

      let targetRel = entry.rel;
      let outBytes = rawBytes;
      let status = 'leftAsIs';
      let nfReasons = [];
      let laiReasons = [];
      let notes = [];

      if (entry.rel === 'pack.mcmeta') {
        try {
          const parsed = JSON.parse(rawBytes.toString('utf8'));
          const verdict = upgradePackMcmetaJson(parsed);
          outBytes = Buffer.from(stableJson(verdict.value), 'utf8');
          status = verdict.status;
          nfReasons = verdict.notFaithful;
          laiReasons = verdict.leftAsIs;
          notes = verdict.notes;
        } catch (err) {
          laiReasons = [`invalid JSON: ${err.message}`];
        }
      } else if (entry.rel.toLowerCase().endsWith('.json')) {
        const wgMatch = entry.rel.match(/^data\/([^/]+)\/worldgen\/([^/]+)\/(.+)$/);
        if (wgMatch) {
          const wgCategory = wgMatch[2];
          try {
            const parsed = JSON.parse(rawBytes.toString('utf8'));
            let verdict = null;
            if (wgCategory === 'noise') verdict = upgradeNoiseJson(parsed);
            else if (wgCategory === 'density_function') verdict = upgradeDensityFunctionJson(parsed);
            else if (wgCategory === 'noise_settings') verdict = upgradeNoiseSettingsJson(parsed);
            else {
              for (const upgrader of hookResults) {
                verdict = upgrader(entry.rel, parsed, wgMatch);
                if (verdict) break;
              }
            }
            if (verdict) {
              if (verdict.targetRel) targetRel = verdict.targetRel;
              outBytes = Buffer.from(stableJson(verdict.value), 'utf8');
              status = verdict.status;
              nfReasons = verdict.notFaithful ?? [];
              laiReasons = verdict.leftAsIs ?? [];
              notes = verdict.notes ?? [];
            }
          } catch (err) {
            laiReasons = [`invalid JSON: ${err.message}`];
          }
        }
      }

      const newSha256 = sha256(outBytes);
      writes.push({ targetRel, bytes: outBytes });
      if (status === 'rewritten') {
        rewritten.push({ from: entry.rel, to: targetRel, oldSha256, newSha256, notes });
      } else if (status === 'notFaithful') {
        notFaithful.push({ from: entry.rel, to: targetRel, oldSha256, newSha256, reasons: nfReasons, notes });
      } else {
        leftAsIs.push({ path: entry.rel, to: targetRel, sha256: oldSha256, reasons: laiReasons });
      }
    }

    if (fs.existsSync(outAbs) && options.force) {
      fs.rmSync(outAbs, { recursive: true, force: true });
    }
    fs.mkdirSync(outAbs, { recursive: true });
    for (const w of writes) {
      const dest = path.join(outAbs, w.targetRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, w.bytes);
    }

    return {
      schemaVersion: DATAPACK_UPGRADE_SCHEMA_VERSION,
      kind: DATAPACK_UPGRADE_KIND,
      status: 'upgraded',
      gate,
      targetPackFormat: DATAPACK_TARGET_PACK_FORMAT,
      summary: {
        total: writes.length + unsupported.length,
        rewritten: rewritten.length,
        notFaithful: notFaithful.length,
        leftAsIs: leftAsIs.length,
        unsupported: unsupported.length,
      },
      rewritten,
      notFaithful,
      leftAsIs,
      unsupported,
    };
  } finally {
    mat.cleanup();
  }
}
