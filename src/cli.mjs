#!/usr/bin/env node
// Dependency-free CLI for the Horizon mod-porting toolkit.

import fs from 'node:fs';
import path from 'node:path';
import {
  inspectMod,
  classifyMod,
  buildReport,
  renderReport,
  extractMod,
  mapJavaToHorizon,
  createParityPlan,
  planToJson,
  parityPlanToText,
  compareParity,
  compareParityToText,
  searchRegistry,
  searchRegistryOnline,
  searchRegistryToText,
  probeHorizonEnv,
  probeHorizonEnvToText,
  runHorizonModCommand,
  runHorizonLauncherCommand,
  buildEvidenceToText,
  BUILD_ACTIONS,
  LAUNCHER_ACTIONS,
  validateHmodLayout,
  hmodLayoutToText,
  readWasmSections,
  wasmInventoryToText,
  triageModpack,
  modpackTriageToMarkdown,
  scaffoldPort,
  scaffoldToText,
  SCAFFOLD_KINDS,
  migrateData,
  dataMigrationToText,
  transpileMod,
  transpileToText,
  TRANSPILE_TARGETS,
  TRANSPILE_USAGES,
  decompileMod,
  decompileToText,
  DECOMPILE_BACKENDS,
  autoPortMod,
  autoPortModpack,
  autoPortToText,
  inspectShaderPack,
  classifyShaderPack,
  validateHshaderLayout,
  hshaderLayoutToText,
  runHorizonShaderCommand,
  convertShaderPack,
  createShaderParityPlan,
  inspectResourcePack,
  classifyResourcePack,
  validateResourcePackBudgets,
  migrateResourcePack,
  resourcepackMigrationToText,
  auditResourcePackShaders,
  createResourcePackParityPlan,
  inspectDataPack,
  classifyDataPack,
  runHorizonDatapackUpgrade,
  upgradeDataPack,
  packageDataPackAsHmod,
  createDataPackParityPlan,
  datapackUpgradeToText,
  upgradeHistoricalMod,
  upgradeHistoricalModToText,
  auditHmodUpgrade,
  upgradeHmodCrate,
  buildHmodModernizeHandoff,
  evaluateHmodModernizeProgress,
  evaluateLegacyLoaderHandoffProgress,
  upgradeLegacyPack,
  evaluateLegacyPackHandoffProgress,
  evaluateLegacyShaderHandoffProgress,
  compareModProfiles,
  modProfileCompareToText,
  readJson,
} from './core.mjs';

