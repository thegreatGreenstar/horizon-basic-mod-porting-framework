// Java to Horizon API mapping, hook mapping and mod classification.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { HOOK_CATALOG, HOOK_GROUPS, HOOK_SOURCE, HOOK_SUMMARY } from '../horizon-hooks.mjs';
import { asText, inspectMod } from './inspect.mjs';
import { CLASSIFICATION_KIND, RESULT_SCHEMA_VERSION, categorySummary, comparePaths, sortedObjectEntries, textField } from './shared.mjs';

export function entrypointEvidence(metadata) {
  const evidence = [];
  for (const [key, value] of sortedObjectEntries(metadata?.entrypoints)) {
    for (const entry of Array.isArray(value) ? value : [value]) {
      const text = typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? asText(entry.value ?? entry.class ?? entry.name)
          : null;
      if (text) evidence.push(`${metadata.manifestPath || metadata.loader || 'manifest'} entrypoints.${key}=${text}`);
    }
  }
  return evidence;
}

// Forge-family coremods are declared outside mods.toml. Record only the
// signatures that are actually present so a normal Forge mod is not blocked.
function eventList(inspection, kind) {
  const sourceEvents = (inspection.source?.events ?? []).filter((event) => event.kind === kind);
  const bytecodeEvents = (inspection.classes?.bytecode?.events ?? []).filter((event) => event.kind === kind);
  return [...sourceEvents, ...bytecodeEvents];
}

function signalList(inspection, kind) {
  const sourceSignals = (inspection.source?.signals ?? []).filter((signal) => signal.kind === kind);
  const bytecodeSignals = (inspection.classes?.bytecode?.signals ?? []).filter((signal) => signal.kind === kind);
  return [...sourceSignals, ...bytecodeSignals];
}

function importMatches(inspection, re) {
  return (inspection.source?.imports ?? []).filter((name) => re.test(name));
}

function eventEvidence(events) {
  return [...new Set(events.map((e) => (e.origin === 'bytecode' ? `${e.file} [bytecode] ${e.match}` : `${e.file}:${e.line} ${e.match}`)))].sort();
}

function signalEvidence(signals) {
  return [...new Set(signals.map((e) => (e.origin === 'bytecode' ? `${e.file} [bytecode] ${e.match}` : `${e.file}:${e.line} ${e.match}`)))].sort();
}

function importEvidence(imports) {
  return [...new Set(imports.map((name) => `import ${name}`))].sort();
}

const MAPPING_SOURCES = {
  'horizon-native': ['HORIZON-MANIFEST', 'HORIZON-CONTENT'],
  'loader-manifest': ['FABRIC-DOCS', 'QUILT-DOCS', 'FORGE-DOCS', 'NEOFORGE-DOCS', 'HORIZON-MANIFEST'],
  'java-source': ['HORIZON-HOOKS-DIR'],
  'kotlin-source': ['HORIZON-HOOKS-DIR'],
  'java-bytecode': ['HORIZON-HOOKS-DIR'],
  entrypoint: ['HORIZON-HOOKS', 'HORIZON-PHASES'],
  registry: ['HORIZON-CONTENT', 'HORIZON-PARTS', 'HORIZON-HOOKS-DIR'],
  'fabric-events': ['FABRIC-DOCS', 'HORIZON-HOOKS'],
  'neoforge-events': ['NEOFORGE-DOCS', 'HORIZON-HOOKS', 'HORIZON-NEOFORGE'],
  commands: ['HORIZON-COMMANDS', 'HORIZON-HOOKS'],
  networking: ['HORIZON-HOOKS'],
  config: ['HORIZON-HOOKS'],
  keybind: ['HORIZON-HOOKS'],
  render: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
  mixin: ['HORIZON-NATIVE-MIXINS', 'HORIZON-NATIVE', 'MIXIN-WIKI'],
  'access-widener': ['HORIZON-MANIFEST', 'HORIZON-NATIVE-MIXINS'],
  reflection: ['HORIZON-HOOKS-DIR'],
  'sodium-optifine': ['HORIZON-HOOKS-DIR'],
  'coremod-asm': ['HORIZON-NATIVE-MIXINS', 'HORIZON-HOOKS'],
  'forge-legacy-api': ['FORGE-LEGACY-DOCS', 'HORIZON-PARTS', 'HORIZON-HOOKS'],
  'liteloader-api': ['LITELOADER', 'HORIZON-HOOKS'],
  'rift-api': ['FABRICATED-RIFT', 'HORIZON-PARTS', 'HORIZON-HOOKS'],
  'risugami-modloader-api': ['HORIZON-CONTENT', 'HORIZON-PARTS', 'HORIZON-HOOKS'],
  'base-edit-jar': ['HORIZON-HOOKS'],
  'bukkit-paper-events': ['PAPER-PLUGINS', 'HORIZON-PAPER-PARITY', 'HORIZON-HOOKS'],
  'sponge-events': ['SPONGE-DOCS', 'HORIZON-HOOKS'],
  'jni-native': ['HORIZON-NATIVE'],
  'jvm-internals': ['HORIZON-NATIVE'],
  'content-assets': ['HORIZON-CONTENT'],
  'content-data': ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
};

// Canonical orders keep hook semantics arrays deterministic no matter how a
// caller wrote them.
const HOOK_KIND_ORDER = ['collection', 'cancellable', 'listener', 'replacement'];
const HOOK_CONTRACT_ORDER = ['cancel', 'collect', 'listen', 'replace'];

const DEFAULT_DATA_MIGRATION = {
  schema: 'horizon-api-0.2',
  action: 'validate-or-migrate',
  sourceRoot: 'data/<namespace>/<category>/',
  horizonRoot: 'data/<namespace>/horizon/<category>/',
  sources: ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
};

