// Deterministic Rust AST/pattern rewriter for deprecated Horizon APIs and fast modern alternatives.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { upgradeHmodManifestLayout } from './hmod-upgrade-manifest.mjs';
import { comparePaths, exists, toPosix, walkFiles } from './shared.mjs';
import { parseTomlLite } from './toml.mjs';
import { evaluateTranspileGate } from './transpile.mjs';

export const HMOD_CODE_UPGRADE_SCHEMA_VERSION = 1;
export const HMOD_CODE_UPGRADE_KIND = 'horizon-port-hmod-code-upgrade';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ruleAllowed(ruleId, options = {}) {
  const allow = Array.isArray(options.allowRules) && options.allowRules.length > 0 ? new Set(options.allowRules) : null;
  const deny = Array.isArray(options.denyRules) ? new Set(options.denyRules) : new Set();
  if (deny.has(ruleId)) return false;
  if (allow && !allow.has(ruleId)) return false;
  return true;
}

/**
 * Rewrite Horizon Rust source deterministically.
 * Default mode is `replace-eol` (scraps deprecated/EOL APIs and legacy shims).
 * Pass `keepDeprecated: true` or `mode: 'keep-deprecated'` to inspect without
 * dropping deprecated APIs.
 */
export function rewriteHorizonRustSource(rustSource, upgradePlan = {}, options = {}) {
  if (typeof rustSource !== 'string') {
    throw new Error('rustSource must be a string');
  }
  const keepDeprecated = Boolean(options.keepDeprecated || options.mode === 'keep-deprecated');
  const mode = keepDeprecated ? 'keep-deprecated' : 'replace-eol';
  const applied = [];
  const handoffItems = [];
  let code = rustSource;

  // Conservatively flag macro_rules! definitions and skip automatic mutation inside them.
  if (/\bmacro_rules!\s+[A-Za-z_][A-Za-z0-9_]*/.test(code)) {
    handoffItems.push({
      id: 'macro-rules-manual-review',
      ruleId: 'skip-macro-rules',
      reason: 'macro_rules! definitions are skipped by deterministic Rust rewrites to avoid invalid syntax',
      status: 'unresolved',
    });
    return {
      schemaVersion: HMOD_CODE_UPGRADE_SCHEMA_VERSION,
      mode,
      changed: false,
      code,
      applied,
      handoffItems,
    };
  }

  // 1. Wire derive hygiene (replace legacy WireCodec with mod_api::Wire)
  if (!keepDeprecated && ruleAllowed('wire-derive-hygiene', options)) {
    const next = code.replace(/#\[\s*derive\s*\(([^)]*)\bWireCodec\b([^)]*)\)\s*\]/g, (match, pre, post) => {
      applied.push({ ruleId: 'wire-derive-hygiene', detail: 'Replaced legacy derive(WireCodec) with derive(mod_api::Wire)' });
      return `#[derive(${pre}mod_api::Wire${post})]`;
    });
    code = next;
  }

  // 2. API/hook/method renames from upgradePlan.renames or surfaceDiff
  const renames = [];
  if (Array.isArray(upgradePlan.renames)) {
    for (const r of upgradePlan.renames) {
      if (r && typeof r.from === 'string' && typeof r.to === 'string') {
        renames.push({ from: r.from, to: r.to });
      }
    }
  }
  if (upgradePlan.surfaceDiff) {
    for (const bucket of ['breaking', 'deprecated']) {
      const list = Array.isArray(upgradePlan.surfaceDiff[bucket]) ? upgradePlan.surfaceDiff[bucket] : [];
      for (const item of list) {
        if (item?.id && item?.replacement) {
          const from = item.id.startsWith('hook:') ? item.id.slice(5) : item.id;
          const to = item.replacement.startsWith('hook:') ? item.replacement.slice(5) : item.replacement;
          renames.push({ from, to });
        }
      }
    }
  }
  if (!keepDeprecated && ruleAllowed('api-rename', options)) {
    const seen = new Set();
    for (const { from, to } of renames.sort((a, b) => comparePaths(a.from, b.from))) {
      const key = `${from}->${to}`;
      if (seen.has(key) || !from || from === to) continue;
      seen.add(key);
      const re = new RegExp(`\\b${escapeRegex(from)}\\b`, 'g');
      if (re.test(code)) {
        code = code.replace(re, to);
        applied.push({ ruleId: 'api-rename', detail: `Replaced "${from}" with "${to}"` });
      }
    }
  } else if (keepDeprecated && renames.length > 0) {
    for (const { from, to } of renames) {
      if (new RegExp(`\\b${escapeRegex(from)}\\b`).test(code)) {
        handoffItems.push({
          id: `deprecated-kept:${from}`,
          ruleId: 'api-rename',
          reason: `Kept deprecated "${from}" due to keep-deprecated mode (replacement: "${to}")`,
          status: 'deferred',
        });
      }
    }
  }

  // 3. Struct-literal field updates
  if (!keepDeprecated && ruleAllowed('struct-field-update', options) && Array.isArray(upgradePlan.fieldUpdates)) {
    for (const upd of upgradePlan.fieldUpdates) {
      if (!upd || typeof upd.from !== 'string' || typeof upd.to !== 'string') continue;
      const re = new RegExp(`\\b${escapeRegex(upd.from)}\\s*:`, 'g');
      if (re.test(code)) {
        code = code.replace(re, `${upd.to}:`);
        applied.push({ ruleId: 'struct-field-update', detail: `Renamed struct field "${upd.from}" to "${upd.to}"` });
      }
    }
  }

  // 4. Dead-shim removal
  if (!keepDeprecated && ruleAllowed('remove-dead-shim', options) && Array.isArray(upgradePlan.removeShims)) {
    for (const shim of upgradePlan.removeShims) {
      if (typeof shim !== 'string' || !shim.trim()) continue;
      const re = new RegExp(`(?:#\\[deprecated[^\\]]*\\]\\s*)?(?:pub\\s+)?fn\\s+${escapeRegex(shim.trim())}\\s*\\([^)]*\\)[^{]*\\{[^}]*\\}\\s*`, 'g');
      if (re.test(code)) {
        code = code.replace(re, '');
        applied.push({ ruleId: 'remove-dead-shim', detail: `Scrapped dead shim function "${shim.trim()}"` });
      }
    }
  }

  // 5. Hoist static Identifier::parse("...") out of hot loops / functions
  if (!keepDeprecated && ruleAllowed('hoist-identifier-parse', options)) {
    const idRe = /\bIdentifier::parse\s*\(\s*"([a-z0-9_.:/-]+)"\s*\)/g;
    const hoisted = new Map();
    let idx = 0;
    const replaced = code.replace(idRe, (_m, lit) => {
      if (!hoisted.has(lit)) {
        idx += 1;
        const constName = `ID_${lit.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_${idx}`;
        hoisted.set(lit, constName);
      }
      return hoisted.get(lit);
    });
    if (hoisted.size > 0) {
      const decls = [...hoisted.entries()]
        .map(([lit, constName]) => `const ${constName}: &str = "${lit}"; // hoisted from Identifier::parse`)
        .join('\n');
      code = `${decls}\n${replaced}`;
      applied.push({ ruleId: 'hoist-identifier-parse', detail: `Hoisted ${hoisted.size} static Identifier::parse() literal(s)` });
    }
  }

  // 6. bulk-block-edits hint / lowering
  if (!keepDeprecated && ruleAllowed('bulk-block-edits-lowering', options)) {
    if (/\b(?:for|while)\s+[^{]+\{[^}]*\bset_block(?:_state)?\s*\(/.test(code)) {
      if (upgradePlan.enableBulkBlockRewrite) {
        code = code.replace(/\bset_block\s*\(/g, 'bulk_set_block(');
        applied.push({ ruleId: 'bulk-block-edits-lowering', detail: 'Lowered looped set_block() to bulk_set_block()' });
      } else {
        handoffItems.push({
          id: 'bulk-block-edits-review',
          ruleId: 'bulk-block-edits-lowering',
          reason: 'Looped set_block() requires manual verification that reads do not depend on intermediate writes',
          status: 'unresolved',
        });
      }
    }
  }

  // 7. Unresolved breaking removals without a replacement
  if (upgradePlan.surfaceDiff && Array.isArray(upgradePlan.surfaceDiff.breaking)) {
    for (const item of upgradePlan.surfaceDiff.breaking) {
      if (item?.reason === 'removed' && !item?.replacement) {
        const sym = item.id.startsWith('hook:') ? item.id.slice(5) : item.id;
        if (sym && new RegExp(`\\b${escapeRegex(sym)}\\b`).test(code)) {
          handoffItems.push({
            id: `unresolved-breaking:${item.id}`,
            ruleId: 'breaking-removed',
            reason: `Removed SDK item "${item.id}" has no automatic replacement`,
            status: 'unresolved',
          });
        }
      }
    }
  }

  return {
    schemaVersion: HMOD_CODE_UPGRADE_SCHEMA_VERSION,
    mode,
    changed: code !== rustSource,
    code,
    applied: applied.sort((a, b) => comparePaths(a.ruleId, b.ruleId) || comparePaths(a.detail, b.detail)),
    handoffItems: handoffItems.sort((a, b) => comparePaths(a.id, b.id)),
  };
}

export function upgradeHmodCrate(inputDir, outDir, options = {}) {
  if (!inputDir || !exists(inputDir)) {
    throw new Error(`Input crate directory does not exist: ${String(inputDir)}`);
  }
  const manifestPath = path.join(inputDir, 'horizon-mod.toml');
  let license = options.license ?? null;
  if (!license && exists(manifestPath)) {
    const toml = parseTomlLite(fs.readFileSync(manifestPath, 'utf8'));
    license = typeof toml.top.license === 'string' ? toml.top.license : null;
  }
  const gate = evaluateTranspileGate(license ?? '', {
    usage: options.usage,
    acceptResponsibility: Boolean(options.acceptResponsibility),
    writtenPermission: options.writtenPermission,
    optOut: Boolean(options.optOut),
  });
  if (!gate.allowed) {
    return {
      schemaVersion: HMOD_CODE_UPGRADE_SCHEMA_VERSION,
      kind: HMOD_CODE_UPGRADE_KIND,
      conversionStatus: 'blocked',
      gate,
      manifestUpgrade: null,
      filesRewritten: [],
      appliedRules: [],
      handoffItems: [],
    };
  }

  const manifestUpgrade = upgradeHmodManifestLayout(inputDir, outDir, options);
  const rsFiles = [];
  walkFiles(outDir, (full) => {
    const rel = toPosix(path.relative(outDir, full));
    if (rel.endsWith('.rs')) rsFiles.push(rel);
  });
  rsFiles.sort(comparePaths);

  const filesRewritten = [];
  const appliedRules = [];
  const handoffItems = [];
  for (const rel of rsFiles) {
    const full = path.join(outDir, rel);
    const before = fs.readFileSync(full, 'utf8');
    const result = rewriteHorizonRustSource(before, options.upgradePlan ?? {}, options);
    if (result.changed) {
      fs.writeFileSync(full, result.code, 'utf8');
      filesRewritten.push(rel);
    }
    for (const a of result.applied) {
      appliedRules.push({ path: rel, ...a });
    }
    for (const h of result.handoffItems) {
      handoffItems.push({ path: rel, ...h });
    }
  }

  appliedRules.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.ruleId, b.ruleId) || comparePaths(a.detail, b.detail));
  handoffItems.sort((a, b) => comparePaths(a.path, b.path) || comparePaths(a.id, b.id));
  const unresolvedCount = handoffItems.filter((h) => h.status === 'unresolved').length;
  const conversionStatus = unresolvedCount === 0 ? 'automatic' : 'partial';
  const mode = options.keepDeprecated || options.mode === 'keep-deprecated' ? 'keep-deprecated' : 'replace-eol';

  const reportLines = [
    '# Horizon Mod Upgrade Changes',
    '',
    `- Mode: \`${mode}\``,
    `- Conversion status: \`${conversionStatus}\``,
    `- Target Horizon version: \`${manifestUpgrade.target.target}\` (${manifestUpgrade.target.reason})`,
    `- Scrapped retired files: ${manifestUpgrade.scrappedFiles.length}`,
    `- Rewritten Rust files: ${filesRewritten.length}`,
    `- Handoff items: ${handoffItems.length}`,
    '',
    '## Manifest & Layout Changes',
    '',
    ...(manifestUpgrade.changes.length > 0 ? manifestUpgrade.changes.map((c) => `- ${c}`) : ['- None']),
    '',
    '## Code Rewrite Rules Applied',
    '',
    ...(appliedRules.length > 0 ? appliedRules.map((r) => `- \`${r.path}\` [${r.ruleId}]: ${r.detail}`) : ['- None']),
    '',
  ];
  fs.writeFileSync(path.join(outDir, 'UPGRADE_CHANGES.md'), reportLines.join('\n'), 'utf8');

  const handoff = {
    schemaVersion: HMOD_CODE_UPGRADE_SCHEMA_VERSION,
    mode,
    conversionStatus,
    items: handoffItems,
  };
  fs.writeFileSync(path.join(outDir, 'HANDOFF.json'), `${JSON.stringify(handoff, null, 2)}\n`, 'utf8');

  return {
    schemaVersion: HMOD_CODE_UPGRADE_SCHEMA_VERSION,
    kind: HMOD_CODE_UPGRADE_KIND,
    mode,
    conversionStatus,
    gate,
    manifestUpgrade,
    filesRewritten,
    appliedRules,
    handoffItems,
  };
}
