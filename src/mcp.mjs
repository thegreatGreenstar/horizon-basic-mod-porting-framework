#!/usr/bin/env node
// Dependency-free stdio MCP server for horizon-port-kit.
// Speaks JSON-RPC 2.0 on stdin/stdout using either newline-delimited JSON or
// Content-Length framing, detected per message. Diagnostics go to stderr.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inspectMod,
  classifyMod,
  buildReport,
  renderReport,
  extractMod,
  mapJavaToHorizon,
  createParityPlan,
  planToJson,
  compareParity,
  searchRegistry,
  searchRegistryOnline,
  probeHorizonEnv,
  runHorizonModCommand,
  runHorizonLauncherCommand,
  BUILD_ACTIONS,
  LAUNCHER_ACTIONS,
  validateHmodLayout,
  readWasmSections,
  triageModpack,
  scaffoldPort,
  migrateData,
  transpileMod,
  decompileMod,
  autoPortMod,
  autoPortModpack,
  inspectShaderPack,
  classifyShaderPack,
  validateHshaderLayout,
  runHorizonShaderCommand,
  convertShaderPack,
  createShaderParityPlan,
  inspectResourcePack,
  classifyResourcePack,
  validateResourcePackBudgets,
  migrateResourcePack,
  auditResourcePackShaders,
  createResourcePackParityPlan,
  inspectDataPack,
  classifyDataPack,
  runHorizonDatapackUpgrade,
  upgradeDataPack,
  packageDataPackAsHmod,
  createDataPackParityPlan,
  upgradeHistoricalMod,
  auditHmodUpgrade,
  upgradeHmodCrate,
  buildHmodModernizeHandoff,
  evaluateHmodModernizeProgress,
  evaluateLegacyLoaderHandoffProgress,
  upgradeLegacyPack,
  evaluateLegacyPackHandoffProgress,
  evaluateLegacyShaderHandoffProgress,
  compareModProfiles,
  readJson,
} from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

function packageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
    return pkg.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const SERVER_INFO = {
  name: 'horizon-port-kit',
  version: packageVersion(),
};

