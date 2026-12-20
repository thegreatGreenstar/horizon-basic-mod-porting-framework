// Optional external JVM decompilation runner (Vineflower, CFR, JDK javap).
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { materialize, resolveArchiveLimits } from './archive.mjs';
import { parseClassMetadata } from './classfile.mjs';
import { VINEFLOWER_MIN_JAVA_MAJOR, parseJavaVersion } from './env.mjs';
import { portablePathProblem } from './extract.mjs';
import { inspectMod, isLibraryPackage } from './inspect.mjs';
import { detectObfuscationNamespace, remapModJar } from './remap.mjs';
import {
  comparePaths,
  discoverDecompilerJar,
  executableOnPath,
  exists,
  formatBytes,
  probeVersion,
  relative,
  resolveJdkExecutable,
  sha256File,
  textField,
  toPosix,
} from './shared.mjs';
import {
  DECOMPILE_PROVENANCE_TAG,
  PRIVATE_ONLY_DISCLAIMER,
  evaluateDecompileGate,
} from './transpile.mjs';

export const DECOMPILE_SCHEMA_VERSION = 1;
export const DECOMPILE_KIND = 'horizon-port-decompile';
export const DECOMPILE_BACKENDS = Object.freeze(['auto', 'vineflower', 'cfr', 'javap']);
export const DECOMPILE_LIMITS = Object.freeze({
  timeoutMs: 300000,
  maxHeapMb: 2048,
  javapBatchSize: 50,
  maxFiles: 20000,
  maxFileBytes: 16 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
  maxOutputBytes: 8 * 1024 * 1024,
  maxErrorLines: 200,
  maxErrorBytes: 64 * 1024,
  probeTimeoutMs: 5000,
});

function privateSourceHeader() {
  return [
    '// PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE',
    `// Provenance: ${DECOMPILE_PROVENANCE_TAG} (personal use only; do not redistribute without written permission)`,
    '',
  ].join('\n');
}

const STAMPABLE_EXTS = new Set(['.java', '.kt', '.javap.txt']);
const TEXT_NORMALIZE_EXTS = new Set(['.java', '.kt', '.txt', '.md']);

const DOS_TIME = 0;
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;
const ZIP_FILE_MODE = 0o644;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Deterministic stored (method 0) ZIP writer for passing filtered mod-owned
// classes to CFR, which expects a JAR or explicit classfile paths.
function writeStoredJar(filePath, entries) {
  const sorted = [...entries].sort((a, b) => comparePaths(a.name, b.name));
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of sorted) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10); // stored
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(ZIP_FILE_MODE << 16, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }
  const centralDirSize = centrals.reduce((sum, buf) => sum + buf.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  fs.writeFileSync(filePath, Buffer.concat([...locals, ...centrals, eocd]));
}

function isPathInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function positiveIntOption(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid decompile ${label}: expected a positive integer`);
  }
  return value;
}

function stripAnsiEscapes(text) {
  return String(text ?? '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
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

function redactRootsText(raw, roots) {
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

function normalizeTimestamps(text) {
  return String(text ?? '')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<timestamp>')
    .replace(/^([ \t]*Last modified ).+?(;\s*size\s+\d+\s+bytes[ \t]*)$/gm, '$1<timestamp>$2');
}

function normalizeErrorLines(raw, roots, maxLines = DECOMPILE_LIMITS.maxErrorLines, maxBytes = DECOMPILE_LIMITS.maxErrorBytes) {
  const cleaned = normalizeTimestamps(redactRootsText(stripAnsiEscapes(raw).replace(/\r\n?/g, '\n'), roots));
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

function countFailedClasses(rawOutput) {
  const matched = new Set();
  const text = String(rawOutput ?? '');
  const patterns = [
    /\bERROR:\s+Class\s+(\S+)\s+couldn't be (?:fully )?decompiled/gi,
    /\bWARN:\s+Method\s+(\S+)\s+couldn't be decompiled/gi,
    /\bCould not (?:fully )?decompile\s+(\S+)/gi,
    /\bException analysing\s+(\S+)/gi,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      matched.add(match[1]);
    }
  }
  return matched.size;
}

function collectHints(rawOutput, { maxClassMajorVersion = null, backend = null, javaMajor = null } = {}) {
  const hints = new Set();
  const text = String(rawOutput ?? '');
  const classVersionError = /UnsupportedClassVersionError|unsupported class(?:\s+file)?\s+(?:major\s+)?version\s*\d+|class file version\s+\d+|major version\s*(6[5-9]|[7-9]\d)/i.test(text);
  if (classVersionError) {
    hints.add('Bytecode class file version is newer than the configured Java runtime or decompiler supports; upgrade Vineflower or JDK, or try CFR.');
  }
  if (maxClassMajorVersion !== null && maxClassMajorVersion >= 69 && (classVersionError || backend === 'vineflower')) {
    hints.add('Detected Java 25+ bytecode (classfile major version >= 69); verify Vineflower 1.12.0 support or run with a Java 25+ JDK.');
  }
  if (backend === 'vineflower' && javaMajor !== null && javaMajor < VINEFLOWER_MIN_JAVA_MAJOR) {
    hints.add(`Vineflower requires Java ${VINEFLOWER_MIN_JAVA_MAJOR} or newer; install JDK ${VINEFLOWER_MIN_JAVA_MAJOR}+ or select backend "cfr" or "javap".`);
  }
  if (/OutOfMemoryError|Java heap space/i.test(text)) {
    hints.add('Decompiler ran out of heap memory; increase maxHeapMb or keep includeLibraries set to false.');
  }
  return [...hints].sort(comparePaths);
}

function inferDecompilerBackend(filePath) {
  const name = path.basename(filePath).toLowerCase();
  if (name.includes('vineflower') || name.includes('fernflower')) return 'vineflower';
  if (name.includes('cfr')) return 'cfr';
  return 'decompiler';
}

const JDK_TOOLS = new Set(['java', 'javac', 'javap']);

function resolveExecutable(explicit, name, env) {
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    const abs = path.resolve(String(explicit));
    return exists(abs) ? abs : null;
  }
  return JDK_TOOLS.has(name)
    ? resolveJdkExecutable(name, env)
    : executableOnPath(name, env);
}

function resolveDecompilerJars(options, env) {
  const decompilerRaw = textField(options.decompilerJar ?? env.HORIZON_DECOMPILER_JAR);
  const vineflowerRaw = textField(options.vineflowerJar ?? env.HORIZON_VINEFLOWER_JAR);
  const cfrRaw = textField(options.cfrJar ?? env.HORIZON_CFR_JAR);
  const genericBackend = decompilerRaw ? inferDecompilerBackend(decompilerRaw) : null;

  const existingOrNull = (raw) => (raw && exists(raw) ? path.resolve(raw) : null);
  const vfExplicit = existingOrNull(vineflowerRaw);
  const cfrExplicit = existingOrNull(cfrRaw);
  const generic = existingOrNull(decompilerRaw);
  const vfDiscovered = vfExplicit ? null : existingOrNull(discoverDecompilerJar('vineflower', env));
  const cfrDiscovered = cfrExplicit ? null : existingOrNull(discoverDecompilerJar('cfr', env));

  return {
    vineflower: vfExplicit ?? (generic && genericBackend === 'vineflower' ? generic : null) ?? vfDiscovered,
    vineflowerFallback: vfExplicit ?? (generic && genericBackend !== 'cfr' ? generic : null) ?? vfDiscovered,
    cfr: cfrExplicit ?? (generic && genericBackend === 'cfr' ? generic : null) ?? cfrDiscovered,
    cfrFallback: cfrExplicit ?? (generic && genericBackend !== 'vineflower' ? generic : null) ?? cfrDiscovered,
    configured: {
      vineflower: Boolean(vineflowerRaw || vfDiscovered),
      cfr: Boolean(cfrRaw || cfrDiscovered),
      decompiler: Boolean(decompilerRaw),
    },
  };
}

function classMajorVersion(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(8);
    if (fs.readSync(fd, header, 0, 8, 0) !== 8) return null;
    if (header.readUInt32BE(0) !== 0xcafebabe) return null;
    return header.readUInt16BE(6);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function isStampableSource(rel) {
  const lower = rel.toLowerCase();
  if (lower.endsWith('.javap.txt')) return true;
  return STAMPABLE_EXTS.has(path.posix.extname(lower));
}

function isTextNormalizable(rel) {
  const lower = rel.toLowerCase();
  if (lower.endsWith('.javap.txt')) return true;
  return TEXT_NORMALIZE_EXTS.has(path.posix.extname(lower));
}

function buildPrivateNotice(metadata, gate) {
  const id = metadata.id ?? 'unknown';
  const version = metadata.version ?? 'unknown';
  const license = metadata.license ?? 'unknown';
  return [
    PRIVATE_ONLY_DISCLAIMER,
    '',
    `Provenance: ${DECOMPILE_PROVENANCE_TAG}`,
    `Mod: ${id} (${version})`,
    `Licence: ${license} (tier: ${gate.tier})`,
    `Usage: ${gate.usage ?? 'unspecified'}`,
    '',
  ].join('\n');
}

function validateAndCollectOutput(stagingOut, { roots, privateUseOnly, limits }) {
  const realRoot = fs.realpathSync(stagingOut);
  const exact = new Set();
  const folded = new Map();
  const records = [];
  let totalBytes = 0;

  const visit = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      const rel = toPosix(path.relative(stagingOut, full));
      if (stat.isSymbolicLink()) {
        throw new Error(`Decompiler emitted a symlink: ${JSON.stringify(rel)}`);
      }
      if (stat.isDirectory()) {
        visit(full);
        continue;
      }
      if (!stat.isFile()) {
        throw new Error(`Decompiler emitted a non-regular file: ${JSON.stringify(rel)}`);
      }
      const realFull = fs.realpathSync(full);
      if (realFull !== path.join(realRoot, ...rel.split('/'))) {
        throw new Error(`Decompiler output escapes staging directory: ${JSON.stringify(rel)}`);
      }
      const problem = portablePathProblem(rel);
      if (problem) {
        throw new Error(`Decompiler output path ${JSON.stringify(rel)} is not portable: ${problem}`);
      }
      const foldKey = rel.normalize('NFC').toLowerCase();
      const previous = folded.get(foldKey);
      if (previous !== undefined && previous !== rel) {
        throw new Error(`Decompiler output paths collide on case-insensitive filesystems: ${JSON.stringify(previous)} and ${JSON.stringify(rel)}`);
      }
      if (exact.has(rel)) continue;
      exact.add(rel);
      folded.set(foldKey, rel);

      if (records.length + 1 > limits.maxFiles) {
        throw new Error(`Decompiler emitted more than ${limits.maxFiles} files at ${JSON.stringify(rel)}`);
      }

      if (isTextNormalizable(rel)) {
        const raw = fs.readFileSync(full, 'utf8');
        let normalized = normalizeTimestamps(redactRootsText(raw.replace(/\r\n?/g, '\n'), roots));
        if (privateUseOnly && isStampableSource(rel) && !normalized.startsWith('// PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE')) {
          normalized = `${privateSourceHeader()}${normalized}`;
        }
        fs.writeFileSync(full, normalized, 'utf8');
      }

      const finalStat = fs.statSync(full);
      if (finalStat.size > limits.maxFileBytes) {
        throw new Error(`Decompiler output file ${JSON.stringify(rel)} is ${formatBytes(finalStat.size)}, over the ${formatBytes(limits.maxFileBytes)} limit`);
      }
      totalBytes += finalStat.size;
      if (totalBytes > limits.maxTotalBytes) {
        throw new Error(`Decompiler output exceeds the ${formatBytes(limits.maxTotalBytes)} total limit at ${JSON.stringify(rel)}`);
      }
      records.push({ path: rel, bytes: finalStat.size, sha256: sha256File(full) });
    }
  };

  visit(stagingOut);
  records.sort((a, b) => comparePaths(a.path, b.path));
  return records;
}

function splitJavapBatchOutput(stdout, batch) {
  const text = String(stdout ?? '').replace(/\r\n?/g, '\n');
  if (batch.length === 1) {
    return [{ rel: `${batch[0].rel.replace(/\.class$/i, '')}.javap.txt`, content: text }];
  }
  const chunks = [];
  const lines = text.split('\n');
  let current = [];
  const isMetaLine = (line) => /^(?:Classfile\s+|Compiled from "|[ \t]*(?:Last modified|SHA-256 checksum)\b)/.test(line ?? '');
  const isTypeHeader = (line) => /^(?:(?:public|private|protected|abstract|final|strictfp|sealed|non-sealed)\s+)*(?:class|interface|enum|record|@interface)\s+/.test(line);
  const isBoundary = (line, index) => {
    if (index === 0) return false;
    if (/^Classfile\s+/.test(line)) return true;
    const prev = lines[index - 1] ?? '';
    if (/^Compiled from "/.test(line)) return !isMetaLine(prev);
    if (isTypeHeader(line)) return !isMetaLine(prev);
    return false;
  };
  for (let i = 0; i < lines.length; i += 1) {
    if (isBoundary(lines[i], i) && current.some((l) => l.trim().length > 0)) {
      chunks.push(`${current.join('\n').trimEnd()}\n`);
      current = [];
    }
    current.push(lines[i]);
  }
  if (current.some((l) => l.trim().length > 0)) {
    chunks.push(`${current.join('\n').trimEnd()}\n`);
  }
  if (chunks.length === batch.length) {
    return batch.map((entry, idx) => ({
      rel: `${entry.rel.replace(/\.class$/i, '')}.javap.txt`,
      content: chunks[idx],
    }));
  }
  // Fallback when output cannot be aligned 1:1 with input classes.
  return null;
}

function buildClassfileFallbackEntries(selectedClasses) {
  const entries = [];
  const errors = [];
  for (const item of [...selectedClasses].sort((a, b) => comparePaths(a.rel, b.rel))) {
    try {
      const meta = parseClassMetadata(item.stagedPath);
      const annotations = (meta.annotations ?? []).map((ann) => ann.type).filter(Boolean).sort(comparePaths);
      const referencedClasses = [...new Set((meta.classes ?? []).filter(Boolean))].sort(comparePaths).slice(0, 64);
      entries.push({
        file: item.rel,
        thisClass: meta.thisClass ?? item.rel.replace(/\.class$/i, ''),
        superClass: meta.superClass ?? null,
        majorVersion: meta.majorVersion,
        minorVersion: meta.minorVersion,
        constantPoolCount: meta.constantPoolCount,
        annotations,
        referencedClasses,
        methodBodiesRecovered: false,
      });
    } catch (err) {
      errors.push(`${item.rel}: ${err.message}`);
    }
  }
  return {
    mode: 'classfile-metadata',
    coverage: 'metadata-only',
    methodBodiesRecovered: false,
    classCount: entries.length,
    errorCount: errors.length,
    entries,
    errors,
  };
}

function renderClassfileFallbackText(entry, { privateUseOnly = false } = {}) {
  const lines = [];
  if (privateUseOnly) {
    lines.push(privateSourceHeader().trimEnd(), '');
  }
  lines.push(
    `// Classfile metadata fallback (pure-JS; no JVM or decompiler required)`,
    `// Coverage: metadata-only`,
    `// Method bodies: NOT RECOVERED (manual or AI handoff required)`,
    `class ${entry.thisClass}${entry.superClass ? ` extends ${entry.superClass}` : ''}`,
    `bytecode-version: ${entry.majorVersion}.${entry.minorVersion}`,
    `constant-pool-count: ${entry.constantPoolCount}`,
  );
  if (entry.annotations.length > 0) {
    lines.push(`annotations: ${entry.annotations.join(', ')}`);
  }
  if (entry.referencedClasses.length > 0) {
    lines.push('referenced-classes:');
    for (const ref of entry.referencedClasses) lines.push(`- ${ref}`);
  }
  return `${lines.join('\n')}\n`;
}

