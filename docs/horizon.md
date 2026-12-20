# Horizon mod best practice

This page records what the toolkit assumes about Horizon mods during the
initial scaffold. Every outside fact links to a key in `docs/refs.md`. Facts
that were not read directly are marked *(unverified)*. Check the pinned
Horizon commit again before implementing or building.

## Runtime and language

- Horizon is a Minecraft Java 26.3 rewrite in Rust. JVM mods from Fabric,
  Quilt, Forge and NeoForge never run inside Horizon [MAKE-A-MOD][HORIZON-MODPACKS].
- Mod code is Rust using the `horizon-mod-api` crate, library name `mod_api`.
  The entrypoint is `#[mod_api::horizon_mod] impl Hooks for X {}` at crate root
  [HORIZON-HOOKS][HORIZON-TEMPLATE].
- `Cargo.toml` must point `horizon-mod-api` at the local SDK path
  `.horizon/sdk/api/crates/horizon-mod-api`. Other dependency sources are
  refused with `E_SDK_SOURCE`. The SDK is fetched by the build tool, and
  `HORIZON_SDK_BASE` can point at a mirror [HORIZON-MANIFEST][HORIZON-COMMANDS].
- Native mods run unsandboxed. Wasm mods run sandboxed and have no native
  tables. Native code needs explicit trust when building or launching
  [HORIZON-MANIFEST][HORIZON-LAUNCHER].

## `.hmod` package layout

A `.hmod` is a zip archive with `/`-separated paths, no symlinks and no `..`
segments. The root contains `horizon-mod.toml`. Content and data live under
`assets/<id>/` and `data/<id>/`. Code mods add either `Cargo.toml` and `src/`
for a native mod or `mod.wasm` for a wasm mod. An optional `icon.png` must be
square, at most 512 by 512 and at most 256 KiB. Mod ids match
`[a-z0-9_]{1,64}` and are also the resource namespace
[HORIZON-MANIFEST][HORIZON-CONTENT].

## Manifest fields

Required and commonly used fields observed in the manifest reference
[HORIZON-MANIFEST][HORIZON-CONTENT]:

- Top level: `id`, `name`, `version`, `description`, `authors`, `license`,
  `license_url`, `credits`, `homepage`, `issues`, `api = "0.2"`,
  `side = "client" | "both" | "server"`, `capabilities = ["registries"]`,
  `namespaces`, `[properties]`.
- Unknown keys are refused. Keep the manifest minimal until validated.
- Native table `[native]`: `game = "26.3"`, `horizon = "<40 hex commit>"`,
  `mixins = "<40 hex commit>"`, optional booleans such as `world_control`,
  `level_reset` and `http`, plus `[[native.mixin]]`, `[[native.loop]]`,
  `[[native.bridge]]` and `[[native.module]]`. `[[native.state]]` is refused
  and top-level `[[inject]]` was removed.
- Wasm table `[wasm]`: `sha512`, `toolchain`, `linked`, `built_with`, plus
  top-level `wasm_memory_mib`.
- Dependencies: `[dependencies]`, `load_before`, `[incompatible]`,
  `[discouraged]`, `[properties]` (at most 64 keys and 8 KiB).
- Ports must record `ported_from = { id, version, license, url }`.

### Manifest reader coverage

`readModMetadata()` in `src/core.mjs` reads these manifest fields for
inspection [FABRIC-DOCS][QUILT-DOCS][FORGE-DOCS][NEOFORGE-DOCS]
[HORIZON-MANIFEST]:

- Fabric: `id`, `version`, `name`, `license`, `environment`, `entrypoints`,
  `mixins`, `accessWidener`, `depends`, `recommends` and `breaks`.
- Quilt: `quilt_loader.id`, `version`, `metadata.name`, `metadata.license`,
  `entrypoints`, `depends`, `breaks`, top-level `mixin`, `access_widener` and
  `minecraft.environment`.
- Forge and NeoForge: the first `[[mods]]` entry, top-level `license` and
  `loaderVersion`, `[[dependencies.<modid>]]`, NeoForge `[[mixins]]` and
  `[[accessTransformers]]`.
- Horizon: top-level `id`, `name`, `version`, `license`, `api`, `side`,
  `capabilities` and `ported_from`, plus `[dependencies]`, `[incompatible]`
  and `[discouraged]`.

Every recognized manifest in a jar is reported. The primary fields stay as
before, and `manifests` lists each manifest's loader, relative path, id and
version in primary order (Horizon, Fabric, Quilt, NeoForge, Forge).
Dependencies from all manifests are merged by id. A differing mod id, mod
version or dependency specifier is recorded in `conflicts` as
`{ field, id?, values: [{ loader, path, value }] }` while the primary value is
kept. Mixin configs are merged, deduplicated and sorted. Only loaders that can
target Minecraft 1.21 or newer are recognized, because Horizon plays 26.3 and
its port pipeline lists Fabric, Quilt, Forge and NeoForge and upgrades from 1.21
[HORIZON-DOCS][HORIZON-MOD-BROWSER]; see `docs/upstream.md` for the loader list
and the cut legacy formats.