const TOOLS = [
  {
    name: 'inspect',
    description: 'Inspect a Minecraft Java mod directory, .jar, .zip or Horizon .hmod archive. Returns deterministic JSON inspection data.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'classify',
    description: 'Classify a mod as Works, Partly or Doesn\'t-run with reasons and mapping counts.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'report',
    description: 'Build a deterministic Markdown Horizon port report for a mod.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'extract',
    description: 'Extract assets, data and metadata from a mod into an output directory and write extraction-report.txt.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
        out: { type: 'string', description: 'Output directory for extracted content.' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
        inventory: { type: 'boolean', description: 'Also write inventory-report.txt listing source and class paths, sizes and SHA-256 digests without copying file bodies.', default: false },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'parity',
    description: 'Create a parity plan or compare a parity plan with evidence. Action "plan" returns plan JSON with a deterministic planDigest. Action "compare" returns a comparison result object with planDigest and planErrors; a stale or malformed plan can never achieve parity.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['plan', 'compare'], description: 'Operation to perform.' },
        input: { type: 'string', description: 'Mod path for action "plan".' },
        mechanics: { type: 'array', items: { type: 'object' }, description: 'Mechanics values { name, group, value, unit, source } to record as plan rows for action "plan".' },
        plan: { type: 'object', description: 'Parity plan object for action "compare".' },
        planPath: { type: 'string', description: 'Path to a parity plan JSON file for action "compare".' },
        evidence: { type: 'string', description: 'Evidence text (PASS/FAIL/BLOCKED/PENDING lines or JSON) for action "compare".' },
        evidencePath: { type: 'string', description: 'Path to an evidence file for action "compare".' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'search',
    description: 'Search the built-in Java-to-Horizon API map, local mod roots and an optional Horizon registry index file. Launcher search is opt-in because it may use the network.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text. Empty matches all entries.' },
        roots: { type: 'array', items: { type: 'string' }, description: 'Local mod roots to scan.' },
        index: { type: 'string', description: 'Optional registry index JSON path (Horizon index schema 1).' },
        limit: { type: 'integer', minimum: 1, description: 'Maximum local mods to return. Defaults to 500.' },
        launcher: { type: 'boolean', description: 'Opt in to horizon-launcher mods search. Off by default because it may use the network.', default: false },
        launcherTimeout: { type: 'integer', minimum: 1, description: 'Launcher search timeout in milliseconds.' },
        sources: {
          type: 'array',
          items: { enum: ['modrinth', 'curseforge'] },
          description: 'Opt in to online project search. One request per source over TLS 1.3 or later.',
        },
        onlineLimit: { type: 'integer', minimum: 1, maximum: 25, description: 'Results requested per online source. Defaults to 10.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'env',
    description: 'Probe the local Horizon environment: launcher, cargo horizon-mod, rust, java and game directories.',
    inputSchema: {
      type: 'object',
      properties: {
        gameDir: { type: 'string', description: 'Optional Horizon game directory override.' },
        runVersions: { type: 'boolean', description: 'Run version probes on found tools.', default: true },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'build',
    description: 'Run cargo horizon-mod build, check, hooks, fits, sdk-diff or use-jar with a timeout and return deterministic evidence. A missing subcommand is reported as blocked.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['build', 'check', 'hooks', 'fits', 'sdk-diff', 'use-jar'], default: 'build' },
        modPath: { type: 'string', description: 'The .hmod file to check or inspect with fits. Required for check.' },
        wasm: { type: 'boolean', description: 'Build wasm output for a wasm mod.' },
        kind: { type: 'string', description: 'Optional check --kind value.' },
        query: { type: 'string', description: 'Search text for action "hooks".' },
        all: { type: 'boolean', description: 'Pass --all to action "hooks".' },
        builds: { type: 'array', items: { type: 'string' }, description: 'Build names for action "fits" (--build).' },
        fromBuild: { type: 'string', description: 'Base build name for action "sdk-diff".' },
        toBuild: { type: 'string', description: 'Target build name for action "sdk-diff".' },
        jarPath: { type: 'string', description: 'Input JAR path for action "use-jar".' },
        take: { type: 'array', items: { type: 'string' }, description: 'Resource prefixes for action "use-jar" (--take).' },
        cargoPath: { type: 'string', description: 'Optional cargo executable path.' },
        timeout: { type: 'integer', minimum: 1, description: 'Timeout in milliseconds.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'launcher',
    description: 'Run a read-only horizon-launcher inspection command (versions, instance-list, mods-list, mods-check) with a timeout and return deterministic evidence. Never passes --trust-native-code.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['versions', 'instance-list', 'mods-list', 'mods-check'], default: 'mods-list' },
        installed: { type: 'boolean', description: 'Pass --installed to action "versions".' },
        launcherPath: { type: 'string', description: 'Optional horizon-launcher executable path.' },
        timeout: { type: 'integer', minimum: 1, description: 'Timeout in milliseconds.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'validate-layout',
    description: 'Validate a Horizon .hmod package layout: manifest, paths, native/wasm markers, icon limits and install target. It does not read mod.wasm or run the mod. Returns deterministic JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a .hmod package directory or archive.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'inspect-wasm',
    description: 'Inventory a wasm module: header version, sections, imports, exports and memory limits. The module is never instantiated or run. Returns deterministic JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a wasm module file.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'triage-modpack',
    description: 'Triage a mod directory, Modrinth .mrpack archive or CurseForge manifest offline. Deduplicates shared library IDs, marks remote-only entries as uninspected and returns deterministic JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to a mod directory, .mrpack archive or modpack manifest JSON.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'scaffold',
    description: 'Generate a deterministic, validated Horizon .hmod skeleton (horizon-mod.toml, carried assets/data, and Cargo.toml/src/lib.rs with PAR-xxx anchors for code mods). Refuses to overwrite without force and fails closed on invalid layouts.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
        out: { type: 'string', description: 'Output directory for the generated .hmod scaffold.' },
        kind: { type: 'string', enum: ['content', 'native', 'wasm'], description: 'Scaffold target kind. Defaults to native when code signals are detected, otherwise content.' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
        horizonCommit: { type: 'string', description: 'Exact 40-hex Horizon commit pin for a native [native] table. Must be paired with mixinsCommit.' },
        mixinsCommit: { type: 'string', description: 'Exact 40-hex mixins commit pin for a native [native] table. Must be paired with horizonCommit.' },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'migrate-data',
    description: 'Migrate documented Minecraft 1.21 data-pack layouts and NeoForge data files into Horizon 26.3 paths with SHA-256 digests and explicit unmapped schema reporting. Leaves the source untouched and fails closed on malformed JSON or path collisions.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
        out: { type: 'string', description: 'Output directory for migrated data files and migration reports.' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'decompile',
    description: 'Decompile a compiled mod JAR with an optional external JVM decompiler (Vineflower, CFR) or JDK javap fallback, with optional pre-decompile bytecode remapping for 1.21.x obfuscated JARs. Enforces the fail-closed personal-vs-public licence gate for restrictive or unknown licences.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a compiled mod .jar or directory.' },
        out: { type: 'string', description: 'Output directory for decompiled source and decompile-report.json.' },
        backend: { type: 'string', enum: ['auto', 'vineflower', 'cfr', 'javap'], description: 'Decompiler backend. Defaults to auto (vineflower, then cfr, then javap).' },
        decompilerJar: { type: 'string', description: 'Optional path to a Vineflower or CFR JAR.' },
        remapperJar: { type: 'string', description: 'Optional path to tiny-remapper or AutoRenamingTool JAR.' },
        mappings: { type: 'string', description: 'Optional path to Tiny/SRG/TSRG/ProGuard mappings file.' },
        includeLibraries: { type: 'boolean', description: 'Include shaded third-party library packages when decompiling.', default: false },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences (personal or public).' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit operator acknowledgement of licence and redistribution responsibility.', default: false },
        writtenPermission: { type: 'string', description: 'Recorded written permission note from the rightsholder when requesting public use of a restrictive licence.' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'transpile',
    description: 'Run mechanical transpilation and AST-assisted conversion into a validated Horizon .hmod package (content, wasm or native) with data migration, generated Rust modules and token-savings metrics. Enabled by default for permissive/copyleft licences (pass optOut to disable); opt-in with personal-vs-public usage prompt and responsibility disclaimer for restrictive or unknown licences.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
        out: { type: 'string', description: 'Output directory for the generated .hmod package (required unless gateOnly or optOut is true).' },
        target: { type: 'string', enum: ['auto', 'content', 'native', 'wasm'], description: 'Conversion target. Defaults to auto (content for data/asset mods, wasm when no native-only features exist, native otherwise).' },
        decompile: { type: 'boolean', description: 'Decompile bytecode-only JARs before AST extraction and Rust generation.', default: false },
        backend: { type: 'string', enum: ['auto', 'vineflower', 'cfr', 'javap'], description: 'Decompiler backend when decompile is true.' },
        decompilerJar: { type: 'string', description: 'Optional path to a Vineflower or CFR JAR when decompile is true.' },
        remapperJar: { type: 'string', description: 'Optional path to tiny-remapper or AutoRenamingTool JAR when decompile is true.' },
        mappings: { type: 'string', description: 'Optional path to Tiny/SRG/TSRG/ProGuard mappings file when decompile is true.' },
        includeLibraries: { type: 'boolean', description: 'Include shaded third-party library packages when decompile is true.', default: false },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences (personal or public).' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit operator acknowledgement of licence and redistribution responsibility.', default: false },
        optOut: { type: 'boolean', description: 'Disable mechanical transpilation and fall back to clean-room scaffolding only.', default: false },
        writtenPermission: { type: 'string', description: 'Recorded written permission note from the rightsholder when requesting public use of a restrictive licence.' },
        gateOnly: { type: 'boolean', description: 'Evaluate the licence and redistribution gate without writing output files.', default: false },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
        horizonCommit: { type: 'string', description: 'Exact 40-hex Horizon commit pin for a native [native] table. Must be paired with mixinsCommit.' },
        mixinsCommit: { type: 'string', description: 'Exact 40-hex mixins commit pin for a native [native] table. Must be paired with horizonCommit.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'auto_port',
    description: 'Run the end-to-end deterministic auto-port pipeline (inspect, licence gate, optional decompile, data migration, deep transpile, layout validation, compile-fix, HANDOFF.json, parity plan and initial mechanical evidence) for a single mod or a modpack.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip, .hmod or modpack input.' },
        out: { type: 'string', description: 'Output directory outside this repository.' },
        modpack: { type: 'boolean', description: 'Treat input as a modpack directory, .mrpack or CurseForge pack.', default: false },
        target: { type: 'string', enum: ['auto', 'content', 'native', 'wasm'], description: 'Conversion target.' },
        decompile: { type: 'boolean', description: 'Decompile bytecode-only JARs before AST extraction.', default: false },
        backend: { type: 'string', enum: ['auto', 'vineflower', 'cfr', 'javap'], description: 'Decompiler backend when decompile is true.' },
        decompilerJar: { type: 'string', description: 'Optional path to a Vineflower or CFR JAR.' },
        remapperJar: { type: 'string', description: 'Optional path to tiny-remapper or AutoRenamingTool JAR.' },
        mappings: { type: 'string', description: 'Optional path to mappings file.' },
        includeLibraries: { type: 'boolean', description: 'Include shaded third-party libraries.', default: false },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit operator responsibility acknowledgement.', default: false },
        writtenPermission: { type: 'string', description: 'Recorded written permission note for public use of restrictive licences.' },
        skipCompileFix: { type: 'boolean', description: 'Skip cargo check auto-fix pass.', default: false },
        checkSdk: { type: 'boolean', description: 'Return blocked if local Horizon SDK path is absent.', default: false },
        cargoPath: { type: 'string', description: 'Optional explicit path to cargo binary.' },
        maxIterations: { type: 'integer', description: 'Maximum compile-fix iterations (default 3).' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
        horizonCommit: { type: 'string', description: 'Exact 40-hex Horizon commit pin for native mods.' },
        mixinsCommit: { type: 'string', description: 'Exact 40-hex mixins commit pin for native mods.' },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'shader',
    description: 'Inspect, validate, convert, compile-check, or build a fail-closed parity plan for an Iris/OptiFine shader pack or Horizon .hshader package.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['inspect', 'validate', 'convert', 'check', 'parity'], description: 'Shader pack action to execute.' },
        input: { type: 'string', description: 'Path to a shader pack directory, .zip or .hshader archive.' },
        out: { type: 'string', description: 'Output directory (required for convert).' },
        id: { type: 'string', description: 'Optional Horizon shader pack id override for convert.' },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit acknowledgement for personal use of restrictive packs.' },
        nagaBin: { type: 'string', description: 'Optional naga binary path for convert.' },
        horizonShaderBin: { type: 'string', description: 'Optional horizon-shader binary path for check.' },
      },
      required: ['action', 'input'],
      additionalProperties: false,
    },
  },
  {
    name: 'resourcepack',
    description: 'Inspect, validate budgets/shaders, deterministically migrate, or build a fail-closed parity plan for a standalone Minecraft resource pack.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['inspect', 'validate', 'migrate', 'parity'], description: 'Resource pack action to execute.' },
        input: { type: 'string', description: 'Path to a resource pack directory or .zip archive.' },
        out: { type: 'string', description: 'Output directory (required for migrate).' },
        targetFormat: { type: 'integer', description: 'Optional target pack.mcmeta format integer for migrate.' },
        autoStreamSounds: { type: 'boolean', description: 'Rewrite sounds.json stream=true for oversized Ogg files during migrate.' },
        force: { type: 'boolean', description: 'Replace existing output directory during migrate.' },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit acknowledgement for personal use of restrictive packs.' },
        writtenPermission: { type: 'string', description: 'Reference to written permission for public use of restrictive packs.' },
        useFfprobe: { type: 'boolean', description: 'Confirm Ogg durations with ffprobe when installed during validate.' },
        validateWith: { type: 'string', enum: ['naga', 'glslang'], description: 'Optional external shader validator during validate.' },
      },
      required: ['action', 'input'],
      additionalProperties: false,
    },
  },
  {
    name: 'datapack',
    description: 'Inspect, deterministically upgrade (26.2 to 26.3), package as a Horizon content .hmod, or build a fail-closed parity plan for a standalone Minecraft data pack.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['inspect', 'upgrade', 'package', 'parity'], description: 'Data pack action to execute.' },
        input: { type: 'string', description: 'Path to a data pack directory or .zip archive.' },
        out: { type: 'string', description: 'Output directory (required for upgrade and package).' },
        backend: { type: 'string', enum: ['builtin', 'horizon-cli', 'auto'], description: 'Upgrade backend (default builtin).' },
        id: { type: 'string', description: 'Optional mod id override for package.' },
        name: { type: 'string', description: 'Optional display name override for package.' },
        version: { type: 'string', description: 'Optional version override for package.' },
        force: { type: 'boolean', description: 'Replace existing output directory.' },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit acknowledgement for personal use of restrictive packs.' },
        writtenPermission: { type: 'string', description: 'Reference to written permission for public use of restrictive packs.' },
      },
      required: ['action', 'input'],
      additionalProperties: false,
    },
  },
  {
    name: 'upgrade_mc',
    description: 'Run the deterministic multi-version historical Minecraft upgrade pipeline (era detection, target resolution, Flattening IDs, NBT-to-Components, legacy API rewrites, and era-delta parity plan).',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory or .jar archive.' },
        out: { type: 'string', description: 'Optional external output directory.' },
        fromMc: { type: 'string', description: 'Optional explicit source Minecraft version override.' },
        targetHorizon: { type: 'string', description: 'Optional explicit target Horizon/Minecraft version.' },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit acknowledgement for personal use of restrictive mods.' },
        writtenPermission: { type: 'string', description: 'Reference to written permission for public use of restrictive mods.' },
        force: { type: 'boolean', description: 'Replace existing output directory.' },
        allowUnstable: { type: 'boolean', description: 'Allow unstable/nightly target versions.' },
        emitHandoff: { type: 'boolean', description: 'Emit token-budgeted UPGRADE_HANDOFF.json containing only unresolved gaps.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'audit_hmod_upgrade',
    description: 'Audit a native or Wasm Horizon .hmod package/crate for target-version resolution, retired layouts, and SDK surface compatibility.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a Horizon .hmod crate directory or archive.' },
        targetHorizon: { type: 'string', description: 'Optional explicit target Horizon version.' },
        oldSurfacePath: { type: 'string', description: 'Optional path to old surface.json.' },
        newSurfacePath: { type: 'string', description: 'Optional path to new surface.json.' },
        usesPath: { type: 'string', description: 'Optional path to uses.json.' },
        targetToolchain: { type: 'string', description: 'Optional target Wasm toolchain stamp.' },
        allowUnstable: { type: 'boolean', description: 'Allow unstable/nightly target versions.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'upgrade_hmod',
    description: 'Upgrade a Horizon .hmod crate in replace-eol mode (default) or keep-deprecated mode.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to input Horizon crate directory.' },
        out: { type: 'string', description: 'Output directory outside the input directory.' },
        targetHorizon: { type: 'string', description: 'Optional explicit target Horizon version.' },
        targetApi: { type: 'string', description: 'Target Horizon API version (default 0.2).' },
        targetHorizonCommit: { type: 'string', description: 'Optional 40-hex target Horizon commit pin.' },
        targetMixinsCommit: { type: 'string', description: 'Optional 40-hex target mixins commit pin.' },
        targetSdkPin: { type: 'string', description: 'Optional [package.metadata.horizon].sdk pin.' },
        keepDeprecated: { type: 'boolean', description: 'Keep deprecated APIs instead of scrapping and replacing them.' },
        usage: { type: 'string', enum: ['personal', 'public'], description: 'Intended usage for restrictive or unknown licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Explicit acknowledgement for personal use of restrictive mods.' },
        writtenPermission: { type: 'string', description: 'Reference to written permission for public use of restrictive mods.' },
        force: { type: 'boolean', description: 'Overwrite an existing output directory.' },
        allowUnstable: { type: 'boolean', description: 'Allow unstable/nightly target versions.' },
        emitHandoff: { type: 'boolean', description: 'Include minimal MODERNIZE_HANDOFF.json bundle in result.' },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'compare_modprofile',
    description: 'Compare two Horizon /modprofile Marker Table JSON files and evaluate optional regression thresholds.',
    inputSchema: {
      type: 'object',
      properties: {
        before: { type: 'string', description: 'Path to before /modprofile JSON file.' },
        after: { type: 'string', description: 'Path to after /modprofile JSON file.' },
        threshold: { type: 'number', description: 'Optional regression threshold percentage.' },
      },
      required: ['before', 'after'],
      additionalProperties: false,
    },
  },
  {
    name: 'modernize_handoff_status',
    description: 'Evaluate progress against a MODERNIZE_HANDOFF.json bundle for an upgraded Horizon crate workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: 'Path to MODERNIZE_HANDOFF.json file.' },
        workspaceDir: { type: 'string', description: 'Path to upgraded Horizon crate workspace directory.' },
      },
      required: ['handoffPath', 'workspaceDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'legacy_loader_handoff_status',
    description: 'Evaluate progress against a LEGACY_LOADER_HANDOFF.json bundle for a legacy-loader Horizon port workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: 'Path to LEGACY_LOADER_HANDOFF.json file.' },
        workspaceDir: { type: 'string', description: 'Path to legacy-loader Horizon port workspace directory.' },
      },
      required: ['handoffPath', 'workspaceDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'shader_handoff_status',
    description: 'Evaluate progress against a LEGACY_SHADER_HANDOFF.json bundle for a legacy shader workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: 'Path to LEGACY_SHADER_HANDOFF.json file.' },
        workspaceDir: { type: 'string', description: 'Path to legacy shader workspace directory.' },
      },
      required: ['handoffPath', 'workspaceDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'pack_handoff_status',
    description: 'Evaluate progress against a LEGACY_PACK_HANDOFF.json bundle for a legacy pack workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        handoffPath: { type: 'string', description: 'Path to LEGACY_PACK_HANDOFF.json file.' },
        workspaceDir: { type: 'string', description: 'Path to legacy pack workspace directory.' },
      },
      required: ['handoffPath', 'workspaceDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'upgrade_legacy_pack',
    description: 'Deterministically upgrade legacy texture packs, resource packs, data packs, shader packs, .schematic files, or extract declarative .zs/KubeJS recipes.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to legacy pack directory, archive, .schematic, .zs, or .js file.' },
        outDir: { type: 'string', description: 'External output directory path.' },
        kind: { type: 'string', description: 'auto|texturepack|resourcepack|datapack|shaderpack|schematic|crafttweaker|kubejs' },
        targetHorizon: { type: 'string', description: 'Optional explicit target Horizon/Minecraft version.' },
        license: { type: 'string', description: 'Optional SPDX licence identifier.' },
        usage: { type: 'string', description: 'personal or public for restrictive licences.' },
        acceptResponsibility: { type: 'boolean', description: 'Acknowledge operator responsibility for restrictive licences.' },
        writtenPermission: { type: 'string', description: 'Reference to written permission for public redistribution.' },
        force: { type: 'boolean', description: 'Overwrite non-empty output directory.' },
      },
      required: ['input', 'outDir'],
      additionalProperties: false,
    },
  },
];

