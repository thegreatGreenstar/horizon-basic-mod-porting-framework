// Build evidence for Horizon mod commands.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { comparePaths, executableOnPath, probeVersion, resolveHorizonLauncher, resolveToolExecutable, toPosix } from './shared.mjs';

export const BUILD_EVIDENCE_SCHEMA_VERSION = 1;
export const BUILD_EVIDENCE_KIND = 'horizon-port-build-evidence';
export const BUILD_ACTIONS = Object.freeze(['build', 'check', 'hooks', 'fits', 'sdk-diff', 'use-jar']);
export const BUILD_STATUSES = Object.freeze(['passed', 'failed', 'blocked', 'timeout']);
export const BUILD_OUTPUT_LIMITS = Object.freeze({ maxLines: 200, maxBytes: 64 * 1024, probeTimeout: 10000 });
export const LAUNCHER_EVIDENCE_KIND = 'horizon-port-launcher-evidence';
export const LAUNCHER_ACTIONS = Object.freeze(['versions', 'instance-list', 'mods-list', 'mods-check']);

function stripAnsiEscapes(text) {
  // CSI sequences cover colour, cursor moves and cargo's progress redraws.
  return String(text).replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function normalizeBuildText(raw, { roots = [], maxLines = BUILD_OUTPUT_LIMITS.maxLines, maxBytes = BUILD_OUTPUT_LIMITS.maxBytes } = {}) {
  let text = stripAnsiEscapes(raw ?? '').replace(/\r\n?/g, '\n');
  const orderedRoots = roots
    .filter((entry) => Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].length > 1 && entry[1])
    .map(([root, label]) => [path.normalize(root), label])
    .sort((a, b) => b[0].length - a[0].length || comparePaths(a[0], b[0]));
  for (const [root, label] of orderedRoots) {
    text = text.split(root).join(label);
    const posixRoot = root.split(path.sep).join('/');
    if (posixRoot !== root) text = text.split(posixRoot).join(label);
  }
  text = text
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<timestamp>')
    .replace(/(\bin\s+)\d+(?:\.\d+)?s\b/g, '$1<duration>')
    .replace(/(\btimed out after\s+)\d+(?:\s*ms|\s*s)?/g, '$1<timeout>');
  const allLines = text.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  while (allLines.length && allLines[0] === '') allLines.shift();
  while (allLines.length && allLines[allLines.length - 1] === '') allLines.pop();
  let bounded = allLines;
  let omitted = 0;
  if (allLines.length > maxLines) {
    const head = Math.max(1, Math.floor(maxLines * 0.6));
    const tail = Math.max(0, maxLines - head - 1);
    omitted = allLines.length - head - tail;
    bounded = [
      ...allLines.slice(0, head),
      `... ${omitted} line(s) omitted ...`,
      ...allLines.slice(allLines.length - tail),
    ];
  }
  let textOut = bounded.join('\n');
  let truncated = omitted > 0;
  if (Buffer.byteLength(textOut) > maxBytes) {
    textOut = `${Buffer.from(textOut).subarray(0, maxBytes).toString('utf8').replace(/\uFFFD+$/, '')}\n... output truncated at ${maxBytes} bytes ...`;
    truncated = true;
  }
  return { text: textOut, lines: allLines.length, omitted, truncated };
}

function addRootWithRealpath(roots, target, label) {
  if (!target) return;
  roots.push([target, label]);
  try {
    const real = fs.realpathSync(target);
    if (real && real !== target) roots.push([real, label]);
  } catch {
    // Missing or inaccessible paths keep their literal form only.
  }
}

function buildEvidenceRoots({ cwd, env, binaryPath }) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const roots = [];
  addRootWithRealpath(roots, cwd, '<workspace>');
  addRootWithRealpath(roots, home, '<home>');
  addRootWithRealpath(roots, os.tmpdir(), '<tmp>');
  if (binaryPath) addRootWithRealpath(roots, path.dirname(binaryPath), '<bin>');
  if (env.HORIZON_SDK_BASE) addRootWithRealpath(roots, env.HORIZON_SDK_BASE, '<sdk>');
  return roots;
}

function buildDisplayPath(target, cwd) {
  const abs = path.resolve(cwd, String(target));
  const rel = path.relative(cwd, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return toPosix(rel);
  return path.basename(abs);
}

function normalizeStringList(value) {
  if (value === undefined || value === null) return [];
  const items = Array.isArray(value) ? value : [value];
  return items
    .map((item) => (typeof item === 'string' ? item.trim() : String(item).trim()))
    .filter((item) => item.length > 0);
}

function requireNonEmptyString(value, message) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(message);
  return value.trim();
}

function buildEvidenceDigest(evidence) {
  const canonical = [
    evidence.action,
    evidence.status,
    evidence.blockedReason ?? '',
    evidence.exitCode === null ? '' : String(evidence.exitCode),
    evidence.output.text,
  ].join('\n');
  return `sha256:${crypto.createHash('sha256').update(canonical).digest('hex')}`;
}

