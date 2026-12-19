// Mechanical transpilation and AST-assisted conversion engine with licence gate.
// Default-on for permissive and copyleft open-source mods (opt-out available);
// opt-in with personal-vs-public usage prompt and responsibility disclaimer
// ONLY when the mod licence restricts derivative usage or is unknown.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HOOK_CATALOG } from '../horizon-hooks.mjs';
import { materialize } from './archive.mjs';
import { migrateData } from './data-migration.mjs';
import { decompileMod } from './decompile.mjs';
import { portablePathProblem } from './extract.mjs';
import { HMOD_ID_PATTERN, validateHmodLayout } from './hmod.mjs';
import { classifyLicense, inspectMod, normalizePortedFrom, resourceRoot } from './inspect.mjs';
import {
  parseModSourceFile,
  toPascalCase,
  toScreamingSnake,
  toSnakeCase,
} from './java-ast.mjs';
import { buildSymbolTable } from './symbol-table.mjs';
import { estimateStatementsTokenSavings, translateMethodBody } from './rust-codegen.mjs';
import { lowerRegistries, renderRegistriesWithPartsRs } from './lower-registries.mjs';
import { lowerApis } from './lower-apis.mjs';
import { mapJavaToHorizon } from './mapping.mjs';
import { createParityPlan } from './parity.mjs';
import { comparePaths, exists, readText, relative, sha256File, walkFiles } from './shared.mjs';

export const TRANSPILE_SCHEMA_VERSION = 1;
export const TRANSPILE_KIND = 'horizon-port-transpile';
export const TRANSPILE_GATE_KIND = 'horizon-port-transpile-gate';
export const DECOMPILE_GATE_KIND = 'horizon-port-decompile-gate';
export const DECOMPILE_PROVENANCE_TAG = '[decompiled-source]';
export const TRANSPILE_USAGES = Object.freeze(['personal', 'public']);
export const TRANSPILE_TARGETS = Object.freeze(['auto', 'content', 'native', 'wasm']);
export const TRANSPILE_MODES = Object.freeze(['automatic', 'partial', 'scaffold-only']);
export const RESTRICTIVE_LICENSE_TIERS = Object.freeze([
  'all-rights-reserved',
  'no-derivatives',
  'non-commercial',
  'unknown',
]);

export const RESPONSIBILITY_DISCLAIMER =
  'Operator responsibility: mechanical transpilation and AST-assisted conversion are provided as-is. ' +
  'You are solely responsible for complying with the original mod licence and obtaining written permission ' +
  'from the rightsholder before any public redistribution.';

export const DECOMPILE_RESPONSIBILITY_DISCLAIMER =
  'Operator responsibility: optional bytecode decompilation is provided as-is. ' +
  'You are solely responsible for complying with the original mod licence and obtaining written permission ' +
  'from the rightsholder before any public redistribution.';

export const PRIVATE_ONLY_DISCLAIMER =
  'PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE: This mod licence does not permit derivative public redistribution. ' +
  'Keep all generated outputs strictly private for personal use unless you obtain explicit written permission ' +
  'from the rightsholder.';

export const TRANSPILE_AID_SUMMARY =
  'Mechanical transpilation / AST-assisted conversion aid: converts supported content, data packs, ' +
  'constants, enums, records, configs, pure helpers, registries, commands, networking, and verified Horizon ' +
  'hook bindings to save tokens and accelerate porting; never claims a finished mod when unresolved items remain.';

export const DECOMPILE_AID_SUMMARY =
  'Optional bytecode decompilation aid: runs an external JVM decompiler (Vineflower, CFR, or JDK javap) ' +
  'into an external workspace to recover readable source for AST analysis and transpilation.';

const RESTRICTIVE_TIER_SET = new Set(RESTRICTIVE_LICENSE_TIERS);
const HEX_40_PATTERN = /^[0-9a-f]{40}$/i;
const DEFAULT_HORIZON_API = '0.2';
const DEFAULT_HORIZON_GAME = '26.3';
const LOCAL_SDK_PATH = '.horizon/sdk/api/crates/horizon-mod-api';
const MAX_SOURCE_FILES = 500;
const MAX_SOURCE_BYTES = 1024 * 1024; // 1 MiB per source file

const CODE_CATEGORIES = new Set([
  'code',
  'lifecycle',
  'events',
  'commands',
  'networking',
  'config',
  'keybind',
  'render',
  'mixin',
  'access-widener',
  'reflection',
  'compatibility',
  'runtime',
]);

// Verified mappings from Fabric/Forge/NeoForge event tokens to Horizon hook names.
// Every hook name is validated against HOOK_CATALOG at lookup time.
const EVENT_TO_HOOK_CANDIDATES = Object.freeze({
  'ClientTickEvents.END_CLIENT_TICK': ['client_tick_post'],
  'ClientTickEvents.START_CLIENT_TICK': ['client_tick_pre'],
  'ServerTickEvents.END_SERVER_TICK': ['server_tick_post'],
  'ServerTickEvents.START_SERVER_TICK': ['server_tick_pre'],
  'TickEvent.ClientTickEvent': ['client_tick_post', 'client_tick_pre'],
  'ClientTickEvent.Post': ['client_tick_post'],
  'ClientTickEvent.Pre': ['client_tick_pre'],
  'ServerTickEvent.Post': ['server_tick_post'],
  'ServerTickEvent.Pre': ['server_tick_pre'],
  'PlayerBlockBreakEvents.AFTER': ['break_block'],
  'PlayerBlockBreakEvents.BEFORE': ['break_block'],
  'BlockEvent.BreakEvent': ['break_block'],
  'CommandRegistrationCallback.EVENT': ['register_commands'],
  'RegisterCommandsEvent': ['register_commands'],
  'HudRenderCallback.EVENT': ['health_hud'],
  'ServerLifecycleEvents.SERVER_STARTED': ['server_started'],
  'ServerLifecycleEvents.SERVER_STOPPING': ['server_stopping'],
  'ServerPlayConnectionEvents.JOIN': ['player_logged_in'],
  'ServerPlayConnectionEvents.DISCONNECT': ['player_logged_out'],
  'AttackBlockCallback.EVENT': ['left_click_block'],
  'UseBlockCallback.EVENT': ['right_click_block'],
  'UseItemCallback.EVENT': ['right_click_item'],
});

const SPONGE_MIXIN_TO_NATIVE_KIND = Object.freeze({
  Inject: 'HEAD',
  Redirect: 'WRAP_OPERATION',
  Overwrite: 'OVERWRITE',
  ModifyArg: 'MODIFY_ARG',
  ModifyArgs: 'MODIFY_ARGS',
  ModifyConstant: 'MODIFY_CONSTANT',
  ModifyVariable: 'MODIFY_VARIABLE',
  ModifyExpressionValue: 'MODIFY_EXPRESSION_VALUE',
  WrapOperation: 'WRAP_OPERATION',
});

const HOOK_BY_NAME = new Map(HOOK_CATALOG.map((hook) => [hook.name, hook]));

function normalizeLicenseInfo(licenseInfo) {
  if (licenseInfo && typeof licenseInfo === 'object' && typeof licenseInfo.tier === 'string') {
    return licenseInfo;
  }
  return classifyLicense(licenseInfo);
}

function normalizeUsage(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = String(raw).trim().toLowerCase();
  if (!TRANSPILE_USAGES.includes(value)) {
    throw new Error(`Invalid transpile usage ${JSON.stringify(raw)}: expected ${TRANSPILE_USAGES.join(' or ')}`);
  }
  return value;
}