These reference fields remain unsupported and are not guessed:

- Forge and NeoForge `[[mods]]` entries after the first, `features`,
  `modproperties`, `displayTest`, `logoFile`, `updateJSONURL`, `authors`,
  `credits` and `description` are not carried into metadata.
- Version ranges are stored verbatim. They are not parsed or validated.
- Quilt `provides`, `group`, `load_type`, `repositories`, `jars`, `plugins`,
  `language_adapters` and a dependency's `unless` condition are not resolved.
  A license given as an object is flattened to its name, id or URL.
- Horizon `[native]`, `[wasm]`, `[[jar]]`, `load_before` and `namespaces` are
  not interpreted, `[properties]` limits are not validated, and `side` is
  reported as written without applying the documented `client` default.
- Forge and NeoForge access transformers are recorded as a path only and
  never applied. Java access wideners are recorded from Fabric and Quilt
  manifests, but Horizon does not load them.
- The TOML reader is a lenient subset. Dotted keys, dates and typed numbers
  are not supported, scalar values stay text, and a duplicate key keeps the
  last value.

## Hooks and APIs

- The `Hooks` trait is defined under
  `crates/horizon-mod-vocab/src/hooks/*.rs`. At the pinned commit `54699dc`
  the catalog has 872 source files declaring 898 hooks across lifecycle,
  server, client and gameplay hooks [HORIZON-HOOKS-DIR].
- Each declaration carries a `#[hook(...)]` attribute. `side` is server,
  client or both and `contract` is listen, cancel, collect or replace. `out`
  names the field a cancel, collect or replace hook writes, `cancellable`
  documents the NeoForge counterpart, and `neoforge`, `fabric` and `paper`
  name counterparts. 491 declarations name a NeoForge counterpart, 381 say
  none and 26 have no `neoforge` attribute [HORIZON-HOOKS-DIR].
- Listeners use `#[listener(priority = i32, receive_cancelled)]`
  [HORIZON-HOOKS].
- The NeoForge counterparts reference is
  `docs/design/mod-api/neoforge-extensions.md`. It maps NeoForge extension
  interfaces such as `IBlockExtension`, `IItemExtension`, `IEntityExtension`
  and event families such as `ScreenEvent` and `PlayerEvent` to Horizon hooks
  with Covered, Partial, Missing or n/a verdicts [HORIZON-NEOFORGE]. The page
  cites Horizon commit `061a06c7b6abf807d010e3c71b93fce79dfb2b2b` from
  2026-11-08, 22,966 commits behind the hook snapshot above, so its verdicts
  may be older than the hook data. At that commit the catalog lived under
  `crates/horizon-mod-api/src/hooks`, which is why `base.rs` is cited there but
  absent from the `54699dc` snapshot [HORIZON-NEOFORGE][HORIZON-HOOKS-DIR].
- `src/horizon-hooks.mjs` records the verified counterpart families with at
  least three hooks: 31 families covering 239 hooks, generated by
  `scripts/collect-hooks.mjs`. Each group keeps the exact NeoForge
  counterpart strings and hook method names and cites [HORIZON-HOOKS-DIR] and
  [HORIZON-NEOFORGE]. The other 208 counterpart families have fewer than
  three hooks and stay ungrouped.
- Load phases are Packages, Registration, Setup, Config and World. There is no
  Host during Registration [HORIZON-PHASES].
- Hosts are split into `ServerHost`, `ClientHost` and the shared `Host`.
  Per-object behaviour uses the Part traits `BlockPart`, `BlockEntityPart`,
  `ItemPart`, `MenuPart`, `FluidPart` and `EntityPart`, implemented with
  `#[mod_api::horizon_part]`. `BlockEntityPart` extends `BlockPart`, and parts
  are `Send + Sync + 'static`. The page shows `has_analog_output` and
  `analog_output` with a `LevelHost` and an event, and `entity_inside` running
  on the client for the local player [HORIZON-PARTS].
- Content mods use data-driven JSON under `data/<id>/horizon/` for blocks,
  items, creative tabs, mob effects, entity types, menus, fluids, tags,
  recipes, loot tables, models, blockstates, items and language
  [HORIZON-CONTENT].