function buildReportObject({
  status,
  backend,
  backendVersion,
  javaMajor,
  maxClassMajorVersion,
  includeLibraries,
  privateUseOnly,
  metadata,
  gate,
  classes,
  exitCode,
  records,
  errors,
  hints,
  remapping = null,
  classfileFallback = null,
}) {
  const report = {
    schemaVersion: DECOMPILE_SCHEMA_VERSION,
    kind: DECOMPILE_KIND,
    status,
    provenanceTag: DECOMPILE_PROVENANCE_TAG,
    backend,
    backendVersion,
    javaMajor,
    maxClassMajorVersion,
    includeLibraries,
    privateUseOnly,
    remapping,
    mod: {
      id: metadata.id ?? null,
      name: metadata.name ?? null,
      version: metadata.version ?? null,
      loader: metadata.loader ?? null,
      license: metadata.license ?? null,
    },
    gate: {
      allowed: gate.allowed,
      optedOut: gate.optedOut,
      tier: gate.tier,
      license: gate.license,
      usage: gate.usage,
      acceptResponsibility: gate.acceptResponsibility,
      redistributable: gate.redistributable,
      writtenPermission: gate.writtenPermission,
      privateOnlyMarker: gate.privateOnlyMarker,
      requiresUsagePrompt: gate.requiresUsagePrompt,
      requiresDisclaimer: gate.requiresDisclaimer,
      reason: gate.reason,
    },
    classes,
    exitCode,
    files: records.map((r) => r.path),
    digests: Object.fromEntries(records.map((r) => [r.path, r.sha256])),
    errors,
    hints,
  };
  if (classfileFallback) {
    report.classfileFallback = classfileFallback;
  }
  return report;
}