function executeEvidenceCommand({ binaryPath, args, cwd, env, timeout, maxLines, maxBytes, evidence, label }) {
  const startedAt = Date.now();
  const res = spawnSync(binaryPath, args, {
    cwd,
    encoding: 'utf8',
    timeout,
    env,
    maxBuffer: 8 * 1024 * 1024,
  });
  const elapsedMs = Date.now() - startedAt;
  const combined = [res.stdout ?? '', res.stderr ?? ''].filter((part) => part.trim()).join('\n');
  evidence.output = normalizeBuildText(combined, {
    roots: buildEvidenceRoots({ cwd, env, binaryPath }),
    maxLines,
    maxBytes,
  });
  evidence.exitCode = typeof res.status === 'number' ? res.status : null;
  if (res.error?.code === 'ETIMEDOUT' || (evidence.exitCode === null && res.signal && elapsedMs >= timeout)) {
    evidence.status = 'timeout';
    evidence.timedOut = true;
  } else if (res.error?.code === 'ENOENT') {
    evidence.status = 'blocked';
    evidence.blockedReason = `${label} not found`;
  } else if (res.error) {
    evidence.status = 'failed';
    evidence.blockedReason = `${label} could not start (${res.error.code ?? 'spawn error'})`;
  } else {
    evidence.status = res.status === 0 ? 'passed' : 'failed';
  }
}

export function runHorizonModCommand(options = {}) {
  const action = options.action ?? 'build';
  if (!BUILD_ACTIONS.includes(action)) {
    throw new Error(`unsupported build action: ${action} (expected ${BUILD_ACTIONS.join(', ')})`);
  }
  const env = options.env ?? process.env;
  const cwd = options.cwd ? path.resolve(String(options.cwd)) : process.cwd();
  const timeout = options.timeout ?? 120000;
  const probeTimeout = options.probeTimeout ?? Math.min(timeout, BUILD_OUTPUT_LIMITS.probeTimeout);
  const cargoPath = options.cargoPath ? path.resolve(String(options.cargoPath)) : executableOnPath('cargo', env);
  const subcommandBin = options.cargoPath ? null : resolveToolExecutable('cargo-horizon-mod', env);
  const spawnEnv = subcommandBin
    ? { ...env, PATH: `${path.dirname(subcommandBin)}${path.delimiter}${env.PATH ?? env.Path ?? ''}` }
    : env;
  const modPath = options.modPath ? path.resolve(cwd, String(options.modPath)) : null;
  const jarPath = options.jarPath ? path.resolve(cwd, String(options.jarPath)) : null;
  const builds = normalizeStringList(options.builds);
  const take = normalizeStringList(options.take);

  let query = null;
  let fromBuild = null;
  let toBuild = null;
  if (action === 'check' && !modPath) throw new Error('check requires a .hmod path');
  if (action === 'hooks') query = requireNonEmptyString(options.query, 'hooks requires a query');
  if (action === 'sdk-diff') {
    fromBuild = requireNonEmptyString(options.fromBuild, 'sdk-diff requires fromBuild and toBuild');
    toBuild = requireNonEmptyString(options.toBuild, 'sdk-diff requires fromBuild and toBuild');
  }
  if (action === 'use-jar' && !jarPath) throw new Error('use-jar requires a jar path');

  const subArgs = action === 'sdk-diff' ? ['sdk', 'diff'] : [action];
  const command = ['cargo', 'horizon-mod', ...subArgs];
  const execArgs = ['horizon-mod', ...subArgs];

  if (action === 'build' && options.wasm) {
    command.push('--wasm');
    execArgs.push('--wasm');
  } else if (action === 'check') {
    command.push(buildDisplayPath(modPath, cwd));
    execArgs.push(modPath);
    if (options.kind) {
      command.push('--kind', String(options.kind));
      execArgs.push('--kind', String(options.kind));
    }
    if (options.json !== false) {
      command.push('--json');
      execArgs.push('--json');
    }
  } else if (action === 'hooks') {
    command.push(query);
    execArgs.push(query);
    if (options.all) {
      command.push('--all');
      execArgs.push('--all');
    }
  } else if (action === 'fits') {
    if (modPath) {
      command.push(buildDisplayPath(modPath, cwd));
      execArgs.push(modPath);
    }
    for (const build of builds) {
      command.push('--build', build);
      execArgs.push('--build', build);
    }
  } else if (action === 'sdk-diff') {
    command.push(fromBuild, toBuild);
    execArgs.push(fromBuild, toBuild);
  } else if (action === 'use-jar') {
    command.push(buildDisplayPath(jarPath, cwd));
    execArgs.push(jarPath);
    for (const prefix of take) {
      command.push('--take', prefix);
      execArgs.push('--take', prefix);
    }
  }

  const evidence = {
    schemaVersion: BUILD_EVIDENCE_SCHEMA_VERSION,
    kind: BUILD_EVIDENCE_KIND,
    action,
    status: 'blocked',
    blockedReason: null,
    alternative: null,
    command: command.join(' '),
    exitCode: null,
    timedOut: false,
    output: { lines: 0, omitted: 0, truncated: false, text: '' },
    digest: null,
  };

  if (!cargoPath) {
    evidence.blockedReason = 'cargo not found on PATH';
  } else {
    const probe = probeVersion(cargoPath, ['horizon-mod', '--help'], spawnEnv, probeTimeout);
    const realUsageMatch = Boolean(probe.version && /unknown cargo horizon-mod command/i.test(probe.version));
    const available = probe.status === 0 || (Boolean(subcommandBin) && realUsageMatch);
    if (!available) {
      evidence.blockedReason = probe.status === null
        ? `cargo horizon-mod probe timed out or failed after ${probeTimeout} ms`
        : `cargo horizon-mod unavailable (exit status ${probe.status})`;
    } else {
      executeEvidenceCommand({
        binaryPath: cargoPath,
        args: execArgs,
        cwd,
        env: spawnEnv,
        timeout,
        maxLines: options.maxLines,
        maxBytes: options.maxBytes,
        evidence,
        label: `cargo horizon-mod ${action}`,
      });
    }
  }

  if (evidence.status === 'blocked') {
    const launcherPath = resolveHorizonLauncher(env);
    if (launcherPath) {
      evidence.alternative = 'horizon-launcher is on PATH; its native-build route is described in docs/horizon.md';
    }
  }
  evidence.digest = buildEvidenceDigest(evidence);
  return evidence;
}