const USAGE = `horizon-port - port Minecraft Java mods to Horizon (.hmod)

Usage:
  horizon-port <command> [options]

Commands:
  inspect <path> [--json]
      Inspect a mod directory, .jar, .zip or .hmod archive.
  classify <path> [--json]
      Classify a mod as Works, Partly or Doesn't-run.
  report <path> [--json]
      Print a deterministic Horizon port report (Markdown by default).
  extract <path> --out <dir> [--force] [--inventory] [--json]
      Extract resource content and write extraction-report.txt.
      --inventory also writes inventory-report.txt with source and class paths,
      sizes and SHA-256 digests, without copying file bodies.
  parity plan <path> [--out <plan.json>] [--mechanics <values.json>] [--json]
      Build a parity plan from inspection and API mapping. Mechanics JSON is
      an array (or an object with a mechanics array) of
      { name, group, value, unit, source } objects.
  parity compare <plan.json> <evidence.txt> [--json]
      Compare a parity plan with a text or JSON evidence file.
  search <query> [--root <dir>] [--index <index.json>] [--limit <n>] [--launcher] [--launcher-timeout <ms>]
         [--modrinth] [--curseforge] [--online] [--online-limit <n>] [--json]
      Search the built-in API map, local mod roots and an optional registry index.
      --launcher opts in to horizon-launcher mods search, which may use the network.
      --modrinth, --curseforge or --online opt in to online project search. That
      uses TLS 1.3 or later and one request per source.
  env [--game <dir>] [--no-versions] [--json]
      Probe the local Horizon environment and toolchain.
  build [build|check|hooks|fits|sdk-diff|use-jar] [--mod <file>] [--wasm] [--kind <kind>]
        [--query <text>] [--all] [--build <name>] [--from <build>] [--to <build>]
        [--jar <path>] [--take <prefix>] [--cargo <path>] [--timeout <ms>] [--json]
      Run cargo horizon-mod build, check, hooks, fits, sdk-diff or use-jar with a
      timeout and print deterministic evidence. A missing cargo horizon-mod
      subcommand is reported as blocked, never as a pass.
  launcher [versions|instance-list|mods-list|mods-check] [--installed]
           [--launcher <path>] [--timeout <ms>] [--json]
      Run a read-only horizon-launcher inspection command with a timeout and
      print deterministic evidence. Never passes --trust-native-code.
  validate-layout <path> [--json]
      Validate a .hmod package layout: manifest, paths, native/wasm markers,
      icon limits and install target. Does not read mod.wasm or run the mod.
  inspect-wasm <path> [--json]
      Inventory a wasm module's sections, imports, exports and memory limits
      without instantiating or running it.
  triage-modpack <path> [--json]
      Triage a mod directory, Modrinth .mrpack archive or CurseForge manifest
      offline. Remote-only entries are reported as uninspected.
  scaffold <path> --out <dir> [--kind content|native|wasm] [--horizon-commit <hex>]
           [--mixins-commit <hex>] [--force] [--json]
      Generate a deterministic, validated Horizon .hmod skeleton in an external
      directory with horizon-mod.toml, carried assets/data and (for native or
      wasm) Cargo.toml and src/lib.rs with PAR-xxx anchors.
  migrate-data <path> --out <dir> [--force] [--json]
      Migrate documented Minecraft 1.21 data-pack layouts and NeoForge data
      files into Horizon 26.3 paths and report unmapped schemas explicitly.
  decompile <path> --out <dir> [--backend auto|vineflower|cfr|javap]
            [--decompiler-jar <path>] [--remapper-jar <path>] [--mappings <path>]
            [--include-libraries] [--usage personal|public] [--accept-responsibility]
            [--written-permission <note>] [--force] [--json]
      Decompile a compiled mod JAR using Vineflower, CFR or JDK javap with
      optional pre-decompile bytecode remapping for 1.21.x obfuscated JARs.
      Follows the fail-closed personal-vs-public licence gate for restrictive
      or unknown licences.
  shader <inspect|validate|convert|check|parity> <path> [--out <dir>] [--id <id>]
         [--usage personal|public] [--accept-responsibility] [--naga <path>] [--json]
      Inspect, validate, convert, compile-check, or build a parity plan for an
      Iris/OptiFine GLSL shader pack or Horizon .hshader package.
  resourcepack <inspect|validate|migrate|parity> <path> [--out <dir>]
  upgrade-mc <path> [--out <dir>] [--from-mc <ver>] [--target-horizon <ver>]
    [--usage personal|public] [--accept-responsibility] [--force] [--json]
               [--target-format <n>] [--auto-stream-sounds] [--force]
               [--usage personal|public] [--accept-responsibility]
               [--written-permission <ref>] [--use-ffprobe] [--validate-with naga|glslang] [--json]
      Inspect, validate budgets/shaders, migrate, or build a parity plan for a
      standalone Minecraft resource pack.
  datapack <inspect|upgrade|package|parity> <path> [--out <dir>]
           [--backend builtin|horizon-cli|auto] [--id <id>] [--name <name>]
           [--version <ver>] [--force] [--usage personal|public]
           [--accept-responsibility] [--written-permission <ref>] [--json]
      Inspect, upgrade (26.2 to 26.3), package (.hmod), or build a parity plan
      for a standalone Minecraft data pack.
  audit-hmod-upgrade <path> [--target-horizon <ver>] [--old-surface <file>]
      [--new-surface <file>] [--uses <file>] [--target-toolchain <tc>] [--allow-unstable] [--json]
      Audit a native or Wasm Horizon .hmod package/crate for upgrade readiness.
  upgrade-hmod <path> --out <dir> [--target-horizon <ver>] [--target-api <ver>]
      [--target-horizon-commit <hex>] [--target-mixins-commit <hex>] [--target-sdk-pin <ver>]
      [--keep-deprecated] [--usage <personal|public>] [--accept-responsibility]
      [--written-permission <ref>] [--force] [--allow-unstable] [--json]
      Upgrade a Horizon .hmod crate, defaulting to scrap-and-replace EOL mode.
  compare-modprofile <before.json> <after.json> [--threshold <pct>] [--json]
      Compare two Horizon /modprofile Marker Table JSON files.
  modernize-handoff-status <handoff.json> <workspace-dir> [--json]
  legacy-loader-handoff-status <handoff.json> <workspace-dir> [--json]
  pack-handoff-status <handoff.json> <workspace-dir> [--json]
  shader-handoff-status <handoff.json> <workspace-dir> [--json]
  upgrade-legacy-pack <input> --out <dir> [--kind auto|texturepack|resourcepack|datapack|shaderpack|schematic|crafttweaker|kubejs] [--target-horizon <ver>] [--license <spdx>] [--usage personal|public] [--accept-responsibility] [--force] [--json]
      Evaluate progress against a MODERNIZE_HANDOFF.json bundle.
  transpile <path> [--out <dir>] [--target auto|content|native|wasm]
            [--decompile] [--backend auto|vineflower|cfr|javap]
            [--decompiler-jar <path>] [--remapper-jar <path>] [--mappings <path>]
            [--include-libraries] [--usage personal|public] [--accept-responsibility]
            [--written-permission <note>] [--opt-out] [--gate-only]
            [--horizon-commit <hex>] [--mixins-commit <hex>] [--force] [--json]
      Run mechanical transpilation and AST-assisted conversion into a validated
      Horizon .hmod package with data migration, generated Rust modules and
      token-savings metrics. Enabled by default for permissive and copyleft
      mods (--opt-out disables); opt-in with personal-vs-public usage prompt
      and responsibility disclaimer for restrictive or unknown licences.
  auto-port <path> --out <dir> [--modpack] [--target auto|content|native|wasm]
            [--decompile] [--backend auto|vineflower|cfr|javap]
            [--decompiler-jar <path>] [--remapper-jar <path>] [--mappings <path>]
            [--include-libraries] [--usage personal|public] [--accept-responsibility]
            [--written-permission <note>] [--skip-compile-fix] [--check-sdk]
            [--max-iterations <n>] [--cargo <path>] [--horizon-commit <hex>]
            [--mixins-commit <hex>] [--force] [--json]
      Run end-to-end deterministic auto-porting (inspect, licence gate, optional
      decompile, data migration, deep transpile, layout validation, compile-fix,
      HANDOFF.json, parity plan and initial mechanical evidence). Pass --modpack
      for batch carry-over of a modpack directory, .mrpack or CurseForge pack.
  help
      Show this help.

Reports are text based and deterministic: no timestamps and sorted output.
No third-party runtime dependencies are used.
`;

class UsageError extends Error {}

function parseOptions(args, { value = [], boolean = [] } = {}) {
  const valueOpts = new Set(value);
  const boolOpts = new Set(boolean);
  const positional = [];
  const values = {};
  const flags = new Set();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('-') || arg === '-') {
      positional.push(arg);
      continue;
    }
    if (arg === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    const eq = arg.indexOf('=');
    const name = (eq >= 0 ? arg.slice(0, eq) : arg).replace(/^--?/, '');
    if (boolOpts.has(name)) {
      flags.add(name);
      continue;
    }
    if (valueOpts.has(name)) {
      let val;
      if (eq >= 0) {
        val = arg.slice(eq + 1);
      } else {
        i += 1;
        val = args[i];
        if (val === undefined) throw new UsageError(`missing value for --${name}`);
      }
      if (name === 'root' || name === 'build' || name === 'take') {
        values[name] = values[name] ?? [];
        values[name].push(val);
      } else {
        values[name] = val;
      }
      continue;
    }
    throw new UsageError(`unknown option: ${arg}`);
  }
  return { positional, values, flags };
}