function makeNonDecompiledResult({
  status,
  outAbs,
  metadata,
  gate,
  backend = null,
  backendVersion = null,
  javaMajor = null,
  maxClassMajorVersion = null,
  includeLibraries = false,
  classes = { total: 0, selected: 0, skippedLibraries: 0, failed: 0 },
  exitCode = null,
  errors = [],
  hints = [],
  remapping = null,
  classfileFallback = null,
}) {
  const privateUseOnly = Boolean(gate.privateOnlyMarker);
  const reportObj = buildReportObject({
    status,
    backend,
    backendVersion,
    javaMajor,
    maxClassMajorVersion,
    includeLibraries,
    privateUseOnly,
    metadata,
    gate,
    classes,
    exitCode,
    records: [],
    errors,
    hints,
    remapping,
    classfileFallback,
  });
  return {
    ...reportObj,
    outDir: outAbs,
    reportPath: null,
    report: `${JSON.stringify(reportObj, null, 2)}\n`,
  };
}

function resolveBackendSelection({ requested, javaPath, javapPath, jars, javaMajor }) {
  if (requested === 'vineflower') {
    if (!javaPath) {
      return { backend: null, jar: null, error: 'Backend "vineflower" requires java on PATH (or options.javaPath).' };
    }
    if (!jars.vineflowerFallback) {
      return { backend: null, jar: null, error: 'Backend "vineflower" requires HORIZON_VINEFLOWER_JAR (or HORIZON_DECOMPILER_JAR / options.vineflowerJar) pointing to an existing JAR.' };
    }
    if (javaMajor !== null && javaMajor < VINEFLOWER_MIN_JAVA_MAJOR) {
      return {
        backend: null,
        jar: null,
        error: `Backend "vineflower" requires Java ${VINEFLOWER_MIN_JAVA_MAJOR}+ (detected Java ${javaMajor}).`,
        hints: [`Install JDK ${VINEFLOWER_MIN_JAVA_MAJOR}+ or select backend "cfr" or "javap".`],
      };
    }
    return { backend: 'vineflower', jar: jars.vineflowerFallback };
  }

  if (requested === 'cfr') {
    if (!javaPath) {
      return { backend: null, jar: null, error: 'Backend "cfr" requires java on PATH (or options.javaPath).' };
    }
    if (!jars.cfrFallback) {
      return { backend: null, jar: null, error: 'Backend "cfr" requires HORIZON_CFR_JAR (or HORIZON_DECOMPILER_JAR / options.cfrJar) pointing to an existing JAR.' };
    }
    return { backend: 'cfr', jar: jars.cfrFallback };
  }

  if (requested === 'javap') {
    if (!javapPath) {
      return { backend: null, jar: null, error: 'Backend "javap" requires javap on PATH (or options.javapPath).' };
    }
    return { backend: 'javap', jar: null };
  }

  // requested === 'auto'
  const vineflowerJavaOk = javaMajor === null || javaMajor >= VINEFLOWER_MIN_JAVA_MAJOR;
  if (javaPath && jars.vineflower && vineflowerJavaOk) {
    return { backend: 'vineflower', jar: jars.vineflower };
  }
  if (javaPath && jars.cfr) {
    return { backend: 'cfr', jar: jars.cfr };
  }
  if (javapPath) {
    return { backend: 'javap', jar: null };
  }
  return {
    backend: null,
    jar: null,
    error: 'No decompiler backend available: configure HORIZON_VINEFLOWER_JAR / HORIZON_CFR_JAR (with java) or install JDK javap on PATH.',
  };
}

function runBoundedProcess(binary, args, { env, timeoutMs, maxBuffer }) {
  const startedAt = Date.now();
  const res = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    env,
    maxBuffer,
  });
  const elapsedMs = Date.now() - startedAt;
  const timedOut = res.error?.code === 'ETIMEDOUT'
    || (typeof res.status !== 'number' && Boolean(res.signal) && elapsedMs >= timeoutMs);
  return {
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    exitCode: typeof res.status === 'number' ? res.status : null,
    error: res.error ?? null,
    timedOut,
  };
}

