// Deterministic cargo check / rustc JSON diagnostic auto-fixer and minimal agent handoff bundle.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { comparePaths, executableOnPath, exists, toPosix } from './shared.mjs';

export const COMPILE_FIX_SCHEMA_VERSION = 1;
export const COMPILE_FIX_KIND = 'horizon-port-compile-fix';
export const HANDOFF_SCHEMA_VERSION = 1;
export const HANDOFF_KIND = 'horizon-port-agent-handoff';

export const COMPILE_FIX_DEFAULTS = Object.freeze({
  maxIterations: 3,
  timeoutMs: 60000,
  maxBufferBytes: 8 * 1024 * 1024,
  maxSnippetLines: 12,
});

// Borrow-checker and lifetime redesign errors are intentionally excluded from
// mechanical auto-fixing and forwarded into HANDOFF.json for agent resolution.
export const EXCLUDED_AUTOFIX_CODES = Object.freeze([
  'E0502',
  'E0503',
  'E0505',
  'E0506',
  'E0507',
  'E0515',
  'E0597',
  'E0716',
]);

const EXCLUDED_CODE_SET = new Set(EXCLUDED_AUTOFIX_CODES);
const SAFE_ALLOWLIST_CODES = new Set([
  'unused_imports',
  'unused_mut',
  'unused_parens',
  'dead_code',
  'E0308',
  'E0384',
  'E0596',
  'E0433',
]);