export function evaluateTranspileGate(licenseInfo, options = {}) {
  const classified = normalizeLicenseInfo(licenseInfo);
  const tier = classified.tier || 'unknown';
  const isRestrictive = RESTRICTIVE_TIER_SET.has(tier);
  const usage = normalizeUsage(options.usage);
  const optOut = Boolean(options.optOut);
  const acceptResponsibility = Boolean(options.acceptResponsibility);
  const writtenPermissionText = typeof options.writtenPermission === 'string'
    ? options.writtenPermission.trim()
    : '';
  const hasWrittenPermission = options.writtenPermission === true || writtenPermissionText.length > 0;

  const base = {
    schemaVersion: TRANSPILE_SCHEMA_VERSION,
    kind: TRANSPILE_GATE_KIND,
    license: classified.license ?? null,
    tier,
    label: classified.label ?? tier,
    defaultEnabled: !isRestrictive,
    optInRequired: isRestrictive,
    optedOut: optOut,
    usage,
    acceptResponsibility,
    writtenPermission: hasWrittenPermission ? (writtenPermissionText || true) : false,
    aidSummary: TRANSPILE_AID_SUMMARY,
    disclaimer: RESPONSIBILITY_DISCLAIMER,
    privateOnlyMarker: null,
    obligations: [],
    usagePrompt: null,
    reason: null,
  };

  if (optOut) {
    return {
      ...base,
      allowed: false,
      redistributable: false,
      requiresUsagePrompt: false,
      requiresDisclaimer: false,
      mode: 'scaffold-only',
      reason: 'Mechanical transpilation disabled by explicit opt-out; using clean-room scaffolding only.',
    };
  }

  // Permissive and copyleft open-source licences: enabled by default unless opted out.
  if (!isRestrictive) {
    const obligations = [
      'Record ported_from = { id, version, license, url } in horizon-mod.toml.',
      'Preserve original attribution and licence terms.',
    ];
    if (tier === 'copyleft') {
      obligations.push('Comply with copyleft source-sharing, licence text, and notice obligations before distribution.');
    }
    return {
      ...base,
      allowed: true,
      redistributable: true,
      requiresUsagePrompt: false,
      requiresDisclaimer: false,
      mode: 'partial',
      obligations,
      reason: `Licence tier "${tier}" permits mechanical transpilation by default; pass --opt-out to disable.`,
    };
  }

  // Restrictive or unknown licence tiers: opt-in ONLY, fail-closed without usage + responsibility.
  if (!usage) {
    return {
      ...base,
      allowed: false,
      redistributable: false,
      requiresUsagePrompt: true,
      requiresDisclaimer: false,
      mode: 'scaffold-only',
      usagePrompt:
        `Licence "${classified.license ?? 'unknown'}" (tier: ${tier}) does not permit derivative public redistribution. ` +
        'Is this port for personal usage (--usage personal) or public redistribution (--usage public)?',
      reason: `Licence tier "${tier}" requires choosing personal usage or public redistribution before transpiling.`,
    };
  }

  if (usage === 'public') {
    if (!hasWrittenPermission) {
      return {
        ...base,
        allowed: false,
        redistributable: false,
        requiresUsagePrompt: false,
        requiresDisclaimer: false,
        mode: 'scaffold-only',
        reason:
          `Public redistribution is blocked for licence tier "${tier}" without recorded written permission ` +
          'from the rightsholder. Use clean-room independent reimplementation or obtain written permission.',
      };
    }
    if (!acceptResponsibility) {
      return {
        ...base,
        allowed: false,
        redistributable: false,
        requiresUsagePrompt: false,
        requiresDisclaimer: true,
        mode: 'scaffold-only',
        reason: 'Operator must explicitly accept responsibility (--accept-responsibility) before transpiling.',
      };
    }
    return {
      ...base,
      allowed: true,
      redistributable: true,
      requiresUsagePrompt: false,
      requiresDisclaimer: false,
      mode: 'partial',
      obligations: [
        'Record ported_from = { id, version, license, url } in horizon-mod.toml.',
        'Retain recorded written permission from the rightsholder before publishing.',
      ],
      reason: `Mechanical transpilation permitted for public use under recorded written permission (${tier}).`,
    };
  }

  // usage === 'personal' on restrictive/unknown licence
  if (!acceptResponsibility) {
    return {
      ...base,
      allowed: false,
      redistributable: false,
      requiresUsagePrompt: false,
      requiresDisclaimer: true,
      mode: 'scaffold-only',
      disclaimer: `${RESPONSIBILITY_DISCLAIMER} ${PRIVATE_ONLY_DISCLAIMER}`,
      reason:
        `Personal mechanical transpilation on licence tier "${tier}" requires explicit responsibility ` +
        'acknowledgement (--accept-responsibility) and private-only non-redistribution handling.',
    };
  }

  return {
    ...base,
    allowed: true,
    redistributable: false,
    requiresUsagePrompt: false,
    requiresDisclaimer: false,
    mode: 'partial',
    privateOnlyMarker: 'PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE',
    disclaimer: `${RESPONSIBILITY_DISCLAIMER} ${PRIVATE_ONLY_DISCLAIMER}`,
    obligations: [
      'PRIVATE-USE-ONLY: Do not redistribute or publish this generated port without written permission.',
      'Record ported_from = { id, version, license, url } in horizon-mod.toml for provenance.',
    ],
    reason: `Mechanical transpilation enabled for personal private use only on licence tier "${tier}".`,
  };
}