function asText(value) {
  return typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
}

function requireString(args, key) {
  if (typeof args?.[key] !== 'string' || !args[key].trim()) {
    throw new Error(`Missing required string argument: ${key}`);
  }
  return args[key];
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'inspect':
      return asText(inspectMod(requireString(args, 'input')));
    case 'classify':
      return asText(classifyMod(requireString(args, 'input')));
    case 'report': {
      const input = requireString(args, 'input');
      return renderReport(buildReport(input));
    }
    case 'extract': {
      const input = requireString(args, 'input');
      const out = requireString(args, 'out');
      const result = extractMod(input, out, { force: Boolean(args.force), inventory: Boolean(args.inventory) });
      return asText({
        outDir: result.outDir,
        reportPath: result.reportPath,
        files: result.files,
        mod: result.mod,
        report: result.report,
        inventory: result.inventory,
      });
    }
    case 'parity': {
      if (args.action === 'plan') {
        const input = requireString(args, 'input');
        const inspection = inspectMod(input);
        const mapping = mapJavaToHorizon(inspection);
        return asText(planToJson(createParityPlan(inspection, mapping, {
          mechanics: Array.isArray(args.mechanics) ? args.mechanics : undefined,
        })));
      }
      if (args.action === 'compare') {
        let plan = args.plan;
        if (!plan && typeof args.planPath === 'string') {
          plan = JSON.parse(fs.readFileSync(args.planPath, 'utf8'));
        }
        if (!plan) throw new Error('parity compare requires plan or planPath');
        let evidence = args.evidence;
        if (evidence === undefined && typeof args.evidencePath === 'string') {
          evidence = fs.readFileSync(args.evidencePath, 'utf8');
        }
        if (evidence === undefined) throw new Error('parity compare requires evidence or evidencePath');
        return asText(compareParity(plan, evidence));
      }
      throw new Error('parity action must be "plan" or "compare"');
    }
    case 'search': {
      // The schema declares query required. An empty string stays valid
      // because it matches every entry, but a missing or non-string query is
      // rejected like the CLI's missing <query> usage error.
      if (typeof args.query !== 'string') throw new Error('Missing required string argument: query');
      const query = args.query;
      if (args.limit !== undefined && !Number.isInteger(args.limit)) throw new Error('limit must be an integer');
      if (args.launcherTimeout !== undefined && (!Number.isInteger(args.launcherTimeout) || args.launcherTimeout < 1)) {
        throw new Error('launcherTimeout must be a positive integer');
      }
      if (args.onlineLimit !== undefined && (!Number.isInteger(args.onlineLimit) || args.onlineLimit < 1 || args.onlineLimit > 25)) {
        throw new Error('onlineLimit must be an integer from 1 to 25');
      }
      const sources = Array.isArray(args.sources) ? args.sources : [];
      const searchOptions = {
        roots: Array.isArray(args.roots) ? args.roots : [],
        index: typeof args.index === 'string' ? args.index : null,
        limit: args.limit,
        launcher: args.launcher === true,
        launcherTimeout: args.launcherTimeout,
      };
      const result = sources.length
        ? await searchRegistryOnline(query, {
          ...searchOptions,
          sources,
          onlineLimit: args.onlineLimit,
        })
        : searchRegistry(query, searchOptions);
      return asText(result);
    }
    case 'env': {
      return asText(probeHorizonEnv({
        gameDir: typeof args.gameDir === 'string' ? args.gameDir : null,
        runVersions: args.runVersions !== false,
      }));
    }
    case 'build': {
      const action = args.action ?? 'build';
      if (!BUILD_ACTIONS.includes(action)) throw new Error(`Unknown build action: ${action}`);
      if (action === 'check' && typeof args.modPath !== 'string') throw new Error('Missing required string argument: modPath');
      if (action === 'hooks' && (typeof args.query !== 'string' || !args.query.trim())) {
        throw new Error('Missing required string argument: query');
      }
      if (action === 'sdk-diff') {
        if (typeof args.fromBuild !== 'string' || !args.fromBuild.trim()) {
          throw new Error('Missing required string argument: fromBuild');
        }
        if (typeof args.toBuild !== 'string' || !args.toBuild.trim()) {
          throw new Error('Missing required string argument: toBuild');
        }
      }
      if (action === 'use-jar' && (typeof args.jarPath !== 'string' || !args.jarPath.trim())) {
        throw new Error('Missing required string argument: jarPath');
      }
      return asText(runHorizonModCommand({
        action,
        modPath: typeof args.modPath === 'string' ? args.modPath : null,
        wasm: args.wasm === true,
        kind: typeof args.kind === 'string' ? args.kind : null,
        query: typeof args.query === 'string' ? args.query : null,
        all: args.all === true,
        builds: Array.isArray(args.builds) ? args.builds : [],
        fromBuild: typeof args.fromBuild === 'string' ? args.fromBuild : null,
        toBuild: typeof args.toBuild === 'string' ? args.toBuild : null,
        jarPath: typeof args.jarPath === 'string' ? args.jarPath : null,
        take: Array.isArray(args.take) ? args.take : [],
        cargoPath: typeof args.cargoPath === 'string' ? args.cargoPath : null,
        timeout: Number.isInteger(args.timeout) ? args.timeout : undefined,
      }));
    }
    case 'launcher': {
      const action = args.action ?? 'mods-list';
      if (!LAUNCHER_ACTIONS.includes(action)) throw new Error(`Unknown launcher action: ${action}`);
      return asText(runHorizonLauncherCommand({
        action,
        installed: args.installed === true,
        launcherPath: typeof args.launcherPath === 'string' ? args.launcherPath : null,
        timeout: Number.isInteger(args.timeout) ? args.timeout : undefined,
      }));
    }
    case 'validate-layout':
      return asText(validateHmodLayout(requireString(args, 'path')));
    case 'inspect-wasm':
      return asText(readWasmSections(requireString(args, 'path')));
    case 'triage-modpack':
      return asText(triageModpack(requireString(args, 'path')));
    case 'scaffold':
      return asText(scaffoldPort(requireString(args, 'input'), requireString(args, 'out'), {
        kind: args.kind,
        force: Boolean(args.force),
        horizonCommit: typeof args.horizonCommit === 'string' ? args.horizonCommit : null,
        mixinsCommit: typeof args.mixinsCommit === 'string' ? args.mixinsCommit : null,
      }));
    case 'migrate-data':
      return asText(migrateData(requireString(args, 'input'), requireString(args, 'out'), {
        force: Boolean(args.force),
      }));
    case 'decompile': {
      const input = requireString(args, 'input');
      const out = requireString(args, 'out');
      return asText(decompileMod(input, out, {
        backend: args.backend ?? 'auto',
        decompilerJar: typeof args.decompilerJar === 'string' ? args.decompilerJar : null,
        remapperJar: typeof args.remapperJar === 'string' ? args.remapperJar : null,
        mappings: typeof args.mappings === 'string' ? args.mappings : null,
        includeLibraries: Boolean(args.includeLibraries),
        usage: args.usage ?? null,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        writtenPermission: typeof args.writtenPermission === 'string' && args.writtenPermission.trim()
          ? args.writtenPermission
          : false,
        force: Boolean(args.force),
      }));
    }
    case 'transpile': {
      const input = requireString(args, 'input');
      const gateOnly = Boolean(args.gateOnly);
      const optOut = Boolean(args.optOut);
      const out = typeof args.out === 'string' && args.out.trim() ? args.out : null;
      if (!gateOnly && !optOut && !out) {
        throw new Error('Missing required string argument: out');
      }
      return asText(transpileMod(input, out, {
        target: args.target ?? 'auto',
        decompile: Boolean(args.decompile),
        backend: args.backend ?? 'auto',
        decompilerJar: typeof args.decompilerJar === 'string' ? args.decompilerJar : null,
        remapperJar: typeof args.remapperJar === 'string' ? args.remapperJar : null,
        mappings: typeof args.mappings === 'string' ? args.mappings : null,
        includeLibraries: Boolean(args.includeLibraries),
        usage: args.usage ?? null,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        optOut,
        writtenPermission: typeof args.writtenPermission === 'string' && args.writtenPermission.trim()
          ? args.writtenPermission
          : false,
        gateOnly,
        force: Boolean(args.force),
        horizonCommit: typeof args.horizonCommit === 'string' ? args.horizonCommit : null,
        mixinsCommit: typeof args.mixinsCommit === 'string' ? args.mixinsCommit : null,
      }));
    }
    case 'auto_port': {
      const input = requireString(args, 'input');
      const out = requireString(args, 'out');
      const opts = {
        target: args.target ?? 'auto',
        decompile: Boolean(args.decompile),
        backend: args.backend ?? 'auto',
        decompilerJar: typeof args.decompilerJar === 'string' ? args.decompilerJar : null,
        remapperJar: typeof args.remapperJar === 'string' ? args.remapperJar : null,
        mappings: typeof args.mappings === 'string' ? args.mappings : null,
        includeLibraries: Boolean(args.includeLibraries),
        usage: args.usage ?? null,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        writtenPermission: typeof args.writtenPermission === 'string' && args.writtenPermission.trim()
          ? args.writtenPermission
          : false,
        skipCompileFix: Boolean(args.skipCompileFix),
        checkSdk: Boolean(args.checkSdk),
        cargoPath: typeof args.cargoPath === 'string' ? args.cargoPath : undefined,
        maxIterations: Number.isInteger(args.maxIterations) ? args.maxIterations : undefined,
        force: Boolean(args.force),
        horizonCommit: typeof args.horizonCommit === 'string' ? args.horizonCommit : null,
        mixinsCommit: typeof args.mixinsCommit === 'string' ? args.mixinsCommit : null,
      };
      return asText(args.modpack ? autoPortModpack(input, out, opts) : autoPortMod(input, out, opts));
    }
    case 'shader': {
      const action = requireString(args, 'action');
      const input = requireString(args, 'input');
      if (action === 'inspect') {
        const inspection = inspectShaderPack(input);
        const classification = classifyShaderPack(inspection);
        return asText({ inspection, classification });
      }
      if (action === 'validate') {
        return asText(validateHshaderLayout(input));
      }
      if (action === 'check') {
        return asText(runHorizonShaderCommand('check', input, {
          horizonShaderBin: typeof args.horizonShaderBin === 'string' ? args.horizonShaderBin : null,
        }));
      }
      if (action === 'convert') {
        const out = requireString(args, 'out');
        return asText(convertShaderPack(input, out, {
          id: typeof args.id === 'string' ? args.id : undefined,
          usage: args.usage ?? null,
          acceptResponsibility: Boolean(args.acceptResponsibility),
          nagaBin: typeof args.nagaBin === 'string' ? args.nagaBin : null,
        }));
      }
      if (action === 'parity') {
        return asText(createShaderParityPlan(inspectShaderPack(input), null));
      }
      throw new Error(`Unsupported shader action: ${action}`);
    }
    case 'resourcepack': {
      const action = requireString(args, 'action');
      const input = requireString(args, 'input');
      if (action === 'inspect') {
        const inspection = inspectResourcePack(input);
        const classification = classifyResourcePack(inspection);
        return asText({ inspection, classification });
      }
      if (action === 'validate') {
        const budget = validateResourcePackBudgets(input, { useFfprobe: Boolean(args.useFfprobe) });
        const shaders = auditResourcePackShaders(input, { validateWith: typeof args.validateWith === 'string' ? args.validateWith : null });
        return asText({ budget, shaders });
      }
      if (action === 'migrate') {
        const out = requireString(args, 'out');
        return asText(migrateResourcePack(input, out, {
          targetFormat: Number.isInteger(args.targetFormat) ? args.targetFormat : undefined,
          autoStreamSounds: Boolean(args.autoStreamSounds),
          force: Boolean(args.force),
          usage: args.usage ?? null,
          acceptResponsibility: Boolean(args.acceptResponsibility),
          writtenPermission: typeof args.writtenPermission === 'string' ? args.writtenPermission : null,
        }));
      }
      if (action === 'parity') {
        const inspection = inspectResourcePack(input);
        const budget = validateResourcePackBudgets(input);
        return asText(createResourcePackParityPlan(inspection, budget, null));
      }
      throw new Error(`Unsupported resourcepack action: ${action}`);
    }
    case 'datapack': {
      const action = requireString(args, 'action');
      const input = requireString(args, 'input');
      if (action === 'inspect') {
        const inspection = inspectDataPack(input);
        const classification = classifyDataPack(inspection);
        return asText({ inspection, classification });
      }
      if (action === 'upgrade') {
        const out = requireString(args, 'out');
        const backend = typeof args.backend === 'string' ? args.backend : 'builtin';
        if (!['builtin', 'horizon-cli', 'auto'].includes(backend)) {
          throw new Error(`Unsupported datapack upgrade backend: ${backend}`);
        }
        if (backend === 'horizon-cli') {
          return asText(runHorizonDatapackUpgrade(input, out, { force: Boolean(args.force) }));
        }
        if (backend === 'auto') {
          const cliRes = runHorizonDatapackUpgrade(input, out, { force: Boolean(args.force) });
          if (cliRes.status === 'passed') return asText(cliRes);
        }
        return asText(upgradeDataPack(input, out, {
          force: Boolean(args.force),
          usage: args.usage ?? null,
          acceptResponsibility: Boolean(args.acceptResponsibility),
          writtenPermission: typeof args.writtenPermission === 'string' ? args.writtenPermission : null,
        }));
      }
      if (action === 'package') {
        const out = requireString(args, 'out');
        return asText(packageDataPackAsHmod(input, out, {
          id: typeof args.id === 'string' ? args.id : undefined,
          name: typeof args.name === 'string' ? args.name : undefined,
          version: typeof args.version === 'string' ? args.version : undefined,
          force: Boolean(args.force),
          usage: args.usage ?? null,
          acceptResponsibility: Boolean(args.acceptResponsibility),
          writtenPermission: typeof args.writtenPermission === 'string' ? args.writtenPermission : null,
        }));
      }
      if (action === 'parity') {
        const inspection = inspectDataPack(input);
        return asText(createDataPackParityPlan(inspection, null));
      }
      throw new Error(`Unsupported datapack action: ${action}`);
    }
    case 'upgrade_mc': {
      const input = requireString(args, 'input');
      const out = typeof args.out === 'string' && args.out.trim() ? args.out : null;
      return asText(upgradeHistoricalMod(input, out, {
        fromMc: typeof args.fromMc === 'string' ? args.fromMc : null,
        targetHorizon: typeof args.targetHorizon === 'string' ? args.targetHorizon : null,
        usage: args.usage ?? null,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        writtenPermission: typeof args.writtenPermission === 'string' ? args.writtenPermission : null,
        force: Boolean(args.force),
        allowUnstable: Boolean(args.allowUnstable),
        emitHandoff: Boolean(args.emitHandoff),
      }));
    }
    case 'audit_hmod_upgrade': {
      const input = requireString(args, 'input');
      return asText(auditHmodUpgrade(input, {
        targetHorizon: typeof args.targetHorizon === 'string' ? args.targetHorizon : null,
        oldSurface: typeof args.oldSurfacePath === 'string' ? readJson(args.oldSurfacePath) : null,
        newSurface: typeof args.newSurfacePath === 'string' ? readJson(args.newSurfacePath) : null,
        uses: typeof args.usesPath === 'string' ? readJson(args.usesPath) : null,
        targetToolchain: typeof args.targetToolchain === 'string' ? args.targetToolchain : null,
        allowUnstable: Boolean(args.allowUnstable),
      }));
    }
    case 'upgrade_hmod': {
      const input = requireString(args, 'input');
      const out = requireString(args, 'out');
      const result = upgradeHmodCrate(input, out, {
        targetHorizon: typeof args.targetHorizon === 'string' ? args.targetHorizon : null,
        targetApi: typeof args.targetApi === 'string' ? args.targetApi : '0.2',
        targetHorizonCommit: typeof args.targetHorizonCommit === 'string' ? args.targetHorizonCommit : null,
        targetMixinsCommit: typeof args.targetMixinsCommit === 'string' ? args.targetMixinsCommit : null,
        targetSdkPin: typeof args.targetSdkPin === 'string' ? args.targetSdkPin : null,
        keepDeprecated: Boolean(args.keepDeprecated),
        usage: args.usage ?? null,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        writtenPermission: typeof args.writtenPermission === 'string' ? args.writtenPermission : null,
        force: Boolean(args.force),
        allowUnstable: Boolean(args.allowUnstable),
      });
      if (args.emitHandoff && result.conversionStatus !== 'blocked') {
        const audit = auditHmodUpgrade(input, {
          targetHorizon: typeof args.targetHorizon === 'string' ? args.targetHorizon : null,
          allowUnstable: Boolean(args.allowUnstable),
        });
        result.modernizeHandoff = buildHmodModernizeHandoff(audit, result);
      }
      return asText(result);
    }
    case 'compare_modprofile': {
      const before = requireString(args, 'before');
      const after = requireString(args, 'after');
      return asText(compareModProfiles(before, after, {
        regressionThresholdPct: typeof args.threshold === 'number' && Number.isFinite(args.threshold) ? args.threshold : null,
      }));
    }
    case 'modernize_handoff_status': {
      const handoffPath = requireString(args, 'handoffPath');
      const workspaceDir = requireString(args, 'workspaceDir');
      return asText(evaluateHmodModernizeProgress(handoffPath, workspaceDir));
    }
    case 'legacy_loader_handoff_status': {
      const handoffPath = requireString(args, 'handoffPath');
      const workspaceDir = requireString(args, 'workspaceDir');
      return asText(evaluateLegacyLoaderHandoffProgress(handoffPath, workspaceDir));
    }
    case 'shader_handoff_status': {
      const handoffPath = requireString(args, 'handoffPath');
      const workspaceDir = requireString(args, 'workspaceDir');
      return asText(evaluateLegacyShaderHandoffProgress(handoffPath, workspaceDir));
    }
    case 'pack_handoff_status': {
      const handoffPath = requireString(args, 'handoffPath');
      const workspaceDir = requireString(args, 'workspaceDir');
      return asText(evaluateLegacyPackHandoffProgress(handoffPath, workspaceDir));
    }
    case 'upgrade_legacy_pack': {
      const input = requireString(args, 'input');
      const outDir = requireString(args, 'outDir');
      return asText(upgradeLegacyPack(input, outDir, {
        kind: args.kind ?? 'auto',
        targetHorizon: args.targetHorizon,
        license: args.license,
        usage: args.usage,
        acceptResponsibility: Boolean(args.acceptResponsibility),
        writtenPermission: args.writtenPermission,
        force: Boolean(args.force),
      }));
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Framing of a response matches the framing of the request that produced it.
const LINE_FRAMING = 'line';
const CONTENT_LENGTH_FRAMING = 'content-length';

function send(message, framing) {
  const json = JSON.stringify(message);
  if (framing === CONTENT_LENGTH_FRAMING) {
    const body = Buffer.from(json, 'utf8');
    const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'utf8');
    process.stdout.write(Buffer.concat([header, body]));
    return;
  }
  process.stdout.write(`${json}\n`);
}

function sendResult(framing, id, result) {
  send({ jsonrpc: '2.0', id, result }, framing);
}

function sendError(framing, id, code, message) {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, framing);
}