const SDK_MISSING_PATTERNS = [
  /E_SDK_SOURCE/,
  /no matching package named `horizon-mod-api` found/i,
  /failed to read `[^`]*horizon-mod-api\/Cargo\.toml`/i,
  /horizon-mod-api.*no such file or directory/i,
  /\.horizon\/sdk.*not found/i,
];

function addRoot(roots, target, label) {
  if (!target || typeof target !== 'string' || target.length < 2) return;
  roots.push([path.normalize(target), label]);
  try {
    const real = fs.realpathSync(target);
    if (real && real !== target) roots.push([real, label]);
  } catch {
    // Missing path keeps literal form only.
  }
}

function buildRedactionRoots({ projectDir, env = process.env }) {
  const roots = [];
  addRoot(roots, projectDir, '<workspace>');
  addRoot(roots, env.HOME || env.USERPROFILE || os.homedir(), '<home>');
  addRoot(roots, os.tmpdir(), '<tmp>');
  if (env.HORIZON_SDK_BASE) addRoot(roots, env.HORIZON_SDK_BASE, '<sdk>');
  return roots.sort((a, b) => b[0].length - a[0].length || comparePaths(a[0], b[0]));
}

function redactText(text, roots) {
  let out = String(text ?? '').replace(/\r\n?/g, '\n');
  for (const [root, label] of roots) {
    out = out.split(root).join(label);
    const posixRoot = root.split(path.sep).join('/');
    if (posixRoot !== root) out = out.split(posixRoot).join(label);
  }
  return out;
}

function toSafeProjectRelative(projectDir, rawFile) {
  if (!rawFile || typeof rawFile !== 'string') return null;
  const normalized = rawFile.replace(/\\/g, '/');
  if (normalized.split('/').includes('..')) return null;
  const absProject = path.resolve(projectDir);
  const absTarget = path.isAbsolute(rawFile)
    ? path.resolve(rawFile)
    : path.resolve(absProject, rawFile);
  const rel = path.relative(absProject, absTarget);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  try {
    if (exists(absTarget)) {
      const realProject = fs.realpathSync(absProject);
      const realTarget = fs.realpathSync(absTarget);
      const realRel = path.relative(realProject, realTarget);
      if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) return null;
    }
  } catch {
    return null;
  }
  return { abs: absTarget, rel: toPosix(rel) };
}

function hasMissingLocalHorizonSdk(projectDir) {
  const cargoTomlPath = path.join(projectDir, 'Cargo.toml');
  if (!exists(cargoTomlPath)) return false;
  const content = fs.readFileSync(cargoTomlPath, 'utf8');
  if (!content.includes('.horizon/sdk/api/crates/horizon-mod-api')) return false;
  const sdkPath = path.join(projectDir, '.horizon', 'sdk', 'api', 'crates', 'horizon-mod-api', 'Cargo.toml');
  return !exists(sdkPath);
}

function parseCargoJsonDiagnostics(stdout) {
  const diagnostics = [];
  const lines = String(stdout ?? '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    let payload;
    try {
      payload = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (payload?.reason !== 'compiler-message' || !payload.message) continue;
    diagnostics.push(payload.message);
  }
  return diagnostics;
}

function collectSuggestionsFromMessage(message, projectDir) {
  const code = message?.code?.code ?? null;
  if (code && EXCLUDED_CODE_SET.has(code)) return [];

  const candidates = [];
  const pushSpan = (span, level) => {
    if (!span || typeof span !== 'object') return;
    if (span.suggestion_applicability !== 'MachineApplicable') return;
    if (typeof span.suggested_replacement !== 'string') return;
    if (typeof span.byte_start !== 'number' || typeof span.byte_end !== 'number') return;
    if (span.byte_start < 0 || span.byte_end < span.byte_start) return;
    const resolved = toSafeProjectRelative(projectDir, span.file_name);
    if (!resolved) return;
    candidates.push({
      code: code ?? (level === 'warning' ? 'warning' : 'unknown'),
      level: message.level ?? level ?? 'error',
      file: resolved.rel,
      absPath: resolved.abs,
      line: Number.isInteger(span.line_start) ? span.line_start : 1,
      byteStart: span.byte_start,
      byteEnd: span.byte_end,
      replacement: span.suggested_replacement,
      allowlisted: Boolean(code && SAFE_ALLOWLIST_CODES.has(code)),
    });
  };

  for (const span of Array.isArray(message.spans) ? message.spans : []) {
    pushSpan(span, message.level);
  }
  for (const child of Array.isArray(message.children) ? message.children : []) {
    if (child?.level !== 'help' && child?.level !== 'note') continue;
    for (const span of Array.isArray(child.spans) ? child.spans : []) {
      pushSpan(span, message.level);
    }
  }
  return candidates;
}

function applyReverseOffsetEdits(suggestions) {
  const byFile = new Map();
  for (const item of suggestions) {
    if (!byFile.has(item.absPath)) byFile.set(item.absPath, []);
    byFile.get(item.absPath).push(item);
  }

  const applied = [];
  const sortedFiles = [...byFile.keys()].sort((a, b) => comparePaths(a, b));
  for (const absPath of sortedFiles) {
    if (!exists(absPath)) continue;
    const edits = byFile.get(absPath).sort((a, b) => {
      if (b.byteStart !== a.byteStart) return b.byteStart - a.byteStart;
      if (b.byteEnd !== a.byteEnd) return b.byteEnd - a.byteEnd;
      return comparePaths(a.replacement, b.replacement);
    });

    let buf = fs.readFileSync(absPath);
    let lastStart = buf.length + 1;
    let changed = false;
    for (const edit of edits) {
      if (edit.byteEnd > buf.length) continue;
      // Skip overlapping edits in the same pass to keep patches deterministic.
      if (edit.byteEnd > lastStart) continue;
      const before = buf.subarray(edit.byteStart, edit.byteEnd);
      const after = Buffer.from(edit.replacement, 'utf8');
      if (before.equals(after)) continue;
      buf = Buffer.concat([buf.subarray(0, edit.byteStart), after, buf.subarray(edit.byteEnd)]);
      lastStart = edit.byteStart;
      changed = true;
      applied.push({
        code: edit.code,
        level: edit.level,
        file: edit.file,
        line: edit.line,
        byteStart: edit.byteStart,
        byteEnd: edit.byteEnd,
        replacement: edit.replacement,
        allowlisted: edit.allowlisted,
      });
    }
    if (changed) fs.writeFileSync(absPath, buf);
  }

  applied.sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line || a.byteStart - b.byteStart || comparePaths(a.code, b.code));
  return applied;
}

function summarizeErrors(messages, projectDir, roots) {
  const errors = [];
  for (const msg of messages) {
    if (msg?.level !== 'error') continue;
    const primary = (Array.isArray(msg.spans) ? msg.spans : []).find((s) => s?.is_primary)
      ?? (Array.isArray(msg.spans) ? msg.spans[0] : null);
    const resolved = primary ? toSafeProjectRelative(projectDir, primary.file_name) : null;
    errors.push({
      code: msg.code?.code ?? null,
      level: 'error',
      message: redactText(msg.message ?? '', roots),
      file: resolved ? resolved.rel : (primary?.file_name ? redactText(toPosix(primary.file_name), roots) : null),
      line: Number.isInteger(primary?.line_start) ? primary.line_start : 0,
    });
  }
  errors.sort((a, b) => (
    comparePaths(a.file ?? '', b.file ?? '')
    || a.line - b.line
    || comparePaths(a.code ?? '', b.code ?? '')
    || comparePaths(a.message, b.message)
  ));
  return errors;
}

function detectSdkMissingOutput(text) {
  return SDK_MISSING_PATTERNS.some((pattern) => pattern.test(text));
}

export function applyRustDiagnosticFixes(projectDir, options = {}) {
  if (!projectDir || typeof projectDir !== 'string') {
    throw new Error('applyRustDiagnosticFixes requires a projectDir string');
  }
  const absProject = path.resolve(projectDir);
  const env = options.env ?? process.env;
  const maxIterations = Math.max(1, Number.isInteger(options.maxIterations) ? options.maxIterations : COMPILE_FIX_DEFAULTS.maxIterations);
  const timeout = Number.isFinite(options.timeout) ? options.timeout : COMPILE_FIX_DEFAULTS.timeoutMs;
  const roots = buildRedactionRoots({ projectDir: absProject, env });
  const cargoPath = options.cargoPath ? path.resolve(String(options.cargoPath)) : executableOnPath('cargo', env);

  const baseResult = {
    schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
    kind: COMPILE_FIX_KIND,
    status: 'blocked',
    converged: false,
    blockedReason: null,
    stopReason: null,
    iterations: 0,
    appliedFixes: [],
    remainingErrors: [],
  };

  if (!cargoPath || !exists(cargoPath)) {
    return {
      ...baseResult,
      blockedReason: 'cargo not found',
      stopReason: 'missing-toolchain',
    };
  }

  if (options.checkSdk && hasMissingLocalHorizonSdk(absProject)) {
    return {
      ...baseResult,
      blockedReason: 'local Horizon SDK missing (.horizon/sdk/api/crates/horizon-mod-api)',
      stopReason: 'missing-sdk',
    };
  }

  const allApplied = [];
  let prevErrorCount = Infinity;
  let lastErrors = [];
  let iterations = 0;

  while (iterations < maxIterations) {
    iterations += 1;
    const args = ['check', '--message-format=json'];
    if (Array.isArray(options.cargoArgs)) args.push(...options.cargoArgs.map(String));

    const run = spawnSync(cargoPath, args, {
      cwd: absProject,
      env,
      encoding: 'utf8',
      timeout,
      maxBuffer: COMPILE_FIX_DEFAULTS.maxBufferBytes,
    });

    if (run.error?.code === 'ENOENT') {
      return {
        ...baseResult,
        iterations,
        appliedFixes: allApplied,
        blockedReason: 'cargo not found',
        stopReason: 'missing-toolchain',
      };
    }
    if (run.error?.code === 'ETIMEDOUT') {
      return {
        ...baseResult,
        status: 'timeout',
        iterations,
        appliedFixes: allApplied,
        remainingErrors: lastErrors,
        blockedReason: `cargo check timed out after ${timeout} ms`,
        stopReason: 'timeout',
      };
    }

    const combined = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
    if (run.status !== 0 && detectSdkMissingOutput(combined)) {
      return {
        ...baseResult,
        iterations,
        appliedFixes: allApplied,
        remainingErrors: lastErrors,
        blockedReason: 'local Horizon SDK unavailable during cargo check',
        stopReason: 'missing-sdk',
      };
    }

    const messages = parseCargoJsonDiagnostics(run.stdout);
    const errors = summarizeErrors(messages, absProject, roots);
    lastErrors = errors;

    if (run.status === 0 && errors.length === 0) {
      return {
        schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
        kind: COMPILE_FIX_KIND,
        status: 'passed',
        converged: true,
        blockedReason: null,
        stopReason: 'converged',
        iterations,
        appliedFixes: allApplied,
        remainingErrors: [],
      };
    }

    if (errors.length >= prevErrorCount) {
      return {
        schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
        kind: COMPILE_FIX_KIND,
        status: 'failed',
        converged: false,
        blockedReason: null,
        stopReason: 'no-progress',
        iterations,
        appliedFixes: allApplied,
        remainingErrors: errors,
      };
    }
    prevErrorCount = errors.length;

    if (iterations >= maxIterations) {
      return {
        schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
        kind: COMPILE_FIX_KIND,
        status: 'failed',
        converged: false,
        blockedReason: null,
        stopReason: 'max-iterations',
        iterations,
        appliedFixes: allApplied,
        remainingErrors: errors,
      };
    }

    const suggestions = [];
    for (const msg of messages) {
      suggestions.push(...collectSuggestionsFromMessage(msg, absProject));
    }
    const applied = applyReverseOffsetEdits(suggestions);
    if (applied.length === 0) {
      return {
        schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
        kind: COMPILE_FIX_KIND,
        status: 'failed',
        converged: false,
        blockedReason: null,
        stopReason: 'no-progress',
        iterations,
        appliedFixes: allApplied,
        remainingErrors: errors,
      };
    }
    allApplied.push(...applied);
  }

  return {
    schemaVersion: COMPILE_FIX_SCHEMA_VERSION,
    kind: COMPILE_FIX_KIND,
    status: 'failed',
    converged: false,
    blockedReason: null,
    stopReason: 'max-iterations',
    iterations,
    appliedFixes: allApplied,
    remainingErrors: lastErrors,
  };
}

function readBoundedSnippet(projectDir, relOrAbsFile, line, maxSnippetLines, roots) {
  if (!projectDir || !relOrAbsFile || !line) return '';
  const resolved = toSafeProjectRelative(projectDir, relOrAbsFile);
  if (!resolved || !exists(resolved.abs)) return '';
  let content;
  try {
    content = fs.readFileSync(resolved.abs, 'utf8');
  } catch {
    return '';
  }
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const idx = Math.max(0, Math.min(lines.length - 1, line - 1));
  const half = Math.floor(maxSnippetLines / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(lines.length, start + maxSnippetLines);
  return redactText(lines.slice(start, end).join('\n'), roots);
}

function estimateTokens(text) {
  const bytes = Buffer.byteLength(String(text ?? ''), 'utf8');
  return Math.ceil(bytes / 4);
}

export function buildAgentHandoff(transpileResult = null, fixResult = null, options = {}) {
  const projectDir = options.projectDir ? path.resolve(String(options.projectDir)) : (transpileResult?.outDir ? path.resolve(transpileResult.outDir) : null);
  const env = options.env ?? process.env;
  const maxSnippetLines = Math.max(1, Number.isInteger(options.maxSnippetLines) ? options.maxSnippetLines : COMPILE_FIX_DEFAULTS.maxSnippetLines);
  const roots = buildRedactionRoots({ projectDir, env });

  const items = [];
  for (const err of Array.isArray(fixResult?.remainingErrors) ? fixResult.remainingErrors : []) {
    const file = err.file ? redactText(toPosix(err.file), roots) : null;
    const line = Number.isInteger(err.line) ? err.line : 0;
    items.push({
      priority: 1,
      kind: 'compile-error',
      code: err.code ?? null,
      category: 'rustc',
      file,
      line,
      summary: redactText(err.message ?? '', roots),
      candidateHooks: [],
      parityRowId: null,
      snippet: readBoundedSnippet(projectDir, err.file, line, maxSnippetLines, roots),
    });
  }

  for (const item of Array.isArray(transpileResult?.unresolvedItems) ? transpileResult.unresolvedItems : []) {
    const file = item.file ? redactText(toPosix(item.file), roots) : null;
    const line = Number.isInteger(item.line) ? item.line : 0;
    const category = item.category ?? 'unresolved';
    items.push({
      priority: category === 'mixin' || category === 'coremod-asm' ? 2 : 3,
      kind: 'unresolved-transpile',
      code: item.code ?? null,
      category,
      file,
      line,
      summary: redactText(item.summary ?? item.message ?? item.reason ?? '', roots),
      candidateHooks: Array.isArray(item.candidateHooks) ? [...new Set(item.candidateHooks)].sort(comparePaths) : [],
      parityRowId: item.parityRowId ?? null,
      snippet: readBoundedSnippet(projectDir, item.file, line, maxSnippetLines, roots),
    });
  }

  items.sort((a, b) => (
    a.priority - b.priority
    || comparePaths(a.file ?? '', b.file ?? '')
    || a.line - b.line
    || comparePaths(a.code ?? '', b.code ?? '')
    || comparePaths(a.summary, b.summary)
  ));

  const handoffBody = {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    kind: HANDOFF_KIND,
    modId: transpileResult?.mod?.id ?? null,
    conversionStatus: transpileResult?.conversionStatus ?? null,
    compileStatus: fixResult?.status ?? 'not-run',
    blockedReason: fixResult?.blockedReason ? redactText(fixResult.blockedReason, roots) : null,
    iterations: Number.isInteger(fixResult?.iterations) ? fixResult.iterations : 0,
    appliedFixCount: Array.isArray(fixResult?.appliedFixes) ? fixResult.appliedFixes.length : 0,
    planDigest: transpileResult?.planDigest ?? null,
    items,
  };

  const handoffTokens = estimateTokens(JSON.stringify(handoffBody));
  const rawTokens = Math.max(
    handoffTokens,
    Number.isFinite(transpileResult?.metrics?.baselineWithoutTranspile?.estimatedTotalTokens)
      ? Math.round(transpileResult.metrics.baselineWithoutTranspile.estimatedTotalTokens)
      : handoffTokens,
  );
  const ratio = rawTokens > 0
    ? Number(((rawTokens - handoffTokens) / rawTokens).toFixed(4))
    : 0;

  const handoff = {
    ...handoffBody,
    tokenEstimateRaw: rawTokens,
    tokenEstimateHandoff: handoffTokens,
    tokenSavingsRatio: Math.max(0, Math.min(1, ratio)),
  };

  if (options.outPath) {
    const outAbs = path.resolve(String(options.outPath));
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, `${JSON.stringify(handoff, null, 2)}\n`, 'utf8');
  }

  return handoff;
}