- Commands use `#[command]` or `register_commands` and typed server commands
  [HORIZON-HOOKS]. Networking uses typed payloads with `PayloadCodec` or raw
  play packets. Configs use `register_configs` and register settings stored
  under `horizon-mods/.horizon-mod-data/<id>/`. Client rendering uses client
  hooks, entity renderer registration and render pipeline registration.
- Game tests can be registered through `register_game_tests` and the
  `horizon-mod-api` testing helpers [HORIZON-HOOKS-DIR].
- Java Mixin does not exist on Horizon. Ports rewrite mixin behaviour as Hooks
  listeners first. Only a native mod may use `[[native.mixin]]`, and only when
  no hook fits. Native mods run unsandboxed with the player's rights, and the
  `[native]` table pins `horizon` and `mixins` to exact 40 hex commits
  [HORIZON-NATIVE][HORIZON-NATIVE-MIXINS].
- `[[native.mixin]]` entries have required `id`, `target`, `kind` and `helper`
  fields. `bindings` is required when the helper has parameters, one entry per
  parameter in order. Optional fields are `cancellable`, `selector`, `require`,
  `ordinal`, `variable`, `priority`, `result`, `slice` and `argument`
  [HORIZON-NATIVE-MIXINS].
- The pinned native mixin kinds are `HEAD`, `RETURN`, `OVERWRITE`,
  `BEFORE_CALL`, `AFTER_CALL`, `AFTER_ASSIGN`, `MODIFY_ARG`, `MODIFY_ARGS`,
  `MODIFY_CONSTANT`, `MODIFY_VARIABLE`, `MODIFY_EXPRESSION_VALUE` and
  `WRAP_OPERATION` [HORIZON-NATIVE-MIXINS]. Earlier notes also listed `GET`,
  `SET` and `INVOKE`, which do not appear on the pinned pages *(unverified)*.
- Java injectors have no documented one-to-one native kind mapping. Treat
  matching names such as `MODIFY_ARG` or `OVERWRITE` as candidates only, not as
  proof of equivalent behaviour [MIXIN-WIKI][HORIZON-NATIVE-MIXINS].

## Triage classification rubric

The toolkit's static triage uses three labels. They describe what a Horizon port
needs, not whether the original JAR can run.

- `Works`: every detected feature has a deterministic carry-over or scaffold
  target. Content-only mods are the common case. Horizon loads Rust mods only,
  so this never means Java code runs [HORIZON-MODPACKS].
- `Partly`: at least one feature needs a manual Rust rewrite with Hooks, Parts or
  client render hooks, but a baseline scaffold exists [HORIZON-HOOKS].
- `Doesn't-run`: no baseline port can start without a redesign or missing
  information, such as a missing manifest, JNI native library, JVM coremod or
  ASM transformation, or JVM instrumentation. It is a triage result, not a ban
  on porting [HORIZON-MODPACKS].

The score is `round(100 * (supported + 0.5 * partial) / max(total, 1))`. It is
mapping coverage, not a success probability. Reasons follow a fixed order:
missing manifest, blocking features, no detected features, partial rewrite,
non-blocking unsupported mappings, then the label note. Id lists are sorted.
`docs/porting-playbook.md` has the full rule order, worked score examples and
the count fields.

## Build, check, run and install

- The `cargo horizon-mod` subcommands observed are `new` (content, native or
  wasm templates), `build [--wasm]`, `check [<file.hmod>] [--json] [--uses]`,
  `run [--game PATH]`, `hooks`, `sdk diff`, `fits`, `registry`, `use-jar`,
  `internals`, `update` and `wasm-std`. Build output goes to
  `target/horizon-mod/<id>.hmod` [HORIZON-COMMANDS].
- Install locations: the game folder is the folder containing `options.txt`.
  Content and wasm `.hmod` files go in `horizon-mods/`. Native mod sources go
  in `horizon-native-mods/`. Enable lines of the form `mod.<id>:true` in
  `horizon-mods.txt` [HORIZON-INSTALL].
- Paths are derived from options and environment variables, never hardcoded.
  `HORIZON_HOME` sets the home, otherwise it is `horizon` under the platform
  data home. `HORIZON_GAME_DIR` and the `--game` option override the game
  folder, which defaults to the home. Only the Linux layout
  (`$HOME/.local/share/horizon`, observed on device) is verified. Horizon's
  docs state no default home for any platform, so the Windows
  (`%LOCALAPPDATA%\horizon`) and macOS
  (`~/Library/Application Support/horizon`) layouts are platform conventions
  from [MS-KNOWN-FOLDERS] and [APPLE-FILE-SYSTEM] marked *(unverified)*
  [HORIZON-INSTALL][HORIZON-LAUNCHER]. The probe reports
  `HORIZON_SDK_BASE` but never resolves it. `docs/env-probe.md` has the full
  resolution order and JSON contract.
