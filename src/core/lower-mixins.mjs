// Deterministic Mixin and event-bus lowering against the full 898-hook
// Horizon catalog (src/horizon-hooks.mjs), with candidate [[native.mixin]]
// fallback only when no verified Hook fits.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { HOOK_CATALOG } from '../horizon-hooks.mjs';
import { toSnakeCase } from './java-ast.mjs';
import { comparePaths } from './shared.mjs';

export const MIXIN_LOWERING_SCHEMA_VERSION = 1;

const HOOK_BY_NAME = new Map(HOOK_CATALOG.map((hook) => [hook.name, hook]));

// Curated high-frequency aliases checked first before scanning all 898 hooks.
const DIRECT_EVENT_HOOKS = Object.freeze({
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

export const MIXIN_KIND_TO_NATIVE_CANDIDATE = Object.freeze({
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

// Common Minecraft Mixin target+method semantics mapped to verified HOOK_CATALOG names.
const MIXIN_SEMANTIC_RULES = Object.freeze([
  { target: /player/i, method: /tick/i, hooks: ['entity_tick_post', 'entity_tick_listened'] },
  { target: /(hud|gui|ingamegui)/i, method: /(render|draw)/i, hooks: ['health_hud'] },
  { target: /(minecraft|minecraftclient)/i, method: /^tick$/i, hooks: ['client_tick_post', 'client_tick_pre'] },
  { target: /minecraftserver/i, method: /(tickserver|tickchildren|^tick$)/i, hooks: ['server_tick_post', 'server_tick_pre'] },
  { target: /(serverplayer|player)/i, method: /attack/i, hooks: ['attack_entity'] },
]);

function sanitizeComment(value) {
  return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tomlString(value) {
  const text = String(value ?? '');
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
}

function splitCounterpartTokens(entry) {
  return String(entry ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Query all 898 hooks in HOOK_CATALOG across Fabric, NeoForge, and Paper
 * counterpart fields using deterministic exact-first scoring.
 */
export function lookupHookInCatalog(eventName) {
  const raw = String(eventName ?? '').trim();
  if (!raw) return null;

  const direct = DIRECT_EVENT_HOOKS[raw] ?? [];
  for (const name of direct) {
    const hook = HOOK_BY_NAME.get(name);
    if (hook) return { hook, matchKind: 'exact-alias', score: 100 };
  }

  const tail = raw.split('.').pop();
  const tailLower = tail.toLowerCase();
  const rawLower = raw.toLowerCase();
  let best = null;

  for (const hook of HOOK_CATALOG) {
    const sources = [
      ...(hook.fabric ?? []).map((v) => ({ field: 'fabric', v })),
      ...(hook.neoforge ?? []).map((v) => ({ field: 'neoforge', v })),
      ...(hook.paper ?? []).map((v) => ({ field: 'paper', v })),
    ];

    for (const { field, v } of sources) {
      for (const token of splitCounterpartTokens(v)) {
        const tokLower = token.toLowerCase();
        let score = 0;
        let matchKind = null;
        if (tokLower === rawLower) {
          score = field === 'fabric' ? 98 : field === 'neoforge' ? 97 : 95;
          matchKind = `exact-${field}`;
        } else if (tail && (tokLower.endsWith(`.${tailLower}`) || tokLower === tailLower)) {
          score = field === 'fabric' ? 85 : field === 'neoforge' ? 84 : 80;
          matchKind = `tail-${field}`;
        }
        if (score > 0 && (!best || score > best.score || (score === best.score && comparePaths(hook.name, best.hook.name) < 0))) {
          best = { hook, matchKind, score };
        }
      }
    }
  }

  return best;
}

function findMatchingParen(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === q) break;
        i += 1;
      }
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Parse detailed Mixin injector annotations from a Java/Kotlin source file,
 * including @Mixin targets, MixinExtras @WrapOperation/@ModifyExpressionValue,
 * @At(value, target, shift, ordinal), cancellable, and LocalCapture locals.
 */
export function parseDetailedMixins(source, relPath) {
  const text = String(source ?? '');
  const mixinMatch = text.match(/@Mixin\s*\(\s*([^)]+)\)/);
  if (!mixinMatch) return [];

  const targetList = mixinMatch[1]
    .replace(/^\s*value\s*=\s*/, '')
    .replace(/^\s*\{\s*|\s*\}\s*$/g, '')
    .split(',')
    .map((t) => t.replace(/\.class\b/g, '').trim())
    .filter(Boolean);
  const primaryTarget = targetList[0] ?? 'UnknownTarget';

  const results = [];
  const injectorRe = /@(Inject|Redirect|Overwrite|ModifyArg|ModifyArgs|ModifyConstant|ModifyVariable|ModifyExpressionValue|WrapOperation)\b/g;
  let m;
  while ((m = injectorRe.exec(text)) !== null) {
    const kind = m[1];
    let pos = m.index + m[0].length;
    while (pos < text.length && /\s/.test(text[pos])) pos += 1;

    let args = '';
    if (text[pos] === '(') {
      const closeIdx = findMatchingParen(text, pos);
      if (closeIdx === -1) continue;
      args = text.slice(pos + 1, closeIdx);
      pos = closeIdx + 1;
    }

    const sigSlice = text.slice(pos, pos + 400);
    const sigMatch = sigSlice.match(/^\s*(?:@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*)*(?:(?:public|private|protected|static|final)\s+)*[A-Za-z0-9_<>[\].?]+\s+([A-Za-z0-9_$]+)\s*\(([^)]*)\)/);
    if (!sigMatch) continue;
    const handler = sigMatch[1];
    const rawParams = (sigMatch[2] || '').trim();

    const methodMatch = args.match(/method\s*=\s*(?:\{\s*)?"([^"]+)"/);
    let atBlock = '';
    const atHeadMatch = /@(?:[A-Za-z0-9_.]+\.)?At\s*\(/.exec(args);
    if (atHeadMatch) {
      const atOpen = atHeadMatch.index + atHeadMatch[0].length - 1;
      const atClose = findMatchingParen(args, atOpen);
      if (atClose !== -1) atBlock = args.slice(atOpen + 1, atClose);
    }
    const atValueMatch = atBlock.match(/(?:value\s*=\s*)?"([^"]+)"/);
    const atTargetMatch = atBlock.match(/target\s*=\s*"([^"]+)"/);
    const atShiftMatch = atBlock.match(/shift\s*=\s*(?:At\.)?Shift\.([A-Z_]+)/);
    const atOrdinalMatch = atBlock.match(/ordinal\s*=\s*(\d+)/);
    const localsMatch = args.match(/locals\s*=\s*(?:LocalCapture\.)?([A-Z_]+)/);
    const cancellable = /cancellable\s*=\s*true/.test(args);

    const bindings = rawParams
      ? rawParams.split(',').map((p) => {
          const tokens = p.replace(/@[A-Za-z0-9_.]+\s*(?:\([^)]*\))?\s*/g, '').trim().split(/\s+/);
          return tokens[tokens.length - 1] ?? null;
        }).filter(Boolean)
      : [];

    results.push({
      file: relPath,
      target: primaryTarget,
      allTargets: targetList,
      kind,
      handler,
      method: methodMatch ? methodMatch[1] : null,
      at: atValueMatch ? atValueMatch[1] : null,
      atTarget: atTargetMatch ? atTargetMatch[1] : null,
      atShift: atShiftMatch ? atShiftMatch[1] : null,
      atOrdinal: atOrdinalMatch ? Number(atOrdinalMatch[1]) : null,
      cancellable,
      locals: localsMatch ? localsMatch[1] : null,
      bindings,
    });
  }

  results.sort((a, b) => comparePaths(`${a.file}:${a.target}:${a.handler}`, `${b.file}:${b.target}:${b.handler}`));
  return results;
}

/**
 * Resolve a Mixin descriptor to a verified Horizon Hook when semantics match.
 * Returns null when no verified Hook fits (requiring candidate [[native.mixin]] fallback).
 */
export function resolveHookForDetailedMixin(mixin) {
  const target = String(mixin.target ?? '');
  const method = String(mixin.method ?? '');

  for (const rule of MIXIN_SEMANTIC_RULES) {
    if (rule.target.test(target) && rule.method.test(method)) {
      for (const hookName of rule.hooks) {
        const hook = HOOK_BY_NAME.get(hookName);
        if (hook) {
          return { hook, matchKind: 'semantic-rule' };
        }
      }
    }
  }

  // Secondary check against HOOK_CATALOG paper/neoforge/fabric counterpart names.
  if (method) {
    const methodLookup = lookupHookInCatalog(method);
    if (methodLookup && methodLookup.score >= 95) {
      return { hook: methodLookup.hook, matchKind: methodLookup.matchKind };
    }
  }

  return null;
}

export function nativeCandidateKind(mixin) {
  if (mixin.kind === 'Inject') {
    if (mixin.at === 'RETURN' || mixin.at === 'TAIL') return 'RETURN';
    if (mixin.at === 'INVOKE' && mixin.atShift === 'AFTER') return 'AFTER_CALL';
    if (mixin.at === 'INVOKE') return 'BEFORE_CALL';
    return 'HEAD';
  }
  return MIXIN_KIND_TO_NATIVE_CANDIDATE[mixin.kind] ?? 'HEAD';
}

/**
 * Reject [[native.state]] explicitly per docs/horizon.md.
 */
export function validateNativeMixinSection(tomlText) {
  if (/\[\[\s*native\.state\s*\]\]/.test(String(tomlText ?? ''))) {
    throw new Error('Refusing [[native.state]]: Horizon forbids [[native.state]] in horizon-mod.toml');
  }
  return true;
}

export function renderCandidateNativeMixinsToml(unmatchedMixins) {
  if (!unmatchedMixins.length) return [];
  const lines = [
    '',
    '# Candidate [[native.mixin]] entries (unverified; prefer Horizon Hooks first).',
    '# WARNING: native mods run unsandboxed with full user permissions.',
    '# [[native.state]] is refused by Horizon and is never emitted.',
  ];
  for (const m of unmatchedMixins) {
    const id = toSnakeCase(`${m.target}_${m.handler}`);
    const target = `${m.target}::${m.method ?? 'unknown'}`;
    const kind = nativeCandidateKind(m);
    const helper = toSnakeCase(m.handler);
    lines.push('# [[native.mixin]]');
    lines.push(`# id = ${tomlString(id)}`);
    lines.push(`# target = ${tomlString(target)}`);
    lines.push(`# kind = ${tomlString(kind)}`);
    lines.push(`# helper = ${tomlString(helper)}`);
    if (Array.isArray(m.bindings) && m.bindings.length > 0) {
      lines.push(`# bindings = [${m.bindings.map((b) => tomlString(b)).join(', ')}]`);
    }
    if (m.cancellable) lines.push('# cancellable = true');
    if (m.atTarget) lines.push(`# selector = ${tomlString(m.atTarget)}`);
    if (m.atOrdinal !== null && m.atOrdinal !== undefined) lines.push(`# ordinal = ${m.atOrdinal}`);
    if (kind === 'OVERWRITE') {
      lines.push(`# WARNING: OVERWRITE target ${sanitizeComment(target)} requires uniqueness check against other native mods.`);
    }
  }
  return lines;
}

export function renderMixinConversionTableMd(matchedEvents, matchedMixins, unmatchedMixins) {
  const lines = [
    '## Mixin and Event Conversion Table',
    '',
    '| Source | Kind | Horizon target | Status |',
    '| --- | --- | --- | --- |',
  ];
  for (const ev of matchedEvents) {
    lines.push(`| \`${sanitizeComment(ev.source)}\` | event | Hook \`${ev.hook.name}\` | verified-hook |`);
  }
  for (const mx of matchedMixins) {
    lines.push(`| \`@Mixin(${sanitizeComment(mx.mixin.target)}) ${mx.mixin.kind} ${sanitizeComment(mx.mixin.method ?? mx.mixin.handler)}\` | mixin | Hook \`${mx.hook.name}\` | verified-hook |`);
  }
  for (const mx of unmatchedMixins) {
    const kind = nativeCandidateKind(mx);
    lines.push(`| \`@Mixin(${sanitizeComment(mx.target)}) ${mx.kind} ${sanitizeComment(mx.method ?? mx.handler)}\` | mixin | Candidate \`[[native.mixin]]\` (${kind}) | candidate-only |`);
  }
  lines.push('');
  return lines.join('\n');
}

export function renderMixinHelpersRs(matchedMixins, unmatchedMixins) {
  const lines = [
    '// Generated by horizon-port lower-mixins.',
    '// Hooks listeners always take precedence over [[native.mixin]] candidates.',
    '',
  ];
  for (const entry of matchedMixins) {
    const fnName = toSnakeCase(entry.mixin.handler || entry.hook.name);
    lines.push(`// Verified Hook match: \`${entry.hook.name}\` (side=${entry.hook.side}, contract=${entry.hook.contract})`);
    lines.push(`#[mod_api::listener(priority = 0)]`);
    lines.push(`pub fn ${fnName}() {`);
    lines.push(`    // TODO: port @Mixin(${sanitizeComment(entry.mixin.target)}) ${entry.mixin.kind} logic here.`);
    lines.push('}', '');
  }
  for (const mx of unmatchedMixins) {
    const fnName = toSnakeCase(mx.handler);
    const kind = nativeCandidateKind(mx);
    lines.push(`// CANDIDATE ONLY (unsandboxed native): [[native.mixin]] kind=${kind} target=${sanitizeComment(mx.target)}::${sanitizeComment(mx.method ?? 'unknown')}`);
    if (kind === 'OVERWRITE') {
      lines.push('// WARNING: OVERWRITE must be unique across all loaded native mods.');
    }
    lines.push(`pub fn ${fnName}() {`);
    lines.push('    // Verify exact Horizon Rust target path via `cargo horizon-mod internals` before enabling.');
    lines.push('}', '');
  }
  return lines.join('\n');
}

/**
 * Orchestrate deterministic event + Mixin lowering across parsed files and
 * raw source texts against the full 898-hook catalog.
 */
export function lowerMixins({
  events = [],
  mixins = [],
  sourceTextsByFile = {},
} = {}) {
  const matchedEvents = [];
  const unmatchedEvents = [];
  const seenHooks = new Set();

  for (const ev of [...events].sort((a, b) => comparePaths(`${a.file}:${a.event}`, `${b.file}:${b.event}`))) {
    const found = lookupHookInCatalog(ev.event);
    if (found) {
      if (!seenHooks.has(found.hook.name)) {
        seenHooks.add(found.hook.name);
        matchedEvents.push({ source: ev.event, file: ev.file, hook: found.hook, matchKind: found.matchKind });
      }
    } else {
      unmatchedEvents.push(ev);
    }
  }

  // Prefer detailed Mixin parsing from raw source when available; fall back to pre-parsed records.
  const detailedMixins = [];
  const filesWithDetailed = new Set();
  for (const [rel, raw] of Object.entries(sourceTextsByFile).sort(([a], [b]) => comparePaths(a, b))) {
    const parsed = parseDetailedMixins(raw, rel);
    if (parsed.length > 0) {
      filesWithDetailed.add(rel);
      detailedMixins.push(...parsed);
    }
  }
  for (const mx of mixins) {
    if (!filesWithDetailed.has(mx.file)) {
      detailedMixins.push({ ...mx, bindings: mx.bindings ?? [], atTarget: null, atShift: null, atOrdinal: null, locals: null });
    }
  }
  detailedMixins.sort((a, b) => comparePaths(`${a.file}:${a.target}:${a.handler}`, `${b.file}:${b.target}:${b.handler}`));

  const matchedMixins = [];
  const unmatchedMixins = [];
  const warnings = [];
  const overwriteTargets = new Map();

  for (const mx of detailedMixins) {
    const found = resolveHookForDetailedMixin(mx);
    if (found) {
      if (!seenHooks.has(found.hook.name)) {
        seenHooks.add(found.hook.name);
        matchedMixins.push({ mixin: mx, hook: found.hook, matchKind: found.matchKind });
      }
    } else {
      unmatchedMixins.push(mx);
      const kind = nativeCandidateKind(mx);
      if (kind === 'OVERWRITE') {
        const key = `${mx.target}::${mx.method ?? 'unknown'}`;
        const prev = overwriteTargets.get(key) ?? 0;
        overwriteTargets.set(key, prev + 1);
        warnings.push({
          kind: 'overwrite-uniqueness',
          target: key,
          message: `OVERWRITE mixin on ${key} requires uniqueness across all loaded native mods`,
        });
      }
    }
  }

  return {
    schemaVersion: MIXIN_LOWERING_SCHEMA_VERSION,
    matchedEvents,
    unmatchedEvents,
    matchedMixins,
    unmatchedMixins,
    warnings,
    helpersRs: (matchedMixins.length > 0 || unmatchedMixins.length > 0)
      ? renderMixinHelpersRs(matchedMixins, unmatchedMixins)
      : null,
    manifestCandidateLines: renderCandidateNativeMixinsToml(unmatchedMixins),
    conversionTableMd: (matchedEvents.length > 0 || matchedMixins.length > 0 || unmatchedMixins.length > 0)
      ? renderMixinConversionTableMd(matchedEvents, matchedMixins, unmatchedMixins)
      : null,
  };
}