export function runHorizonLauncherCommand(options = {}) {
  const action = options.action ?? 'mods-list';
  if (!LAUNCHER_ACTIONS.includes(action)) {
    throw new Error(`unsupported launcher action: ${action} (expected ${LAUNCHER_ACTIONS.join(', ')})`);
  }
  const env = options.env ?? process.env;
  const cwd = options.cwd ? path.resolve(String(options.cwd)) : process.cwd();
  const timeout = options.timeout ?? 30000;
  const launcherPath = options.launcherPath
    ? path.resolve(String(options.launcherPath))
    : resolveHorizonLauncher(env);

  const args = action === 'versions'
    ? ['versions', ...(options.installed ? ['--installed'] : [])]
    : action.split('-');
  if (options.json !== false) args.push('--json');

  const evidence = {
    schemaVersion: BUILD_EVIDENCE_SCHEMA_VERSION,
    kind: LAUNCHER_EVIDENCE_KIND,
    action,
    status: 'blocked',
    blockedReason: null,
    alternative: null,
    command: ['horizon-launcher', ...args].join(' '),
    exitCode: null,
    timedOut: false,
    output: { lines: 0, omitted: 0, truncated: false, text: '' },
    digest: null,
  };

  if (!launcherPath) {
    evidence.blockedReason = 'horizon-launcher not found on PATH';
  } else {
    executeEvidenceCommand({
      binaryPath: launcherPath,
      args,
      cwd,
      env,
      timeout,
      maxLines: options.maxLines,
      maxBytes: options.maxBytes,
      evidence,
      label: `horizon-launcher ${action}`,
    });
  }

  evidence.digest = buildEvidenceDigest(evidence);
  return evidence;
}

export function buildEvidenceToText(evidence) {
  const heading = evidence.kind === LAUNCHER_EVIDENCE_KIND
    ? `# Horizon launcher evidence: ${evidence.action}`
    : `# Horizon build evidence: ${evidence.action}`;
  const lines = [
    heading,
    `Status: ${evidence.status}`,
    `Command: ${evidence.command}`,
  ];
  if (evidence.blockedReason) lines.push(`Reason: ${evidence.blockedReason}`);
  if (evidence.alternative) lines.push(`Alternative: ${evidence.alternative}`);
  lines.push(`Exit code: ${evidence.exitCode === null ? '-' : evidence.exitCode}`);
  lines.push(`Digest: ${evidence.digest}`);
  lines.push(`Output: ${evidence.output.lines} line(s)${evidence.output.omitted ? `, ${evidence.output.omitted} omitted` : ''}${evidence.output.truncated ? ', truncated' : ''}`);
  if (evidence.output.text) lines.push('', evidence.output.text);
  return `${lines.join('\n')}\n`;
}

// `.hmod` package layout checks. A package is a zip with `/`-separated paths,
// no symlinks and no `..` segments, a root horizon-mod.toml, content under
// assets/<id>/ and data/<id>/ and either native sources or a wasm binary
// [HORIZON-MANIFEST][HORIZON-CONTENT]. Validation is read-only. Install
// locations are returned relative to the game folder so reports stay
// reproducible [HORIZON-INSTALL][HORIZON-LAUNCHER].