async function handleMessage(message, framing) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    sendError(framing, null, -32600, 'Invalid Request');
    return;
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
    sendResult(framing, id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
      instructions: 'Inspect, classify, extract, plan and verify Horizon ports of Minecraft Java mods. Reports are deterministic text.',
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    return;
  }
  if (method === 'notifications/cancelled' || method === 'notifications/roots/list_changed') {
    return;
  }
  if (method === 'ping') {
    if (!isNotification) sendResult(framing, id, {});
    return;
  }
  if (method === 'tools/list') {
    if (isNotification) return;
    sendResult(framing, id, { tools: TOOLS });
    return;
  }
  if (method === 'tools/call') {
    if (isNotification) return;
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (typeof name !== 'string' || !TOOLS.some((tool) => tool.name === name)) {
      sendError(framing, id, -32602, `Unknown tool: ${String(name)}`);
      return;
    }
    try {
      const text = await callTool(name, args);
      sendResult(framing, id, {
        content: [{ type: 'text', text }],
        isError: false,
      });
    } catch (err) {
      sendResult(framing, id, {
        content: [{ type: 'text', text: `Error: ${err.message}` }],
        isError: true,
      });
    }
    return;
  }
  if (method === 'resources/list') {
    if (!isNotification) sendResult(framing, id, { resources: [] });
    return;
  }
  if (method === 'prompts/list') {
    if (!isNotification) sendResult(framing, id, { prompts: [] });
    return;
  }
  if (!isNotification) {
    sendError(framing, id, -32601, `Method not found: ${String(method)}`);
  }
}