function orderedUnique(values, order) {
  const set = new Set(values ?? []);
  const known = order.filter((value) => set.has(value));
  const rest = [...set].filter((value) => !order.includes(value)).sort(comparePaths);
  return [...known, ...rest];
}

// Hook semantics flags are yes, no, mixed or unknown. Unknown is kept
// explicit so a plan never turns an unchecked hook family into a false claim.
function semanticsFlag(value) {
  if (value === true) return 'yes';
  if (value === false) return 'no';
  return ['yes', 'no', 'mixed', 'unknown'].includes(value) ? value : 'unknown';
}

export function normalizeHookSemantics(semantics = {}) {
  return {
    kinds: orderedUnique(semantics.kinds, HOOK_KIND_ORDER),
    contracts: orderedUnique(semantics.contracts, HOOK_CONTRACT_ORDER),
    cancellable: semanticsFlag(semantics.cancellable),
    priority: semanticsFlag(semantics.priority),
    receiveCancelled: semanticsFlag(semantics.receiveCancelled),
    out: [...new Set(semantics.out ?? [])].sort(comparePaths),
    sources: [...new Set(semantics.sources ?? [])].sort(comparePaths),
  };
}

export function normalizeDataMigration(meta = {}) {
  return {
    schema: textField(meta.schema) ?? DEFAULT_DATA_MIGRATION.schema,
    action: textField(meta.action) ?? DEFAULT_DATA_MIGRATION.action,
    sourceRoot: textField(meta.sourceRoot) ?? DEFAULT_DATA_MIGRATION.sourceRoot,
    horizonRoot: textField(meta.horizonRoot) ?? DEFAULT_DATA_MIGRATION.horizonRoot,
    sources: [...new Set(meta.sources ?? DEFAULT_DATA_MIGRATION.sources)].sort(comparePaths),
  };
}

function mechanicsValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

export function normalizeMechanics(mechanics) {
  if (mechanics == null) return [];
  if (!Array.isArray(mechanics)) throw new TypeError('mechanics must be an array of { name, group, value, unit, source } objects');
  const seen = new Set();
  const rows = [];
  mechanics.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new TypeError(`mechanics[${index}] must be an object`);
    }
    const name = textField(entry.name);
    const group = textField(entry.group);
    const unit = textField(entry.unit);
    const source = textField(entry.source);
    const value = mechanicsValue(entry.value);
    const missing = [
      name ? null : 'name',
      group ? null : 'group',
      value === null ? 'value' : null,
      unit ? null : 'unit',
      source ? null : 'source',
    ].filter(Boolean);
    if (missing.length) throw new TypeError(`mechanics[${index}] is missing ${missing.join(', ')}`);
    const key = JSON.stringify([group, name, value, unit, source]);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ group, name, value, unit, source });
  });
  return rows.sort((a, b) => comparePaths(a.group, b.group)
    || comparePaths(a.name, b.name)
    || comparePaths(a.source, b.source)
    || comparePaths(String(a.value), String(b.value))
    || comparePaths(a.unit, b.unit));
}

// Java injector names overlap some native mixin kind names, but the pinned
// native-route pages describe no one-to-one mapping. These are candidates for
// guidance only and are labelled that way in mapping evidence.
function nativeMixinCandidate(injector) {
  if (injector.kind === 'Inject') {
    if (injector.at === 'HEAD') return 'HEAD';
    if (injector.at === 'RETURN' || injector.at === 'TAIL') return 'RETURN';
    if (injector.at === 'INVOKE') return 'BEFORE_CALL/AFTER_CALL';
    return null;
  }
  return {
    Redirect: 'WRAP_OPERATION',
    ModifyArg: 'MODIFY_ARG',
    ModifyArgs: 'MODIFY_ARGS',
    ModifyVariable: 'MODIFY_VARIABLE',
    ModifyConstant: 'MODIFY_CONSTANT',
    Overwrite: 'OVERWRITE',
    WrapOperation: 'WRAP_OPERATION',
    WrapWithCondition: 'WRAP_OPERATION',
  }[injector.kind] ?? null;
}