export function decompileMod(inputPath, outDir, options = {}) {
  const requestedBackend = options.backend ?? 'auto';
  if (!DECOMPILE_BACKENDS.includes(requestedBackend)) {
    throw new Error(`Invalid decompile backend ${JSON.stringify(requestedBackend)}: expected ${DECOMPILE_BACKENDS.join(', ')}`);
  }

  const inputAbs = path.resolve(String(inputPath));
  const archiveLimits = resolveArchiveLimits(options.limits ?? {});
  const inspection = inspectMod(inputAbs, archiveLimits);
  const metadata = inspection.metadata ?? {};
  const gate = evaluateDecompileGate(inspection.licensePolicy ?? metadata.license, {
    usage: options.usage,
    acceptResponsibility: options.acceptResponsibility,
    writtenPermission: options.writtenPermission,
    optOut: options.optOut,
  });
  const includeLibraries = Boolean(options.includeLibraries);
  const javapCode = Boolean(options.javapCode);
  const force = Boolean(options.force);
  const env = options.env ?? process.env;
  const limits = {
    timeoutMs: positiveIntOption(options.timeoutMs, DECOMPILE_LIMITS.timeoutMs, 'timeoutMs'),
    maxHeapMb: positiveIntOption(options.maxHeapMb, DECOMPILE_LIMITS.maxHeapMb, 'maxHeapMb'),
    javapBatchSize: positiveIntOption(options.javapBatchSize, DECOMPILE_LIMITS.javapBatchSize, 'javapBatchSize'),
    maxFiles: positiveIntOption(options.limits?.maxFiles, DECOMPILE_LIMITS.maxFiles, 'maxFiles'),
    maxFileBytes: positiveIntOption(options.limits?.maxFileBytes, DECOMPILE_LIMITS.maxFileBytes, 'maxFileBytes'),
    maxTotalBytes: positiveIntOption(options.limits?.maxTotalBytes, DECOMPILE_LIMITS.maxTotalBytes, 'maxTotalBytes'),
    maxOutputBytes: positiveIntOption(options.limits?.maxOutputBytes, DECOMPILE_LIMITS.maxOutputBytes, 'maxOutputBytes'),
    probeTimeoutMs: positiveIntOption(options.probeTimeoutMs, DECOMPILE_LIMITS.probeTimeoutMs, 'probeTimeoutMs'),
  };

  // Fail closed before invoking any external tool or touching outDir.
  if (!gate.allowed) {
    return makeNonDecompiledResult({
      status: gate.optedOut ? 'opted-out' : 'blocked',
      outAbs: outDir ? path.resolve(String(outDir)) : null,
      metadata,
      gate,
      includeLibraries,
    });
  }

  if (!outDir) throw new Error('decompileMod requires an output directory');
  const outAbs = path.resolve(String(outDir));
  if (outAbs === path.parse(outAbs).root) {
    throw new Error('Refusing to use a filesystem root as the output directory');
  }
  if (outAbs === inputAbs || isPathInside(outAbs, inputAbs)) {
    throw new Error('Refusing to decompile into a directory that contains the input');
  }
  if (isPathInside(inputAbs, outAbs)) {
    throw new Error('Refusing to decompile into a directory inside the input');
  }
  if (fs.existsSync(outAbs) && !force) {
    throw new Error(`Output already exists: ${outAbs}. Use --force to replace it.`);
  }

  let mat = null;
  const workTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-decompile-'));
  let stagingOut = null;
  let staged = false;
  let remappingSummary = null;
  const extraHints = [];
  try {
    let decompileInputAbs = inputAbs;
    const detection = detectObfuscationNamespace(inspection);
    const shouldAttemptRemap = options.remap !== false && (
      Boolean(options.mappings)
      || Boolean(options.remapperJar)
      || detection.namespace === 'intermediary'
      || detection.namespace === 'srg'
    );
    if (shouldAttemptRemap && fs.statSync(inputAbs).isFile()) {
      const remappedJarPath = path.join(workTmp, 'remapped-input.jar');
      const remapResult = remapModJar(inputAbs, remappedJarPath, {
        backend: options.remapperBackend ?? 'auto',
        remapperJar: options.remapperJar,
        mappings: options.mappings,
        classpath: options.classpath,
        fromNamespace: options.fromNamespace,
        toNamespace: options.toNamespace,
        javaPath: options.javaPath,
        env,
        timeoutMs: limits.timeoutMs,
        maxHeapMb: limits.maxHeapMb,
        maxOutputBytes: limits.maxOutputBytes,
        force: true,
        inspection,
      });
      remappingSummary = {
        status: remapResult.status,
        skipped: remapResult.skipped,
        reason: remapResult.reason,
        namespace: remapResult.namespace,
        backend: remapResult.backend,
        backendVersion: remapResult.backendVersion,
        inputSha256: remapResult.inputSha256,
        outputSha256: remapResult.outputSha256,
        mappingsSha256: remapResult.mappingsSha256,
        warnings: remapResult.warnings,
        errors: remapResult.errors,
      };
      if (remapResult.status === 'remapped' && remapResult.outJar) {
        decompileInputAbs = remapResult.outJar;
      }
      for (const w of remapResult.warnings ?? []) extraHints.push(w);
      for (const e of remapResult.errors ?? []) extraHints.push(`Remapping ${remapResult.status}: ${e}`);
    } else if (options.remap !== false) {
      remappingSummary = {
        status: 'skipped',
        skipped: true,
        reason: detection.namespace === 'unobfuscated' ? 'unobfuscated' : 'not-needed',
        namespace: detection.namespace,
        backend: null,
        backendVersion: null,
        inputSha256: null,
        outputSha256: null,
        mappingsSha256: null,
        warnings: [],
        errors: [],
      };
    }

    mat = materialize(decompileInputAbs, archiveLimits);
    const stagedClassesDir = path.join(workTmp, 'classes');
    fs.mkdirSync(stagedClassesDir, { recursive: true });

    const allClassFiles = [];
    const collectClasses = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectClasses(full);
        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.class')) {
          allClassFiles.push({ full, rel: relative(mat.root, full) });
        }
      }
    };
    collectClasses(mat.root);
    allClassFiles.sort((a, b) => comparePaths(a.rel, b.rel));

    const selectedClasses = [];
    let skippedLibraries = 0;
    let maxClassMajorVersion = null;
    for (const item of allClassFiles) {
      const parts = item.rel.split('/');
      const pkg = parts.slice(0, Math.max(0, parts.length - 1)).join('.') || '(root)';
      if (!includeLibraries && isLibraryPackage(pkg)) {
        skippedLibraries += 1;
        continue;
      }
      const problem = portablePathProblem(item.rel);
      if (problem) {
        throw new Error(`Class path ${JSON.stringify(item.rel)} is not portable: ${problem}`);
      }
      const major = classMajorVersion(item.full);
      if (major !== null && (maxClassMajorVersion === null || major > maxClassMajorVersion)) {
        maxClassMajorVersion = major;
      }
      const stagedPath = path.join(stagedClassesDir, ...item.rel.split('/'));
      fs.mkdirSync(path.dirname(stagedPath), { recursive: true });
      fs.copyFileSync(item.full, stagedPath);
      selectedClasses.push({ rel: item.rel, stagedPath });
    }

    const baseClasses = {
      total: allClassFiles.length,
      selected: selectedClasses.length,
      skippedLibraries,
      failed: 0,
    };
    const privateUseOnly = Boolean(gate.privateOnlyMarker);

    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    stagingOut = fs.mkdtempSync(path.join(path.dirname(outAbs), `.${path.basename(outAbs)}.tmp-`));
    staged = true;

    const home = env.HOME || env.USERPROFILE || os.homedir();
    const roots = [];
    addRootWithRealpath(roots, stagingOut, '<staged>');
    addRootWithRealpath(roots, stagedClassesDir, '<staged>');
    addRootWithRealpath(roots, workTmp, '<staged>');
    addRootWithRealpath(roots, mat.root, '<input>');
    addRootWithRealpath(roots, inputAbs, '<input>');
    addRootWithRealpath(roots, outAbs, '<output>');
    addRootWithRealpath(roots, home, '<home>');
    addRootWithRealpath(roots, os.tmpdir(), '<tmp>');

    // If every class was filtered out as a shaded library, emit a clean report
    // without invoking java or javap.
    if (selectedClasses.length === 0) {
      if (privateUseOnly) {
        fs.writeFileSync(path.join(stagingOut, 'PRIVATE-USE-ONLY.txt'), buildPrivateNotice(metadata, gate), 'utf8');
      }
      const records = validateAndCollectOutput(stagingOut, { roots, privateUseOnly, limits });
      const reportObj = buildReportObject({
        status: 'decompiled',
        backend: null,
        backendVersion: null,
        javaMajor: null,
        maxClassMajorVersion,
        includeLibraries,
        privateUseOnly,
        metadata,
        gate,
        classes: baseClasses,
        exitCode: null,
        records,
        errors: [],
        hints: [...extraHints].sort(comparePaths),
        remapping: remappingSummary,
      });
      const reportJson = `${JSON.stringify(reportObj, null, 2)}\n`;
      fs.writeFileSync(path.join(stagingOut, 'decompile-report.json'), reportJson, 'utf8');
      if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
      fs.renameSync(stagingOut, outAbs);
      staged = false;
      return {
        ...reportObj,
        outDir: outAbs,
        reportPath: path.join(outAbs, 'decompile-report.json'),
        report: reportJson,
      };
    }

    const javaPath = resolveExecutable(options.javaPath, 'java', env);
    const javapPath = resolveExecutable(options.javapPath, 'javap', env);
    const jars = resolveDecompilerJars(options, env);

    let javaMajor = null;
    if (javaPath && (requestedBackend === 'auto' || requestedBackend === 'vineflower' || requestedBackend === 'cfr')) {
      const probed = probeVersion(javaPath, ['-version'], env, limits.probeTimeoutMs);
      javaMajor = parseJavaVersion(probed.version).major;
    }

    const selection = resolveBackendSelection({
      requested: requestedBackend,
      javaPath,
      javapPath,
      jars,
      javaMajor,
    });
    if (!selection.backend) {
      const fallback = buildClassfileFallbackEntries(selectedClasses);
      const fallbackHints = [
        ...(selection.hints ?? []),
        ...extraHints,
        'Pure-JS classfile metadata fallback ran without a JVM; method bodies were not recovered and require a decompiler or manual/AI handoff.',
      ];
      if (options.classfileFallback === true) {
        for (const entry of fallback.entries) {
          const destRel = `${entry.file.replace(/\.class$/i, '')}.classmeta.txt`;
          const dest = path.join(stagingOut, ...destRel.split('/'));
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, renderClassfileFallbackText(entry, { privateUseOnly }), 'utf8');
        }
        fs.writeFileSync(
          path.join(stagingOut, 'classfile-summary.json'),
          `${JSON.stringify(fallback, null, 2)}\n`,
          'utf8',
        );
        if (privateUseOnly) {
          fs.writeFileSync(path.join(stagingOut, 'PRIVATE-USE-ONLY.txt'), buildPrivateNotice(metadata, gate), 'utf8');
        }
        const records = validateAndCollectOutput(stagingOut, { roots, privateUseOnly, limits });
        const reportObj = buildReportObject({
          status: 'partial',
          backend: 'classfile-metadata',
          backendVersion: 'pure-js',
          javaMajor,
          maxClassMajorVersion,
          includeLibraries,
          privateUseOnly,
          metadata,
          gate,
          classes: { ...baseClasses, failed: fallback.errorCount },
          exitCode: null,
          records,
          errors: [selection.error, ...fallback.errors],
          hints: [...new Set(fallbackHints)].sort(comparePaths),
          remapping: remappingSummary,
          classfileFallback: fallback,
        });
        const reportJson = `${JSON.stringify(reportObj, null, 2)}\n`;
        fs.writeFileSync(path.join(stagingOut, 'decompile-report.json'), reportJson, 'utf8');
        if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
        fs.renameSync(stagingOut, outAbs);
        staged = false;
        return {
          ...reportObj,
          outDir: outAbs,
          reportPath: path.join(outAbs, 'decompile-report.json'),
          report: reportJson,
        };
      }
      return makeNonDecompiledResult({
        status: 'blocked',
        outAbs,
        metadata,
        gate,
        javaMajor,
        maxClassMajorVersion,
        includeLibraries,
        classes: baseClasses,
        errors: [selection.error],
        hints: [...new Set(fallbackHints)].sort(comparePaths),
        remapping: remappingSummary,
        classfileFallback: fallback,
      });
    }

    const selectedBackend = selection.backend;
    let backendVersion = null;
    let combinedOutput = '';
    let lastExitCode = 0;

    if (selectedBackend === 'vineflower') {
      addRootWithRealpath(roots, selection.jar, '<decompiler>');
      backendVersion = path.basename(selection.jar);
      const args = [
        `-Xmx${limits.maxHeapMb}m`,
        '-jar',
        selection.jar,
        '--threads=1',
        stagedClassesDir,
        stagingOut,
      ];
      const proc = runBoundedProcess(javaPath, args, {
        env,
        timeoutMs: limits.timeoutMs,
        maxBuffer: limits.maxOutputBytes,
      });
      combinedOutput = [proc.stdout, proc.stderr].filter(Boolean).join('\n');
      lastExitCode = proc.exitCode;
      if (proc.timedOut) {
        return makeNonDecompiledResult({
          status: 'timeout',
          outAbs,
          metadata,
          gate,
          backend: selectedBackend,
          backendVersion,
          javaMajor,
          maxClassMajorVersion,
          includeLibraries,
          classes: baseClasses,
          exitCode: proc.exitCode,
          errors: [`Vineflower timed out after ${limits.timeoutMs} ms`, ...normalizeErrorLines(combinedOutput, roots)],
          hints: collectHints(combinedOutput, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
        });
      }
      if (proc.error || proc.exitCode !== 0) {
        const errors = proc.error
          ? [`Failed to execute java: ${proc.error.code ?? proc.error.message}`, ...normalizeErrorLines(combinedOutput, roots)]
          : normalizeErrorLines(combinedOutput, roots);
        return makeNonDecompiledResult({
          status: 'failed',
          outAbs,
          metadata,
          gate,
          backend: selectedBackend,
          backendVersion,
          javaMajor,
          maxClassMajorVersion,
          includeLibraries,
          classes: baseClasses,
          exitCode: proc.exitCode,
          errors: errors.length ? errors : [`Vineflower exited with status ${proc.exitCode}`],
          hints: collectHints(combinedOutput, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
        });
      }
    } else if (selectedBackend === 'cfr') {
      addRootWithRealpath(roots, selection.jar, '<decompiler>');
      backendVersion = path.basename(selection.jar);
      const stagedJar = path.join(workTmp, 'selected-classes.jar');
      addRootWithRealpath(roots, stagedJar, '<staged>');
      writeStoredJar(
        stagedJar,
        selectedClasses.map((entry) => ({
          name: entry.rel,
          data: fs.readFileSync(entry.stagedPath),
        })),
      );
      const args = [
        `-Xmx${limits.maxHeapMb}m`,
        '-jar',
        selection.jar,
        stagedJar,
        '--outputdir',
        stagingOut,
        '--silent',
        'true',
      ];
      const proc = runBoundedProcess(javaPath, args, {
        env,
        timeoutMs: limits.timeoutMs,
        maxBuffer: limits.maxOutputBytes,
      });
      combinedOutput = [proc.stdout, proc.stderr].filter(Boolean).join('\n');
      lastExitCode = proc.exitCode;
      if (proc.timedOut) {
        return makeNonDecompiledResult({
          status: 'timeout',
          outAbs,
          metadata,
          gate,
          backend: selectedBackend,
          backendVersion,
          javaMajor,
          maxClassMajorVersion,
          includeLibraries,
          classes: baseClasses,
          exitCode: proc.exitCode,
          errors: [`CFR timed out after ${limits.timeoutMs} ms`, ...normalizeErrorLines(combinedOutput, roots)],
          hints: collectHints(combinedOutput, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
        });
      }
      if (proc.error || proc.exitCode !== 0) {
        const errors = proc.error
          ? [`Failed to execute java: ${proc.error.code ?? proc.error.message}`, ...normalizeErrorLines(combinedOutput, roots)]
          : normalizeErrorLines(combinedOutput, roots);
        return makeNonDecompiledResult({
          status: 'failed',
          outAbs,
          metadata,
          gate,
          backend: selectedBackend,
          backendVersion,
          javaMajor,
          maxClassMajorVersion,
          includeLibraries,
          classes: baseClasses,
          exitCode: proc.exitCode,
          errors: errors.length ? errors : [`CFR exited with status ${proc.exitCode}`],
          hints: collectHints(combinedOutput, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
        });
      }
    } else {
      // javap fallback
      const verProbe = probeVersion(javapPath, ['-version'], env, limits.probeTimeoutMs);
      backendVersion = verProbe.version ? redactRootsText(verProbe.version, roots) : 'javap';
      const baseFlags = javapCode ? ['-p', '-s', '-c'] : ['-p', '-s'];
      const stderrChunks = [];
      let batchIndex = 0;
      for (let i = 0; i < selectedClasses.length; i += limits.javapBatchSize) {
        batchIndex += 1;
        const batch = selectedClasses.slice(i, i + limits.javapBatchSize);
        const args = [...baseFlags, ...batch.map((entry) => entry.stagedPath)];
        const proc = runBoundedProcess(javapPath, args, {
          env,
          timeoutMs: limits.timeoutMs,
          maxBuffer: limits.maxOutputBytes,
        });
        if (proc.stderr) stderrChunks.push(proc.stderr);
        lastExitCode = proc.exitCode;
        if (proc.timedOut) {
          const errOut = stderrChunks.join('\n');
          return makeNonDecompiledResult({
            status: 'timeout',
            outAbs,
            metadata,
            gate,
            backend: selectedBackend,
            backendVersion,
            javaMajor,
            maxClassMajorVersion,
            includeLibraries,
            classes: baseClasses,
            exitCode: proc.exitCode,
            errors: [`javap timed out after ${limits.timeoutMs} ms`, ...normalizeErrorLines(errOut, roots)],
            hints: collectHints(errOut, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
          });
        }
        if (proc.error || proc.exitCode !== 0) {
          const errOut = [proc.stdout, ...stderrChunks].filter(Boolean).join('\n');
          const errors = proc.error
            ? [`Failed to execute javap: ${proc.error.code ?? proc.error.message}`, ...normalizeErrorLines(errOut, roots)]
            : normalizeErrorLines(errOut, roots);
          return makeNonDecompiledResult({
            status: 'failed',
            outAbs,
            metadata,
            gate,
            backend: selectedBackend,
            backendVersion,
            javaMajor,
            maxClassMajorVersion,
            includeLibraries,
            classes: baseClasses,
            exitCode: proc.exitCode,
            errors: errors.length ? errors : [`javap exited with status ${proc.exitCode}`],
            hints: collectHints(errOut, { maxClassMajorVersion, backend: selectedBackend, javaMajor }),
          });
        }
        const split = splitJavapBatchOutput(proc.stdout, batch);
        if (split) {
          for (const item of split) {
            const dest = path.join(stagingOut, ...item.rel.split('/'));
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, item.content, 'utf8');
          }
        } else {
          const batchRel = `javap-batch-${String(batchIndex).padStart(3, '0')}.javap.txt`;
          fs.writeFileSync(path.join(stagingOut, batchRel), proc.stdout, 'utf8');
        }
      }
      combinedOutput = stderrChunks.join('\n');
    }

    if (privateUseOnly) {
      fs.writeFileSync(path.join(stagingOut, 'PRIVATE-USE-ONLY.txt'), buildPrivateNotice(metadata, gate), 'utf8');
    }

    const records = validateAndCollectOutput(stagingOut, { roots, privateUseOnly, limits });
    const failedClasses = countFailedClasses(combinedOutput);
    const errors = normalizeErrorLines(combinedOutput, roots);
    const hints = [...new Set([...collectHints(combinedOutput, { maxClassMajorVersion, backend: selectedBackend, javaMajor }), ...extraHints])].sort(comparePaths);
    const reportObj = buildReportObject({
      status: 'decompiled',
      backend: selectedBackend,
      backendVersion,
      javaMajor,
      maxClassMajorVersion,
      includeLibraries,
      privateUseOnly,
      metadata,
      gate,
      classes: { ...baseClasses, failed: failedClasses },
      exitCode: lastExitCode,
      records,
      errors,
      hints,
      remapping: remappingSummary,
    });
    const reportJson = `${JSON.stringify(reportObj, null, 2)}\n`;
    fs.writeFileSync(path.join(stagingOut, 'decompile-report.json'), reportJson, 'utf8');

    if (fs.existsSync(outAbs)) fs.rmSync(outAbs, { recursive: true, force: true });
    fs.renameSync(stagingOut, outAbs);
    staged = false;

    return {
      ...reportObj,
      outDir: outAbs,
      reportPath: path.join(outAbs, 'decompile-report.json'),
      report: reportJson,
    };
  } finally {
    if (staged && stagingOut) fs.rmSync(stagingOut, { recursive: true, force: true });
    fs.rmSync(workTmp, { recursive: true, force: true });
    if (mat) mat.cleanup();
  }
}

export function decompileToText(result) {
  const lines = [
    `# Horizon bytecode decompilation: ${result.mod?.id ?? '(unknown)'} [${result.status}]`,
    `Provenance: ${result.provenanceTag ?? DECOMPILE_PROVENANCE_TAG}`,
    `Backend: ${result.backend ?? 'none'}${result.backendVersion ? ` (${result.backendVersion})` : ''}`,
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
  const c = result.classes ?? { total: 0, selected: 0, skippedLibraries: 0, failed: 0 };
  lines.push(`Classes: total=${c.total}, selected=${c.selected}, skippedLibraries=${c.skippedLibraries}, failed=${c.failed}`);
  if (result.hints?.length) {
    lines.push('Hints:');
    for (const hint of result.hints) lines.push(`- ${hint}`);
  }
  if (result.classfileFallback) {
    const fb = result.classfileFallback;
    lines.push(`Fallback: mode=${fb.mode}, coverage=${fb.coverage}, classes=${fb.classCount}, methodBodiesRecovered=${fb.methodBodiesRecovered ? 'yes' : 'no'}`);
  }
  if (result.errors?.length) {
    lines.push('Errors:');
    for (const err of result.errors) lines.push(`- ${err}`);
  }
  if (result.status !== 'decompiled' && result.status !== 'partial') {
    if (result.gate.disclaimer) lines.push(`Disclaimer: ${result.gate.disclaimer}`);
    return `${lines.join('\n')}\n`;
  }
  lines.push(
    `Files: ${result.files.length}`,
    ...result.files.map((file) => `sha256 ${result.digests[file]}  ${file}`),
  );
  return `${lines.join('\n')}\n`;
}