export function evaluateDecompileGate(licenseInfo, options = {}) {
  const base = evaluateTranspileGate(licenseInfo, options);
  const disclaimer = base.privateOnlyMarker || (base.requiresDisclaimer && base.usage === 'personal')
    ? `${DECOMPILE_RESPONSIBILITY_DISCLAIMER} ${PRIVATE_ONLY_DISCLAIMER}`
    : DECOMPILE_RESPONSIBILITY_DISCLAIMER;
  return {
    ...base,
    kind: DECOMPILE_GATE_KIND,
    aidSummary: DECOMPILE_AID_SUMMARY,
    disclaimer,
    provenanceTag: DECOMPILE_PROVENANCE_TAG,
  };
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function resolveOutputPath(root, rel) {
  const full = path.resolve(root, rel);
  const relCheck = path.relative(root, full);
  if (!relCheck || relCheck === '..' || relCheck.startsWith(`..${path.sep}`) || path.isAbsolute(relCheck)) {
    throw new Error(`Refusing to write outside the transpile directory: ${JSON.stringify(rel)}`);
  }
  return full;
}

function normalizeModId(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return HMOD_ID_PATTERN.test(cleaned) ? cleaned : '';
}

function resolveSide(metadata) {
  const side = typeof metadata?.side === 'string' ? metadata.side.trim().toLowerCase() : '';
  if (side === 'client' || side === 'server' || side === 'both') return side;
  const env = typeof metadata?.environment === 'string' ? metadata.environment.trim().toLowerCase() : '';
  if (env === 'client') return 'client';
  if (env === 'server') return 'server';
  return 'both';
}

function sanitizeComment(value) {
  return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tomlString(value) {
  const text = String(value ?? '');
  let out = '"';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

function resolveNativePins(target, { horizonCommit = null, mixinsCommit = null } = {}) {
  const hasHorizon = horizonCommit !== null && horizonCommit !== undefined && String(horizonCommit).trim() !== '';
  const hasMixins = mixinsCommit !== null && mixinsCommit !== undefined && String(mixinsCommit).trim() !== '';
  if (!hasHorizon && !hasMixins) return null;
  if (target !== 'native') {
    throw new Error('Commit pins (horizonCommit and mixinsCommit) apply only to native targets');
  }
  if (!hasHorizon || !hasMixins) {
    throw new Error('Both horizonCommit and mixinsCommit are required to emit a [native] table');
  }
  const horizon = String(horizonCommit).trim().toLowerCase();
  const mixins = String(mixinsCommit).trim().toLowerCase();
  if (!HEX_40_PATTERN.test(horizon)) {
    throw new Error(`Invalid horizonCommit ${JSON.stringify(horizonCommit)}: expected a 40-character hex commit`);
  }
  if (!HEX_40_PATTERN.test(mixins)) {
    throw new Error(`Invalid mixinsCommit ${JSON.stringify(mixinsCommit)}: expected a 40-character hex commit`);
  }
  return { horizon, mixins };
}

function resolveHookForEvent(eventName) {
  const direct = EVENT_TO_HOOK_CANDIDATES[eventName] ?? [];
  for (const name of direct) {
    const hook = HOOK_BY_NAME.get(name);
    if (hook) return hook;
  }
  // Fallback: match against HOOK_CATALOG neoforge/fabric counterpart strings
  const tail = String(eventName ?? '').split('.').pop();
  if (!tail) return null;
  for (const hook of HOOK_CATALOG) {
    for (const nf of hook.neoforge ?? []) {
      if (nf === eventName || nf.endsWith(`.${tail}`) || nf === tail) return hook;
    }
    for (const fab of hook.fabric ?? []) {
      if (fab === eventName || fab.endsWith(`.${tail}`) || fab === tail) return hook;
    }
  }
  return null;
}

function resolveHookForMixin(mixin) {
  const target = String(mixin.target ?? '').toLowerCase();
  const method = String(mixin.method ?? '').toLowerCase();
  if (target.includes('player') && method.includes('tick')) {
    return HOOK_BY_NAME.get('entity_tick_post') ?? HOOK_BY_NAME.get('entity_tick_listened') ?? null;
  }
  if ((target.includes('hud') || target.includes('gui')) && (method.includes('render') || method.includes('draw'))) {
    return HOOK_BY_NAME.get('health_hud') ?? null;
  }
  return null;
}

function chooseTarget(requested, inspection, mapping, astSummary, nativePins) {
  const normalized = requested === undefined || requested === null || requested === ''
    ? 'auto'
    : String(requested).trim().toLowerCase();
  if (!TRANSPILE_TARGETS.includes(normalized)) {
    throw new Error(`Invalid transpile target ${JSON.stringify(requested)}: expected ${TRANSPILE_TARGETS.join(', ')}`);
  }
  if (normalized !== 'auto') return normalized;
  if (nativePins) return 'native';

  const hasSource = (inspection.source?.javaFiles ?? 0) > 0 || (inspection.source?.kotlinFiles ?? 0) > 0;
  const hasModClasses = (inspection.classes?.modOwned ?? inspection.classes?.total ?? 0) > 0;
  const hasCodeMappings = (mapping.mappings ?? []).some(
    (entry) => entry.status !== 'supported' && CODE_CATEGORIES.has(entry.category),
  );
  if (!hasSource && !hasModClasses && !hasCodeMappings) {
    return 'content';
  }

  // Prefer sandboxed wasm when there are no native-only requirements (mixins without hooks, render pipelines, JNI/coremods)
  const needsNative =
    astSummary.unmatchedMixins.length > 0
    || (mapping.mappings ?? []).some((m) => ['mixin', 'render', 'jni-native', 'coremod-asm', 'jvm-internals'].includes(m.id));
  return needsNative ? 'native' : 'wasm';
}

function createPathClaims() {
  const exact = new Set();
  const folded = new Map();
  return {
    add(rel) {
      if (exact.has(rel)) return false;
      const key = rel.normalize('NFC').toLowerCase();
      const previous = folded.get(key);
      if (previous !== undefined && previous !== rel) {
        throw new Error(`Transpile output paths collide on case-insensitive filesystems: ${JSON.stringify(previous)} and ${JSON.stringify(rel)}`);
      }
      exact.add(rel);
      folded.set(key, rel);
      return true;
    },
  };
}

function collectSourceAst(root, { origin = 'source', ...parserOptions } = {}) {
  const files = [];
  walkFiles(root, (file) => {
    if (/\.(java|kt)$/i.test(file)) files.push(file);
  });
  files.sort(comparePaths);

  const bounded = files.slice(0, MAX_SOURCE_FILES);
  let sourceBytes = 0;
  let sourceLines = 0;
  const parsedFiles = [];
  const sourceTextsByFile = {};
  const parserBackendsUsed = new Set();

  for (const file of bounded) {
    const stat = fs.statSync(file);
    if (stat.size > MAX_SOURCE_BYTES) continue;
    const text = readText(file);
    if (text === null) continue;
    sourceBytes += Buffer.byteLength(text, 'utf8');
    sourceLines += text.split(/\r?\n/).length;
    const relPath = relative(root, file);
    sourceTextsByFile[relPath] = text;
    const parsed = parseModSourceFile(text, relPath, parserOptions);
    parserBackendsUsed.add(parsed.parserBackendUsed ?? 'builtin');
    parsedFiles.push(parsed);
  }

  const tagOrigin = (items) => items.map((item) => ({ ...item, origin }));

  const constants = [];
  const enums = [];
  const records = [];
  const methods = [];
  const registries = [];
  const events = [];
  const commands = [];
  const configs = [];
  const payloads = [];
  const keybinds = [];
  const mixins = [];

  for (const parsed of parsedFiles) {
    constants.push(...tagOrigin(parsed.constants));
    enums.push(...tagOrigin(parsed.enums));
    records.push(...tagOrigin(parsed.records));
    methods.push(...tagOrigin(parsed.methods));
    registries.push(...tagOrigin(parsed.registries));
    events.push(...tagOrigin(parsed.events));
    commands.push(...tagOrigin(parsed.commands));
    configs.push(...tagOrigin(parsed.configs));
    payloads.push(...tagOrigin(parsed.payloads));
    keybinds.push(...tagOrigin(parsed.keybinds));
    mixins.push(...tagOrigin(parsed.mixins));
  }

  // Deduplicate and sort deterministically
  const sortByKey = (arr, keyFn) => [...arr].sort((a, b) => comparePaths(keyFn(a), keyFn(b)));
  const matchedHooks = [];
  const unmatchedEvents = [];
  const seenHookNames = new Set();

  for (const ev of sortByKey(events, (e) => `${e.file}:${e.event}:${e.handler ?? ''}`)) {
    const hook = resolveHookForEvent(ev.event);
    if (hook) {
      if (!seenHookNames.has(hook.name)) {
        seenHookNames.add(hook.name);
        matchedHooks.push({ source: ev.event, file: ev.file, hook });
      }
    } else {
      unmatchedEvents.push(ev);
    }
  }

  const mixinHooks = [];
  const unmatchedMixins = [];
  for (const mixin of sortByKey(mixins, (m) => `${m.file}:${m.target}:${m.handler}`)) {
    const hook = resolveHookForMixin(mixin);
    if (hook) {
      if (!seenHookNames.has(hook.name)) {
        seenHookNames.add(hook.name);
        mixinHooks.push({ mixin, hook });
      }
    } else {
      unmatchedMixins.push(mixin);
    }
  }

  const symbolTable = buildSymbolTable(parsedFiles);
  let transpiledStatements = 0;
  for (const method of methods) {
    if (method.transpiled) {
      transpiledStatements += Math.max(1, String(method.rustBody ?? '').split('\n').filter((l) => l.trim()).length);
    }
  }

  return {
    sourceFileCount: parsedFiles.length,
    sourceBytes,
    sourceLines,
    transpiledStatements,
    parserBackendUsed: parserBackendsUsed.size > 0 ? [...parserBackendsUsed].sort() : ['builtin'],
    parsedFiles,
    sourceTextsByFile,
    symbolTable,
    constants: sortByKey(constants, (c) => `${c.rustName}:${c.file}`),
    enums: sortByKey(enums, (e) => `${e.rustName}:${e.file}`),
    records: sortByKey(records, (r) => `${r.rustName}:${r.file}`),
    methods: sortByKey(methods, (m) => `${m.file}:${m.rustName}`),
    registries: sortByKey(registries, (r) => `${r.registry}:${r.id}:${r.file}`),
    events: sortByKey(events, (e) => `${e.file}:${e.event}`),
    commands: sortByKey(commands, (c) => `${c.name}:${c.file}`),
    configs: sortByKey(configs, (c) => c.file),
    payloads: sortByKey(payloads, (p) => `${p.direction}:${p.typeRef}:${p.file}`),
    keybinds: sortByKey(keybinds, (k) => `${k.translationKey}:${k.file}`),
    mixins: sortByKey(mixins, (m) => `${m.file}:${m.target}:${m.handler}`),
    matchedHooks,
    unmatchedEvents,
    mixinHooks,
    unmatchedMixins,
  };
}

function renderManifest({ id, name, version, license, side, namespaces, portedFrom, nativePins, gate, unmatchedMixins, capabilities = [] }) {
  const portedEntries = ['id', 'version', 'license', 'url']
    .filter((key) => portedFrom[key])
    .map((key) => `${key} = ${tomlString(portedFrom[key])}`);
  const lines = [];
  if (gate.privateOnlyMarker) {
    lines.push(`# ${gate.privateOnlyMarker}`);
  }
  lines.push(
    `id = ${tomlString(id)}`,
    `name = ${tomlString(name)}`,
    `version = ${tomlString(version)}`,
    `license = ${tomlString(license)}`,
    `api = ${tomlString(DEFAULT_HORIZON_API)}`,
    `side = ${tomlString(side)}`,
  );
  if (capabilities.length > 0) {
    const sortedCaps = [...new Set(capabilities)].sort(comparePaths);
    lines.push(`capabilities = [${sortedCaps.map((c) => tomlString(c)).join(', ')}]`);
  }
  lines.push(
    `namespaces = [${namespaces.map((ns) => tomlString(ns)).join(', ')}]`,
    `ported_from = { ${portedEntries.join(', ')} }`,
  );
  if (nativePins) {
    lines.push(
      '',
      '[native]',
      `game = ${tomlString(DEFAULT_HORIZON_GAME)}`,
      `horizon = ${tomlString(nativePins.horizon)}`,
      `mixins = ${tomlString(nativePins.mixins)}`,
    );
  }
  if (unmatchedMixins.length) {
    lines.push('', '# Candidate [[native.mixin]] entries (unverified; prefer Horizon Hooks first):');
    for (const m of unmatchedMixins) {
      const nativeKind = m.kind === 'Inject' && m.at === 'RETURN'
        ? 'RETURN'
        : (SPONGE_MIXIN_TO_NATIVE_KIND[m.kind] ?? 'HEAD');
      lines.push(
        `# [[native.mixin]]`,
        `# id = ${tomlString(toSnakeCase(`${m.target}_${m.handler}`))}`,
        `# target = ${tomlString(`${m.target}::${m.method ?? 'unknown'}`)}`,
        `# kind = ${tomlString(nativeKind)}`,
        `# helper = ${tomlString(toSnakeCase(m.handler))}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function renderCargoToml({ id, version, target }) {
  const lines = [
    '[package]',
    `name = ${tomlString(id)}`,
    `version = ${tomlString(version)}`,
    'edition = "2021"',
  ];
  if (target === 'wasm') {
    lines.push('', '[lib]', 'crate-type = ["cdylib"]');
  }
  lines.push('', '[dependencies]', `horizon-mod-api = { path = ${tomlString(LOCAL_SDK_PATH)} }`);
  return `${lines.join('\n')}\n`;
}

function renderConstantsRs(constants) {
  const lines = ['// Mechanically transpiled constants.', ''];
  const seen = new Set();
  for (const c of constants) {
    const name = seen.has(c.rustName) ? `${c.rustName}_${seen.size}` : c.rustName;
    seen.add(name);
    lines.push(`// Source: ${sanitizeComment(c.file)}`);
    lines.push(`pub const ${name}: ${c.rustType} = ${c.rustValue};`);
  }
  return `${lines.join('\n')}\n`;
}

function renderTypesRs(enums, records) {
  const lines = ['// Mechanically transpiled enums, records, and data classes.', ''];
  const seen = new Set();
  for (const en of enums) {
    const name = seen.has(en.rustName) ? `${en.rustName}_${seen.size}` : en.rustName;
    seen.add(name);
    lines.push(`// Source: ${sanitizeComment(en.file)}`);
    lines.push('#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]');
    lines.push(`pub enum ${name} {`);
    for (const v of en.variants) lines.push(`    ${v.rustName},`);
    lines.push('}', '');
  }
  for (const rec of records) {
    const name = seen.has(rec.rustName) ? `${rec.rustName}_${seen.size}` : rec.rustName;
    seen.add(name);
    lines.push(`// Source: ${sanitizeComment(rec.file)}`);
    lines.push('#[derive(Debug, Clone, PartialEq)]');
    lines.push(`pub struct ${name} {`);
    for (const f of rec.fields) lines.push(`    pub ${f.rustName}: ${f.rustType},`);
    lines.push('}', '');
    lines.push(`impl Default for ${name} {`);
    lines.push('    fn default() -> Self {');
    lines.push('        Self {');
    for (const f of rec.fields) lines.push(`            ${f.rustName}: ${f.defaultValue},`);
    lines.push('        }');
    lines.push('    }');
    lines.push('}', '');
  }
  return `${lines.join('\n')}`;
}

function renderHelpersRs(transpiledMethods) {
  const lines = ['// Mechanically transpiled pure helper functions (atomic whole-method conversion).', ''];
  const seen = new Set();
  for (const m of transpiledMethods) {
    const fnName = seen.has(m.rustName) ? `${m.rustName}_${seen.size}` : m.rustName;
    seen.add(fnName);
    const paramSig = m.params.map((p) => `${p.rustName}: ${p.rustType}`).join(', ');
    const retSig = m.returnType === '()' ? '' : ` -> ${m.returnType}`;
    lines.push(`// Source: ${sanitizeComment(m.file)} (${sanitizeComment(m.originalName)})`);
    lines.push(`pub fn ${fnName}(${paramSig})${retSig} {`);
    if (m.rustBody) {
      lines.push(`    ${m.rustBody}`);
    }
    lines.push('}', '');
  }
  return `${lines.join('\n')}`;
}

function renderConfigRs(id, configs) {
  const structName = `${toPascalCase(id)}Config`;
  const allFields = [];
  const seen = new Set();
  for (const cfg of configs) {
    for (const f of cfg.fields ?? []) {
      if (seen.has(f.rustName)) continue;
      seen.add(f.rustName);
      allFields.push(f);
    }
  }
  const lines = [
    '// Mechanically transpiled mod configuration schema.',
    '#[derive(Debug, Clone, PartialEq)]',
    `pub struct ${structName} {`,
  ];
  for (const f of allFields) lines.push(`    pub ${f.rustName}: ${f.rustType},`);
  lines.push('}', '', `impl Default for ${structName} {`, '    fn default() -> Self {', '        Self {');
  for (const f of allFields) lines.push(`            ${f.rustName}: ${f.defaultValue},`);
  lines.push('        }', '    }', '}', '');
  return `${lines.join('\n')}`;
}

function renderCommandsRs(commands) {
  const unique = [...new Set(commands.map((c) => c.name))].sort(comparePaths);
  const lines = [
    '// Mechanically extracted Brigadier command roots for Horizon register_commands.',
    `pub const COMMAND_ROOTS: &[&str] = &[${unique.map((c) => JSON.stringify(c)).join(', ')}];`,
    '',
  ];
  return `${lines.join('\n')}`;
}

function renderNetworkingRs(payloads) {
  const lines = ['// Mechanically extracted networking payload declarations for Horizon PayloadCodec.', ''];
  const seen = new Set();
  for (const p of payloads) {
    const name = toPascalCase(p.typeRef.split('.')[0]);
    if (seen.has(name)) continue;
    seen.add(name);
    lines.push(`// Direction: ${sanitizeComment(p.direction)}, Source: ${sanitizeComment(p.file)}`);
    lines.push('#[derive(Debug, Clone, PartialEq, Eq)]');
    lines.push(`pub struct ${name};`, '');
  }
  return `${lines.join('\n')}`;
}

function renderRegistriesRs(id, registries) {
  const lines = ['// Mechanically extracted registry identifiers (paired with data/<id>/horizon/ JSON).', ''];
  const seen = new Set();
  for (const r of registries) {
    const constName = toScreamingSnake(`${r.registry}_${r.id}`);
    if (seen.has(constName)) continue;
    seen.add(constName);
    const ns = r.namespace || id;
    lines.push(`pub const ${constName}: &str = ${JSON.stringify(`${ns}:${r.id}`)};`);
  }
  return `${lines.join('\n')}\n`;
}

function renderLibRs({ id, originalId, version, loader, license, target, plan, astSummary, generatedModules, gate, unresolvedItems, registryLowering = null }) {
  const structName = `${toPascalCase(id)}Mod`;
  const lines = [
    '// Generated by horizon-port transpile (deterministic mechanical transpilation / AST-assisted conversion).',
    `// Target: ${target}`,
    `// Source mod: ${sanitizeComment(originalId)} ${sanitizeComment(version)} (loader: ${sanitizeComment(loader ?? 'unknown')}, license: ${sanitizeComment(license)})`,
    `// Parity plan digest: ${sanitizeComment(plan.planDigest)}`,
  ];
  if (gate.privateOnlyMarker) {
    lines.push(`// ${gate.privateOnlyMarker}`);
  }
  lines.push('', 'use mod_api::Hooks;', '');

  for (const modName of generatedModules) {
    lines.push(`pub mod ${modName};`);
  }
  if (generatedModules.length) lines.push('');

  lines.push(`pub struct ${structName};`, '');

  const allHooks = [
    ...astSummary.matchedHooks.map((entry) => ({
      name: entry.hook.name,
      side: entry.hook.side,
      contract: entry.hook.contract,
      cancellable: entry.hook.cancellable,
      source: entry.source,
    })),
    ...astSummary.mixinHooks.map((entry) => ({
      name: entry.hook.name,
      side: entry.hook.side,
      contract: entry.hook.contract,
      cancellable: entry.hook.cancellable,
      source: `@Mixin(${entry.mixin.target}) ${entry.mixin.kind} ${entry.mixin.method ?? entry.mixin.handler}`,
    })),
  ].sort((a, b) => comparePaths(a.name, b.name));

  if (allHooks.length) {
    lines.push('// Verified Horizon hook bindings matched from the pinned 898-hook catalog:');
    for (const h of allHooks) {
      lines.push(`// - ${h.name} (side=${h.side}, contract=${h.contract}, cancellable=${Boolean(h.cancellable)}) <- ${sanitizeComment(h.source)}`);
    }
    lines.push('');
  }

  lines.push('#[mod_api::horizon_mod]', `impl Hooks for ${structName} {`);
  if (registryLowering?.parts?.length > 0) {
    lines.push('    // Attach lowered #[mod_api::horizon_part] implementations inside Hooks::register:');
    lines.push('    // crate::generated::registries::attach_parts();');
  }
  if (allHooks.length === 0 && unresolvedItems.length === 0 && !(registryLowering?.parts?.length > 0)) {
    lines.push('    // All detected pure constructs were mechanically converted in the generated modules.');
  } else {
    for (const h of allHooks) {
      lines.push(`    // Matched Horizon hook \`${h.name}\` (${h.side}, ${h.contract}) from ${sanitizeComment(h.source)}`);
    }
    if (unresolvedItems.length) {
      lines.push(`    // Remaining items to finish manually: ${unresolvedItems.length} (see PORTING.md).`);
    }
  }
  lines.push('}', '');
  return `${lines.join('\n')}`;
}

function renderPortingMd({ mod, target, conversionStatus, gate, metrics, astSummary, dataMigration, decompilation, unresolvedItems, files }) {
  const lines = [
    `# Horizon Porting Report: ${mod.name} (${mod.id})`,
    '',
    `- Conversion status: \`${conversionStatus}\``,
    `- Target: \`${target}\``,
    `- Source mod: \`${mod.originalId}\` ${mod.version} (loader: \`${mod.loader}\`, licence: \`${mod.license}\`)`,
    `- Licence tier: \`${gate.tier}\` (redistributable: \`${gate.redistributable ? 'yes' : 'no'}\`)`,
  ];
  if (gate.privateOnlyMarker) {
    lines.push(`- **${gate.privateOnlyMarker}**`);
  }
  if (decompilation) {
    lines.push(
      '',
      '## Decompilation',
      '',
      `- Status: \`${decompilation.status}\``,
      `- Provenance: \`${decompilation.provenanceTag}\``,
      `- Backend: \`${decompilation.backend ?? 'none'}\`${decompilation.backendVersion ? ` (${decompilation.backendVersion})` : ''}`,
      `- Decompiled source files: ${decompilation.decompiledFileCount}`,
      `- Skipped library classes: ${decompilation.skippedLibraries}`,
      `- Remapping status: \`${decompilation.remapping?.status ?? 'skipped'}\`${decompilation.remapping?.reason ? ` (${decompilation.remapping.reason})` : ''}`,
    );
    if (decompilation.privateUseOnly) {
      lines.push(`- **${PRIVATE_ONLY_DISCLAIMER}**`);
    }
  }
  lines.push(
    '',
    '## Responsibility Disclaimer',
    '',
    gate.disclaimer,
    '',
    '## Mechanical Coverage and Token-Savings Proof (vs. Converting Without Transpilation)',
    '',
    `- Source bytes analyzed: ${metrics.sourceBytes} (${metrics.sourceLines} lines, ~${metrics.estimatedSourceTokens} tokens)`,
    `- Generated deterministic output bytes: ${metrics.generatedBytes} (${metrics.generatedLines} lines, ~${metrics.estimatedGeneratedTokens} tokens)`,
    `- Baseline without transpilation: ~${metrics.baselineWithoutTranspile.estimatedTotalTokens} LLM tokens (${metrics.baselineWithoutTranspile.estimatedInputTokens} input + ${metrics.baselineWithoutTranspile.estimatedAuthoringTokens} authoring)`,
    `- With mechanical transpilation: ~${metrics.withTranspile.estimatedTotalTokens} LLM tokens remaining (${metrics.withTranspile.estimatedInputTokens} input + ${metrics.withTranspile.estimatedAuthoringTokens} authoring)`,
    `- Estimated LLM tokens saved vs. no transpilation: ${metrics.estimatedTokensSaved} (~${metrics.estimatedTokenReductionPct}% reduction)`,
    `- Mechanically converted items: ${metrics.mechanicalItems}`,
    `- Unresolved items remaining: ${metrics.unresolvedItems}`,
    `- Automation coverage: ${metrics.automationCoveragePct}%`,
    `- Data files migrated: ${metrics.dataMigratedFiles}`,
    `- Assets carried: ${metrics.assetsCarriedFiles}`,
    `- Generated files: ${files.length}`,
    '',
    '## Converted Constructs',
    '',
    `- Constants: ${astSummary.constants.length}`,
    `- Enums: ${astSummary.enums.length}`,
    `- Records / data classes: ${astSummary.records.length}`,
    `- Pure methods transpiled atomically: ${astSummary.methods.filter((m) => m.transpiled).length}/${astSummary.methods.length}`,
    `- Registries extracted: ${astSummary.registries.length}`,
    `- Verified Horizon hooks matched: ${astSummary.matchedHooks.length + astSummary.mixinHooks.length}`,
    `- Commands extracted: ${astSummary.commands.length}`,
    `- Config schemas extracted: ${astSummary.configs.length}`,
    `- Networking payloads extracted: ${astSummary.payloads.length}`,
    `- Data migration rules applied: ${dataMigration ? dataMigration.summary.migrated : 0}`,
  );
  if (unresolvedItems.length) {
    lines.push('', '## Remaining Unresolved Items', '');
    for (const item of unresolvedItems) {
      lines.push(`- [${item.kind}] \`${item.source}\`: ${item.reason}`);
    }
  } else {
    lines.push('', '## Remaining Unresolved Items', '', 'None. All detected constructs were mechanically converted.');
  }
  lines.push('');
  return lines.join('\n');
}

export function transpileMod(input, outDir, options = {}) {
  const inputAbs = path.resolve(String(input));
  const inspection = inspectMod(inputAbs);
  const metadata = inspection.metadata ?? {};
  const gate = evaluateTranspileGate(inspection.licensePolicy ?? metadata.license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    optOut: options.optOut,
    writtenPermission: options.writtenPermission,
  });

  if (options.gateOnly) {
    return {
      schemaVersion: TRANSPILE_SCHEMA_VERSION,
      kind: TRANSPILE_KIND,
      status: gate.allowed ? 'gate-passed' : (gate.optedOut ? 'opted-out' : 'blocked'),
      conversionStatus: 'scaffold-only',
      target: null,
      outDir: outDir ? path.resolve(String(outDir)) : null,
      mod: {
        id: normalizeModId(metadata.id) || null,
        originalId: metadata.id ?? null,
        name: metadata.name ?? null,
        version: metadata.version ?? null,
        loader: metadata.loader ?? null,
        license: metadata.license ?? null,
      },
      gate,
    };
  }

  if (!gate.allowed) {
    return {
      schemaVersion: TRANSPILE_SCHEMA_VERSION,
      kind: TRANSPILE_KIND,
      status: gate.optedOut ? 'opted-out' : 'blocked',
      conversionStatus: 'scaffold-only',
      target: null,
      outDir: outDir ? path.resolve(String(outDir)) : null,
      mod: {
        id: normalizeModId(metadata.id) || null,
        originalId: metadata.id ?? null,
        name: metadata.name ?? null,
        version: metadata.version ?? null,
        loader: metadata.loader ?? null,
        license: metadata.license ?? null,
      },
      gate,
    };
  }

  if (!outDir) throw new Error('transpileMod requires an output directory');
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) throw new Error('Refusing to use a filesystem root as the output directory');
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to transpile into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to transpile into a directory inside the input');
  }
  const force = Boolean(options.force);
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  if (!metadata.loader || !metadata.id) {
    throw new Error('Cannot transpile without a recognized mod manifest and id');
  }
  const hmodId = normalizeModId(metadata.id);
  if (!hmodId) {
    throw new Error(`Cannot derive a valid Horizon mod id from ${JSON.stringify(metadata.id)}`);
  }

  const mapping = mapJavaToHorizon(inspection);
  const plan = createParityPlan(inspection, mapping);
  const mat = materialize(inputAbs);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const staging = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
  let staged = true;
  let decompTmp = null;
  let decompilation = null;

  try {
    const parserOptions = {
      parserBackend: options.parserBackend,
      treeSitterBin: options.treeSitterBin,
      treeSitterGrammarDir: options.treeSitterGrammarDir,
      treeSitterRunner: options.treeSitterRunner,
      timeoutMs: options.timeoutMs,
    };
    let astSummary = collectSourceAst(mat.root, { origin: 'source', ...parserOptions });
    const decompileMode = options.decompile === true || options.decompile === 'auto' ? options.decompile : false;
    if (decompileMode && astSummary.sourceFileCount === 0 && (inspection.classes?.modOwned ?? 0) > 0) {
      decompTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-transpile-decomp-'));
      const decompOutDir = path.join(decompTmp, 'decompiled');
      const decompRes = decompileMod(inputAbs, decompOutDir, {
        backend: options.decompiler ?? options.backend ?? 'auto',
        decompilerJar: options.decompilerJar,
        vineflowerJar: options.vineflowerJar,
        cfrJar: options.cfrJar,
        remapperJar: options.remapperJar,
        remapperBackend: options.remapperBackend,
        mappings: options.mappings,
        classpath: options.classpath,
        includeLibraries: Boolean(options.includeLibraries),
        javaPath: options.javaBin ?? options.javaPath,
        javapPath: options.javapPath,
        timeoutMs: options.timeoutMs,
        maxHeapMb: options.maxHeapMb,
        usage: options.usage,
        acceptResponsibility: options.acceptResponsibility,
        writtenPermission: options.writtenPermission,
        optOut: options.optOut,
        env: options.env,
        force: true,
      });
      if (decompRes.status === 'decompiled') {
        const decompAst = collectSourceAst(decompOutDir, { origin: 'decompiled-source', ...parserOptions });
        if (decompAst.sourceFileCount > 0) {
          astSummary = decompAst;
        }
        decompilation = {
          status: decompRes.status,
          provenanceTag: decompRes.provenanceTag,
          backend: decompRes.backend,
          backendVersion: decompRes.backendVersion,
          decompiledFileCount: decompAst.sourceFileCount,
          skippedLibraries: decompRes.classes?.skippedLibraries ?? 0,
          failedClasses: decompRes.classes?.failed ?? 0,
          privateUseOnly: Boolean(decompRes.privateUseOnly),
          remapping: decompRes.remapping ?? null,
          errors: decompRes.errors ?? [],
          hints: decompRes.hints ?? [],
        };
      } else {
        decompilation = {
          status: decompRes.status,
          provenanceTag: decompRes.provenanceTag ?? DECOMPILE_PROVENANCE_TAG,
          backend: decompRes.backend ?? null,
          backendVersion: decompRes.backendVersion ?? null,
          decompiledFileCount: 0,
          skippedLibraries: decompRes.classes?.skippedLibraries ?? 0,
          failedClasses: decompRes.classes?.failed ?? 0,
          privateUseOnly: Boolean(decompRes.privateUseOnly),
          remapping: decompRes.remapping ?? null,
          errors: decompRes.errors ?? [],
          hints: decompRes.hints ?? [],
        };
      }
    }
    const nativePinsPreview = options.horizonCommit || options.mixinsCommit
      ? { horizon: options.horizonCommit, mixins: options.mixinsCommit }
      : null;
    const target = chooseTarget(options.target, inspection, mapping, astSummary, nativePinsPreview);
    const nativePins = resolveNativePins(target, {
      horizonCommit: options.horizonCommit,
      mixinsCommit: options.mixinsCommit,
    });

    const name = typeof metadata.name === 'string' && metadata.name.trim() ? metadata.name.trim() : hmodId;
    const version = typeof metadata.version === 'string' && metadata.version.trim() ? metadata.version.trim() : '0.0.0';
    const license = typeof metadata.license === 'string' && metadata.license.trim() ? metadata.license.trim() : 'unknown';
    const side = resolveSide(metadata);
    const existingPortedFrom = normalizePortedFrom(metadata.portedFrom);
    const portedFrom = {
      id: existingPortedFrom?.id ?? metadata.id,
      version: existingPortedFrom?.version ?? version,
      license: existingPortedFrom?.license ?? license,
      ...(existingPortedFrom?.url ? { url: existingPortedFrom.url } : {}),
    };

    const namespaceSet = new Set([hmodId]);
    for (const ns of inspection.content?.assets?.namespaces ?? []) namespaceSet.add(ns);
    for (const ns of inspection.content?.data?.namespaces ?? []) namespaceSet.add(ns);
    for (const r of astSummary.registries) {
      if (r.namespace && HMOD_ID_PATTERN.test(r.namespace)) namespaceSet.add(r.namespace);
    }
    const namespaces = [...namespaceSet].sort(comparePaths);

    const claims = createPathClaims();
    const records = [];
    let generatedBytes = 0;
    let generatedLines = 0;
    let assetsCarriedFiles = 0;
    let dataMigratedFiles = 0;

    const writeGenerated = (rel, content) => {
      const problem = portablePathProblem(rel);
      if (problem) throw new Error(`Generated path ${JSON.stringify(rel)} is not portable: ${problem}`);
      if (!claims.add(rel)) return;
      const dest = resolveOutputPath(staging, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, 'utf8');
      generatedBytes += Buffer.byteLength(content, 'utf8');
      generatedLines += content.split(/\r?\n/).length;
      records.push({ path: rel, sha256: sha256File(dest) });
    };

    // 1. Copy assets deterministically
    const resRoot = resourceRoot(mat.root);
    const assetsDir = path.join(resRoot, 'assets');
    if (exists(assetsDir)) {
      walkFiles(assetsDir, (file) => {
        const rel = `assets/${relative(assetsDir, file)}`;
        const problem = portablePathProblem(rel);
        if (problem) throw new Error(`Resource path ${JSON.stringify(rel)} is not portable: ${problem}`);
        if (!claims.add(rel)) return;
        const dest = resolveOutputPath(staging, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(file, dest);
        assetsCarriedFiles += 1;
        records.push({ path: rel, sha256: sha256File(dest) });
      });
    }

    // 2. Automatically migrate data/ via migrateData() when present
    let dataMigration = null;
    const dataDir = path.join(resRoot, 'data');
    if (exists(dataDir)) {
      const migrationTemp = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.mig-`));
      try {
        dataMigration = migrateData(mat.root, migrationTemp, { force: true });
        const migratedDataDir = path.join(migrationTemp, 'data');
        if (exists(migratedDataDir)) {
          walkFiles(migratedDataDir, (file) => {
            const rel = `data/${relative(migratedDataDir, file)}`;
            const problem = portablePathProblem(rel);
            if (problem) throw new Error(`Migrated data path ${JSON.stringify(rel)} is not portable: ${problem}`);
            if (!claims.add(rel)) return;
            const dest = resolveOutputPath(staging, rel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(file, dest);
            const buf = fs.readFileSync(dest);
            generatedBytes += buf.length;
            generatedLines += buf.toString('utf8').split(/\r?\n/).length;
            dataMigratedFiles += 1;
            records.push({ path: rel, sha256: sha256File(dest) });
          });
        }
      } finally {
        fs.rmSync(migrationTemp, { recursive: true, force: true });
      }
    }

    // 3. Lower registries + properties + Part traits into Horizon content JSON and src/parts/*.rs
    const registryLowering = lowerRegistries({
      modId: hmodId,
      parsedFiles: astSummary.parsedFiles,
      sourceTextsByFile: astSummary.sourceTextsByFile,
      symbolTable: astSummary.symbolTable,
      fallbackRegistries: astSummary.registries,
    });
    for (const cf of registryLowering.contentFiles) {
      writeGenerated(cf.rel, cf.content);
    }

    // 4. Collect unresolved items deterministically
    const unresolvedItems = [];
    for (const m of astSummary.methods) {
      if (!m.transpiled) {
        unresolvedItems.push({
          kind: 'method',
          source: `${m.file}#${m.originalName}`,
          reason: m.skipReason || 'method body requires manual Horizon implementation',
        });
      }
    }
    for (const ev of astSummary.unmatchedEvents) {
      unresolvedItems.push({
        kind: 'event',
        source: `${ev.file}#${ev.event}`,
        reason: 'no exact Horizon hook match found in catalog; wire manually against pinned SDK',
      });
    }
    for (const mx of astSummary.unmatchedMixins) {
      unresolvedItems.push({
        kind: 'mixin',
        source: `${mx.file}#${mx.target}.${mx.method ?? mx.handler}`,
        reason: 'Java mixin requires Horizon Hook rewrite or pinned [[native.mixin]] entry',
      });
    }
    if (astSummary.sourceFileCount === 0 && (inspection.classes?.modOwned ?? 0) > 0) {
      unresolvedItems.push({
        kind: 'bytecode',
        source: `${inspection.classes.modOwned} mod-owned .class file(s)`,
        reason: 'bytecode-only JAR has no source files; pass --decompile with HORIZON_VINEFLOWER_JAR (or supply source / reimplement from hooks)',
      });
    }
    if (dataMigration && dataMigration.summary.unmapped > 0) {
      for (const entry of dataMigration.unmapped) {
        unresolvedItems.push({
          kind: 'data-schema',
          source: entry.source,
          reason: entry.reason || 'unmapped data schema requires manual verification',
        });
      }
    }
    for (const m of mapping.mappings ?? []) {
      if (m.blocking) {
        unresolvedItems.push({
          kind: 'blocker',
          source: m.id,
          reason: m.horizonTarget,
        });
      }
    }
    const apiLowering = lowerApis({
      modId: hmodId,
      side,
      parsedFiles: astSummary.parsedFiles,
      sourceTextsByFile: astSummary.sourceTextsByFile,
    });
    for (const item of registryLowering.unresolvedItems) {
      unresolvedItems.push(item);
    }
    for (const item of apiLowering.unresolvedItems) {
      unresolvedItems.push(item);
    }
    unresolvedItems.sort((a, b) => comparePaths(a.kind, b.kind) || comparePaths(a.source, b.source));

    // 5. Generate manifest and Rust crate files (for native or wasm)
    const capabilities = [];
    if (registryLowering.hasRegistries) {
      capabilities.push('registries');
    }
    writeGenerated('horizon-mod.toml', renderManifest({
      id: hmodId,
      name,
      version,
      license,
      side,
      namespaces,
      portedFrom,
      nativePins,
      gate,
      unmatchedMixins: astSummary.unmatchedMixins,
      capabilities,
    }));

    const generatedModules = [];
    if (target === 'native' || target === 'wasm') {
      writeGenerated('Cargo.toml', renderCargoToml({ id: hmodId, version, target }));

      const subMods = [];
      if (astSummary.constants.length) {
        writeGenerated('src/generated/constants.rs', renderConstantsRs(astSummary.constants));
        subMods.push('constants');
      }
      if (astSummary.enums.length || astSummary.records.length) {
        writeGenerated('src/generated/types.rs', renderTypesRs(astSummary.enums, astSummary.records));
        subMods.push('types');
      }
      const transpiledMethods = astSummary.methods.filter((m) => m.transpiled);
      if (transpiledMethods.length) {
        writeGenerated('src/generated/helpers.rs', renderHelpersRs(transpiledMethods));
        subMods.push('helpers');
      }
      if (apiLowering.modules.config) {
        writeGenerated('src/generated/config.rs', apiLowering.modules.config);
        subMods.push('config');
      } else if (astSummary.configs.length) {
        writeGenerated('src/generated/config.rs', renderConfigRs(hmodId, astSummary.configs));
        subMods.push('config');
      }
      if (apiLowering.modules.commands) {
        writeGenerated('src/generated/commands.rs', apiLowering.modules.commands);
        subMods.push('commands');
      } else if (astSummary.commands.length) {
        writeGenerated('src/generated/commands.rs', renderCommandsRs(astSummary.commands));
        subMods.push('commands');
      }
      if (apiLowering.modules.networking) {
        writeGenerated('src/generated/networking.rs', apiLowering.modules.networking);
        subMods.push('networking');
      } else if (astSummary.payloads.length) {
        writeGenerated('src/generated/networking.rs', renderNetworkingRs(astSummary.payloads));
        subMods.push('networking');
      }
      if (apiLowering.modules.keybinds) {
        writeGenerated('src/generated/keybinds.rs', apiLowering.modules.keybinds);
        subMods.push('keybinds');
      }
      if (registryLowering.entries.length || registryLowering.parts.length) {
        writeGenerated(
          'src/generated/registries.rs',
          renderRegistriesWithPartsRs(hmodId, registryLowering.entries, registryLowering.parts),
        );
        subMods.push('registries');
      }
      if (registryLowering.parts.length) {
        for (const part of registryLowering.parts) {
          writeGenerated(part.rel, part.content);
        }
        const partMods = registryLowering.parts.map((p) => p.moduleName).sort(comparePaths);
        writeGenerated('src/parts/mod.rs', `${partMods.map((m) => `pub mod ${m};`).join('\n')}\n`);
        generatedModules.push('parts');
      }
      if (subMods.length) {
        subMods.sort(comparePaths);
        writeGenerated('src/generated/mod.rs', `${subMods.map((m) => `pub mod ${m};`).join('\n')}\n`);
        generatedModules.push('generated');
      }

      generatedModules.sort(comparePaths);
      writeGenerated('src/lib.rs', renderLibRs({
        id: hmodId,
        originalId: metadata.id,
        version,
        loader: metadata.loader,
        license,
        target,
        plan,
        astSummary,
        generatedModules,
        gate,
        unresolvedItems,
        registryLowering,
      }));
    }

    // 6. Compute deterministic coverage & token-savings proof metrics
    //    directly comparing WITH mechanical transpilation vs WITHOUT transpilation.
    const transpiledMethodCount = astSummary.methods.filter((m) => m.transpiled).length;
    const mechanicalItems =
      1 // horizon-mod.toml manifest
      + assetsCarriedFiles
      + dataMigratedFiles
      + astSummary.constants.length
      + astSummary.enums.length
      + astSummary.records.length
      + transpiledMethodCount
      + astSummary.registries.length
      + astSummary.matchedHooks.length
      + astSummary.mixinHooks.length
      + astSummary.commands.length
      + astSummary.configs.length
      + astSummary.payloads.length;

    const totalItems = Math.max(mechanicalItems + unresolvedItems.length, 1);
    const automationCoveragePct = Math.round((100 * mechanicalItems) / totalItems);
    const estimatedSourceTokens = Math.ceil(astSummary.sourceBytes / 4);
    const estimatedGeneratedTokens = Math.ceil(generatedBytes / 4);

    // Baseline WITHOUT transpilation: an LLM/developer must read the original source
    // and author all migrated data, Horizon content JSON, Rust modules, hook bindings,
    // and unresolved logic from scratch.
    const estimatedRemainingAuthoringTokens = unresolvedItems.length * 80;
    const baselineInputTokens = estimatedSourceTokens;
    const baselineAuthoringTokens = estimatedGeneratedTokens + estimatedRemainingAuthoringTokens;
    const baselineTotalTokens = Math.max(baselineInputTokens + baselineAuthoringTokens, 1);

    // WITH mechanical transpilation: 0 LLM tokens needed for automatic conversions;
    // for partial conversions, the LLM only reads the unresolved fraction of source
    // and authors only the unresolved items.
    const unresolvedFraction = unresolvedItems.length / totalItems;
    const withTranspileInputTokens = unresolvedItems.length === 0
      ? 0
      : Math.ceil(estimatedSourceTokens * unresolvedFraction);
    const withTranspileAuthoringTokens = estimatedRemainingAuthoringTokens;
    const withTranspileTotalTokens = withTranspileInputTokens + withTranspileAuthoringTokens;

    const inputTokensSaved = Math.max(0, baselineInputTokens - withTranspileInputTokens);
    const authoringTokensSaved = Math.max(0, baselineAuthoringTokens - withTranspileAuthoringTokens);
    const estimatedTokensSaved = Math.max(0, baselineTotalTokens - withTranspileTotalTokens);
    const estimatedTokenReductionPct = Math.round((100 * estimatedTokensSaved) / baselineTotalTokens);

    const conversionStatus = unresolvedItems.length === 0 ? 'automatic' : 'partial';

    const metrics = {
      baselineMode: 'without-transpilation',
      sourceFiles: astSummary.sourceFileCount,
      sourceBytes: astSummary.sourceBytes,
      sourceLines: astSummary.sourceLines,
      estimatedSourceTokens,
      generatedBytes,
      generatedLines,
      estimatedGeneratedTokens,
      assetsCarriedFiles,
      dataMigratedFiles,
      mechanicalItems,
      transpiledMethods: transpiledMethodCount,
      transpiledStatements: astSummary.transpiledStatements,
      tokensSavedEstimate: Math.max(estimatedTokensSaved, estimateStatementsTokenSavings(astSummary.transpiledStatements)),
      unresolvedItems: unresolvedItems.length,
      automationCoveragePct,
      baselineWithoutTranspile: {
        estimatedInputTokens: baselineInputTokens,
        estimatedAuthoringTokens: baselineAuthoringTokens,
        estimatedTotalTokens: baselineTotalTokens,
      },
      withTranspile: {
        estimatedInputTokens: withTranspileInputTokens,
        estimatedAuthoringTokens: withTranspileAuthoringTokens,
        estimatedTotalTokens: withTranspileTotalTokens,
      },
      savingsVsNoTranspile: {
        inputTokensSaved,
        authoringTokensSaved,
        tokensSaved: estimatedTokensSaved,
        reductionPct: estimatedTokenReductionPct,
      },
      estimatedTokensSaved,
      estimatedRemainingTokens: withTranspileTotalTokens,
      estimatedTokenReductionPct,
    };

    const modInfo = {
      id: hmodId,
      originalId: metadata.id,
      name,
      version,
      loader: metadata.loader,
      license,
      side,
    };

    const reportJson = `${JSON.stringify({
      schemaVersion: TRANSPILE_SCHEMA_VERSION,
      kind: TRANSPILE_KIND,
      conversionStatus,
      target,
      mod: modInfo,
      gate,
      metrics,
      decompilation,
      converted: {
        constants: astSummary.constants.length,
        enums: astSummary.enums.length,
        records: astSummary.records.length,
        transpiledMethods: transpiledMethodCount,
        totalMethods: astSummary.methods.length,
        registries: astSummary.registries.length,
        matchedHooks: astSummary.matchedHooks.map((h) => h.hook.name).sort(comparePaths),
        mixinHooks: astSummary.mixinHooks.map((h) => h.hook.name).sort(comparePaths),
        commands: [...new Set(astSummary.commands.map((c) => c.name))].sort(comparePaths),
        configs: astSummary.configs.length,
        payloads: astSummary.payloads.length,
        keybinds: astSummary.keybinds.length,
      },
      parserBackendUsed: astSummary.parserBackendUsed,
      unresolvedItems,
    }, null, 2)}\n`;
    writeGenerated('translation-report.json', reportJson);

    const portingMd = renderPortingMd({
      mod: modInfo,
      target,
      conversionStatus,
      gate,
      metrics,
      astSummary,
      dataMigration,
      decompilation,
      unresolvedItems,
      files: [...records.map((r) => r.path), 'PORTING.md'],
    });
    writeGenerated('PORTING.md', portingMd);

    // 7. Validate generated .hmod layout
    const layout = validateHmodLayout(staging);
    if (!layout.valid) {
      const detail = layout.errors.map((issue) => `${issue.code}: ${issue.message}`).join('; ');
      throw new Error(`Generated transpile output failed layout validation: ${detail}`);
    }

    records.sort((a, b) => comparePaths(a.path, b.path));
    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(staging, outAbs);
    staged = false;

    return {
      schemaVersion: TRANSPILE_SCHEMA_VERSION,
      kind: TRANSPILE_KIND,
      status: 'converted',
      conversionStatus,
      target,
      outDir: outAbs,
      mod: modInfo,
      namespaces,
      nativePinsEmitted: Boolean(nativePins),
      planDigest: plan.planDigest,
      gate: { ...gate, mode: conversionStatus },
      metrics,
      decompilation,
      converted: {
        constants: astSummary.constants.length,
        enums: astSummary.enums.length,
        records: astSummary.records.length,
        transpiledMethods: transpiledMethodCount,
        totalMethods: astSummary.methods.length,
        registries: astSummary.registries.length,
        matchedHooks: astSummary.matchedHooks.map((h) => h.hook.name).sort(comparePaths),
        mixinHooks: astSummary.mixinHooks.map((h) => h.hook.name).sort(comparePaths),
        commands: [...new Set(astSummary.commands.map((c) => c.name))].sort(comparePaths),
        configs: astSummary.configs.length,
        payloads: astSummary.payloads.length,
        keybinds: astSummary.keybinds.length,
      },
      parserBackendUsed: astSummary.parserBackendUsed,
      symbolStats: astSummary.symbolTable.stats,
      horizonPartCandidates: astSummary.symbolTable.horizonPartCandidates,
      unresolvedItems,
      files: records.map((record) => record.path),
      digests: Object.fromEntries(records.map((record) => [record.path, record.sha256])),
      layout,
    };
  } finally {
    if (staged) fs.rmSync(staging, { recursive: true, force: true });
    if (decompTmp) fs.rmSync(decompTmp, { recursive: true, force: true });
    mat.cleanup();
  }
}