- Launcher commands observed include `versions [--installed]`,
  `instance list`, `mods list`, `mods search [TEXT] [--source horizon]`,
  `mods check`, `mods install`, `mods enable`, `mods disable`, `mods remove`,
  `modpack import`, `modpack port`, `native-build [--trust-native-code]`,
  `mcp` and `agent-config`. `--json` is a global launcher option:
  `launcher/src/cli.rs` declares it with `#[arg(long, global = true)]`, so it
  may follow the subcommand as the toolkit passes it [HORIZON-LAUNCHER].
- Native building and launching require explicit trust for native code. Do not
  enable that flag silently for unknown mods.

## SDK surfaces, compatibility checks, and retired layouts

- Horizon SDK builds emit `surface.json` describing public items (hooks, host
  methods, parts, types, trait impls, counterparts, and Wasm `Wire` layouts)
  with hashes and `fields_hash` metadata [HORIZON-SDK-SURFACE].
- `horizon-stage surface-diff` classifies surface changes into `Breaking`,
  `Conditional`, or `Additive` [HORIZON-SDK-SURFACE].
- Compatibility checks via `cargo horizon-mod check --uses` and
  `horizon-stage fits` use exit codes `0` (fits), `1` (does not fit), and `2`
  (cannot judge) [HORIZON-NATIVE-CHECK][HORIZON-COMMANDS].
- Retired native layouts include `horizon-mixin.toml`, `horizon-native.json`,
  top-level `[[inject]]`, refused `[[native.state]]`, and `--ignore-pins`
  [HORIZON-NATIVE-REBUILDS][HORIZON-MANIFEST].
- `/modprofile` writes Firefox Profiler Marker Table JSON files for native mod
  calls only. Wasm performance comparisons require external wall-clock or
  tick-time measurements [HORIZON-MODPROFILE][HORIZON-WASM-MODS].
- Exact internal JSON field names of `surface.json`, `uses.json`, and
  `/modprofile` output beyond the documented fields remain *(unverified)* and
  must fail closed on unknown schema versions.

## Registry and publishing

- The Horizon mod registry repository is `horizon-rust/horizon-mods`. Projects
  submit `mods/<id>.toml` through a pull request. The index schema version 1
  contains `projects[]` with `id`, `kind`, `license`, `source` and `versions[]`
  fields. Each version carries `api`, `side`, `capabilities`, `game` and a
  `file` object with `name`, `url`, `size`, `sha256` and `signature`. A top-level
  `revoked[]` list takes down one file by `sha256`, or every version of an `id`
  without it, with a `reason` and `date`. Versions are newest first
  [HORIZON-REGISTRY-INDEX][HORIZON-MODS].
- Published ports need a licence that permits derivative distribution or
  written permission. Record `ported_from`. No-derivatives and non-commercial
  mods are never published without permission [HORIZON-MODPACKS].
- Horizon's own porting pipeline and ledger track coverage as ported, partial,
  not yet and not needed, and use a Java oracle harness for parity
  [HORIZON-MODPACKS][HORIZON-PARITY].

## Licence and clean-room caution

The project brief says Horizon is LGPL-3.0-or-later. GitHub licence detection
reported NOASSERTION during research and the repository contains both
GPL-3.0 and MIT licence files. Do not copy Horizon code into this repository
until the licence files are checked and notices are updated [HORIZON-LICENSE].
Horizon-Translator has no licence file and is all rights reserved
[HORIZON-TRANSLATOR]. Study behaviour only and do not copy code.

## Changes made to the initial plans after this check

- The toolkit classifies Java mods as content carry-over, manual Rust rewrite
  or blocked runtime dependency, and never claims a Java JAR runs on Horizon.
- Native mixins are described as pinned to an exact commit and unsandboxed,
  not as drop-in Java Mixin replacements.
- The environment probe checks `horizon-launcher`, `cargo`, `rustc`, `java`,
  `cargo horizon-mod`, `HORIZON_HOME`, `HORIZON_SDK_BASE` and the
  `horizon-mods` / `horizon-native-mods` directories instead of assuming a
  generic `horizon` binary.
- Manifest generation guidance includes `api = "0.2"`, `ported_from` and strict
  unknown-key validation.
- The Hooks section records the observed catalog counts at the pinned commit
  instead of the earlier "roughly 940" estimate, and the counterpart attribute
  is treated as the source of Java-to-Horizon hook mapping rather than
  inferring it from Fabric or NeoForge event names.
- Native mixin guidance now uses the pinned native-route fields and kinds,
  states that native code runs unsandboxed with the player's rights, and treats
  Java injector names as unverified candidates rather than a mapping. Hooks
  listeners come first and `[[native.mixin]]` is the fallback.
