// Shared schema constants and small filesystem helpers used across core modules.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const RESULT_SCHEMA_VERSION = 1;
export const INSPECTION_KIND = 'horizon-port-inspection';
export const CLASSIFICATION_KIND = 'horizon-port-classification';
export const EXTRACTION_KIND = 'horizon-port-extraction';
export const PARITY_COMPARISON_KIND = 'horizon-port-parity-comparison';
export const SEARCH_KIND = 'horizon-port-search';

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

// Reads the zip central directory without extracting anything, so entry names,
// declared sizes and Unix modes can be checked first.
export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

// Locale-independent ordering, so reports are identical on every host.
export function comparePaths(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function textField(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function walkFiles(root, visit, { skipDirs = ['.git', 'build', 'target', '.gradle', 'node_modules'] } = {}) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => comparePaths(a.name, b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skipDirs.includes(entry.name)) stack.push(full);
      } else if (entry.isFile()) {
        count += 1;
        if (visit(full) === false) return count;
      }
    }
  }
  return count;
}

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function relative(root, p) {
  return toPosix(path.relative(root, p)) || '.';
}

export function copyTree(from, to, onFile) {
  const copied = [];
  walkFiles(from, (file) => {
    const rel = relative(from, file);
    const dest = path.join(to, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file, dest);
    copied.push(rel);
    if (onFile) onFile(rel, dest);
  });
  return copied;
}

// ---------------------------------------------------------------------------
// Horizon API mapping, classification, parity plans, extraction and reports
// ---------------------------------------------------------------------------

export function sortedObjectEntries(obj) {
  return Object.entries(obj ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

export function categorySummary(byCategory) {
  return sortedObjectEntries(byCategory).map(([cat, count]) => `${cat}=${count}`).join(', ');
}

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function launcherList(payload, wrapperKeys = ['mods', 'results', 'entries', 'items']) {
  const lists = [];
  const collect = (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const key of wrapperKeys) {
      if (Array.isArray(value[key])) {
        lists.push(value[key]);
        return;
      }
    }
  };
  if (Array.isArray(payload)) lists.push(payload);
  else if (payload && typeof payload === 'object') {
    collect(payload);
    collect(payload.data);
    collect(payload.payload);
  }
  if (!lists.length) return null;
  return lists[0];
}

export function launcherEntries(payload) {
  const list = launcherList(payload);
  if (!list) return null;
  return list.filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry));
}

export function executableOnPath(name, env) {
  const pathValue = env.PATH ?? env.Path ?? '';
  const dirs = String(pathValue).split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32'
    ? String(env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, process.platform === 'win32' ? `${name}${ext}` : name);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Keep looking.
      }
    }
  }
  return null;
}

export function probeVersion(binary, args, env, timeout) {
  try {
    const res = spawnSync(binary, args, {
      encoding: 'utf8',
      timeout,
      env,
      maxBuffer: 256 * 1024,
    });
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
    const firstLine = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? null;
    return {
      status: res.status,
      version: firstLine ? firstLine.slice(0, 160) : null,
    };
  } catch {
    return { status: null, version: null };
  }
}

