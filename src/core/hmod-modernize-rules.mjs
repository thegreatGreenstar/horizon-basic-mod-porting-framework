// Horizon mod modernization and performance anti-pattern analyzer.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { comparePaths, exists, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';

export const MODERNIZE_RULES_SCHEMA_VERSION = 1;
export const MODERNIZE_RULES_KIND = 'horizon-port-modernize-analysis';

export const MODERNIZE_RULE_CATALOG = Object.freeze([
  Object.freeze({
    id: 'mixin-to-hook-or-part',
    category: 'mixin-replacement',
    defaultAction: 'scrap-and-replace',
    rewriteMode: 'assisted',
    title: 'Replace [[native.mixin]] with target-SDK Hook or Part trait',
    preconditions: ['Target SDK surface exposes a verified matching Hook or Part counterpart', 'Behavior equivalence verified by parity evidence'],
  }),
  Object.freeze({
    id: 'tick-polling-to-event-or-delayed-task',
    category: 'tick-loop',
    defaultAction: 'scrap-and-replace',
    rewriteMode: 'deterministic',
    title: 'Replace tick-loop countdown timer or polling with delayed-tasks or event hook',
    preconditions: ['Countdown interval is deterministic and does not require per-tick side effects'],
  }),
  Object.freeze({
    id: 'loop-set-block-to-bulk-edit',
    category: 'bulk-block-edits',
    defaultAction: 'scrap-and-replace',
    rewriteMode: 'deterministic',
    title: 'Batch repeated single-block mutations with bulk-block-edits',
    preconditions: ['Intermediate block reads inside the loop do not depend on earlier writes'],
  }),
  Object.freeze({
    id: 'hot-hook-identifier-parse',
    category: 'hot-path-alloc',
    defaultAction: 'scrap-and-replace',
    rewriteMode: 'deterministic',
    title: 'Hoist Identifier::parse() out of hot tick/render hooks',
    preconditions: ['Identifier string argument is a static literal or invariant across calls'],
  }),
  Object.freeze({
    id: 'hot-hook-format-or-clone',
    category: 'hot-path-alloc',
    defaultAction: 'assisted',
    rewriteMode: 'assisted',
    title: 'Avoid format!() or redundant .clone() allocations in hot tick/render hooks',
    preconditions: ['Ownership and lifetime rules allow borrowing or pre-allocated buffers'],
  }),
  Object.freeze({
    id: 'deprecated-eol-surface-call',
    category: 'deprecation-eol',
    defaultAction: 'scrap-and-replace',
    rewriteMode: 'deterministic',
    title: 'Replace deprecated or EOL Horizon Hook/Host item with target replacement',
    preconditions: ['Target SDK surface names a replacement or migration pattern'],
  }),
  Object.freeze({
    id: 'wasm-wire-batching',
    category: 'wasm-wire',
    defaultAction: 'assisted',
    rewriteMode: 'assisted',
    title: 'Batch per-entity host crossings in Wasm mod using #[derive(mod_api::Wire)] payload',
    preconditions: ['Host API supports batched payload or shared mod_api Wire struct'],
  }),
  Object.freeze({
    id: 'pure-data-rust-to-content-json',
    category: 'content-json',
    defaultAction: 'assisted',
    rewriteMode: 'assisted',
    title: 'Promote pure-data Rust registrations to data/<id>/horizon/ JSON',
    preconditions: ['Registration contains static properties only with no custom Part logic'],
  }),
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parse a Firefox Profiler Marker Table JSON emitted by Horizon /modprofile.
 * Fails closed on malformed payloads. Exact internal field names beyond the
 * documented marker table structure remain *(unverified)*.
 */
export function parseModProfile(profileJson) {
  const data = typeof profileJson === 'string' ? JSON.parse(profileJson) : profileJson;
  if (!isPlainObject(data)) {
    throw new Error('modprofile JSON must be an object');
  }
  const threads = Array.isArray(data.threads) ? data.threads : null;
  if (!threads) {
    throw new Error('modprofile JSON must contain a threads array');
  }
  const hookStats = new Map();
  let totalMarkers = 0;

  for (const thread of threads) {
    if (!isPlainObject(thread) || !isPlainObject(thread.markers)) {
      throw new Error('modprofile thread is missing a markers table object');
    }
    const { markers, stringArray = [] } = thread;
    if (!Array.isArray(markers.startTime) || !Array.isArray(markers.endTime) || !Array.isArray(markers.name)) {
      throw new Error('modprofile markers table must contain startTime, endTime, and name arrays');
    }
    const len = markers.name.length;
    if (markers.startTime.length !== len || markers.endTime.length !== len) {
      throw new Error('modprofile markers table arrays must have equal length');
    }
    const dataArr = Array.isArray(markers.data) ? markers.data : [];
    for (let i = 0; i < len; i += 1) {
      const nameIdx = markers.name[i];
      const rawName = typeof nameIdx === 'number' ? stringArray[nameIdx] : nameIdx;
      const hookName = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : null;
      if (!hookName) continue;
      const start = Number(markers.startTime[i]);
      const end = Number(markers.endTime[i]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
      const entryData = isPlainObject(dataArr[i]) ? dataArr[i] : {};
      const durationNs = typeof entryData.durationNs === 'number' && Number.isFinite(entryData.durationNs)
        ? entryData.durationNs
        : Math.round((end - start) * 1e6);
      const calls = typeof entryData.calls === 'number' && Number.isFinite(entryData.calls) && entryData.calls > 0
        ? entryData.calls
        : 1;
      const modId = typeof entryData.mod === 'string' ? entryData.mod : null;
      const key = modId ? `${modId}::${hookName}` : hookName;
      const prev = hookStats.get(key) ?? { key, mod: modId, hook: hookName, calls: 0, totalNs: 0, maxNs: 0 };
      prev.calls += calls;
      prev.totalNs += durationNs;
      if (durationNs > prev.maxNs) prev.maxNs = durationNs;
      hookStats.set(key, prev);
      totalMarkers += 1;
    }
  }

  const hooks = [...hookStats.values()].sort((a, b) => b.totalNs - a.totalNs || comparePaths(a.key, b.key));
  return {
    schemaVersion: MODERNIZE_RULES_SCHEMA_VERSION,
    totalMarkers,
    hooks,
  };
}

function findProfileCost(profile, hookName) {
  if (!profile || !hookName) return { calls: 0, totalNs: 0, maxNs: 0 };
  let calls = 0;
  let totalNs = 0;
  let maxNs = 0;
  for (const h of profile.hooks) {
    if (h.hook === hookName || h.hook.endsWith(`::${hookName}`) || h.hook.includes(hookName)) {
      calls += h.calls;
      totalNs += h.totalNs;
      if (h.maxNs > maxNs) maxNs = h.maxNs;
    }
  }
  return { calls, totalNs, maxNs };
}

function findLineNumber(text, index) {
  return text.slice(0, index).split('\n').length;
}

function extractHotHookBlocks(text) {
  const blocks = [];
  const hotHookRe = /\bfn\s+(server_tick|client_tick|tick|render_[a-z0-9_]*|on_tick)\s*\([^)]*\)[^{]*\{/g;
  for (const m of text.matchAll(hotHookRe)) {
    const start = m.index + m[0].length - 1;
    let depth = 0;
    let end = start;
    for (let i = start; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    blocks.push({
      hook: m[1],
      start: m.index,
      end: end + 1,
      line: findLineNumber(text, m.index),
      body: text.slice(start, end + 1),
    });
  }
  return blocks;
}

export function analyzeHmodModernization(modDir, options = {}) {
  if (!modDir || !exists(modDir)) {
    throw new Error(`Mod directory does not exist: ${String(modDir)}`);
  }
  const profile = options.modProfile ? parseModProfile(options.modProfile) : null;
  const surfaceItems = Array.isArray(options.targetSurface?.items) ? options.targetSurface.items : [];
  const deprecatedMap = new Map();
  const counterpartIndex = new Map();
  for (const item of surfaceItems) {
    if (!isPlainObject(item) || typeof item.id !== 'string') continue;
    if (item.deprecated) {
      deprecatedMap.set(item.id, typeof item.replacement === 'string' ? item.replacement : null);
    }
    if (Array.isArray(item.counterparts)) {
      for (const cp of item.counterparts) {
        if (typeof cp === 'string' && cp.trim()) {
          counterpartIndex.set(cp.trim().toLowerCase(), item.id);
        }
      }
    }
  }

  const findings = [];
  const addFinding = (ruleId, detail) => {
    const rule = MODERNIZE_RULE_CATALOG.find((r) => r.id === ruleId);
    const cost = findProfileCost(profile, detail.hook ?? null);
    findings.push({
      ruleId,
      category: rule.category,
      defaultAction: detail.defaultAction ?? rule.defaultAction,
      rewriteMode: detail.rewriteMode ?? rule.rewriteMode,
      path: detail.path,
      line: detail.line ?? null,
      hook: detail.hook ?? null,
      message: detail.message,
      replacement: detail.replacement ?? null,
      preconditions: rule.preconditions,
      profileCost: cost,
    });
  };

  let isWasm = false;
  const manifestPath = path.join(modDir, 'horizon-mod.toml');
  if (exists(manifestPath)) {
    const toml = parseTomlLite(fs.readFileSync(manifestPath, 'utf8'));
    isWasm = Boolean(toml.tables?.wasm || toml.top?.wasm);
    const mixins = toml.arrays?.['native.mixin'] ?? [];
    for (const mx of mixins) {
      if (!isPlainObject(mx)) continue;
      const id = typeof mx.id === 'string' ? mx.id : 'unnamed';
      const target = typeof mx.target === 'string' ? mx.target : '';
      const matchedHook = counterpartIndex.get(target.toLowerCase()) ?? null;
      addFinding('mixin-to-hook-or-part', {
        path: 'horizon-mod.toml',
        hook: matchedHook,
        replacement: matchedHook ?? 'Hooks / Part trait',
        rewriteMode: matchedHook ? 'deterministic' : 'assisted',
        message: `[[native.mixin]] "${id}" (target: "${target || 'unknown'}") should be replaced by a first-class Hook or Part trait${matchedHook ? ` (${matchedHook})` : ''}`,
      });
    }
  }

  const rsFiles = [];
  walkFiles(modDir, (full) => {
    const rel = toPosix(path.relative(modDir, full));
    if (rel.endsWith('.rs')) rsFiles.push(rel);
  });
  rsFiles.sort(comparePaths);

  for (const rel of rsFiles) {
    const text = fs.readFileSync(path.join(modDir, rel), 'utf8');
    const hotBlocks = extractHotHookBlocks(text);

    for (const block of hotBlocks) {
      // (b) Tick-loop polling / manual countdown timer
      if (/\b(?:tick_counter|cooldown|ticks_left)\s*(?:-=|\+=)\s*1\b/.test(block.body) || /\bfor\s+\w+\s+in\s+[^\{]*\bentities\b/.test(block.body)) {
        addFinding('tick-polling-to-event-or-delayed-task', {
          path: rel,
          line: block.line,
          hook: block.hook,
          replacement: 'delayed-tasks / event hook',
          message: `Hook "${block.hook}" performs tick polling or manual countdown timer maintenance; replace with delayed-tasks or an event hook`,
        });
      }
      // (d) Hot-hook Identifier::parse(...)
      if (/\bIdentifier::parse\s*\(/.test(block.body)) {
        addFinding('hot-hook-identifier-parse', {
          path: rel,
          line: block.line,
          hook: block.hook,
          replacement: 'static/cached Identifier',
          message: `Hook "${block.hook}" calls Identifier::parse() on the hot path; hoist or cache it`,
        });
      }
      // (d) Hot-hook format!(...) or .clone()
      if (/\bformat!\s*\(/.test(block.body) || /\.clone\s*\(\s*\)/.test(block.body)) {
        addFinding('hot-hook-format-or-clone', {
          path: rel,
          line: block.line,
          hook: block.hook,
          replacement: 'borrow / pre-allocated buffer',
          message: `Hook "${block.hook}" allocates with format!() or .clone() on the hot path`,
        });
      }
      // (e) Wasm Wire batching candidate
      if (isWasm && /\bfor\s+[^{]+\{[^}]*\bhost\./.test(block.body)) {
        addFinding('wasm-wire-batching', {
          path: rel,
          line: block.line,
          hook: block.hook,
          replacement: '#[derive(mod_api::Wire)] batch payload',
          message: `Wasm hook "${block.hook}" calls host methods inside a loop; consider batching via a Wire payload`,
        });
      }
    }

    // (c) Looped single-block edits anywhere in file
    for (const m of text.matchAll(/\b(?:for|while)\s+[^{]+\{[^}]*\bset_block(?:_state)?\s*\(/g)) {
      addFinding('loop-set-block-to-bulk-edit', {
        path: rel,
        line: findLineNumber(text, m.index),
        replacement: 'bulk-block-edits',
        message: 'Loop performs repeated set_block/set_block_state calls; replace with bulk-block-edits',
      });
    }

    // (e) Deprecated surface calls
    for (const [depId, replacement] of deprecatedMap.entries()) {
      const symbol = depId.startsWith('hook:') ? depId.slice(5) : depId;
      if (symbol && new RegExp(`\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)) {
        addFinding('deprecated-eol-surface-call', {
          path: rel,
          hook: depId.startsWith('hook:') ? symbol : null,
          replacement: replacement ?? 'target SDK equivalent',
          message: `Deprecated surface item "${depId}" is referenced; scrap and replace with ${replacement ?? 'target SDK equivalent'}`,
        });
      }
    }

    // (f) Pure-data Rust registration promotable to content JSON
    for (const m of text.matchAll(/\bregister_block_properties\s*\(|\bregister_item_properties\s*\(/g)) {
      addFinding('pure-data-rust-to-content-json', {
        path: rel,
        line: findLineNumber(text, m.index),
        replacement: 'data/<id>/horizon/*.json',
        message: 'Static property registration may be promotable to data/<id>/horizon/ content JSON',
      });
    }
  }

  // Rank by measured profile nanosecond cost descending, then deterministic order.
  findings.sort((a, b) => (
    b.profileCost.totalNs - a.profileCost.totalNs ||
    b.profileCost.calls - a.profileCost.calls ||
    comparePaths(a.ruleId, b.ruleId) ||
    comparePaths(a.path, b.path) ||
    (a.line ?? 0) - (b.line ?? 0)
  ));

  return {
    schemaVersion: MODERNIZE_RULES_SCHEMA_VERSION,
    kind: MODERNIZE_RULES_KIND,
    isWasm,
    profileLoaded: Boolean(profile),
    profileSummary: profile ? { totalMarkers: profile.totalMarkers, hooks: profile.hooks.length } : null,
    summary: {
      total: findings.length,
      deterministic: findings.filter((f) => f.rewriteMode === 'deterministic').length,
      assisted: findings.filter((f) => f.rewriteMode === 'assisted').length,
      scrapAndReplace: findings.filter((f) => f.defaultAction === 'scrap-and-replace').length,
    },
    findings,
  };
}