function requireInput(positional, command, index = 0, label = '<path>') {
  const value = positional[index];
  if (!value) throw new UsageError(`${command}: missing ${label}`);
  return value;
}

function emitJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function readRequiredFile(file, label) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`Could not read ${label} ${file}: ${err.message}`);
  }
}

async function run(argv) {
  if (!argv.length) {
    process.stdout.write(USAGE);
    return;
  }
  const [command, ...rest] = argv;
  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(USAGE);
    return;
  }

  if (command === 'inspect') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'inspect');
    if (positional.length > 1) throw new UsageError('inspect: expected one input path');
    const result = inspectMod(input);
    if (flags.has('json')) {
      emitJson(result);
      return;
    }
    const meta = result.metadata;
    const lines = [
      `Mod: ${meta.name ?? 'unknown'} (${meta.id ?? 'unknown'}) ${meta.version ?? ''}`.trim(),
      `Loader: ${meta.loader ?? 'unknown'}`,
      `Manifest: ${meta.manifestPath ?? 'none'}`,
      `License: ${meta.license ?? 'unknown'}`,
      `Input type: ${result.sourceType}`,
      `Resource root: ${result.resourceRoot}`,
      `Java files: ${result.source.javaFiles}`,
      `Kotlin files: ${result.source.kotlinFiles}`,
      `Class/source files: ${result.classes.total}`,
      `Mixin configs: ${result.mixins.length}`,
      `Assets: ${result.content.assets.total} (${Object.entries(result.content.assets.byCategory).sort().map(([k, v]) => `${k}=${v}`).join(', ') || 'none'})`,
      `Data: ${result.content.data.total} (${Object.entries(result.content.data.byCategory).sort().map(([k, v]) => `${k}=${v}`).join(', ') || 'none'})`,
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }

  if (command === 'classify') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'classify');
    if (positional.length > 1) throw new UsageError('classify: expected one input path');
    const result = classifyMod(input);
    if (flags.has('json')) {
      emitJson(result);
      return;
    }
    process.stdout.write(`Classification: ${result.classification}\n`);
    process.stdout.write(`Score: ${result.score}\n`);
    process.stdout.write(`Counts: supported=${result.counts.supported}, partial=${result.counts.partial}, unsupported=${result.counts.unsupported}, blocking=${result.counts.blocking}, total=${result.counts.total}\n`);
    for (const reason of result.reasons) process.stdout.write(`Reason: ${reason}\n`);
    return;
  }

  if (command === 'report') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'report');
    if (positional.length > 1) throw new UsageError('report: expected one input path');
    const parts = buildReport(input);
    if (flags.has('json')) {
      emitJson({
        report: renderReport(parts),
        inspection: parts.inspection,
        mapping: parts.mapping,
        classification: parts.classification,
        plan: parts.plan,
      });
      return;
    }
    process.stdout.write(renderReport(parts));
    return;
  }

  if (command === 'extract') {
    const { positional, values, flags } = parseOptions(rest, { value: ['out'], boolean: ['force', 'inventory', 'json'] });
    const input = requireInput(positional, 'extract');
    if (positional.length > 1) throw new UsageError('extract: expected one input path');
    if (!values.out) throw new UsageError('extract: missing --out <dir>');
    const result = extractMod(input, values.out, { force: flags.has('force'), inventory: flags.has('inventory') });
    if (flags.has('json')) {
      emitJson(result);
      return;
    }
    process.stdout.write(result.report);
    if (result.inventory) process.stdout.write(result.inventory.report);
    return;
  }

  if (command === 'parity') {
    const action = rest[0];
    if (action === 'plan') {
      const { positional, values, flags } = parseOptions(rest.slice(1), { value: ['out', 'mechanics'], boolean: ['json'] });
      const input = requireInput(positional, 'parity plan');
      if (positional.length > 1) throw new UsageError('parity plan: expected one input path');
      let mechanics;
      if (values.mechanics) {
        const mechanicsText = readRequiredFile(values.mechanics, 'mechanics');
        let parsed;
        try {
          parsed = JSON.parse(mechanicsText);
        } catch (err) {
          throw new Error(`Invalid mechanics JSON: ${err.message}`);
        }
        if (!Array.isArray(parsed) && !Array.isArray(parsed?.mechanics)) {
          throw new Error('Mechanics JSON must be an array or an object with a mechanics array');
        }
        mechanics = Array.isArray(parsed) ? parsed : parsed.mechanics;
      }
      const inspection = inspectMod(input);
      const mapping = mapJavaToHorizon(inspection);
      const plan = createParityPlan(inspection, mapping, { mechanics });
      if (values.out) {
        const outPath = path.resolve(values.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, planToJson(plan), 'utf8');
      }
      if (flags.has('json')) emitJson(plan);
      else process.stdout.write(parityPlanToText(plan));
      return;
    }
    if (action === 'compare') {
      const { positional, flags } = parseOptions(rest.slice(1), { boolean: ['json'] });
      if (positional.length < 2) throw new UsageError('parity compare: expected <plan.json> <evidence.txt>');
      if (positional.length > 2) throw new UsageError('parity compare: expected two file paths');
      const planText = readRequiredFile(positional[0], 'plan');
      let plan;
      try {
        plan = JSON.parse(planText);
      } catch (err) {
        throw new Error(`Invalid plan JSON: ${err.message}`);
      }
      const evidence = readRequiredFile(positional[1], 'evidence');
      const result = compareParity(plan, evidence);
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(compareParityToText(result));
      return;
    }
    throw new UsageError('parity: expected subcommand "plan" or "compare"');
  }

  if (command === 'search') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['root', 'index', 'limit', 'launcher-timeout', 'online-limit'],
      boolean: ['json', 'launcher', 'modrinth', 'curseforge', 'online'],
    });
    const query = positional.join(' ');
    if (!positional.length) throw new UsageError('search: missing <query>');
    let limit;
    if (values.limit !== undefined) {
      limit = Number(values.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new UsageError('search: --limit must be a positive integer');
    }
    let launcherTimeout;
    if (values['launcher-timeout'] !== undefined) {
      launcherTimeout = Number(values['launcher-timeout']);
      if (!Number.isInteger(launcherTimeout) || launcherTimeout < 1) {
        throw new UsageError('search: --launcher-timeout must be a positive integer');
      }
    }
    let onlineLimit;
    if (values['online-limit'] !== undefined) {
      onlineLimit = Number(values['online-limit']);
      if (!Number.isInteger(onlineLimit) || onlineLimit < 1 || onlineLimit > 25) {
        throw new UsageError('search: --online-limit must be an integer from 1 to 25');
      }
    }
    const sources = [];
    if (flags.has('modrinth') || flags.has('online')) sources.push('modrinth');
    if (flags.has('curseforge') || flags.has('online')) sources.push('curseforge');
    const searchOptions = {
      roots: values.root ?? [],
      index: values.index ?? null,
      limit,
      launcher: flags.has('launcher'),
      launcherTimeout,
    };
    const result = sources.length
      ? await searchRegistryOnline(query, { ...searchOptions, sources, onlineLimit })
      : searchRegistry(query, searchOptions);
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(searchRegistryToText(result));
    if (result.launcher?.error || result.online?.sources.some((source) => source.error)) process.exitCode = 1;
    return;
  }

  if (command === 'env') {
    const { positional, values, flags } = parseOptions(rest, { value: ['game'], boolean: ['json', 'no-versions'] });
    if (positional.length > 0) throw new UsageError('env: unexpected positional arguments');
    const result = probeHorizonEnv({
      gameDir: values.game ?? null,
      runVersions: !flags.has('no-versions'),
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(probeHorizonEnvToText(result));
    return;
  }

  if (command === 'build') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['mod', 'kind', 'query', 'build', 'from', 'to', 'jar', 'take', 'cargo', 'timeout'],
      boolean: ['json', 'wasm', 'all'],
    });
    const action = positional[0] ?? 'build';
    if (!BUILD_ACTIONS.includes(action)) {
      throw new UsageError(`build: unknown action "${action}" (expected ${BUILD_ACTIONS.join(', ')})`);
    }
    if (positional.length > 1) throw new UsageError('build: expected at most one action');
    if (action === 'check' && !values.mod) throw new UsageError('build check: missing --mod <file.hmod>');
    if (action === 'build' && values.mod) throw new UsageError('build: --mod only applies to check or fits');
    if (action === 'hooks' && !values.query) throw new UsageError('build hooks: missing --query <text>');
    if (action === 'sdk-diff' && (!values.from || !values.to)) {
      throw new UsageError('build sdk-diff: missing --from <build> and --to <build>');
    }
    if (action === 'use-jar' && !values.jar) throw new UsageError('build use-jar: missing --jar <path>');
    let timeout;
    if (values.timeout !== undefined) {
      timeout = Number(values.timeout);
      if (!Number.isInteger(timeout) || timeout < 1) throw new UsageError('build: --timeout must be a positive integer');
    }
    const result = runHorizonModCommand({
      action,
      modPath: values.mod ?? null,
      wasm: flags.has('wasm'),
      kind: values.kind ?? null,
      query: values.query ?? null,
      all: flags.has('all'),
      builds: values.build ?? [],
      fromBuild: values.from ?? null,
      toBuild: values.to ?? null,
      jarPath: values.jar ?? null,
      take: values.take ?? [],
      cargoPath: values.cargo ?? null,
      timeout,
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(buildEvidenceToText(result));
    if (result.status === 'failed' || result.status === 'timeout') process.exitCode = 1;
    return;
  }

  if (command === 'launcher') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['launcher', 'timeout'],
      boolean: ['json', 'installed'],
    });
    const action = positional[0] ?? 'mods-list';
    if (!LAUNCHER_ACTIONS.includes(action)) {
      throw new UsageError(`launcher: unknown action "${action}" (expected ${LAUNCHER_ACTIONS.join(', ')})`);
    }
    if (positional.length > 1) throw new UsageError('launcher: expected at most one action');
    let timeout;
    if (values.timeout !== undefined) {
      timeout = Number(values.timeout);
      if (!Number.isInteger(timeout) || timeout < 1) throw new UsageError('launcher: --timeout must be a positive integer');
    }
    const result = runHorizonLauncherCommand({
      action,
      installed: flags.has('installed'),
      launcherPath: values.launcher ?? null,
      timeout,
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(buildEvidenceToText(result));
    if (result.status === 'failed' || result.status === 'timeout') process.exitCode = 1;
    return;
  }

  if (command === 'validate-layout') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'validate-layout');
    if (positional.length > 1) throw new UsageError('validate-layout: expected one input path');
    const result = validateHmodLayout(input);
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(hmodLayoutToText(result));
    // An invalid layout is a failed validation, like a failed build: the
    // document is still printed, and the exit code reports the verdict.
    if (!result.valid) process.exitCode = 1;
    return;
  }

  if (command === 'inspect-wasm') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'inspect-wasm');
    if (positional.length > 1) throw new UsageError('inspect-wasm: expected one input path');
    if (!fs.existsSync(input)) throw new Error(`Not found: ${path.resolve(input)}`);
    const result = readWasmSections(input);
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(wasmInventoryToText(result));
    return;
  }

  if (command === 'triage-modpack') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    const input = requireInput(positional, 'triage-modpack');
    if (positional.length > 1) throw new UsageError('triage-modpack: expected one input path');
    const result = triageModpack(input);
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(modpackTriageToMarkdown(result));
    return;
  }

  if (command === 'scaffold') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'kind', 'horizon-commit', 'mixins-commit'],
      boolean: ['force', 'json'],
    });
    const input = requireInput(positional, 'scaffold');
    if (positional.length > 1) throw new UsageError('scaffold: expected one input path');
    if (!values.out) throw new UsageError('scaffold: missing --out <dir>');
    if (values.kind !== undefined && !SCAFFOLD_KINDS.includes(String(values.kind).trim().toLowerCase())) {
      throw new UsageError('scaffold: --kind must be content, native or wasm');
    }
    const result = scaffoldPort(input, values.out, {
      kind: values.kind,
      force: flags.has('force'),
      horizonCommit: values['horizon-commit'] ?? null,
      mixinsCommit: values['mixins-commit'] ?? null,
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(scaffoldToText(result));
    return;
  }

  if (command === 'migrate-data') {
    const { positional, values, flags } = parseOptions(rest, { value: ['out'], boolean: ['force', 'json'] });
    const input = requireInput(positional, 'migrate-data');
    if (positional.length > 1) throw new UsageError('migrate-data: expected one input path');
    if (!values.out) throw new UsageError('migrate-data: missing --out <dir>');
    const result = migrateData(input, values.out, { force: flags.has('force') });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(result.report);
    return;
  }

  if (command === 'decompile') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'backend', 'decompiler-jar', 'remapper-jar', 'mappings', 'usage', 'written-permission'],
      boolean: ['include-libraries', 'accept-responsibility', 'force', 'json'],
    });
    const input = requireInput(positional, 'decompile');
    if (positional.length > 1) throw new UsageError('decompile: expected one input path');
    if (!values.out) throw new UsageError('decompile: missing --out <dir>');
    if (values.backend !== undefined && !DECOMPILE_BACKENDS.includes(String(values.backend).trim().toLowerCase())) {
      throw new UsageError(`decompile: --backend must be ${DECOMPILE_BACKENDS.join(', ')}`);
    }
    if (values.usage !== undefined && !TRANSPILE_USAGES.includes(String(values.usage).trim().toLowerCase())) {
      throw new UsageError(`decompile: --usage must be ${TRANSPILE_USAGES.join(' or ')}`);
    }
    const result = decompileMod(input, values.out, {
      backend: values.backend ? String(values.backend).trim().toLowerCase() : 'auto',
      decompilerJar: values['decompiler-jar'] ?? null,
      remapperJar: values['remapper-jar'] ?? null,
      mappings: values.mappings ?? null,
      includeLibraries: flags.has('include-libraries'),
      usage: values.usage ? String(values.usage).trim().toLowerCase() : null,
      acceptResponsibility: flags.has('accept-responsibility'),
      writtenPermission: values['written-permission'] ?? false,
      force: flags.has('force'),
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(decompileToText(result));
    if (result.status !== 'decompiled' && result.status !== 'opted-out') process.exitCode = 1;
    return;
  }

  if (command === 'transpile') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'target', 'usage', 'written-permission', 'horizon-commit', 'mixins-commit', 'backend', 'decompiler-jar', 'remapper-jar', 'mappings'],
      boolean: ['accept-responsibility', 'opt-out', 'gate-only', 'force', 'json', 'decompile', 'include-libraries'],
    });
    const input = requireInput(positional, 'transpile');
    if (positional.length > 1) throw new UsageError('transpile: expected one input path');
    if (values.target !== undefined && !TRANSPILE_TARGETS.includes(String(values.target).trim().toLowerCase())) {
      throw new UsageError(`transpile: --target must be ${TRANSPILE_TARGETS.join(', ')}`);
    }
    if (values.backend !== undefined && !DECOMPILE_BACKENDS.includes(String(values.backend).trim().toLowerCase())) {
      throw new UsageError(`transpile: --backend must be ${DECOMPILE_BACKENDS.join(', ')}`);
    }
    if (values.usage !== undefined && !TRANSPILE_USAGES.includes(String(values.usage).trim().toLowerCase())) {
      throw new UsageError(`transpile: --usage must be ${TRANSPILE_USAGES.join(' or ')}`);
    }
    const gateOnly = flags.has('gate-only');
    const optOut = flags.has('opt-out');
    if (!gateOnly && !optOut && !values.out) {
      throw new UsageError('transpile: missing --out <dir>');
    }
    const result = transpileMod(input, values.out ?? null, {
      target: values.target ?? 'auto',
      decompile: flags.has('decompile'),
      backend: values.backend ? String(values.backend).trim().toLowerCase() : 'auto',
      decompilerJar: values['decompiler-jar'] ?? null,
      remapperJar: values['remapper-jar'] ?? null,
      mappings: values.mappings ?? null,
      includeLibraries: flags.has('include-libraries'),
      usage: values.usage ?? null,
      acceptResponsibility: flags.has('accept-responsibility'),
      optOut,
      writtenPermission: values['written-permission'] ?? false,
      gateOnly,
      force: flags.has('force'),
      horizonCommit: values['horizon-commit'] ?? null,
      mixinsCommit: values['mixins-commit'] ?? null,
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(transpileToText(result));
    if (result.status === 'blocked') process.exitCode = 1;
    return;
  }

  if (command === 'auto-port') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'target', 'usage', 'written-permission', 'horizon-commit', 'mixins-commit', 'backend', 'decompiler-jar', 'remapper-jar', 'mappings', 'cargo', 'max-iterations'],
      boolean: ['modpack', 'accept-responsibility', 'force', 'json', 'decompile', 'include-libraries', 'skip-compile-fix', 'check-sdk'],
    });
    const input = requireInput(positional, 'auto-port');
    if (positional.length > 1) throw new UsageError('auto-port: expected one input path');
    if (!values.out) throw new UsageError('auto-port: missing --out <dir>');
    if (values.target !== undefined && !TRANSPILE_TARGETS.includes(String(values.target).trim().toLowerCase())) {
      throw new UsageError(`auto-port: --target must be ${TRANSPILE_TARGETS.join(', ')}`);
    }
    if (values.backend !== undefined && !DECOMPILE_BACKENDS.includes(String(values.backend).trim().toLowerCase())) {
      throw new UsageError(`auto-port: --backend must be ${DECOMPILE_BACKENDS.join(', ')}`);
    }
    if (values.usage !== undefined && !TRANSPILE_USAGES.includes(String(values.usage).trim().toLowerCase())) {
      throw new UsageError(`auto-port: --usage must be ${TRANSPILE_USAGES.join(' or ')}`);
    }
    const maxIterations = values['max-iterations'] !== undefined ? Number.parseInt(values['max-iterations'], 10) : undefined;
    if (maxIterations !== undefined && (!Number.isInteger(maxIterations) || maxIterations < 1)) {
      throw new UsageError('auto-port: --max-iterations must be a positive integer');
    }
    const opts = {
      target: values.target ?? 'auto',
      decompile: flags.has('decompile'),
      backend: values.backend ? String(values.backend).trim().toLowerCase() : 'auto',
      decompilerJar: values['decompiler-jar'] ?? null,
      remapperJar: values['remapper-jar'] ?? null,
      mappings: values.mappings ?? null,
      includeLibraries: flags.has('include-libraries'),
      usage: values.usage ?? null,
      acceptResponsibility: flags.has('accept-responsibility'),
      writtenPermission: values['written-permission'] ?? false,
      force: flags.has('force'),
      horizonCommit: values['horizon-commit'] ?? null,
      mixinsCommit: values['mixins-commit'] ?? null,
      skipCompileFix: flags.has('skip-compile-fix'),
      checkSdk: flags.has('check-sdk'),
      cargoPath: values.cargo ?? undefined,
      maxIterations,
    };
    const result = flags.has('modpack')
      ? autoPortModpack(input, values.out, opts)
      : autoPortMod(input, values.out, opts);
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(autoPortToText(result));
    if (result.status === 'blocked') process.exitCode = 1;
    return;
  }

  if (command === 'shader') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'id', 'usage', 'naga', 'horizon-shader'],
      boolean: ['accept-responsibility', 'json'],
    });
    const sub = positional[0];
    const target = positional[1];
    if (!sub) throw new UsageError('shader: missing subcommand (inspect|validate|convert|check|parity)');
    if (!target) throw new UsageError(`shader ${sub}: missing <path>`);
    if (sub === 'inspect') {
      const inspection = inspectShaderPack(target);
      const classification = classifyShaderPack(inspection);
      const result = { inspection, classification };
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Shader pack: ${inspection.format} (${classification.label}, score=${classification.score})\n`);
      return;
    }
    if (sub === 'validate') {
      const result = validateHshaderLayout(target);
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(hshaderLayoutToText(result));
      if (!result.valid) process.exitCode = 1;
      return;
    }
    if (sub === 'check') {
      const result = runHorizonShaderCommand('check', target, { horizonShaderBin: values['horizon-shader'] ?? null });
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`horizon-shader check: ${result.status} (${result.detail})\n`);
      if (result.status !== 'passed') process.exitCode = 1;
      return;
    }
    if (sub === 'convert') {
      if (!values.out) throw new UsageError('shader convert: missing --out <dir>');
      const result = convertShaderPack(target, values.out, {
        id: values.id ?? undefined,
        usage: values.usage ?? null,
        acceptResponsibility: flags.has('accept-responsibility'),
        nagaBin: values.naga ?? null,
      });
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Shader convert: ${result.status} (${result.conversionStatus})\n`);
      if (result.status === 'blocked') process.exitCode = 1;
      return;
    }
    if (sub === 'parity') {
      const inspection = inspectShaderPack(target);
      const plan = createShaderParityPlan(inspection, null);
      if (flags.has('json')) emitJson(plan);
      else process.stdout.write(parityPlanToText(plan));
      return;
    }
    throw new UsageError(`shader: unknown subcommand "${sub}"`);
  }

  if (command === 'resourcepack') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'target-format', 'usage', 'written-permission', 'validate-with'],
      boolean: ['auto-stream-sounds', 'force', 'accept-responsibility', 'use-ffprobe', 'json'],
    });
    const sub = positional[0];
    const target = positional[1];
    if (!sub) throw new UsageError('resourcepack: missing subcommand (inspect|validate|migrate|parity)');
    if (!target) throw new UsageError(`resourcepack ${sub}: missing <path>`);
    if (sub === 'inspect') {
      const inspection = inspectResourcePack(target);
      const classification = classifyResourcePack(inspection);
      const result = { inspection, classification };
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Resource pack: ${inspection.name} (${classification.verdict}, score=${classification.score})\n`);
      return;
    }
    if (sub === 'validate') {
      const budget = validateResourcePackBudgets(target, { useFfprobe: flags.has('use-ffprobe') });
      const shaders = auditResourcePackShaders(target, { validateWith: values['validate-with'] ?? null });
      const result = { budget, shaders };
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Resource pack validate: budget=${budget.status} (errors=${budget.summary.errorCount}, warnings=${budget.summary.warningCount}), shaders=${shaders.status}\n`);
      if (!budget.valid || shaders.status === 'failed') process.exitCode = 1;
      return;
    }
    if (sub === 'migrate') {
      if (!values.out) throw new UsageError('resourcepack migrate: missing --out <dir>');
      const targetFormat = values['target-format'] ? Number.parseInt(values['target-format'], 10) : undefined;
      const result = migrateResourcePack(target, values.out, {
        targetFormat: Number.isInteger(targetFormat) ? targetFormat : undefined,
        autoStreamSounds: flags.has('auto-stream-sounds'),
        force: flags.has('force'),
        usage: values.usage ?? null,
        acceptResponsibility: flags.has('accept-responsibility'),
        writtenPermission: values['written-permission'] ?? null,
      });
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(resourcepackMigrationToText(result));
      if (result.status === 'blocked') process.exitCode = 1;
      return;
    }
    if (sub === 'parity') {
      const inspection = inspectResourcePack(target);
      const budget = validateResourcePackBudgets(target);
      const plan = createResourcePackParityPlan(inspection, budget, null);
      if (flags.has('json')) emitJson(plan);
      else process.stdout.write(parityPlanToText(plan));
      return;
    }
    throw new UsageError(`resourcepack: unknown subcommand "${sub}"`);
  }

  if (command === 'datapack') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'backend', 'id', 'name', 'version', 'usage', 'written-permission'],
      boolean: ['force', 'accept-responsibility', 'json'],
    });
    const sub = positional[0];
    const target = positional[1];
    if (!sub) throw new UsageError('datapack: missing subcommand (inspect|upgrade|package|parity)');
    if (!target) throw new UsageError(`datapack ${sub}: missing <path>`);
    if (sub === 'inspect') {
      const inspection = inspectDataPack(target);
      const classification = classifyDataPack(inspection);
      const result = { inspection, classification };
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Data pack: ${inspection.source.name} (${classification.label}, score=${classification.score}, era=${inspection.schemaEra})\n`);
      return;
    }
    if (sub === 'upgrade') {
      if (!values.out) throw new UsageError('datapack upgrade: missing --out <dir>');
      const backend = values.backend ?? 'builtin';
      if (!['builtin', 'horizon-cli', 'auto'].includes(backend)) {
        throw new UsageError(`datapack upgrade: invalid --backend "${backend}" (builtin|horizon-cli|auto)`);
      }
      let result;
      if (backend === 'horizon-cli') {
        result = runHorizonDatapackUpgrade(target, values.out, { force: flags.has('force') });
        if (flags.has('json')) emitJson(result);
        else process.stdout.write(`Data pack upgrade (horizon-cli): status=${result.status} (${result.detail})\n`);
        if (result.status !== 'passed') process.exitCode = 1;
        return;
      }
      if (backend === 'auto') {
        const cliRes = runHorizonDatapackUpgrade(target, values.out, { force: flags.has('force') });
        if (cliRes.status === 'passed') {
          if (flags.has('json')) emitJson(cliRes);
          else process.stdout.write(`Data pack upgrade (horizon-cli): status=passed (${cliRes.detail})\n`);
          return;
        }
      }
      result = upgradeDataPack(target, values.out, {
        force: flags.has('force'),
        usage: values.usage ?? null,
        acceptResponsibility: flags.has('accept-responsibility'),
        writtenPermission: values['written-permission'] ?? null,
      });
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(datapackUpgradeToText(result));
      if (result.status === 'blocked') process.exitCode = 1;
      return;
    }
    if (sub === 'package') {
      if (!values.out) throw new UsageError('datapack package: missing --out <dir>');
      const result = packageDataPackAsHmod(target, values.out, {
        id: values.id ?? undefined,
        name: values.name ?? undefined,
        version: values.version ?? undefined,
        force: flags.has('force'),
        usage: values.usage ?? null,
        acceptResponsibility: flags.has('accept-responsibility'),
        writtenPermission: values['written-permission'] ?? null,
      });
      if (flags.has('json')) emitJson(result);
      else process.stdout.write(`Data pack package: status=${result.status}${result.modId ? ` modId=${result.modId}` : ''}\n`);
      if (result.status !== 'packaged') process.exitCode = 1;
      return;
    }
    if (sub === 'parity') {
      const inspection = inspectDataPack(target);
      const plan = createDataPackParityPlan(inspection, null);
      if (flags.has('json')) emitJson(plan);
      else process.stdout.write(parityPlanToText(plan));
      return;
    }
    throw new UsageError(`datapack: unknown subcommand "${sub}"`);
  }

  if (command === 'upgrade-mc') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'from-mc', 'target-horizon', 'usage', 'written-permission'],
      boolean: ['json', 'accept-responsibility', 'force', 'allow-unstable', 'emit-handoff'],
    });
    const input = requireInput(positional, 'upgrade-mc');
    if (positional.length > 1) throw new UsageError('upgrade-mc: expected one input path');
    const result = upgradeHistoricalMod(input, values.out ?? null, {
      fromMc: values['from-mc'] ?? null,
      targetHorizon: values['target-horizon'] ?? null,
      usage: values.usage ?? null,
      acceptResponsibility: flags.has('accept-responsibility'),
      writtenPermission: values['written-permission'] ?? null,
      force: flags.has('force'),
      allowUnstable: flags.has('allow-unstable'),
      emitHandoff: flags.has('emit-handoff'),
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(upgradeHistoricalModToText(result));
    if (result.status === 'blocked') process.exitCode = 1;
    return;
  }

  if (command === 'audit-hmod-upgrade') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['target-horizon', 'old-surface', 'new-surface', 'uses', 'target-toolchain'],
      boolean: ['json', 'allow-unstable'],
    });
    const input = requireInput(positional, 'audit-hmod-upgrade');
    if (positional.length > 1) throw new UsageError('audit-hmod-upgrade: expected one input path');
    const result = auditHmodUpgrade(input, {
      targetHorizon: values['target-horizon'] ?? null,
      oldSurface: values['old-surface'] ? readJson(values['old-surface']) : null,
      newSurface: values['new-surface'] ? readJson(values['new-surface']) : null,
      uses: values.uses ? readJson(values.uses) : null,
      targetToolchain: values['target-toolchain'] ?? null,
      allowUnstable: flags.has('allow-unstable'),
    });
    if (flags.has('json')) emitJson(result);
    else {
      const lines = [
        `audit-hmod-upgrade: ${result.manifest.id ?? 'unknown'} -> ${result.target.target} (${result.target.reason})`,
        `retired: ${result.summary.retired}, warnings: ${result.summary.warnings}`,
        `surface hits: breakingRemoved=${result.summary.breakingRemoved} breakingChanged=${result.summary.breakingChanged} deprecatedEol=${result.summary.deprecatedEol} compatible=${result.summary.compatible}`,
      ];
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    return;
  }

  if (command === 'upgrade-hmod') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['out', 'target-horizon', 'target-api', 'target-horizon-commit', 'target-mixins-commit', 'target-sdk-pin', 'usage', 'written-permission'],
      boolean: ['json', 'keep-deprecated', 'accept-responsibility', 'force', 'allow-unstable', 'emit-handoff'],
    });
    const input = requireInput(positional, 'upgrade-hmod');
    if (positional.length > 1) throw new UsageError('upgrade-hmod: expected one input path');
    if (!values.out) throw new UsageError('upgrade-hmod: --out <dir> is required');
    const result = upgradeHmodCrate(input, values.out, {
      targetHorizon: values['target-horizon'] ?? null,
      targetApi: values['target-api'] ?? '0.2',
      targetHorizonCommit: values['target-horizon-commit'] ?? null,
      targetMixinsCommit: values['target-mixins-commit'] ?? null,
      targetSdkPin: values['target-sdk-pin'] ?? null,
      keepDeprecated: flags.has('keep-deprecated'),
      usage: values.usage ?? null,
      acceptResponsibility: flags.has('accept-responsibility'),
      writtenPermission: values['written-permission'] ?? null,
      force: flags.has('force'),
      allowUnstable: flags.has('allow-unstable'),
    });
    if (flags.has('emit-handoff') && result.conversionStatus !== 'blocked') {
      const audit = auditHmodUpgrade(input, {
        targetHorizon: values['target-horizon'] ?? null,
        allowUnstable: flags.has('allow-unstable'),
      });
      result.modernizeHandoff = buildHmodModernizeHandoff(audit, result);
    }
    if (flags.has('json')) emitJson(result);
    else {
      const lines = [
        `upgrade-hmod: ${result.conversionStatus} (mode: ${result.mode ?? 'blocked'})`,
        `rewritten files: ${result.filesRewritten.length}, applied rules: ${result.appliedRules.length}, handoff items: ${result.handoffItems.length}`,
      ];
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    if (result.conversionStatus === 'blocked') process.exitCode = 1;
    return;
  }

  if (command === 'compare-modprofile') {
    const { positional, values, flags } = parseOptions(rest, {
      value: ['threshold'],
      boolean: ['json'],
    });
    if (positional.length !== 2) throw new UsageError('compare-modprofile: expected <before.json> <after.json>');
    const threshold = values.threshold !== undefined ? Number(values.threshold) : null;
    if (threshold !== null && !Number.isFinite(threshold)) {
      throw new UsageError('compare-modprofile: --threshold must be a finite number');
    }
    const result = compareModProfiles(positional[0], positional[1], {
      regressionThresholdPct: threshold,
    });
    if (flags.has('json')) emitJson(result);
    else process.stdout.write(modProfileCompareToText(result));
    if (!result.summary.withinThreshold) process.exitCode = 1;
    return;
  }

  if (command === 'modernize-handoff-status') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    if (positional.length !== 2) throw new UsageError('modernize-handoff-status: expected <handoff.json> <workspace-dir>');
    const result = evaluateHmodModernizeProgress(positional[0], positional[1]);
    if (flags.has('json')) emitJson(result);
    else {
      process.stdout.write(`modernize-handoff-status: layoutValid=${result.layoutValid} remaining=${result.remainingItemsCount} parityAchieved=${result.parityAchieved}\n`);
    }
    return;
  }

  if (command === 'legacy-loader-handoff-status') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    if (positional.length !== 2) throw new UsageError('legacy-loader-handoff-status: expected <handoff.json> <workspace-dir>');
    const result = evaluateLegacyLoaderHandoffProgress(positional[0], positional[1]);
    if (flags.has('json')) emitJson(result);
    else {
      process.stdout.write(`legacy-loader-handoff-status: layoutValid=${result.layoutValid} remaining=${result.remainingItemsCount} parityAchieved=${result.parityAchieved}\n`);
    }
    return;
  }

  if (command === 'pack-handoff-status') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    if (positional.length !== 2) throw new UsageError('pack-handoff-status: expected <handoff.json> <workspace-dir>');
    const result = evaluateLegacyPackHandoffProgress(positional[0], positional[1]);
    if (flags.has('json')) emitJson(result);
    else {
      process.stdout.write(`pack-handoff-status: remaining=${result.remainingItemsCount} parityAchieved=${result.parityAchieved}\n`);
    }
    return;
  }

  if (command === 'shader-handoff-status') {
    const { positional, flags } = parseOptions(rest, { boolean: ['json'] });
    if (positional.length !== 2) throw new UsageError('shader-handoff-status: expected <handoff.json> <workspace-dir>');
    const result = evaluateLegacyShaderHandoffProgress(positional[0], positional[1]);
    if (flags.has('json')) emitJson(result);
    else {
      process.stdout.write(`shader-handoff-status: remaining=${result.remainingItemsCount} parityAchieved=${result.parityAchieved}\n`);
    }
    return;
  }

  if (command === 'upgrade-legacy-pack') {
    const { positional, flags, values } = parseOptions(rest, {
      boolean: ['json', 'accept-responsibility', 'force'],
      value: ['out', 'kind', 'target-horizon', 'license', 'usage', 'written-permission'],
    });
    if (positional.length !== 1) throw new UsageError('upgrade-legacy-pack: expected <input>');
    if (!values.out) throw new UsageError('upgrade-legacy-pack: missing --out <dir>');
    const result = upgradeLegacyPack(positional[0], values.out, {
      kind: values.kind ?? 'auto',
      targetHorizon: values['target-horizon'] ?? undefined,
      license: values.license ?? undefined,
      usage: values.usage ?? undefined,
      acceptResponsibility: flags.has('accept-responsibility'),
      writtenPermission: values['written-permission'] ?? undefined,
      force: flags.has('force'),
    });
    if (flags.has('json')) emitJson(result);
    else {
      process.stdout.write(`upgrade-legacy-pack: kind=${result.packKind} status=${result.status}\n`);
    }
    if (result.status === 'blocked') process.exitCode = 1;
    return;
  }

  throw new UsageError(`unknown command: ${command}`);
}

try {
  await run(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) {
    process.stderr.write(`horizon-port: ${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
  } else {
    process.stderr.write(`horizon-port: ${err.message}\n`);
    process.exitCode = 1;
  }
}