function isExecutableFile(candidate) {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function listSubdirBinaries(parentDir, suffixParts, binaryName) {
  try {
    const entries = fs.readdirSync(parentDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() || e.isSymbolicLink())
      .map((e) => e.name)
      .sort(comparePaths);
    const out = [];
    for (const entry of entries) {
      out.push(path.join(parentDir, entry, ...suffixParts, binaryName));
    }
    return out;
  } catch {
    return [];
  }
}

const SYSTEM_PATH_MARKERS = new Set(['/usr/bin', '/bin', '/usr/local/bin', '/opt/homebrew/bin']);

function pathAllowsSystemDiscovery(env) {
  const pathValue = String(env.PATH ?? env.Path ?? '');
  if (!pathValue) return false;
  const dirs = pathValue.split(path.delimiter).filter(Boolean);
  return dirs.some((dir) => {
    if (SYSTEM_PATH_MARKERS.has(dir)) return true;
    if (process.platform === 'win32') {
      const normalized = dir.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
      return normalized.endsWith('\\windows\\system32');
    }
    return false;
  });
}

// Discover working JDK executables across PATH, JAVA_HOME, Homebrew keg-only
// OpenJDK formulas, macOS JavaVirtualMachines, Linux /usr/lib/jvm, and SDKMAN.
// Respects hermetic/custom PATH values (e.g. empty PATH or mock test dirs) so
// isolated runs never leak host JDKs.
export function resolveJdkExecutable(name, env = process.env, { probeTimeoutMs = 2500, verify = true } = {}) {
  const pathValue = String(env.PATH ?? env.Path ?? '');
  if (!pathValue) return null;

  const candidates = [];
  const seen = new Set();
  const add = (p) => {
    if (!p || seen.has(p)) return;
    seen.add(p);
    candidates.push(p);
  };

  const ext = process.platform === 'win32' ? '.exe' : '';
  const binName = `${name}${ext}`;

  add(executableOnPath(name, env));

  if (pathAllowsSystemDiscovery(env)) {
    const javaHome = textField(env.JAVA_HOME);
    if (javaHome) add(path.join(javaHome, 'bin', binName));

    // Homebrew keg-only OpenJDK (Apple Silicon & Intel macOS, plus Linuxbrew).
    for (const optRoot of ['/opt/homebrew/opt', '/usr/local/opt']) {
      add(path.join(optRoot, 'openjdk', 'bin', binName));
      try {
        const jdkDirs = fs.readdirSync(optRoot)
          .filter((d) => /^openjdk@\d+$/.test(d))
          .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)));
        for (const d of jdkDirs) add(path.join(optRoot, d, 'bin', binName));
      } catch {
        // Directory absent on non-Homebrew hosts.
      }
    }

    // macOS system and user JavaVirtualMachines bundles.
    const home = env.HOME || env.USERPROFILE || '';
    for (const jvmRoot of ['/Library/Java/JavaVirtualMachines', home ? path.join(home, 'Library', 'Java', 'JavaVirtualMachines') : null].filter(Boolean)) {
      for (const c of listSubdirBinaries(jvmRoot, ['Contents', 'Home', 'bin'], binName)) add(c);
    }

    // SDKMAN current JDK.
    if (home) add(path.join(home, '.sdkman', 'candidates', 'java', 'current', 'bin', binName));

    // Common Linux JVM roots.
    for (const c of listSubdirBinaries('/usr/lib/jvm', ['bin'], binName)) add(c);
  }

  for (const candidate of candidates) {
    if (!isExecutableFile(candidate)) continue;
    if (!verify) return candidate;
    const probe = probeVersion(candidate, ['-version'], env, probeTimeoutMs);
    if (probe.status === 0) return candidate;
  }
  return null;
}

// Discover system-installed decompiler JARs (Homebrew Vineflower/CFR, /usr/share/java)
// when explicit HORIZON_*_JAR env vars are unset. Respects hermetic/custom PATH values.
export function discoverDecompilerJar(kind, env = process.env) {
  if (!pathAllowsSystemDiscovery(env)) return null;

  const jarName = kind === 'cfr' ? 'cfr.jar' : 'vineflower.jar';
  const formula = kind === 'cfr' ? 'cfr' : 'vineflower';
  const candidates = [
    path.join('/opt/homebrew/opt', formula, 'libexec', jarName),
    path.join('/usr/local/opt', formula, 'libexec', jarName),
  ];

  for (const cellarRoot of ['/opt/homebrew/Cellar', '/usr/local/Cellar']) {
    const formulaDir = path.join(cellarRoot, formula);
    try {
      const versions = fs.readdirSync(formulaDir).sort(comparePaths).reverse();
      for (const ver of versions) {
        candidates.push(path.join(formulaDir, ver, 'libexec', jarName));
      }
    } catch {
      // Formula not installed via Homebrew.
    }
  }

  candidates.push(path.join('/usr/share/java', jarName));

  for (const candidate of candidates) {
    if (exists(candidate)) {
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Keep looking.
      }
    }
  }
  return null;
}

