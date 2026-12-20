// Horizon environment probe.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { comparePaths, discoverDecompilerJar, exists, launcherEntries, launcherList, probeVersion, resolveJdkExecutable, resolveToolExecutable, textField } from './shared.mjs';

function probeJsonCommand(binary, args, env, timeout) {
  try {
    const res = spawnSync(binary, args, {
      encoding: 'utf8',
      timeout,
      env,
      maxBuffer: 1024 * 1024,
    });
    const stdout = (res.stdout ?? '').trim();
    let json = null;
    if (stdout) {
      try {
        json = JSON.parse(stdout);
      } catch {
        json = null;
      }
    }
    const errText = (res.stderr ?? '').trim().split(/\r?\n/).find(Boolean) ?? null;
    if (res.error?.code === 'ETIMEDOUT') {
      return { status: null, json: null, error: `timed out after ${timeout} ms` };
    }
    if (res.error) {
      return { status: null, json: null, error: `failed (${res.error.code ?? 'spawn error'})` };
    }
    return {
      status: res.status,
      json,
      error: res.status !== 0
        ? (errText ?? `exit status ${res.status}`)
        : (json === null ? 'returned invalid JSON' : null),
    };
  } catch (err) {
    return { status: null, json: null, error: err.message };
  }
}

// Pick the per-user data directory for the Horizon home. Windows uses the
// local, non-roaming application data folder from the Known Folders API.
// macOS uses Application Support, the per-user location for app data files.
// Everywhere else follows the XDG base directory spec by convention, including
// the BSDs, where an empty or relative XDG_DATA_HOME is ignored.
export function resolveDataHome(env = process.env, home = env.HOME || env.USERPROFILE || os.homedir(), platform = process.platform) {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA;
    if (localAppData && path.win32.isAbsolute(localAppData)) return localAppData;
    return path.win32.join(home, 'AppData', 'Local');
  }
  if (platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support');
  }
  const xdg = env.XDG_DATA_HOME && path.posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : null;
  return xdg || path.posix.join(home, '.local', 'share');
}

function directoryState(dir, exists) {
  let entries = null;
  if (exists) {
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
        .map((e) => e.name)
        .sort();
    } catch {
      entries = null;
    }
  }
  return {
    path: dir,
    exists: Boolean(exists),
    entryCount: entries ? entries.length : 0,
  };
}

// Launcher probes are read-only and opt-in. The launcher docs do not pin the
// JSON payloads, so each parser is tolerant and reports an explicit error
// instead of guessing. Machine paths are reduced to a label relative to a known
// root or to a bare file name, never echoed as an absolute path.
function launcherProbeRoots({ home, dataHome, horizonHome, gameDir }) {
  return [
    [gameDir, '<game>'],
    [horizonHome, '<horizon>'],
    [dataHome, '<data>'],
    [home, '<home>'],
  ].filter(([root]) => typeof root === 'string' && root.length > 1);
}

function redactMachineText(value, roots) {
  if (typeof value !== 'string' || !value) return value ?? null;
  let out = value;
  const ordered = [...roots].sort((a, b) => b[0].length - a[0].length);
  for (const [root, label] of ordered) {
    out = out.split(root).join(label);
    const normalized = root.replace(/\\/g, '/');
    if (normalized !== root) out = out.split(normalized).join(label);
  }
  return out;
}

function redactedLauncherPath(value, roots) {
  const text = textField(value);
  if (!text) return null;
  const normalized = text.replace(/\\/g, '/');
  if (!path.isAbsolute(text) && !/^[A-Za-z]:\//.test(normalized)) return normalized;
  const ordered = [...roots].sort((a, b) => b[0].length - a[0].length);
  for (const [root, label] of ordered) {
    const rel = path.relative(root, text);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return `${label}/${rel.split(path.sep).join('/')}`;
    }
  }
  return path.basename(text) || null;
}