// stdin framing parser. It works on bytes so Content-Length is exact for
// multi-byte UTF-8 bodies, and it is incremental: a frame may arrive in one
// chunk, several frames may arrive in one chunk, and a frame may be split
// across chunks. Framing is detected at the start of every message: a line
// that looks like an HTTP-style header begins a Content-Length frame, any
// other line is newline-delimited JSON.
let buffer = Buffer.alloc(0);
let pendingBody = null;
let queue = Promise.resolve();

function enqueueMessage(message, framing) {
  queue = queue.then(() => handleMessage(message, framing)).catch((err) => {
    process.stderr.write(`horizon-port-mcp: internal error: ${err.stack || err.message}\n`);
    if (message && message.id !== undefined && message.id !== null) {
      sendError(framing, message.id, -32603, `Internal error: ${err.message}`);
    }
  });
}

function enqueueLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch (err) {
    queue = queue.then(() => sendError(LINE_FRAMING, null, -32700, `Parse error: ${err.message}`));
    return;
  }
  enqueueMessage(message, LINE_FRAMING);
}

function enqueueFramingError(message) {
  queue = queue.then(() => sendError(CONTENT_LENGTH_FRAMING, null, -32700, `Parse error: ${message}`));
}

// Reads the header block of a Content-Length frame without consuming it.
// Returns { status: 'wait' } until a full header block is buffered, then
// { status: 'length', length, consumed } or { status: 'error', message, consumed }.
function readFrameHeader() {
  let offset = 0;
  let contentLength = null;
  let malformed = null;
  for (;;) {
    const newline = buffer.indexOf(0x0a, offset);
    if (newline === -1) return { status: 'wait' };
    const line = buffer.toString('utf8', offset, newline).replace(/\r$/, '');
    offset = newline + 1;
    if (line === '') {
      if (malformed) return { status: 'error', message: malformed, consumed: offset };
      if (contentLength === null) {
        return { status: 'error', message: 'missing Content-Length header', consumed: offset };
      }
      return { status: 'length', length: contentLength, consumed: offset };
    }
    const header = /^([A-Za-z][A-Za-z0-9-]*)\s*:\s*(.*)$/.exec(line);
    if (!header) {
      malformed ??= `malformed header line: ${line}`;
      continue;
    }
    if (header[1].toLowerCase() !== 'content-length') continue;
    const value = header[2].trim();
    if (/^\d+$/.test(value)) contentLength = Number(value);
    else malformed ??= `invalid Content-Length header: ${line}`;
  }
}