export function transpileToText(result) {
  const lines = [
    `# Horizon mechanical transpile: ${result.mod?.id ?? '(unknown)'} [${result.status}]`,
    `Conversion status: ${result.conversionStatus}`,
    `Licence tier: ${result.gate.tier} (defaultEnabled=${result.gate.defaultEnabled ? 'yes' : 'no'}, optInRequired=${result.gate.optInRequired ? 'yes' : 'no'}, redistributable=${result.gate.redistributable ? 'yes' : 'no'})`,
  ];
  if (result.gate.privateOnlyMarker) {
    lines.push(`Notice: ${result.gate.privateOnlyMarker}`);
  }
  if (result.gate.usagePrompt) {
    lines.push(`Usage prompt: ${result.gate.usagePrompt}`);
  }
  if (result.gate.reason) {
    lines.push(`Gate reason: ${result.gate.reason}`);
  }
  if (result.status !== 'converted') {
    lines.push(`Disclaimer: ${result.gate.disclaimer}`);
    return `${lines.join('\n')}\n`;
  }
  lines.push(
    `Target: ${result.target}`,
    `Source: ${result.mod.originalId} ${result.mod.version} (${result.mod.loader}, ${result.mod.license})`,
    `Namespaces: ${result.namespaces.join(', ')}`,
    `Parity plan digest: ${result.planDigest}`,
    `Automation coverage: ${result.metrics.automationCoveragePct}% (${result.metrics.mechanicalItems} mechanical, ${result.metrics.unresolvedItems} unresolved)`,
    `Estimated tokens vs. no transpilation: ${result.metrics.withTranspile.estimatedTotalTokens} remaining vs. ${result.metrics.baselineWithoutTranspile.estimatedTotalTokens} baseline (saved ${result.metrics.estimatedTokensSaved}, ~${result.metrics.estimatedTokenReductionPct}% reduction)`,
    `Layout valid: ${result.layout.valid ? 'yes' : 'no'} (errors=${result.layout.errors.length}, warnings=${result.layout.warnings.length})`,
    `Files: ${result.files.length}`,
    ...result.files.map((file) => `sha256 ${result.digests[file]}  ${file}`),
  );
  return `${lines.join('\n')}\n`;
}