// Discover horizon-launcher on PATH or standard macOS/Linux install locations
// (such as /Applications/Horizon.app/Contents/MacOS/horizon-launcher).
// Respects hermetic/custom PATH values so empty or mock-PATH tests stay isolated.
export function resolveHorizonLauncher(env = process.env) {
  const onPath = executableOnPath('horizon-launcher', env);
  if (onPath) return onPath;
  if (!pathAllowsSystemDiscovery(env)) return null;

  const home = env.HOME || env.USERPROFILE || '';
  const localAppData = textField(env.LOCALAPPDATA);
  const candidates = [
    '/Applications/Horizon.app/Contents/MacOS/horizon-launcher',
    home ? path.join(home, 'Applications', 'Horizon.app', 'Contents', 'MacOS', 'horizon-launcher') : null,
    '/opt/homebrew/bin/horizon-launcher',
    '/usr/local/bin/horizon-launcher',
    home ? path.join(home, '.local', 'bin', 'horizon-launcher') : null,
    localAppData ? path.join(localAppData, 'Programs', 'horizon-launcher', 'horizon-launcher.exe') : null,
    localAppData ? path.join(localAppData, 'horizon-launcher', 'horizon-launcher.exe') : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

// Discover horizon-ctl inside installed Horizon launcher version directories
// when it is not on PATH. Respects hermetic/custom PATH values.
export function resolveHorizonCtl(env = process.env) {
  const onPath = executableOnPath('horizon-ctl', env);
  if (onPath) return onPath;
  if (!pathAllowsSystemDiscovery(env)) return null;

  const home = env.HOME || env.USERPROFILE || '';
  if (!home) return null;
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binName = `horizon-ctl${ext}`;

  const launcherHomes = [
    path.join(home, 'Library', 'Application Support', 'horizon-launcher', 'versions'),
    path.join(home, '.local', 'share', 'horizon-launcher', 'versions'),
  ];
  const localAppData = textField(env.LOCALAPPDATA);
  if (localAppData) launcherHomes.unshift(path.join(localAppData, 'horizon-launcher', 'versions'));
  const xdgData = textField(env.XDG_DATA_HOME);
  if (xdgData) launcherHomes.unshift(path.join(xdgData, 'horizon-launcher', 'versions'));

  for (const versionsDir of launcherHomes) {
    try {
      const versions = fs.readdirSync(versionsDir, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort(comparePaths)
        .reverse();
      for (const ver of versions) {
        const candidate = path.join(versionsDir, ver, binName);
        if (isExecutableFile(candidate)) return candidate;
      }
    } catch {
      // Directory absent on hosts without Horizon launcher versions.
    }
  }
  return null;
}

// Discover Horizon/Rust CLI tools (horizon-launcher, horizon-ctl, cargo, rustc,
// cargo-horizon-mod, horizon-port-pack, horizon-stage) including standard user
// install dirs when PATH contains system directories.
export function resolveToolExecutable(name, env = process.env) {
  if (name === 'horizon-launcher') return resolveHorizonLauncher(env);
  if (name === 'horizon-ctl') return resolveHorizonCtl(env);

  const names = name === 'horizon-port-pack-cli'
    ? ['horizon-port-pack-cli', 'horizon-port-pack']
    : [name];

  for (const candidateName of names) {
    const onPath = executableOnPath(candidateName, env);
    if (onPath) return onPath;
  }

  if (!pathAllowsSystemDiscovery(env)) return null;

  const userToolNames = new Set([
    'cargo',
    'rustc',
    'cargo-horizon-mod',
    'horizon-port-pack-cli',
    'horizon-port-pack',
    'horizon-stage',
  ]);
  if (userToolNames.has(name)) {
    const home = env.HOME || env.USERPROFILE || '';
    const ext = process.platform === 'win32' ? '.exe' : '';
    const searchDirs = [
      home ? path.join(home, '.local', 'bin') : null,
      home ? path.join(home, '.cargo', 'bin') : null,
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ].filter(Boolean);
    for (const candidateName of names) {
      for (const dir of searchDirs) {
        const candidate = path.join(dir, `${candidateName}${ext}`);
        if (isExecutableFile(candidate)) return candidate;
      }
    }
  }
  return null;
}