const API_MAP = [
  {
    id: 'horizon-native',
    category: 'metadata',
    java: 'Horizon .hmod manifest',
    horizon: 'horizon-mod.toml (already a Horizon package)',
    status: 'supported',
    requirement: 'Verify the existing Horizon package manifest and content inventory.',
    verification: 'Run cargo horizon-mod check on the .hmod and compare the manifest fields with this report.',
    notes: 'This input is already a Horizon package. No JVM loader conversion is needed.',
    detect: (ins) => (ins.metadata?.loader === 'horizon'
      ? { count: 1, evidence: [ins.metadata.manifestPath || 'horizon-mod.toml'] }
      : null),
  },
  {
    id: 'loader-manifest',
    category: 'metadata',
    java: 'Fabric / Quilt / Forge / NeoForge manifest',
    horizon: 'horizon-mod.toml (api = "0.2") with ported_from metadata',
    status: 'supported',
    requirement: 'Create horizon-mod.toml with id, name, version, license, side and ported_from fields.',
    verification: 'Inspect horizon-mod.toml and run cargo horizon-mod check <file.hmod> --json.',
    notes: 'The JVM loader metadata is not carried over. It is translated into a Horizon manifest scaffold.',
    detect: (ins) => {
      const loader = ins.metadata?.loader;
      if (!['fabric', 'quilt', 'forge', 'neoforge'].includes(loader)) return null;
      return { count: 1, evidence: [ins.metadata.manifestPath || `${loader} manifest`] };
    },
  },
  {
    id: 'java-source',
    category: 'code',
    java: 'Java source (JVM mod code)',
    horizon: 'Rust crate using horizon-mod-api (crate mod_api), rewritten clean-room',
    status: 'partial',
    requirement: 'Reimplement the mod behaviour in Rust using horizon-mod-api; do not translate Java code verbatim.',
    verification: 'Show the Rust implementation and a scenario test or log proving the mapped behaviour matches the original.',
    notes: 'Horizon runs Rust mods only. Source inspection is for requirements when the licence permits. Closed-source or unlicensed mods use black-box observation.',
    detect: (ins) => {
      const n = ins.source?.javaFiles ?? 0;
      return n > 0 ? { count: n, evidence: [`${n} .java source file(s)`] } : null;
    },
  },
  {
    id: 'kotlin-source',
    category: 'code',
    java: 'Kotlin source (JVM mod code)',
    horizon: 'Rust crate using horizon-mod-api, rewritten clean-room',
    status: 'partial',
    requirement: 'Recover the Kotlin mod behaviour and reimplement it in Rust.',
    verification: 'Show the Rust implementation and behaviour evidence matching the original mod.',
    notes: 'Horizon has no JVM or Kotlin runtime.',
    detect: (ins) => {
      const n = ins.source?.kotlinFiles ?? 0;
      return n > 0 ? { count: n, evidence: [`${n} .kt source file(s)`] } : null;
    },
  },
  {
    id: 'java-bytecode',
    category: 'code',
    java: 'Compiled Java bytecode (.class only)',
    horizon: 'Rust rewrite from decompilation or black-box observation, under clean-room rules',
    status: 'partial',
    requirement: 'Recover behaviour from compiled classes and reimplement it in Rust without copying code.',
    verification: 'Record the decompilation or observation method and scenario tests that cover the recovered behaviour.',
    notes: 'No source files were found. Use runtime observation or decompilation only where the licence allows it.',
    detect: (ins) => {
      const n = ins.classes?.total ?? 0;
      const java = ins.source?.javaFiles ?? 0;
      if (n <= 0 || java > 0) return null;
      return { count: n, evidence: [`${n} .class file(s) in ${Object.keys(ins.classes?.byPackage ?? {}).length} package(s)`] };
    },
  },
  {
    id: 'entrypoint',
    category: 'lifecycle',
    java: 'Mod initializer / entrypoint (ModInitializer, @EventBusSubscriber, etc.)',
    horizon: '`#[mod_api::horizon_mod] impl Hooks` and `Hooks::register(Registrar)`',
    status: 'partial',
    requirement: 'Recreate the mod entrypoint as a Horizon Hooks implementation and move registration into Hooks::register.',
    verification: 'Build the .hmod, run cargo horizon-mod check --json, and show the entrypoint hook executing in a server or client log.',
    notes: 'Entrypoint interfaces are JVM specific. Map lifecycle work to Horizon load phases: Packages, Registration, Setup, Config, World.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'no',
      priority: 'unknown',
      receiveCancelled: 'no',
      sources: ['HORIZON-HOOKS', 'HORIZON-PHASES'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'entrypoint');
      const imports = importMatches(ins, /\b(ModInitializer|ClientModInitializer|DedicatedServerModInitializer|PreLaunchEntrypoint|QuiltModInitializer|ModLoadingContext)\b/);
      const manifest = entrypointEvidence(ins.metadata);
      const evidence = [...manifest, ...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'registry',
    category: 'registries',
    java: 'Registry APIs (Registry.register, Registries, DeferredRegister, BlockEntityType, EntityType)',
    horizon: 'Content JSON under data/<id>/horizon/ or Registrar plus BlockPart / ItemPart / EntityPart',
    status: 'partial',
    requirement: 'Register blocks, items, entities and block entities through Horizon content JSON or Hooks::register using Parts.',
    verification: 'Show registered ids in the Horizon registry and a scenario test that places or uses each registered object.',
    notes: 'Pure content mods can use data-driven JSON. Native mods use Registrar and Part traits.',
    detect: (ins) => {
      const events = eventList(ins, 'registry');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'fabric-events',
    category: 'events',
    java: 'Fabric API events and callbacks',
    horizon: 'Hooks trait listeners, with priority and cancellation where applicable',
    status: 'partial',
    requirement: 'Map each Fabric event callback to the matching Horizon Hook listener with equivalent cancellation and ordering.',
    verification: 'Run a scenario that triggers the original event and show the mapped Hook firing with the same observable effect.',
    notes: 'Horizon hooks are typed listener, cancellable, replacement and collection kinds. See docs/modding/src/concepts/hooks-and-the-host.md.',
    hookSemantics: {
      kinds: ['cancellable', 'listener'],
      contracts: ['cancel', 'listen'],
      cancellable: 'mixed',
      priority: 'yes',
      receiveCancelled: 'yes',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'fabric-event');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'neoforge-events',
    category: 'events',
    java: 'Forge / NeoForge event bus handlers',
    horizon: 'Hooks trait listeners and #[listener(priority, receive_cancelled)]',
    status: 'partial',
    requirement: 'Map Forge or NeoForge event handlers to Horizon Hook listeners by event name and semantics.',
    verification: 'Show each mapped Hook firing in a scenario test with equivalent observable behaviour.',
    notes: 'The Java event bus does not exist on Horizon. Forge/NeoForge event names map to Hooks by name, not by shared runtime.',
    hookSemantics: {
      kinds: ['cancellable', 'listener'],
      contracts: ['cancel', 'listen'],
      cancellable: 'mixed',
      priority: 'yes',
      receiveCancelled: 'yes',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR', 'HORIZON-NEOFORGE'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'neoforge-event');
      const imports = importMatches(ins, /\b(net\.minecraftforge\.event|net\.minecraftforge\.eventbus|net\.neoforged\.bus|net\.neoforged\.neoforge\.event)\b/);
      const evidence = [...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'commands',
    category: 'commands',
    java: 'Brigadier / command registration callbacks',
    horizon: 'Hooks::register_commands and #[command] typed server commands',
    status: 'partial',
    requirement: 'Recreate each command with its arguments, permissions and output using Horizon server commands.',
    verification: 'Run the command in a test server and record its output and argument errors.',
    notes: 'Horizon supports typed server commands through register_commands or #[command].',
    detect: (ins) => {
      const events = eventList(ins, 'command');
      const imports = importMatches(ins, /\b(brigadier|CommandRegistrationCallback|CommandDispatcher|LiteralArgumentBuilder)\b/);
      const evidence = [...eventEvidence(events), ...importEvidence(imports)];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'networking',
    category: 'networking',
    java: 'Fabric / Forge / NeoForge packet and payload APIs',
    horizon: 'Typed PayloadCodec payloads or raw play packets',
    status: 'partial',
    requirement: 'Reimplement each packet channel using Horizon typed payloads or raw play packet handling.',
    verification: 'Run client and server together and show a payload round trip with matching decoded values.',
    notes: 'There is no shared Java channel registry. Define the payload schema in Rust and test both sides.',
    detect: (ins) => {
      const events = eventList(ins, 'network');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'config',
    category: 'config',
    java: 'YACL / Cloth Config / custom config screens and config managers',
    horizon: 'Hooks::register_configs, register_setting and Horizon mod config files',
    status: 'partial',
    requirement: 'Recreate configuration values, defaults and reload behaviour with Horizon config hooks.',
    verification: 'Change a setting, reload, and show the new value takes effect in a scenario test.',
    notes: 'Settings are stored under horizon-mods/.horizon-mod-data/<id>/ by Horizon.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'config');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'keybind',
    category: 'input',
    java: 'KeyMapping / KeyBinding / KeyBindingHelper',
    horizon: 'Horizon client input hooks',
    status: 'partial',
    requirement: 'Recreate key bindings and input handling through Horizon client hooks.',
    verification: 'Show the key action triggering the mapped behaviour in a client test or recorded scenario.',
    notes: 'Java key mapping APIs are not available. Confirm client-side hook support in the pinned Horizon build.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'keybind');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'render',
    category: 'rendering',
    java: 'GuiGraphics / PoseStack / RenderType / RenderSystem and render callbacks',
    horizon: 'Horizon client hooks, register_entity_renderers and register_render_pipelines',
    status: 'partial',
    requirement: 'Rewrite rendering and HUD work against Horizon client render hooks and pipelines.',
    verification: 'Record a client screenshot or render log from the same scene showing the expected visual result.',
    notes: 'Horizon rendering is Rust only. Rendering hooks change between Horizon builds, so check the pinned commit.',
    hookSemantics: {
      kinds: ['listener'],
      contracts: ['listen'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
    },
    detect: (ins) => {
      const events = eventList(ins, 'render');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'mixin',
    category: 'mixins',
    java: 'Sponge / Fabric / NeoForge Mixin classes, injectors and mixin configs',
    horizon: 'Rewrite as Hooks listeners first; only a native mod may use [[native.mixin]], pinned to the exact Horizon and horizon-mixins commits',
    status: 'partial',
    requirement: 'Replace each mixin injection with an equivalent Hooks listener, or a pinned native mixin when no hook fits, preserving the original target behaviour.',
    verification: 'Show the target scenario behaving identically and record the exact Horizon commit for any native mixin.',
    notes: 'There is no Java Mixin runtime. Native mods are unsandboxed and run with the player\'s rights, so [[native.mixin]] is a last resort. Java injectors have no documented one-to-one native kind mapping.',
    hookSemantics: {
      kinds: ['listener', 'replacement'],
      contracts: ['listen', 'replace'],
      cancellable: 'unknown',
      priority: 'yes',
      receiveCancelled: 'unknown',
      sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR', 'HORIZON-NATIVE-MIXINS'],
    },
    detect: (ins) => {
      const annotations = ins.source?.annotations?.mixin ?? [];
      const injectors = ins.source?.annotations?.injectors ?? [];
      const bytecodeAnnotations = ins.classes?.bytecode?.annotations?.mixin ?? [];
      const bytecodeInjectors = ins.classes?.bytecode?.annotations?.injectors ?? [];
      const configs = ins.mixins ?? [];
      const configMixins = configs.flatMap((config) => (config.mixins ?? []).map((m) => ({
        config: config.path,
        name: m.name,
        env: m.env,
      })));
      if (!annotations.length && !injectors.length && !bytecodeAnnotations.length && !bytecodeInjectors.length && !configMixins.length) return null;
      const evidence = [
        ...annotations.map((a) => `${a.file}:${a.line} @Mixin(${a.target})`),
        ...injectors.map((i) => `${i.file}:${i.line} @${i.kind}${i.methods.length ? ` method=${i.methods.join('|')}` : ''}${i.at ? ` at=${i.at}` : ''}${i.atTarget ? ` target=${i.atTarget}` : ''} -> Hooks first; native candidate ${nativeMixinCandidate(i) ?? 'not documented'} only if pinned`),
        ...bytecodeAnnotations.map((a) => `${a.file} [bytecode] @Mixin`),
        ...bytecodeInjectors.map((i) => `${i.file} [bytecode] @${i.kind}`),
        ...configs.map((c) => `${c.path}${c.package ? ` package=${c.package}` : ''}${(c.mixins ?? []).length ? ` targets=${c.mixins.map((m) => m.name).join(',')}` : ''}`),
      ];
      const count = annotations.length + injectors.length + bytecodeAnnotations.length + bytecodeInjectors.length || configMixins.length;
      return { count, evidence };
    },
  },
  {
    id: 'access-widener',
    category: 'access',
    java: 'Fabric / Quilt access widener or Forge / NeoForge access transformer',
    horizon: 'Rewrite access through Hooks or pinned native mixin; no Java access widener or access transformer is loaded',
    status: 'partial',
    requirement: 'Replace widened or transformed access with public Horizon APIs, Hooks or a pinned native mixin.',
    verification: 'Build the port and show the formerly widened behaviour working without a Java access widener or access transformer.',
    notes: 'Horizon does not load Fabric or Quilt access widener files or Forge and NeoForge access transformers.',
    detect: (ins) => {
      const events = eventList(ins, 'accesswidener');
      const manifest = [
        ins.metadata?.accessWidener ? `metadata accessWidener=${ins.metadata.accessWidener}` : null,
        ins.metadata?.accessTransformer ? `metadata accessTransformer=${ins.metadata.accessTransformer}` : null,
      ].filter(Boolean);
      const evidence = [...eventEvidence(events), ...manifest];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'reflection',
    category: 'reflection',
    java: 'Java reflection and dynamic class lookup',
    horizon: 'Explicit Rust types, traits and data-driven registries',
    status: 'unsupported',
    requirement: 'Replace reflection and dynamic class lookup with compile-time Rust references or explicit registry data.',
    verification: 'Show the replacement code and a scenario test covering the formerly reflective behaviour.',
    notes: 'JVM reflection has no direct Horizon equivalent. This is a rewrite task, not a runtime blocker.',
    detect: (ins) => {
      const signals = signalList(ins, 'reflection');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'sodium-optifine',
    category: 'rendering',
    java: 'Sodium / Embeddium / Iris / OptiFine-specific integration',
    horizon: 'Rewrite using Horizon client render hooks and pipelines; drop Java-only integration',
    status: 'unsupported',
    requirement: 'Remove Java-only renderer integration and reimplement required visual behaviour with Horizon render hooks.',
    verification: 'Record a Horizon client scenario showing the required visual behaviour without the Java renderer mod.',
    notes: 'These Java renderer mods do not load on Horizon. A mod may not need the integration after porting.',
    detect: (ins) => {
      const events = eventList(ins, 'sodium');
      if (!events.length) return null;
      return { count: events.length, evidence: eventEvidence(events) };
    },
  },
  {
    id: 'coremod-asm',
    category: 'blocker',
    java: 'JVM coremod / ASM / ModLauncher bytecode transformation',
    horizon: 'No equivalent; redesign as Hooks or a pinned native mixin',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JVM bytecode transformation with Hooks or a pinned native mixin, then verify the changed behaviour.',
    verification: 'Show the redesigned code and a scenario test covering every transformed target.',
    notes: 'Blocking for baseline scaffolding: Horizon has no JVM bytecode transformation runtime. Raised only when a coremod, ASM or ModLauncher signature is observed.',
    detect: (ins) => {
      const signals = signalList(ins, 'coremod-asm');
      const imports = importMatches(ins, /\b(org\.objectweb\.asm|cpw\.mods\.modlauncher|IClassTransformer|ILaunchPluginService|ITransformationService|IFMLLoadingPlugin|FMLCorePlugin)\b/);
      const metadata = (ins.metadata?.coreMods ?? []).map((entry) => `metadata coremod=${entry}`);
      const transformers = (ins.metadata?.classTransformers ?? []).map((entry) => `metadata classTransformer=${entry}`);
      const evidence = [...signalEvidence(signals), ...importEvidence(imports), ...metadata, ...transformers];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'forge-legacy-api',
    category: 'api',
    java: 'Legacy Forge / FML 1.3-1.12.2 API (GameRegistry, OreDictionary, SimpleNetworkWrapper, CommandBase)',
    horizon: 'Scrap EOL FML shims; lower to Horizon content JSON, Parts, Hooks, PayloadCodec and #[command]',
    status: 'partial',
    blocking: false,
    requirement: 'Drop cpw.mods.fml / FMLCommonHandler boilerplate and rewrite registrations, tags, packets and commands for the target Horizon release.',
    verification: 'Verify generated content JSON, Rust hooks/parts and upgraded IDs against parity rows.',
    notes: 'Pre-1.13 IDs and OreDictionary entries are normalized via the historical upgrade planner.',
    detect: (ins) => {
      const events = eventList(ins, 'forge-legacy-event');
      const imports = importMatches(ins, /^(cpw\.mods\.fml\.|net\.minecraftforge\.oredict\.)/);
      const isLoader = ins.metadata?.loader === 'forge-legacy';
      const evidence = [
        ...(isLoader ? [`metadata loader=forge-legacy`] : []),
        ...eventEvidence(events),
        ...importEvidence(imports),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'liteloader-api',
    category: 'api',
    java: 'LiteLoader 1.4-1.12.2 API (LiteMod, Tickable, RenderListener, HUDRenderListener, ChatFilter)',
    horizon: 'Scrap EOL LiteLoader boilerplate; lower listeners to Horizon client/server Hooks',
    status: 'partial',
    blocking: false,
    requirement: 'Replace LiteLoader listener interfaces with equivalent target-version Horizon Hooks and migrate mixinConfigs.',
    verification: 'Verify hook execution and chat/HUD parity in Horizon.',
    notes: 'Class transformers in litemod.json remain flagged under coremod-asm.',
    detect: (ins) => {
      const events = eventList(ins, 'liteloader-event');
      const imports = importMatches(ins, /^com\.mumfrey\.liteloader\./);
      const isLoader = ins.metadata?.loader === 'liteloader';
      const evidence = [
        ...(isLoader ? [`metadata loader=liteloader`] : []),
        ...eventEvidence(events),
        ...importEvidence(imports),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'rift-api',
    category: 'api',
    java: 'Rift 1.13/1.13.2 API (BlockAdder, ItemAdder, CommandAdder, ClientTickable)',
    horizon: 'Scrap EOL Rift listener shims; lower to Horizon Parts, Hooks and #[command]',
    status: 'partial',
    blocking: false,
    requirement: 'Rewrite Rift listener entrypoints into Horizon Parts, Hooks and command registrations.',
    verification: 'Verify registered content and commands against parity rows.',
    notes: 'Rift targets 1.13.2, so Flattening IDs already apply.',
    detect: (ins) => {
      const events = eventList(ins, 'rift-event');
      const imports = importMatches(ins, /^org\.dimdev\.rift\./);
      const isLoader = ins.metadata?.loader === 'rift';
      const evidence = [
        ...(isLoader ? [`metadata loader=rift`] : []),
        ...eventEvidence(events),
        ...importEvidence(imports),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'risugami-modloader-api',
    category: 'api',
    java: 'Risugami ModLoader (BaseMod, ModLoader.registerBlock/addRecipe/addSmelting/addName)',
    horizon: 'Scrap EOL BaseMod shims; lower to Horizon content JSON, Parts and tick Hooks',
    status: 'partial',
    blocking: false,
    requirement: 'Map numeric pre-1.7.10 IDs to deterministic namespaced IDs and emit modern Horizon content JSON and Parts.',
    verification: 'Confirm every generated namespaced ID and recipe in PORTING.md and parity tests.',
    notes: 'Pre-1.7.10 numeric IDs without a Flattening match require generated <modid>:<name> identifiers.',
    detect: (ins) => {
      const events = eventList(ins, 'modloader-event');
      const isLoader = ins.metadata?.loader === 'risugami-modloader';
      const evidence = [
        ...(isLoader ? [`metadata loader=risugami-modloader`] : []),
        ...eventEvidence(events),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'base-edit-jar',
    category: 'blocker',
    java: 'Direct minecraft.jar base-class overwrite (no manifest)',
    horizon: 'No equivalent; clean-room black-box port or user-supplied local vanilla JAR diff required',
    status: 'unsupported',
    blocking: true,
    requirement: 'Analyze behaviour via clean-room observation or a user-supplied matching vanilla JAR diff, then reimplement as a Horizon mod.',
    verification: 'Record observed behaviour and verify every parity row independently.',
    notes: 'Never commit or redistribute Mojang classes.',
    detect: (ins) => {
      if (ins.metadata?.loader !== 'base-edit-jar') return null;
      return { count: 1, evidence: ['metadata loader=base-edit-jar'] };
    },
  },
  {
    id: 'bukkit-paper-events',
    category: 'events',
    java: 'Bukkit/Spigot/Paper plugin API (JavaPlugin, @EventHandler, CommandExecutor, BukkitScheduler, FileConfiguration)',
    horizon: 'Scrap EOL Bukkit/Paper abstractions; emit side = "server" Horizon Hooks (verified paper counterparts), #[command], delayed-tasks and register_configs',
    status: 'partial',
    blocking: false,
    requirement: 'Rewrite server plugin handlers to Horizon server Hooks using verified paper counterparts where available.',
    verification: 'Verify server-side event, command and config parity rows.',
    notes: 'Vault/LuckPerms permissions, Bungee/Velocity proxy channels and CraftBukkit NMS hacks have no 1:1 counterpart and must be redesigned.',
    detect: (ins) => {
      const events = eventList(ins, 'paper-event');
      const imports = importMatches(ins, /^(org\.bukkit\.|io\.papermc\.paper\.)/);
      const isLoader = ins.metadata?.loader === 'bukkit' || ins.metadata?.loader === 'paper';
      const evidence = [
        ...(isLoader ? [`metadata loader=${ins.metadata.loader}`] : []),
        ...eventEvidence(events),
        ...importEvidence(imports),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'sponge-events',
    category: 'events',
    java: 'Sponge API 7/8 plugin (sponge_plugins.json, org.spongepowered.api.*)',
    horizon: 'Scrap EOL Sponge abstractions; emit side = "server" Horizon Hooks, #[command] and register_configs',
    status: 'partial',
    blocking: false,
    requirement: 'Rewrite Sponge lifecycle and event listeners to Horizon server Hooks.',
    verification: 'Verify server-side event and command parity rows.',
    notes: 'Legacy Sponge API 7 mcmod.info plugins require the same EOL shim drop as Forge 1.12.2.',
    detect: (ins) => {
      const events = eventList(ins, 'sponge-event');
      const imports = importMatches(ins, /^org\.spongepowered\.api\./);
      const isLoader = ins.metadata?.loader === 'sponge';
      const evidence = [
        ...(isLoader ? ['metadata loader=sponge'] : []),
        ...eventEvidence(events),
        ...importEvidence(imports),
      ];
      if (!evidence.length) return null;
      return { count: evidence.length, evidence };
    },
  },
  {
    id: 'jni-native',
    category: 'blocker',
    java: 'JNI / native library loading',
    horizon: 'Rewrite in Rust or move to an external process; JNI libraries cannot load',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JNI or native library calls with Rust code, FFI inside the mod, or an external process design.',
    verification: 'Show the replacement implementation and a scenario test that exercises the native-dependent behaviour.',
    notes: 'Blocking for baseline scaffolding: JVM native libraries and JNI entrypoints are not available.',
    detect: (ins) => {
      const signals = signalList(ins, 'jni-native');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'jvm-internals',
    category: 'blocker',
    java: 'JVM internals / custom class loading / instrumentation',
    horizon: 'No equivalent; redesign as a normal Rust mod',
    status: 'unsupported',
    blocking: true,
    requirement: 'Replace JVM internals, instrumentation or custom class loading with a normal Horizon mod architecture.',
    verification: 'Show the redesigned implementation and scenario tests covering the behaviour it provided.',
    notes: 'Blocking for baseline scaffolding: Horizon does not run a JVM for mods.',
    detect: (ins) => {
      const signals = signalList(ins, 'jvm-internals');
      if (!signals.length) return null;
      return { count: signals.length, evidence: signalEvidence(signals) };
    },
  },
  {
    id: 'content-assets',
    category: 'content',
    java: 'Asset files (models, textures, lang, sounds, shaders, ...)',
    horizon: 'assets/<namespace>/... inside the .hmod',
    status: 'supported',
    requirement: 'Carry over asset files with their namespace layout and verify resource loading.',
    verification: 'Compare extracted asset inventory and SHA-256 digests, then show the assets loading in Horizon logs or a client scenario.',
    notes: 'Asset files are carried over by content extraction. Namespace ids should match the Horizon mod id.',
    detect: (ins) => {
      const assets = ins.content?.assets;
      if (!assets || !assets.total) return null;
      return {
        count: assets.total,
        evidence: [
          `assets total=${assets.total} categories=${categorySummary(assets.byCategory)} namespaces=${(assets.namespaces ?? []).join(',') || 'none'}`,
        ],
      };
    },
  },
  {
    id: 'content-data',
    category: 'content',
    java: 'Data files (recipes, loot tables, tags, worldgen, advancements, ...)',
    horizon: 'data/<namespace>/horizon/... or converted 26.3 data files inside the .hmod',
    status: 'supported',
    requirement: 'Extract data files and validate or migrate them to Horizon 26.3 layouts and schemas.',
    verification: 'Compare extracted data inventory and digests, validate the converted files with the pinned Horizon build, and run a content scenario.',
    notes: 'Extraction is deterministic. Schema and path migration to Horizon API 0.2 is checked by the parity plan and build verification.',
    dataMigration: {
      schema: 'horizon-api-0.2',
      action: 'validate-or-migrate',
      sourceRoot: 'data/<namespace>/<category>/',
      horizonRoot: 'data/<namespace>/horizon/<category>/',
      sources: ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
    },
    detect: (ins) => {
      const data = ins.content?.data;
      if (!data || !data.total) return null;
      return {
        count: data.total,
        evidence: [
          `data total=${data.total} categories=${categorySummary(data.byCategory)} namespaces=${(data.namespaces ?? []).join(',') || 'none'}`,
        ],
      };
    },
  },
];

function publicMappingDescriptor(entry) {
  return {
    id: entry.id,
    category: entry.category,
    java: entry.java,
    horizon: entry.horizon,
    status: entry.status,
    blocking: Boolean(entry.blocking),
    sources: [...(MAPPING_SOURCES[entry.id] ?? [])],
    requirement: entry.requirement,
    verification: entry.verification,
    notes: entry.notes,
    ...(entry.hookSemantics ? { hookSemantics: normalizeHookSemantics(entry.hookSemantics) } : {}),
    ...(entry.dataMigration ? { dataMigration: normalizeDataMigration(entry.dataMigration) } : {}),
  };
}

export function listApiMappings() {
  return API_MAP.map(publicMappingDescriptor);
}

function cloneHookEntry(entry) {
  return {
    name: entry.name,
    side: entry.side,
    contract: entry.contract,
    cancellable: Boolean(entry.cancellable),
    out: entry.out ?? null,
    neoforge: [...(entry.neoforge ?? [])],
    fabric: [...(entry.fabric ?? [])],
    paper: [...(entry.paper ?? [])],
  };
}

// Split comma-separated counterpart declarations outside parentheses so notes
// such as "Event (a, b)" stay intact while "A, B" yields both exact names.
function splitCounterpartList(value) {
  const parts = [];
  let current = '';
  let depth = 0;
  for (const ch of String(value ?? '')) {
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (ch === ',' && depth === 0) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}

function counterpartKeys(value) {
  const keys = new Set();
  const full = String(value ?? '').trim();
  if (!full) return keys;
  keys.add(full.toLowerCase());
  for (const part of splitCounterpartList(full)) {
    keys.add(part.toLowerCase());
    const leading = part.split(/\s+\(/, 1)[0].trim();
    if (leading) keys.add(leading.toLowerCase());
  }
  return keys;
}

const HOOK_COUNTERPART_INDEX = new Map();
for (const entry of HOOK_CATALOG) {
  for (const loader of ['neoforge', 'fabric', 'paper']) {
    for (const counterpart of entry[loader] ?? []) {
      for (const key of counterpartKeys(counterpart)) {
        if (!HOOK_COUNTERPART_INDEX.has(key)) HOOK_COUNTERPART_INDEX.set(key, []);
        HOOK_COUNTERPART_INDEX.get(key).push({ loader, entry });
      }
    }
  }
}

export function listHookCatalog() {
  return HOOK_CATALOG.map(cloneHookEntry);
}

export function matchHooksByCounterpart(eventNames, { loader = null } = {}) {
  const rawNames = Array.isArray(eventNames) ? eventNames : [eventNames];
  const matched = new Map();
  for (const raw of rawNames) {
    const query = String(raw ?? '').trim().toLowerCase();
    if (!query) continue;
    const hits = HOOK_COUNTERPART_INDEX.get(query) ?? [];
    for (const hit of hits) {
      if (loader && hit.loader !== loader) continue;
      if (!matched.has(hit.entry.name)) matched.set(hit.entry.name, cloneHookEntry(hit.entry));
    }
  }
  return [...matched.values()].sort((a, b) => comparePaths(a.name, b.name));
}

function eventCandidatesFromText(text) {
  const candidates = new Set();
  const value = String(text ?? '');
  for (const match of value.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*\.[A-Z][A-Za-z0-9_]*)\b/g)) {
    candidates.add(match[1]);
  }
  for (const match of value.matchAll(/\b([A-Z][A-Za-z0-9_]*Event)\b/g)) {
    candidates.add(match[1]);
  }
  return candidates;
}

function extractEventCandidates(inspection, mappingId) {
  const candidates = new Set();
  const kind = mappingId === 'fabric-events'
    ? 'fabric-event'
    : mappingId === 'neoforge-events'
      ? 'neoforge-event'
      : mappingId === 'bukkit-paper-events'
        ? 'paper-event'
        : null;
  if (!kind) return [];
  for (const event of eventList(inspection, kind)) {
    for (const token of eventCandidatesFromText(event.match)) candidates.add(token);
  }
  if (mappingId === 'neoforge-events') {
    for (const name of importMatches(inspection, /\b(net\.minecraftforge\.event|net\.neoforged\.neoforge\.event)\b/)) {
      const parts = String(name).split('.');
      const last = parts[parts.length - 1];
      if (last) candidates.add(last);
      if (parts.length >= 2) candidates.add(`${parts[parts.length - 2]}.${last}`);
    }
  } else if (mappingId === 'bukkit-paper-events') {
    for (const name of importMatches(inspection, /\b(org\.bukkit\.event|io\.papermc\.paper\.event)\b/)) {
      const parts = String(name).split('.');
      const last = parts[parts.length - 1];
      if (last) candidates.add(last);
    }
  }
  return [...candidates];
}

// Verified NeoForge counterpart families and the Horizon hook method names
// that declare them. The data is generated by scripts/collect-hooks.mjs from
// horizon-rust/horizon at the commit in HOOK_SOURCE.
export function listHookMappings() {
  return HOOK_GROUPS.map((group) => ({
    id: group.id,
    family: group.family,
    neoforge: [...group.neoforge],
    hooks: [...group.hooks],
    sources: [...group.sources],
  }));
}

export function hookMappingSource() {
  return {
    ...HOOK_SOURCE,
    refs: [...HOOK_SOURCE.refs],
    summary: { ...HOOK_SUMMARY },
  };
}

export function mapJavaToHorizon(inspection) {
  const mappings = [];
  for (const entry of API_MAP) {
    const detected = entry.detect(inspection);
    if (!detected) continue;
    const evidence = [...new Set(detected.evidence ?? [])].sort();
    const loader = entry.id === 'fabric-events'
      ? 'fabric'
      : entry.id === 'neoforge-events'
        ? 'neoforge'
        : entry.id === 'bukkit-paper-events'
          ? 'paper'
          : null;
    const hookMatches = loader ? matchHooksByCounterpart(extractEventCandidates(inspection, entry.id), { loader }) : [];
    mappings.push({
      ...publicMappingDescriptor(entry),
      count: detected.count ?? evidence.length,
      evidence: evidence.slice(0, 12),
      ...(hookMatches.length ? { hookMatches } : {}),
    });
  }
  const summary = { supported: 0, partial: 0, unsupported: 0, blocking: 0, total: mappings.length };
  for (const mapping of mappings) {
    summary[mapping.status] += 1;
    if (mapping.blocking) summary.blocking += 1;
  }
  const metadata = inspection.metadata ?? {};
  return {
    mod: {
      id: metadata.id ?? null,
      name: metadata.name ?? null,
      version: metadata.version ?? null,
      loader: metadata.loader ?? null,
      license: metadata.license ?? null,
    },
    mappings,
    summary,
  };
}

export function classifyInspection(inspection, mapping = mapJavaToHorizon(inspection)) {
  const mappings = mapping.mappings ?? [];
  const hasManifest = Boolean(inspection.metadata?.loader);
  const blockers = mappings.filter((m) => m.blocking && m.status === 'unsupported');
  const supported = mappings.filter((m) => m.status === 'supported');
  const partial = mappings.filter((m) => m.status === 'partial');
  const unsupported = mappings.filter((m) => m.status === 'unsupported' && !m.blocking);

  let classification;
  if (!hasManifest || blockers.length || !mappings.length) {
    classification = "Doesn't-run";
  } else if (!partial.length && !unsupported.length) {
    classification = 'Works';
  } else if (supported.length + partial.length > 0) {
    classification = 'Partly';
  } else {
    classification = "Doesn't-run";
  }

  // Fixed order so one inspection always yields the same reason list:
  // cause reasons by severity, then the note that explains the label.
  const reasons = [];
  if (!hasManifest) reasons.push('No recognized Fabric, Quilt, Forge, NeoForge or Horizon mod manifest was found.');
  if (blockers.length) {
    reasons.push(`Blocking runtime feature(s): ${blockers.map((m) => m.id).sort().join(', ')}.`);
  }
  if (!mappings.length) reasons.push('No recognized mod features or content were detected.');
  if (partial.length) reasons.push(`Manual rewrite required for: ${partial.map((m) => m.id).sort().join(', ')}.`);
  if (unsupported.length) reasons.push(`No direct mapping for: ${unsupported.map((m) => m.id).sort().join(', ')}.`);
  if (classification === 'Works') {
    reasons.push('All detected features are supported for carry-over or direct scaffolding.');
  }
  if (classification === "Doesn't-run" && !hasManifest) {
    reasons.push('Static triage cannot start a baseline port without a recognized manifest.');
  }

  const total = mappings.length || 1;
  const score = Math.round(((supported.length + partial.length * 0.5) / total) * 100);
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    kind: CLASSIFICATION_KIND,
    classification,
    score,
    reasons,
    counts: {
      supported: supported.length,
      partial: partial.length,
      unsupported: unsupported.length,
      blocking: blockers.length,
      total: mappings.length,
    },
    blockers: blockers.map((m) => m.id).sort(),
    partial: partial.map((m) => m.id).sort(),
    unsupported: [...blockers, ...unsupported].map((m) => m.id).sort(),
  };
}

export function classifyMod(input) {
  const inspection = inspectMod(input);
  const mapping = mapJavaToHorizon(inspection);
  return classifyInspection(inspection, mapping);
}