function launcherInstanceInfo(payload) {
  const list = launcherList(payload, ['instances', 'results', 'entries', 'items']);
  if (!list) return null;
  const selectedRaw = textField(payload?.selected) ?? textField(payload?.default) ?? textField(payload?.current);
  const items = [];
  for (const entry of list) {
    if (typeof entry === 'string') {
      items.push({
        label: entry,
        selected: selectedRaw !== null && (entry === selectedRaw || entry === path.basename(selectedRaw)),
      });
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rawPath = textField(entry.path) ?? textField(entry.home)
      ?? textField(entry.dir) ?? textField(entry.directory);
    const label = textField(entry.name) ?? textField(entry.id) ?? textField(entry.label)
      ?? (rawPath ? path.basename(rawPath) : null);
    if (!label) continue;
    items.push({
      label,
      selected: entry.selected === true || entry.default === true
        || (rawPath !== null && selectedRaw === rawPath)
        || (selectedRaw !== null && label === selectedRaw),
    });
  }
  items.sort((a, b) => comparePaths(a.label, b.label));
  return {
    count: items.length,
    selected: items.find((item) => item.selected)?.label
      ?? (selectedRaw ? path.basename(selectedRaw) : null),
    labels: items.map((item) => item.label),
  };
}

function launcherModsInfo(payload, roots) {
  const entries = launcherEntries(payload);
  if (!entries) return null;
  const items = [];
  for (const entry of entries) {
    const file = redactedLauncherPath(entry.path ?? entry.file ?? entry.fileName ?? entry.filename, roots);
    const id = textField(entry.id) ?? textField(entry.slug) ?? textField(entry.name)
      ?? (file ? path.posix.basename(file) : null);
    if (!id) continue;
    const enabled = typeof entry.enabled === 'boolean'
      ? entry.enabled
      : typeof entry.disabled === 'boolean' ? !entry.disabled : null;
    items.push({
      id,
      title: textField(entry.title) ?? textField(entry.name) ?? null,
      version: textField(entry.version) ?? textField(entry.versionName) ?? null,
      number: textField(entry.number) ?? null,
      enabled,
      source: textField(entry.source) ?? textField(entry.origin) ?? null,
      kind: textField(entry.kind) ?? textField(entry.type) ?? null,
      file,
    });
  }
  items.sort((a, b) => comparePaths(a.id, b.id)
    || comparePaths(a.version ?? '', b.version ?? '')
    || comparePaths(a.file ?? '', b.file ?? ''));
  const sources = [...new Set(items.map((item) => item.source).filter(Boolean))]
    .sort(comparePaths)
    .map((source) => ({ source, count: items.filter((item) => item.source === source).length }));
  return {
    count: items.length,
    enabled: items.filter((item) => item.enabled === true).length,
    disabled: items.filter((item) => item.enabled === false).length,
    unknownEnabled: items.filter((item) => item.enabled === null).length,
    sources,
    items,
  };
}

export const VINEFLOWER_MIN_JAVA_MAJOR = 17;

/**
 * Parse a `java -version` output line into `{ raw, major }`.
 * Handles OpenJDK, Oracle, Temurin, legacy `1.8.x`, and modern `17.x`/`21.x`/`25.x` formats.
 */
export function parseJavaVersion(raw) {
  const text = textField(raw);
  if (!text) return { raw: null, major: null };
  const quoted = text.match(/"(\d+(?:\.\d+)*)(?:[._+\-][^"]*)?"/);
  const candidate = quoted
    ? quoted[1]
    : (text.match(/\b(\d+(?:\.\d+)*)(?:[._+\-][^\s"]*)?/)?.[1] ?? null);
  if (!candidate) return { raw: text, major: null };
  const parts = candidate.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.some((n) => !Number.isFinite(n))) return { raw: text, major: null };
  const major = parts[0] === 1 && parts.length > 1 ? parts[1] : parts[0];
  return { raw: text, major };
}

function inferDecompilerBackend(filePath) {
  const name = path.basename(filePath).toLowerCase();
  if (name.includes('vineflower') || name.includes('fernflower')) return 'vineflower';
  if (name.includes('cfr')) return 'cfr';
  return 'decompiler';
}

function inferRemapperBackend(filePath) {
  const name = path.basename(filePath).toLowerCase();
  if (name.includes('tiny-remapper') || name.includes('tinyremapper')) return 'tiny-remapper';
  if (name.includes('specialsource') || name.includes('special-source')) return 'specialsource';
  if (name.includes('autorenaming') || name.includes('auto-renaming') || /(?:^|[^a-z])art(?:[^a-z]|$)/.test(name)) {
    return 'auto-renaming-tool';
  }
  return 'remapper';
}

function probeJarTool(rawValue, defaultBackend, roots, inferBackend) {
  const value = textField(rawValue);
  if (!value) {
    return {
      configured: false,
      exists: false,
      backend: defaultBackend,
      label: null,
    };
  }
  const backend = inferBackend ? inferBackend(value) : defaultBackend;
  const label = redactedLauncherPath(value, roots) ?? redactMachineText(value, roots);
  return {
    configured: true,
    exists: exists(value),
    backend,
    label,
  };
}

// The environment probe JSON is a stable contract documented in
// docs/env-probe.md. Additive optional fields keep version 1; renaming,
// removing, retyping or changing the meaning of a field bumps it.
export const ENV_PROBE_SCHEMA_VERSION = 1;

export function probeHorizonEnv(options = {}) {
  const env = options.env ?? process.env;
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const timeout = options.timeout ?? 2500;
  const runVersions = options.runVersions !== false;
  const toolDefs = [
    { name: 'horizon-launcher', args: ['--version'], purpose: 'launch instances and manage mods' },
    { name: 'horizon-ctl', args: ['--version'], purpose: 'optional Horizon control CLI' },
    { name: 'cargo', args: ['--version'], purpose: 'invoke cargo horizon-mod build/check/run' },
    { name: 'rustc', args: ['--version'], purpose: 'compile native Horizon mods' },
    { name: 'java', args: ['-version'], purpose: 'run an original mod Java oracle for parity checks' },
    { name: 'javap', args: ['-version'], purpose: 'disassemble class signatures when no decompiler JAR is configured' },
    { name: 'javac', args: ['-version'], purpose: 'optional syntax and signature validation for Java sources' },
    { name: 'tree-sitter', args: ['--version'], purpose: 'optional external AST parser for Java and Kotlin sources' },
    { name: 'horizon-shader', args: ['--version'], purpose: 'optional Horizon Shader API 0.2 check and pack CLI' },
    { name: 'naga', args: ['--version'], purpose: 'optional GLSL/SPIR-V to WGSL validator and translator' },
    { name: 'glslangValidator', args: ['--version'], purpose: 'optional Khronos GLSL validator and SPIR-V compiler' },
    { name: 'spirv-cross', args: ['--version'], purpose: 'optional SPIR-V cross-compiler and reflection tool' },
    { name: 'horizon-port-pack-cli', args: ['--version'], purpose: 'optional Horizon data pack 26.2 to 26.3 upgrader CLI' },
  ];
  const jdkTools = new Set(['java', 'javap', 'javac']);
  const tools = toolDefs.map((def) => {
    const foundPath = jdkTools.has(def.name)
      ? resolveJdkExecutable(def.name, env, { probeTimeoutMs: timeout, verify: runVersions })
      : resolveToolExecutable(def.name, env);
    let version = null;
    let versionStatus = null;
    if (foundPath && runVersions) {
      const probe = probeVersion(foundPath, def.args, env, timeout);
      version = probe.version;
      versionStatus = probe.status;
    }
    return {
      name: def.name,
      found: Boolean(foundPath),
      path: foundPath,
      version,
      purpose: def.purpose,
    };
  });

  const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  let cargoHorizonMod = {
    available: false,
    detail: 'cargo not found',
    firstLine: null,
  };
  if (byName.cargo?.found) {
    const subcommandBin = resolveToolExecutable('cargo-horizon-mod', env);
    const probeEnv = subcommandBin
      ? { ...env, PATH: `${path.dirname(subcommandBin)}${path.delimiter}${env.PATH ?? env.Path ?? ''}` }
      : env;
    const probe = probeVersion(byName.cargo.path, ['horizon-mod', '--help'], probeEnv, timeout);
    const realUsageMatch = Boolean(probe.version && /unknown cargo horizon-mod command/i.test(probe.version));
    const available = probe.status === 0 || (Boolean(subcommandBin) && realUsageMatch);
    let detail = probe.version
      ?? (probe.status === null ? 'probe timed out or failed' : `exit status ${probe.status}`);
    let firstLine = probe.version;
    if (realUsageMatch && subcommandBin) {
      const usageProbe = probeVersion(subcommandBin, ['horizon-mod'], probeEnv, timeout);
      if (usageProbe.version) {
        detail = usageProbe.version;
        firstLine = usageProbe.version;
      }
    }
    cargoHorizonMod = {
      available,
      detail,
      firstLine,
    };
  }

  const dataHome = resolveDataHome(env, home);
  const horizonHomePath = env.HORIZON_HOME || path.join(dataHome, 'horizon');
  const horizonHomeSource = env.HORIZON_HOME ? 'HORIZON_HOME' : 'default';
  const gameDirPath = options.gameDir || env.HORIZON_GAME_DIR || horizonHomePath;
  const gameDirSource = options.gameDir ? 'option' : env.HORIZON_GAME_DIR ? 'HORIZON_GAME_DIR' : horizonHomeSource;
  const horizonHomeExists = exists(horizonHomePath);
  const gameDirExists = exists(gameDirPath);
  const optionsTxt = exists(path.join(gameDirPath, 'options.txt'));
  const contentModsDir = path.join(gameDirPath, 'horizon-mods');
  const nativeModsDir = path.join(gameDirPath, 'horizon-native-mods');
  const enabledFile = path.join(gameDirPath, 'horizon-mods.txt');
  const launcherRoots = launcherProbeRoots({
    home,
    dataHome,
    horizonHome: horizonHomePath,
    gameDir: gameDirPath,
  });

  const horizonLauncher = {
    queried: false,
    installedVersions: null,
    selectedVersion: null,
    instances: { queried: false, count: 0, selected: null, labels: [], error: null },
    mods: { queried: false, count: 0, enabled: 0, disabled: 0, unknownEnabled: 0, sources: [], items: [], error: null },
    error: null,
  };
  const horizonRust = {
    queried: false,
    available: false,
    pinned: null,
    host: null,
    version: null,
    installPath: null,
    error: null,
  };
  if (byName['horizon-launcher']?.found && runVersions) {
    const launcherBinary = byName['horizon-launcher'].path;
    horizonLauncher.queried = true;
    const versionsProbe = probeJsonCommand(launcherBinary, ['versions', '--installed', '--json'], env, timeout);
    if (versionsProbe.status === 0 && Array.isArray(versionsProbe.json?.installed)) {
      horizonLauncher.installedVersions = [...versionsProbe.json.installed].map(String).sort();
      horizonLauncher.selectedVersion = versionsProbe.json.selected ? String(versionsProbe.json.selected) : null;
    } else {
      horizonLauncher.error = redactMachineText(versionsProbe.error ?? 'unexpected versions JSON', launcherRoots);
    }

    horizonLauncher.instances.queried = true;
    const instanceProbe = probeJsonCommand(launcherBinary, ['instance', 'list', '--json'], env, timeout);
    const instanceInfo = instanceProbe.status === 0 && instanceProbe.json !== null
      ? launcherInstanceInfo(instanceProbe.json)
      : null;
    if (instanceInfo) {
      Object.assign(horizonLauncher.instances, instanceInfo);
    } else {
      horizonLauncher.instances.error = instanceProbe.error
        ? redactMachineText(instanceProbe.error, launcherRoots)
        : 'unexpected instance list JSON';
    }

    horizonLauncher.mods.queried = true;
    const modsProbe = probeJsonCommand(launcherBinary, ['mods', 'list', '--json'], env, timeout);
    const modsInfo = modsProbe.status === 0 && modsProbe.json !== null
      ? launcherModsInfo(modsProbe.json, launcherRoots)
      : null;
    if (modsInfo) {
      Object.assign(horizonLauncher.mods, modsInfo);
    } else {
      horizonLauncher.mods.error = modsProbe.error
        ? redactMachineText(modsProbe.error, launcherRoots)
        : 'unexpected mod list JSON';
    }

    horizonRust.queried = true;
    const rustProbe = probeJsonCommand(launcherBinary, ['rust', 'status', '--json'], env, timeout);
    if (rustProbe.status === 0 && rustProbe.json && typeof rustProbe.json === 'object') {
      horizonRust.available = Boolean(rustProbe.json.installed || rustProbe.json.version);
      horizonRust.pinned = rustProbe.json.pinned ? String(rustProbe.json.pinned) : null;
      horizonRust.host = rustProbe.json.host ? String(rustProbe.json.host) : null;
      horizonRust.version = rustProbe.json.version ? String(rustProbe.json.version) : null;
      horizonRust.installPath = rustProbe.json.installed ? String(rustProbe.json.installed) : null;
    } else {
      horizonRust.error = rustProbe.error ?? 'unexpected rust status JSON';
    }
  }

  const paths = {
    horizonHome: {
      path: horizonHomePath,
      source: horizonHomeSource,
      ...directoryState(horizonHomePath, horizonHomeExists),
    },
    gameDir: {
      path: gameDirPath,
      source: gameDirSource,
      ...directoryState(gameDirPath, gameDirExists),
      hasOptionsTxt: optionsTxt,
    },
    contentModsDir: {
      path: contentModsDir,
      ...directoryState(contentModsDir, exists(contentModsDir)),
    },
    nativeModsDir: {
      path: nativeModsDir,
      ...directoryState(nativeModsDir, exists(nativeModsDir)),
    },
    enabledModsFile: {
      path: enabledFile,
      exists: exists(enabledFile),
    },
    sdkBase: {
      configured: Boolean(env.HORIZON_SDK_BASE),
      path: env.HORIZON_SDK_BASE || null,
    },
  };

  const missingBuild = [];
  if (!byName.cargo?.found) missingBuild.push('cargo');
  if (!byName.rustc?.found) missingBuild.push('rustc');
  if (!cargoHorizonMod.available) missingBuild.push('cargo-horizon-mod');
  const missingLaunch = [];
  if (!byName['horizon-launcher']?.found) missingLaunch.push('horizon-launcher');
  const hasInstalledVersion = horizonLauncher.queried
    ? (horizonLauncher.installedVersions?.length ?? 0) > 0
    : (horizonHomeExists || gameDirExists);
  if (!hasInstalledVersion) {
    missingLaunch.push(horizonLauncher.queried ? 'Horizon installed version' : 'Horizon game directory');
  }
  // Archives are read in-process with node:zlib, so inspection needs no
  // external tool and its readiness never depends on the host PATH.
  const readiness = {
    inspect: { ready: true, missing: [] },
    build: { ready: missingBuild.length === 0, missing: missingBuild },
    launch: { ready: missingLaunch.length === 0, missing: missingLaunch },
  };

  const javaVersion = parseJavaVersion(byName.java?.version);
  const vineflowerJavaOk = javaVersion.major !== null && javaVersion.major >= VINEFLOWER_MIN_JAVA_MAJOR;
  const javapAvailable = Boolean(byName.javap?.found);
  const jars = {
    decompiler: probeJarTool(options.decompilerJar ?? env.HORIZON_DECOMPILER_JAR, null, launcherRoots, inferDecompilerBackend),
    vineflower: probeJarTool(options.vineflowerJar ?? env.HORIZON_VINEFLOWER_JAR ?? discoverDecompilerJar('vineflower', env), 'vineflower', launcherRoots),
    cfr: probeJarTool(options.cfrJar ?? env.HORIZON_CFR_JAR ?? discoverDecompilerJar('cfr', env), 'cfr', launcherRoots),
    remapper: probeJarTool(options.remapperJar ?? env.HORIZON_REMAPPER_JAR, null, launcherRoots, inferRemapperBackend),
    specialSource: probeJarTool(options.specialSourceJar ?? env.HORIZON_SPECIALSOURCE_JAR, 'specialsource', launcherRoots),
  };
  const mappingsPathRaw = textField(options.mappingsPath ?? env.HORIZON_MAPPINGS_PATH);
  const mappingsPath = mappingsPathRaw
    ? { configured: true, exists: exists(mappingsPathRaw), label: redactedLauncherPath(mappingsPathRaw, launcherRoots) ?? redactMachineText(mappingsPathRaw, launcherRoots) }
    : { configured: false, exists: false, label: null };
  const availableBackends = [];
  if (vineflowerJavaOk
    && (jars.vineflower.exists || (jars.decompiler.exists && jars.decompiler.backend === 'vineflower'))) {
    availableBackends.push('vineflower');
  }
  if (byName.java?.found
    && (jars.cfr.exists || (jars.decompiler.exists && jars.decompiler.backend === 'cfr'))) {
    availableBackends.push('cfr');
  }
  if (javapAvailable) {
    availableBackends.push('javap');
  }
  const decompile = {
    javaMajor: javaVersion.major,
    javaRaw: javaVersion.raw,
    vineflowerJavaOk,
    javapAvailable,
    jars,
    mappingsPath,
    availableBackends,
    remapperReady: Boolean(byName.java?.found && (jars.remapper.exists || jars.specialSource.exists)),
  };

  const treeSitterBin = textField(options.treeSitterBin ?? env.HORIZON_TREE_SITTER_BIN);
  const treeSitterBinExists = Boolean(treeSitterBin && exists(treeSitterBin));
  const treeSitterResolved = treeSitterBinExists ? treeSitterBin : (byName['tree-sitter']?.path ?? null);
  const treeSitterGrammarDir = textField(options.treeSitterGrammarDir ?? env.HORIZON_TREE_SITTER_GRAMMAR_DIR);
  const javacVersion = parseJavaVersion(byName.javac?.version);
  const parsers = {
    treeSitter: {
      available: Boolean(treeSitterResolved),
      configured: Boolean(treeSitterBin),
      label: treeSitterResolved ? redactedLauncherPath(treeSitterResolved, launcherRoots) : null,
      version: treeSitterResolved && treeSitterResolved === byName['tree-sitter']?.path
        ? (byName['tree-sitter']?.version ?? null)
        : null,
      grammarDirConfigured: Boolean(treeSitterGrammarDir),
      grammarDirExists: Boolean(treeSitterGrammarDir && exists(treeSitterGrammarDir)),
      grammarDirLabel: treeSitterGrammarDir ? redactedLauncherPath(treeSitterGrammarDir, launcherRoots) : null,
    },
    javac: {
      available: Boolean(byName.javac?.found),
      version: byName.javac?.version ?? null,
      major: javacVersion.major,
    },
  };

  const probeOptionalBinary = (optionValue, envValue, toolEntry) => {
    const configuredPath = textField(optionValue ?? envValue);
    const configuredExists = Boolean(configuredPath && exists(configuredPath));
    const resolved = configuredExists ? configuredPath : (toolEntry?.path ?? null);
    return {
      available: Boolean(resolved),
      configured: Boolean(configuredPath),
      label: resolved ? redactedLauncherPath(resolved, launcherRoots) : null,
      version: resolved && resolved === toolEntry?.path ? (toolEntry?.version ?? null) : null,
    };
  };
  const shaderTools = {
    horizonShader: probeOptionalBinary(options.horizonShaderBin, env.HORIZON_SHADER_BIN, byName['horizon-shader']),
    naga: probeOptionalBinary(options.nagaBin, env.HORIZON_NAGA_BIN, byName.naga),
    glslangValidator: probeOptionalBinary(options.glslangValidatorBin, env.HORIZON_GLSLANG_BIN, byName.glslangValidator),
    spirvCross: probeOptionalBinary(options.spirvCrossBin, env.HORIZON_SPIRV_CROSS_BIN, byName['spirv-cross']),
  };
  const datapackTools = {
    horizonPortPackCli: probeOptionalBinary(
      options.horizonPortPackCliBin,
      env.HORIZON_PORT_PACK_CLI_BIN,
      byName['horizon-port-pack-cli'],
    ),
  };

  const decompileBackend = decompile.availableBackends[0] ?? null;
  const remapReady = Boolean(decompile.remapperReady && decompile.mappingsPath.exists);
  const shaderBackend = shaderTools.horizonShader.available
    ? 'horizon-shader'
    : shaderTools.naga.available
      ? 'naga'
      : shaderTools.glslangValidator.available
        ? 'glslangValidator'
        : null;
  const fallbackReadiness = {
    archive: {
      mode: 'native',
      activeBackend: 'node:zlib',
      optionalTools: ['unzip'],
    },
    ast: {
      mode: parsers.treeSitter.available ? 'external' : 'partial',
      activeBackend: parsers.treeSitter.available ? 'tree-sitter' : 'java-ast',
      optionalTools: ['tree-sitter', 'javac'],
    },
    build: {
      mode: readiness.build.ready ? 'external' : 'blocked',
      activeBackend: readiness.build.ready ? 'cargo-horizon-mod' : null,
      optionalTools: ['cargo', 'rustc', 'cargo-horizon-mod'],
    },
    datapack: {
      mode: datapackTools.horizonPortPackCli.available ? 'external' : 'partial',
      activeBackend: datapackTools.horizonPortPackCli.available ? 'horizon-port-pack-cli' : 'builtin-upgrader',
      optionalTools: ['horizon-port-pack-cli'],
    },
    decompile: {
      mode: decompileBackend ? 'external' : 'partial',
      activeBackend: decompileBackend ?? 'classfile-metadata',
      optionalTools: ['java', 'javap', 'vineflower', 'cfr'],
    },
    inspect: {
      mode: 'native',
      activeBackend: 'pure-js',
      optionalTools: [],
    },
    launch: {
      mode: readiness.launch.ready ? 'external' : 'blocked',
      activeBackend: readiness.launch.ready ? 'horizon-launcher' : null,
      optionalTools: ['horizon-launcher'],
    },
    remap: {
      mode: remapReady ? 'external' : 'partial',
      activeBackend: remapReady ? 'external-remapper' : 'unremapped-passthrough',
      optionalTools: ['java', 'tiny-remapper', 'specialsource', 'mappings'],
    },
    resourcepack: {
      mode: 'partial',
      activeBackend: 'pure-js-media',
      optionalTools: ['ffprobe'],
    },
    search: {
      mode: 'native',
      activeBackend: 'offline-local',
      optionalTools: ['horizon-launcher', 'modrinth-api', 'curseforge-api'],
    },
    shader: {
      mode: shaderBackend ? 'external' : 'partial',
      activeBackend: shaderBackend ?? 'pure-js-static',
      optionalTools: ['horizon-shader', 'naga', 'glslangValidator', 'spirv-cross'],
    },
  };

  return {
    schemaVersion: ENV_PROBE_SCHEMA_VERSION,
    kind: 'horizon-port-env-probe',
    platform: {
      os: process.platform,
      arch: process.arch,
      node: process.version,
    },
    tools,
    cargoHorizonMod,
    horizon: {
      launcher: horizonLauncher,
      rust: horizonRust,
    },
    decompile,
    parsers,
    shaderTools,
    datapackTools,
    paths,
    readiness,
    fallbackReadiness,
    summary: {
      inspectReady: readiness.inspect.ready,
      buildReady: readiness.build.ready,
      launchReady: readiness.launch.ready,
      installedContentMods: paths.contentModsDir.entryCount,
      installedNativeMods: paths.nativeModsDir.entryCount,
    },
  };
}

export function probeHorizonEnvToText(probe) {
  const lines = [
    'Horizon environment probe',
    `Platform: ${probe.platform.os} ${probe.platform.arch}, Node ${probe.platform.node}`,
    '',
    'Tools:',
  ];
  for (const tool of probe.tools) {
    const location = tool.found ? tool.path : 'not found';
    const version = tool.version ? `; version=${tool.version}` : '';
    lines.push(`- ${tool.name}: ${tool.found ? 'found' : 'missing'} (${location}${version})`);
  }
  lines.push(
    `- cargo horizon-mod: ${probe.cargoHorizonMod.available ? 'available' : 'unavailable'} (${probe.cargoHorizonMod.detail ?? 'unknown'})`,
    '',
    'Horizon launcher:',
  );
  if (probe.horizon?.launcher?.queried) {
    if (probe.horizon.launcher.installedVersions) {
      lines.push(`- installed versions: ${probe.horizon.launcher.installedVersions.join(', ') || '(none)'}`);
      lines.push(`- selected version: ${probe.horizon.launcher.selectedVersion ?? 'none'}`);
    } else {
      lines.push(`- installed versions: unavailable (${probe.horizon.launcher.error ?? 'query failed'})`);
    }
    const instances = probe.horizon.launcher.instances;
    if (instances?.queried) {
      if (instances.error) {
        lines.push(`- instances: unavailable (${instances.error})`);
      } else {
        const selected = instances.selected ? `; selected=${instances.selected}` : '';
        const labels = instances.labels.length ? ` [${instances.labels.join(', ')}]` : '';
        lines.push(`- instances: ${instances.count}${selected}${labels}`);
      }
    }
    const mods = probe.horizon.launcher.mods;
    if (mods?.queried) {
      if (mods.error) {
        lines.push(`- mods: unavailable (${mods.error})`);
      } else {
        const sources = mods.sources.map((entry) => `${entry.source}:${entry.count}`).join(', ');
        lines.push(`- mods: total=${mods.count} enabled=${mods.enabled} disabled=${mods.disabled} unknown=${mods.unknownEnabled}${sources ? ` sources=${sources}` : ''}`);
      }
    }
  } else {
    lines.push('- installed versions: not queried (use without --no-versions when horizon-launcher is present)');
  }
  if (probe.horizon?.rust?.queried) {
    if (probe.horizon.rust.available) {
      lines.push(`- portable Rust: pinned=${probe.horizon.rust.pinned ?? 'unknown'}; version=${probe.horizon.rust.version ?? 'unknown'}; host=${probe.horizon.rust.host ?? 'unknown'}`);
    } else {
      lines.push(`- portable Rust: unavailable (${probe.horizon.rust.error ?? 'not installed'})`);
    }
  } else {
    lines.push('- portable Rust: not queried');
  }
  if (probe.decompile) {
    const dc = probe.decompile;
    const javaNote = dc.javaMajor !== null
      ? `${dc.javaMajor} (Vineflower 17+: ${dc.vineflowerJavaOk ? 'ok' : 'too old'})`
      : 'unknown';
    lines.push(
      '',
      'Decompilation:',
      `- java major: ${javaNote}`,
      `- javap fallback: ${dc.javapAvailable ? 'available' : 'unavailable'}`,
    );
    for (const [key, entry] of Object.entries(dc.jars ?? {})) {
      if (!entry.configured) {
        lines.push(`- ${key} JAR: not configured`);
      } else {
        const backendNote = entry.backend ? `; backend=${entry.backend}` : '';
        lines.push(`- ${key} JAR: ${entry.exists ? 'found' : 'missing'} (${entry.label ?? 'redacted'}${backendNote})`);
      }
    }
    lines.push(`- remapper: ${dc.remapperReady ? 'ready' : 'unavailable'}`);
    lines.push(`- available backends: ${dc.availableBackends?.length ? dc.availableBackends.join(', ') : '(none)'}`);
  }
  if (probe.parsers) {
    const ts = probe.parsers.treeSitter;
    const jc = probe.parsers.javac;
    const tsLabel = ts?.label ? ` (${ts.label}${ts.version ? `; version=${ts.version}` : ''})` : '';
    const grammarNote = ts?.grammarDirConfigured
      ? `; grammarDir=${ts.grammarDirExists ? 'found' : 'missing'} (${ts.grammarDirLabel ?? 'redacted'})`
      : '';
    lines.push(
      '',
      'Parsers:',
      `- tree-sitter: ${ts?.available ? 'available' : 'unavailable'}${tsLabel}${grammarNote}`,
      `- javac: ${jc?.available ? 'available' : 'unavailable'}${jc?.major !== null && jc?.major !== undefined ? ` (major=${jc.major})` : ''}`,
    );
  }
  if (probe.shaderTools) {
    lines.push('', 'Shader tools:');
    for (const [key, entry] of Object.entries(probe.shaderTools)) {
      const label = entry?.label ? ` (${entry.label}${entry.version ? `; version=${entry.version}` : ''})` : '';
      lines.push(`- ${key}: ${entry?.available ? 'available' : 'unavailable'}${label}`);
    }
  }
  if (probe.datapackTools) {
    lines.push('', 'Data pack tools:');
    for (const [key, entry] of Object.entries(probe.datapackTools)) {
      const label = entry?.label ? ` (${entry.label}${entry.version ? `; version=${entry.version}` : ''})` : '';
      lines.push(`- ${key}: ${entry?.available ? 'available' : 'unavailable'}${label}`);
    }
  }
  lines.push(
    '',
    'Paths:',
    `- horizonHome [${probe.paths.horizonHome.source}]: ${probe.paths.horizonHome.path} (${probe.paths.horizonHome.exists ? 'exists' : 'missing'}, entries=${probe.paths.horizonHome.entryCount})`,
    `- gameDir [${probe.paths.gameDir.source}]: ${probe.paths.gameDir.path} (${probe.paths.gameDir.exists ? 'exists' : 'missing'}, options.txt=${probe.paths.gameDir.hasOptionsTxt ? 'yes' : 'no'})`,
    `- contentModsDir: ${probe.paths.contentModsDir.path} (${probe.paths.contentModsDir.exists ? 'exists' : 'missing'}, entries=${probe.paths.contentModsDir.entryCount})`,
    `- nativeModsDir: ${probe.paths.nativeModsDir.path} (${probe.paths.nativeModsDir.exists ? 'exists' : 'missing'}, entries=${probe.paths.nativeModsDir.entryCount})`,
    `- enabledModsFile: ${probe.paths.enabledModsFile.path} (${probe.paths.enabledModsFile.exists ? 'exists' : 'missing'})`,
    `- sdkBase: ${probe.paths.sdkBase.configured ? probe.paths.sdkBase.path : 'not configured'}`,
    '',
    'Readiness:',
    `- inspect: ${probe.readiness.inspect.ready ? 'ready' : `missing ${probe.readiness.inspect.missing.join(', ')}`}`,
    `- build: ${probe.readiness.build.ready ? 'ready' : `missing ${probe.readiness.build.missing.join(', ')}`}`,
    `- launch: ${probe.readiness.launch.ready ? 'ready' : `missing ${probe.readiness.launch.missing.join(', ')}`}`,
    '',
  );
  if (probe.fallbackReadiness) {
    lines.push('Fallback readiness:');
    for (const [key, entry] of Object.entries(probe.fallbackReadiness)) {
      const backend = entry.activeBackend ? `; backend=${entry.activeBackend}` : '';
      const optional = entry.optionalTools?.length ? `; optional=${entry.optionalTools.join(', ')}` : '';
      lines.push(`- ${key}: ${entry.mode}${backend}${optional}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// Build verification wraps `cargo horizon-mod build` and `check`. A missing
// subcommand is a blocked result, never a pass. Captured output is normalized
// (machine roots become labels, timestamps and durations are masked) and
// bounded so the same command on the same input produces the same evidence.
