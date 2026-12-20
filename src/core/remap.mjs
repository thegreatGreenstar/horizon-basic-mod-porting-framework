// Optional pre-decompile bytecode remapper (tiny-remapper, AutoRenamingTool).
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectMod } from './inspect.mjs';
import {
  comparePaths,
  executableOnPath,
  exists,
  sha256File,
  textField,
} from './shared.mjs';

export const REMAP_SCHEMA_VERSION = 1;
export const REMAP_KIND = 'horizon-port-remap';
export const REMAP_BACKENDS = Object.freeze(['auto', 'tiny-remapper', 'art', 'specialsource']);
export const REMAP_LIMITS = Object.freeze({
  timeoutMs: 300000,
  maxHeapMb: 2048,
  maxOutputBytes: 8 * 1024 * 1024,
  maxErrorLines: 200,
  maxErrorBytes: 64 * 1024,
});

const INTERMEDIARY_RE = /(?:^|\/|L)net\/minecraft\/class_\d+(?:$|[/$.;])|\b(?:method|field|comp)_\d+\b/;
const SRG_RE = /(?:^|\/|L)net\/minecraft\/src\/C_\d+_?(?:$|[/$.;])|\b(?:m|f|C)_\d+_/;
const UNOBFUSCATED_MC_RE = /(?:^|\/|L)net\/minecraft\/(?!class_\d+|src\/C_\d+)[a-z][a-z0-9_]*\/[A-Z][A-Za-z0-9_$]*/;

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function positiveIntOption(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid remap ${label}: expected a positive integer`);
  }
  return value;
}

function parseMcMajorMinor(spec) {
  const text = textField(spec);
  if (!text) return null;
  const m = text.match(/(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), raw: text };
}

function targetsUnobfuscatedMinecraft(spec) {
  const parsed = parseMcMajorMinor(spec);
  if (!parsed) return false;
  return parsed.major > 26 || (parsed.major === 26 && parsed.minor >= 1);
}

function inferRemapperBackend(filePath) {
  const name = path.basename(String(filePath ?? '')).toLowerCase();
  if (name.includes('tiny')) return 'tiny-remapper';
  if (name.includes('specialsource') || name.includes('special-source')) return 'specialsource';
  if (name.includes('autorenaming') || name.includes('renaming') || /\bart\b/.test(name) || name.startsWith('art-') || name.startsWith('art.')) {
    return 'art';
  }
  return null;
}

function redactRoots(raw, roots) {
  let text = String(raw ?? '');
  const ordered = [...roots]
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].length > 1 && entry[1])
    .sort((a, b) => b[0].length - a[0].length || comparePaths(a[0], b[0]));
  for (const [root, label] of ordered) {
    text = text.split(root).join(label);
    const posixRoot = root.split(path.sep).join('/');
    if (posixRoot !== root) text = text.split(posixRoot).join(label);
  }
  return text;
}

function addRootWithRealpath(roots, target, label) {
  if (!target) return;
  roots.push([path.normalize(String(target)), label]);
  try {
    const real = fs.realpathSync(target);
    if (real && path.normalize(real) !== path.normalize(String(target))) {
      roots.push([path.normalize(real), label]);
    }
  } catch {
    // Missing or inaccessible paths keep their literal form only.
  }
}

function normalizeLines(raw, roots, maxLines = REMAP_LIMITS.maxErrorLines, maxBytes = REMAP_LIMITS.maxErrorBytes) {
  const cleaned = redactRoots(String(raw ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n?/g, '\n'), roots);
  const lines = cleaned
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .filter((line) => line.trim().length > 0);
  const out = [];
  let bytes = 0;
  for (const line of lines) {
    if (out.length >= maxLines) break;
    const nextBytes = bytes + Buffer.byteLength(line) + 1;
    if (nextBytes > maxBytes) break;
    out.push(line);
    bytes = nextBytes;
  }
  return out;
}

export function detectObfuscationNamespace(inspection) {
  const bytecode = inspection?.classes?.bytecode ?? {};
  const counts = {
    intermediary: Number(bytecode.obfuscation?.intermediary) || 0,
    srg: Number(bytecode.obfuscation?.srg) || 0,
    unobfuscated: Number(bytecode.obfuscation?.unobfuscated) || 0,
  };

  // Fallback scan when callers pass raw events/signals/refs/classes/utf8.
  const extras = [];
  for (const item of bytecode.events ?? []) {
    if (item?.match) extras.push(String(item.match));
  }
  for (const item of bytecode.signals ?? []) {
    if (item?.match) extras.push(String(item.match));
  }
  for (const item of inspection?.symbols ?? []) extras.push(String(item));
  for (const item of inspection?.classesList ?? []) extras.push(String(item));
  for (const item of inspection?.refs ?? []) extras.push(String(item));
  for (const item of inspection?.utf8 ?? []) extras.push(String(item));

  for (const sym of extras) {
    if (INTERMEDIARY_RE.test(sym)) counts.intermediary += 1;
    else if (SRG_RE.test(sym)) counts.srg += 1;
    else if (UNOBFUSCATED_MC_RE.test(sym)) counts.unobfuscated += 1;
  }

  const mcSpec = textField(
    inspection?.metadata?.depends?.minecraft
    ?? inspection?.metadata?.recommends?.minecraft
    ?? null,
  );
  const isUnobfuscatedVersion = targetsUnobfuscatedMinecraft(mcSpec);

  if (counts.intermediary > 0 && counts.intermediary >= counts.srg) {
    return {
      namespace: 'intermediary',
      confidence: counts.intermediary >= 3 ? 'high' : 'medium',
      counts,
      minecraftVersion: mcSpec,
      unobfuscatedVersion: isUnobfuscatedVersion,
    };
  }
  if (counts.srg > 0) {
    return {
      namespace: 'srg',
      confidence: counts.srg >= 3 ? 'high' : 'medium',
      counts,
      minecraftVersion: mcSpec,
      unobfuscatedVersion: isUnobfuscatedVersion,
    };
  }
  if (counts.unobfuscated > 0 || isUnobfuscatedVersion) {
    return {
      namespace: 'unobfuscated',
      confidence: isUnobfuscatedVersion || counts.unobfuscated >= 3 ? 'high' : 'medium',
      counts,
      minecraftVersion: mcSpec,
      unobfuscatedVersion: isUnobfuscatedVersion,
    };
  }
  return {
    namespace: 'unknown',
    confidence: 'low',
    counts,
    minecraftVersion: mcSpec,
    unobfuscatedVersion: false,
  };
}

function buildRemapReport({
  status,
  skipped,
  reason,
  namespace,
  detection,
  backend,
  backendVersion,
  fromNamespace,
  toNamespace,
  classpathProvided,
  inputSha256,
  outputSha256,
  mappingsSha256,
  exitCode,
  warnings,
  errors,
  fallback = null,
}) {
  const report = {
    schemaVersion: REMAP_SCHEMA_VERSION,
    kind: REMAP_KIND,
    status,
    skipped,
    reason,
    namespace,
    detection,
    backend,
    backendVersion,
    fromNamespace,
    toNamespace,
    classpathProvided,
    inputSha256,
    outputSha256,
    mappingsSha256,
    exitCode,
    warnings,
    errors,
  };
  if (fallback) {
    report.fallback = fallback;
  }
  return report;
}

export function remapModJar(inputJar, outJar, options = {}) {
  const requestedBackend = options.backend ?? 'auto';
  if (!REMAP_BACKENDS.includes(requestedBackend)) {
    throw new Error(`Invalid remap backend ${JSON.stringify(requestedBackend)}: expected ${REMAP_BACKENDS.join(', ')}`);
  }

  const inputAbs = path.resolve(String(inputJar));
  if (!exists(inputAbs)) {
    throw new Error(`Input JAR not found: ${inputAbs}`);
  }
  const inputSha256 = sha256File(inputAbs);
  const inspection = options.inspection ?? inspectMod(inputAbs);
  const detection = detectObfuscationNamespace(inspection);
  const namespace = detection.namespace;
  const env = options.env ?? process.env;
  const mappingsRaw = textField(options.mappings);
  const remapperRaw = textField(
    requestedBackend === 'specialsource'
      ? (options.specialSourceJar ?? env.HORIZON_SPECIALSOURCE_JAR ?? options.remapperJar ?? env.HORIZON_REMAPPER_JAR)
      : (options.remapperJar ?? env.HORIZON_REMAPPER_JAR ?? options.specialSourceJar ?? env.HORIZON_SPECIALSOURCE_JAR),
  );
  const classpathJars = Array.isArray(options.classpath)
    ? options.classpath.map((p) => path.resolve(String(p))).filter((p) => p && exists(p))
    : [];
  const fromNamespace = textField(options.fromNamespace) ?? (namespace === 'srg' ? 'srg' : 'intermediary');
  const toNamespace = textField(options.toNamespace) ?? 'named';
  const force = Boolean(options.force);
  const timeoutMs = positiveIntOption(options.timeoutMs, REMAP_LIMITS.timeoutMs, 'timeoutMs');
  const maxHeapMb = positiveIntOption(options.maxHeapMb, REMAP_LIMITS.maxHeapMb, 'maxHeapMb');
  const maxOutputBytes = positiveIntOption(options.maxOutputBytes, REMAP_LIMITS.maxOutputBytes, 'maxOutputBytes');

  const makeSkipped = (reason, warnings = []) => {
    const missingTool = reason === 'missing-java'
      ? 'java'
      : reason === 'missing-remapper'
        ? 'remapper-jar'
        : reason === 'missing-mappings'
          ? 'mappings-file'
          : null;
    const fallback = missingTool
      ? {
          mode: 'unremapped-passthrough',
          symbolsVerified: false,
          missingTool,
          preservedClasses: Number(inspection?.classes?.modOwned ?? inspection?.classes?.total ?? 0),
        }
      : null;
    const reportObj = buildRemapReport({
      status: 'skipped',
      skipped: true,
      reason,
      namespace,
      detection,
      backend: null,
      backendVersion: null,
      fromNamespace: null,
      toNamespace: null,
      classpathProvided: classpathJars.length > 0,
      inputSha256,
      outputSha256: null,
      mappingsSha256: null,
      exitCode: null,
      warnings,
      errors: [],
      fallback,
    });
    return {
      ...reportObj,
      outJar: null,
      report: `${JSON.stringify(reportObj, null, 2)}\n`,
    };
  };

  if (namespace === 'unobfuscated' && !mappingsRaw) {
    return makeSkipped('unobfuscated');
  }

  if (!mappingsRaw || !exists(mappingsRaw)) {
    const warnings = [];
    if (namespace === 'intermediary' || namespace === 'srg') {
      warnings.push(
        `Detected ${namespace} obfuscated symbols, but no mappings file was supplied (pass --mappings <file>). Proceeding with unmapped symbols.`,
      );
    } else if (mappingsRaw) {
      warnings.push('Supplied mappings file does not exist; proceeding without remapping.');
    } else {
      warnings.push('No mappings file supplied; proceeding without remapping.');
    }
    return makeSkipped('missing-mappings', warnings);
  }

  if (!remapperRaw || !exists(remapperRaw)) {
    return makeSkipped('missing-remapper', [
      `Mappings were supplied, but no remapper JAR was found (set HORIZON_REMAPPER_JAR or pass --remapper-jar <jar>). Proceeding with unmapped symbols.`,
    ]);
  }

  const javaPath = options.javaPath !== undefined && options.javaPath !== null && String(options.javaPath).trim() !== ''
    ? (exists(path.resolve(String(options.javaPath))) ? path.resolve(String(options.javaPath)) : null)
    : executableOnPath('java', env);
  if (!javaPath) {
    return makeSkipped('missing-java', [
      'Mappings and remapper JAR were supplied, but java was not found on PATH (or options.javaPath). Proceeding with unmapped symbols.',
    ]);
  }

  if (!outJar) throw new Error('remapModJar requires an output JAR path');
  const outAbs = path.resolve(String(outJar));
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs) || isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to remap into a path that overlaps the input');
  }
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  const mappingsAbs = path.resolve(mappingsRaw);
  const remapperAbs = path.resolve(remapperRaw);
  const mappingsSha256 = sha256File(mappingsAbs);

  let selectedBackend = requestedBackend;
  if (selectedBackend === 'auto') {
    if (namespace === 'srg') selectedBackend = 'art';
    else if (namespace === 'intermediary') selectedBackend = 'tiny-remapper';
    else selectedBackend = inferRemapperBackend(remapperAbs) ?? 'tiny-remapper';
  }

  const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-remap-'));
  const stagedOut = path.join(workTmp, 'remapped.jar');
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const roots = [];
  addRootWithRealpath(roots, workTmp, '<staged>');
  addRootWithRealpath(roots, inputAbs, '<input>');
  addRootWithRealpath(roots, outAbs, '<output>');
  addRootWithRealpath(roots, mappingsAbs, '<mappings>');
  addRootWithRealpath(roots, remapperAbs, '<remapper>');
  addRootWithRealpath(roots, home, '<home>');
  addRootWithRealpath(roots, os.tmpdir(), '<tmp>');

  const warnings = [];
  const args = [`-Xmx${maxHeapMb}m`, '-jar', remapperAbs];
  if (selectedBackend === 'tiny-remapper') {
    args.push(inputAbs, stagedOut, mappingsAbs, fromNamespace, toNamespace, ...classpathJars);
    if (classpathJars.length === 0) {
      warnings.push('No classpath JARs provided to tiny-remapper; inherited method remapping may be incomplete.');
    }
  } else if (selectedBackend === 'specialsource') {
    args.push(
      '--in-jar', inputAbs,
      '--out-jar', stagedOut,
      '--srg-in', mappingsAbs,
    );
  } else {
    args.push(
      '--input', inputAbs,
      '--output', stagedOut,
      '--map', mappingsAbs,
      '--ann-fix',
      '--ids-fix=ALL',
    );
    for (const cp of classpathJars) {
      args.push('--lib', cp);
    }
  }

  try {
    const startedAt = Date.now();
    const res = spawnSync(javaPath, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      env,
      maxBuffer: maxOutputBytes,
    });
    const elapsedMs = Date.now() - startedAt;
    const timedOut = res.error?.code === 'ETIMEDOUT'
      || (typeof res.status !== 'number' && Boolean(res.signal) && elapsedMs >= timeoutMs);
    const exitCode = typeof res.status === 'number' ? res.status : null;
    const combinedOutput = [res.stdout, res.stderr].filter(Boolean).join('\n');
    const backendVersion = path.basename(remapperAbs);

    if (timedOut) {
      const reportObj = buildRemapReport({
        status: 'timeout',
        skipped: false,
        reason: 'timeout',
        namespace,
        detection,
        backend: selectedBackend,
        backendVersion,
        fromNamespace,
        toNamespace,
        classpathProvided: classpathJars.length > 0,
        inputSha256,
        outputSha256: null,
        mappingsSha256,
        exitCode,
        warnings,
        errors: [`${selectedBackend} timed out after ${timeoutMs} ms`, ...normalizeLines(combinedOutput, roots)],
      });
      return {
        ...reportObj,
        outJar: null,
        report: `${JSON.stringify(reportObj, null, 2)}\n`,
      };
    }

    if (res.error || exitCode !== 0 || !exists(stagedOut)) {
      const errors = res.error
        ? [`Failed to execute java: ${res.error.code ?? res.error.message}`, ...normalizeLines(combinedOutput, roots)]
        : normalizeLines(combinedOutput, roots);
      if (errors.length === 0) {
        errors.push(
          exitCode !== 0
            ? `${selectedBackend} exited with status ${exitCode}`
            : `${selectedBackend} did not produce output JAR`,
        );
      }
      const reportObj = buildRemapReport({
        status: 'failed',
        skipped: false,
        reason: 'error',
        namespace,
        detection,
        backend: selectedBackend,
        backendVersion,
        fromNamespace,
        toNamespace,
        classpathProvided: classpathJars.length > 0,
        inputSha256,
        outputSha256: null,
        mappingsSha256,
        exitCode,
        warnings,
        errors,
      });
      return {
        ...reportObj,
        outJar: null,
        report: `${JSON.stringify(reportObj, null, 2)}\n`,
      };
    }

    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { force: true });
    fs.copyFileSync(stagedOut, outAbs);
    const outputSha256 = sha256File(outAbs);
    const reportObj = buildRemapReport({
      status: 'remapped',
      skipped: false,
      reason: null,
      namespace,
      detection,
      backend: selectedBackend,
      backendVersion,
      fromNamespace,
      toNamespace,
      classpathProvided: classpathJars.length > 0,
      inputSha256,
      outputSha256,
      mappingsSha256,
      exitCode,
      warnings,
      errors: [],
    });
    return {
      ...reportObj,
      outJar: outAbs,
      report: `${JSON.stringify(reportObj, null, 2)}\n`,
    };
  } finally {
    fs.rmSync(workTmp, { recursive: true, force: true });
  }
}