function pump() {
  for (;;) {
    if (pendingBody !== null) {
      if (buffer.length < pendingBody) return;
      const body = buffer.subarray(0, pendingBody);
      buffer = buffer.subarray(pendingBody);
      pendingBody = null;
      let message;
      try {
        message = JSON.parse(body.toString('utf8'));
      } catch (err) {
        enqueueFramingError(`invalid JSON body: ${err.message}`);
        continue;
      }
      enqueueMessage(message, CONTENT_LENGTH_FRAMING);
      continue;
    }

    // Blank separator lines between newline-delimited messages carry no data.
    while (buffer.length > 0) {
      if (buffer[0] === 0x0a) {
        buffer = buffer.subarray(1);
        continue;
      }
      if (buffer[0] === 0x0d && buffer[1] === 0x0a) {
        buffer = buffer.subarray(2);
        continue;
      }
      break;
    }
    if (buffer.length === 0) return;

    const newline = buffer.indexOf(0x0a);
    const firstLine = buffer.toString('utf8', 0, newline === -1 ? buffer.length : newline).replace(/\r$/, '');
    if (/^[A-Za-z][A-Za-z0-9-]*\s*:/.test(firstLine)) {
      const header = readFrameHeader();
      if (header.status === 'wait') return;
      buffer = buffer.subarray(header.consumed);
      if (header.status === 'error') {
        enqueueFramingError(header.message);
        continue;
      }
      pendingBody = header.length;
      continue;
    }
    if (newline === -1) return;
    buffer = buffer.subarray(newline + 1);
    enqueueLine(firstLine);
  }
}

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  pump();
});
process.stdin.on('end', () => {
  if (pendingBody !== null) {
    enqueueFramingError(`truncated Content-Length body: expected ${pendingBody} bytes, received ${buffer.length}`);
    pendingBody = null;
    buffer = Buffer.alloc(0);
  } else if (buffer.length > 0) {
    const text = buffer.toString('utf8');
    buffer = Buffer.alloc(0);
    if (/^[A-Za-z][A-Za-z0-9-]*\s*:/.test(text.split(/\r?\n/, 1)[0])) {
      enqueueFramingError('truncated header block');
    } else {
      enqueueLine(text);
    }
  }
  queue.finally(() => {
    process.exitCode = 0;
  });
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
