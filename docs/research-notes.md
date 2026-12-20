# Research notes

These notes record what was checked while building the initial scaffold on
2026-12-16, including source URLs, licences, observed facts and open questions.
Source keys live in `docs/refs.md`. Facts not directly read are marked
*(unverified)*. No code was copied from any referenced project.

## Horizon

- Horizon is a Minecraft Java 26.3 rewrite in Rust. Java mods from Fabric,
  Quilt, Forge and NeoForge do not run as is. A port is content carry-over, a
  Rust rewrite or both [MAKE-A-MOD][HORIZON-MODPACKS].
- `.hmod` is a zip with root `horizon-mod.toml`, optional square `icon.png` up
  to 512 by 512 and 256 KiB, optional `assets/<id>/` and `data/<id>/`, plus
  native `Cargo.toml` and `src/` or a `mod.wasm` [HORIZON-MANIFEST].
- Manifest fields, strict unknown-key refusal, `api = "0.2"`, `side`,
  `capabilities`, `[native]` commit pins, `[wasm]` fields, dependencies,
  `[properties]` limits and required `ported_from` fields are documented in
  [HORIZON-MANIFEST][HORIZON-CONTENT]. Top-level `[[inject]]` is removed and
  `[[native.state]]` is refused.
- Content mods register blocks, items, entities, menus, fluids, recipes, loot
  tables, tags and language through data JSON under `data/<id>/horizon/` and
  assets under `assets/<id>/` [HORIZON-CONTENT].
- Mod code is Rust using `horizon-mod-api`. The entrypoint is
  `#[mod_api::horizon_mod] impl Hooks`. At commit `54699dc` the hook catalog
  under `crates/horizon-mod-vocab/src/hooks` has 872 source files, 843 of them
  declaring hooks, for 898 hook declarations. Hook contracts are listen,
  cancel, collect and replace. Load phases are Packages, Registration, Setup,
  Config and World. Hosts split into ServerHost, ClientHost and Host. Parts
  cover per-object behaviour
  [HORIZON-HOOKS][HORIZON-HOOKS-DIR][HORIZON-PHASES][HORIZON-PARTS].
- Commands use `#[command]` or `register_commands`. Networking uses typed
  `PayloadCodec` payloads or raw play packets. Configs use `register_configs`
  and settings stored under `horizon-mods/.horizon-mod-data/<id>/`. Rendering
  uses client hooks, entity renderers and render pipelines. Game tests use
  `register_game_tests` [HORIZON-HOOKS][HORIZON-HOOKS-DIR].
- Java Mixin does not exist. Native mods may use `[[native.mixin]]` and run
  unsandboxed with the player's rights. `[native]` pins `game`, `horizon` and
  `mixins`, the last two as exact 40 hex commits. A mixin entry requires `id`,
  `target`, `kind` and `helper`, plus `bindings` when the helper has parameters.
  The pinned kinds are `HEAD`, `RETURN`, `OVERWRITE`, `BEFORE_CALL`,
  `AFTER_CALL`, `AFTER_ASSIGN`, `MODIFY_ARG`, `MODIFY_ARGS`, `MODIFY_CONSTANT`,
  `MODIFY_VARIABLE`, `MODIFY_EXPRESSION_VALUE` and `WRAP_OPERATION`
  [HORIZON-NATIVE][HORIZON-NATIVE-MIXINS]. `GET`, `SET` and `INVOKE` were
  recorded earlier but are not on the pinned pages, so they stay
  *(unverified)*. The docs state no Java Mixin injector mapping, so matching
  names are candidates only.
- `cargo horizon-mod` commands: `new`, `build`, `check`, `run`, `hooks`,
  `sdk diff`, `fits`, `registry`, `use-jar`, `internals`, `update`,
  `wasm-std`. Output is `target/horizon-mod/<id>.hmod`. The crate dependency
  must use the local `.horizon/sdk/api/crates/horizon-mod-api` path or
  `E_SDK_SOURCE` is returned. `HORIZON_SDK_BASE` can set a mirror
  [HORIZON-COMMANDS][HORIZON-MANIFEST]. `run` resolves the game with `--game`
  first, then a nonempty `HORIZON_CLIENT`, then the SDK client
  [HORIZON-COMMANDS]. The environment probe does not read `HORIZON_CLIENT`.
- Installation uses the game folder containing `options.txt`. Content and wasm
  `.hmod` files go in `horizon-mods/` and native mod sources in
  `horizon-native-mods/`. Enable lines are `mod.<id>:true` in `horizon-mods.txt`
  [HORIZON-INSTALL]. The observed Linux home is `$HOME/.local/share/horizon`;
  the toolkit lets `HORIZON_HOME` override it. [HORIZON-INSTALL] states no
  default home for any platform, and [HORIZON-LAUNCHER] names `XDG_DATA_HOME`
  only for the Linux desktop entry, so Windows (`%LOCALAPPDATA%\horizon`) and
  macOS (`~/Library/Application Support/horizon`) remain *(unverified)*
  platform conventions documented in `docs/env-probe.md`.
- Launcher commands documented include `versions [--installed]`, `instance
  list`, `mods list`, `mods search [TEXT] [--kind] [--source]`, `mods check`,
  `mods install`, `mods enable`, `mods disable`, `mods remove`, `modpack
  import`, `modpack port`, `native-build [--trust-native-code]`, `mcp` and
  `agent-config`. The launcher MCP note says each tool runs its command with
  `--json`; exact global flag placement and the `mods search --json` payload
  shape are *(unverified)* [HORIZON-LAUNCHER].
- `probeHorizonEnv()` queries `versions --installed --json`, `instance
  list --json` and `mods list --json` only when version probes are enabled. It
  accepts a list or common wrapper keys, sorts the results, and reduces machine
  paths to a label relative to a known root or to a bare file name. The
  `instance list --json` and `mods list --json` payload shapes are
  *(unverified)* [HORIZON-LAUNCHER]. The probe JSON contract is documented in
  `docs/env-probe.md`.
- Registry index schema 1 is documented in [HORIZON-REGISTRY-INDEX]. The
  registry repository `horizon-rust/horizon-mods` is MIT and accepts
  `mods/<id>.toml` pull requests [HORIZON-MODS]. Mod pages are browsable at
  https://playhorizon.dev/mods per the project brief *(unverified)*.
- Horizon's modpack documentation describes licence tiers and forbids reading
  or paraphrasing mod code in its own porting pipeline. Ports must be published
  only with compatible licences or permission and must record provenance
  [HORIZON-MODPACKS].
- Licence: `LICENSE` is the GNU Lesser General Public License version 3 text
  and `LICENSES/MIT.txt` covers code merged before Horizon moved from MIT to
  the LGPL. `LICENSES/GPL-3.0.txt` is also present. The brief's
  LGPL-3.0-or-later is not confirmed by the licence file [HORIZON-LICENSE].

## Mod hosting APIs

- Modrinth's `GET https://api.modrinth.com/v2/search` needs no token, requires
  an identifying `User-Agent` and is limited to 300 requests/minute per IP.
  Its response is `{ hits[], offset, limit, total_hits }`. Hit field types are
  not formally documented, so only the fields observed from a live response
  are relied on, including `project_id`, `slug`, `title`, `description`,
  `author`, `project_type`, `versions`, `categories` and `downloads`. The
  permanent identifier is `project_id`, and the canonical page is
  `https://modrinth.com/<project_type>/<slug>` [MODRINTH-API].
- CurseForge's `GET https://api.curseforge.com/v1/mods/search` requires an
  `x-api-key` header and a `gameId`. The official docs do not list Minecraft's
  `gameId`. The values `432` for Minecraft and `6` for mods are used by
  community clients and stay *(unverified)* until they are checked with a key
  against `/v1/games` and `/v1/categories`. `pageSize` is capped at 50 and
  results at 10,000 [CURSEFORGE-API].
- No request rate limit is documented for the CurseForge API, only the
  pagination caps. The 3rd-party terms forbid sharing the key, saving or
  caching API data, competing products and hiding location behind a proxy,
  and allow Overwolf to set quotas [CURSEFORGE-API-TERMS].
- Modrinth's terms grant a revocable API-use licence, prohibit scraping
  outside the API and prohibit using service data to train AI models
  [MODRINTH-TERMS].

## Horizon-Translator and minecraft-modding-mcp

- Horizon-Translator has 36 stars and last pushed 2026-11-24 per repository
  metadata. No licence file was found, so it is all rights reserved. Its
  approach is a Java mod converter that decompiles with Vineflower, parses
  Java, translates toward Rust and maps Mixin injectors using
  `mappings/horizon-mappings.json` plus source matching. It writes a porting
  document and Rust files and warns that conversion is partial. Its output uses
  `.hnmod`, while Horizon docs use `.hmod`, so treat `.hnmod` as legacy
  *(unverified)*. It includes a licence allowlist gate before decompilation.
  Only behaviour ideas are referenced here: licence gate, injector table and
  honest partial reporting [HORIZON-TRANSLATOR].
- minecraft-modding-mcp is MIT, npm package
  `@adhisang/minecraft-modding-mcp` version 9.0.0-rc.5, Node 22.13 or newer.
  It depends on the MCP SDK, zod, yauzl, smol-toml and fast-glob, supports
  newline and Content-Length stdio framing, exposes 29 catalog tools and 41
  deprecated 8.x tools, uses a SQLite cache, and pins Vineflower and Tiny
  Remapper JARs by SHA-256. It targets Fabric, NeoForge and Architectury and
  has no Horizon support. It is a pattern reference only [MC-MODDING-MCP].

## Agent methodology references

- ULTRAKILL-my-crafting uses one `AGENTS.md` mirrored as `CLAUDE.md`, with
  rules for citing sources in `docs/refs.md`, keeping game content out of git,
  honest status labels and complete issue briefs. Its `docs/todo.md` defines
  the required issue sections: references, research, on-device data, plan and
  proof. Skills live in `.opencode/skills/` with `name` and `description`
  frontmatter. Docs checks run in CI [ULTRAKILL-AGENTS][ULTRAKILL-TODO]
  [ULTRAKILL-SKILLS].
- XSPE keeps agent rules in `AGENTS.md`, path-scoped rules and skills under
  `.claude/`, and enforces a PR sign-off checklist through a workflow that
  checks out the base commit. Unchecked items need a concrete N/A reason.
  Rules include no sudo, no package installs, no `pkill` or `killall`, no
  force-push and treating golden files as non-proofs [XSPE-AGENTS][XSPE-CLAUDE]
  [XSPE-PR].
- REA (MIT) contributes evidence vocabulary that never lets weak results
  aggregate to pass, versioned obligation ledgers where claims close only with
  an owner, fixtures and comparable-authority verifier, authority tiers for
  evidence, artifact digests bound to evidence, fail-closed readiness, CLI and
  MCP parity, and treating target instructions as data [REA-SKILL][REA-LEDGERS]
  [REA-READINESS][REA-COVERAGE].
- craft-anything (MIT OR Apache-2.0) contributes a Study, Build, Check, Ready
  loop with "checked, not guessed", a machine-readable self-test contract where
  untested steps fail, a mechanics sheet with values and provenance, clean-room
  mode as an enforced tool allowlist, headless parity between UI and CLI/MCP
  actions, RFC 2119 agent rules, and evidence records carrying confidence,
  coverage and limitations [CRAFT-ANYTHING][CRAFT-SELFTEST][CRAFT-MECHANICS]
  [CRAFT-CLEANROOM].
- Licences of ULTRAKILL-my-crafting and XSPE were not verified during setup.
  They are reference-only for project structure and agent rules. No code was
  copied.

## On-device probe and Horizon proof during scaffold

A local `horizon-port env` probe and direct Horizon launcher checks on the
scaffold host verified that Horizon is installed and prepared on device. The
commands and observed results were:

- `horizon-launcher --version` printed `horizon-launcher 0.2.109`.
- `horizon-launcher versions --installed --json` reported installed versions
  `nightly-2026-12-13-7ec3f5b`, `nightly-2026-10-30-1da354b` and
  `native-7ec3f5b-2172a972c8d0`, with `nightly-2026-12-13-7ec3f5b` selected.
  The text form showed all three marked `prepared`.
- `horizon-launcher rust status --json` reported pinned `1.99.1`, host
  `x86_64-unknown-linux-gnu`, version `rustc 1.99.1 (58cf8f9c3 2026-10-13)` and
  the launcher-managed toolchain path inside `$HOME/.local/share/horizon-launcher/rust/`.
  `horizon-launcher rust` printed `This computer can link the game.`
- `horizon-launcher instance list --json` listed a selected default Horizon
  instance at `$HOME/.local/share/horizon`.
- `horizon-launcher mods list --json` listed a Horizon-installed mod `zoom`
  version `3.0.3` at `horizon-mods/zoom.hmod` with an unsigned verdict plus a
  resource pack outside the Horizon mod folder.
- `node src/cli.mjs inspect` on that installed mod outside the repository
  reported loader `horizon`, id `zoom`, version `3.0.3`, licence `MIT`, one
  language asset, and classification `Works`. The installed mod was only read
  in place. It was not copied into the framework repository.
- An installed Horizon version directory contains `horizon-ctl`,
  `horizon-client`, `horizon-server` and `horizon-prepare` binaries.
  `horizon-launcher native-build` is available and describes compiling native
  mods against the instance's exact Horizon source revision using the
  launcher's own Rust.
- `horizon-launcher`, `cargo`, `rustc`, `java` and `unzip` were found on the
  system binary path. `horizon-ctl` was not on `PATH` itself.
  `cargo horizon-mod --help` still failed with "no such command: horizon-mod",
  so `cargo horizon-mod` is not installed on this host. The launcher's
  `rust` toolchain and `native-build` path are the present on-device build
  route.
- The default Horizon home under the user profile contained `options.txt`,
  `horizon-mods/` with the installed Horizon mod, and `horizon-mods.txt`.
  `horizon-native-mods/` was absent and `HORIZON_SDK_BASE` was unset.

`horizon-port env` now queries `versions --installed --json` and
`rust status --json` when `horizon-launcher` is present and version probes are
enabled. Machine paths and user names are omitted here. Use `horizon-port env`
on the target host instead of relying on this snapshot.

Ported mods are outputs and never live in this framework repository. The
installed `zoom.hmod` was inspected outside the repo as proof that the local
tool can read a real Horizon package. No installed or ported mod files were
copied into git.

## Loader manifest notes

Read while extending the metadata reader [QUILT-DOCS][FORGE-DOCS]
[NEOFORGE-DOCS][HORIZON-MANIFEST][HORIZON-CONTENT]:

- Quilt keeps `id`, `version`, `metadata.name`, `metadata.license`, `depends`,
  `breaks` and `entrypoints` inside `quilt_loader`, while `mixin`,
  `access_widener` and `minecraft.environment` are top-level keys. A
  dependency entry is a string, an object or an array, and `versions` uses
  Quilt's own specifier syntax.
- Forge `mods.toml` puts `license` and `loaderVersion` at the top level and
  keys `[[dependencies.<owner>]]` tables by the owning mod id. `mandatory` is a
  boolean and `versionRange` defaults to an empty string.
- NeoForge replaces `mandatory` with `type = required | optional | incompatible
  | discouraged`, and adds `[[mixins]]` and `[[accessTransformers]]` tables.
- Horizon puts `ported_from` in an inline table with required `id`, `version`,
  `license` and `url`, defaults `side` to `client`, and allows a bare version
  string or a table in `[dependencies]`.
- Horizon plays Minecraft 26.3 only [HORIZON-DOCS], while its port pipeline
  handles jars made for 1.21 or newer and rejects a jar made for 1.20 or older
  [HORIZON-MOD-BROWSER]. Legacy Forge `mcmod.info` is the pre-1.13 format
  [FORGE-LEGACY-DOCS] and LiteLoader stopped at 1.12.2 [LITELOADER], so both
  were dropped from the metadata reader as below the floor.
- A jar can carry several manifests. The reader reports all of them in
  `manifests`, keeps the primary fields, merges dependencies by id, records a
  different specifier in `conflicts`, and unions and sorts mixin configs. The
  primary order is Horizon, Fabric, Quilt, NeoForge, Forge.

## Hook and NeoForge counterpart mapping

Read for task 2.2.1 [HORIZON-HOOKS-DIR][HORIZON-NEOFORGE]:

- Each `#[hook(...)]` attribute records `side`, `contract`, `cancellable` and
  counterpart names for `neoforge`, `fabric` and `paper`. At commit `54699dc`,
  491 of the 898 declarations name a NeoForge counterpart, spread over 239
  counterpart families. 381 declarations explicitly say NeoForge has no
  counterpart and 26 have no `neoforge` attribute. The largest families are
  `IBlockExtension` (41 hooks), `IItemExtension` (27), `ScreenEvent` (16) and
  `PlayerEvent` (16).
- `src/horizon-hooks.mjs` keeps the 31 families with at least three hooks,
  covering 239 hooks. `scripts/collect-hooks.mjs` regenerates it from a local
  hooks directory, sorts every list and writes no timestamps or absolute
  paths. Only hook and counterpart identifiers are copied, never Horizon code.
- The counterparts page is `docs/design/mod-api/neoforge-extensions.md`, not
  `docs/modding/src/neoforge-counterparts.md` as the issue template says. It
  has sections for block, block state, item, entity, living entity, player
  reach and flight, block entity, fluid, block item, menu type, dispenser
  container item, client block extensions, client chunk events, shearable,
  fallable, rail, container loot and model baking. Its verdicts are Covered,
  Partial, Missing and n/a. `docs/design/mod-api/neoforge-data.md` covers data
  files and holder sets.
- The page cites Horizon commit `061a06c7b6abf807d010e3c71b93fce79dfb2b2b`
  (2026-11-08) for its verdicts while the hooks were read at `54699dc`
  (2026-12-16), 22,966 commits later. At the page's commit the catalog lived
  under `crates/horizon-mod-api/src/hooks`, so `hooks/base.rs` exists there and
  not in the `54699dc` snapshot under `crates/horizon-mod-vocab/src/hooks`.
  Verdicts from the page can therefore be older than the hook data, but the
  `base` entries are not a data error.
- Counts move with every Horizon commit. These numbers describe the pinned
  snapshot only, so quote the commit whenever the table is used.

## Part traits

Read for task 7.1.2.1 [HORIZON-PARTS]:

- `docs/modding/src/concepts/parts.md` at `54699dc` names six part traits:
  `BlockPart`, `BlockEntityPart`, `ItemPart`, `MenuPart`, `FluidPart` and
  `EntityPart`. A part attaches behaviour to one registry type instead of every
  event of that kind, and is attached once in `Hooks::register`.
- Implementations use `#[mod_api::horizon_part]`. `BlockEntityPart` extends
  `BlockPart`, so both implementations are annotated, and parts implement
  `Send + Sync + 'static`.
- The page shows `has_analog_output(&self, &dyn LevelHost, &mut
  HasAnalogOutputEvent)` and `analog_output(&self, &dyn LevelHost, &mut
  AnalogOutputEvent)` on a `BlockPart`, plus `entity_inside` for the
  client-side local player. `has_analog_output` answers from the block state,
  `analog_output` must not change the world, the game clamps the comparator
  signal to 0 to 15, and client code checks `host.is_client_side()`.
- The page names example methods, not the complete trait surface. The full
  method list still needs the `horizon-mod-api` SDK source.

## Native mixins and Horizon licence files

Read for task 7.1.2.2 [HORIZON-NATIVE-MIXINS][HORIZON-LICENSE]:

- The mixin page lives at `docs/modding/src/concepts/native-route/2-mixins.md`
  at `54699dc`, not under a top-level `native-route/` directory. It documents
  required `id`, `target`, `kind` and `helper`, `bindings` when the helper takes
  parameters, and optional `cancellable`, `selector`, `require`, `ordinal`,
  `variable`, `priority`, `result`, `slice` and `argument`.
- Tool values are `$value`, `$arg0`, `$arg1` and so on, `$args`, `$receiver`,
  `$operation`, `$local:NAME:N`, `$local_ref:NAME:N` and `$local_mut:NAME:N`.
  `priority` runs higher first, and `OVERWRITE` must be the only mixin on its
  function.
- `LICENSE` at `54699dc` is the GNU LGPL version 3 text. `LICENSES/MIT.txt`
  states that Horizon was released under MIT until it moved to the LGPL and
  that code merged before the change stays available under MIT.
  `LICENSES/GPL-3.0.txt` contains the GNU GPL version 3 text. The brief's
  LGPL-3.0-or-later claim is not confirmed by the licence file.

## Platform paths and launcher JSON

Read for task 7.1.2.3 [HORIZON-INSTALL][HORIZON-LAUNCHER]:

- `docs/modding/src/start/installing.md` at `54699dc` defines the game folder
  as the folder that holds `options.txt` and states no default home for any
  platform. The Windows (`%LOCALAPPDATA%\horizon`) and macOS
  (`~/Library/Application Support/horizon`) layouts are therefore OS
  conventions [MS-KNOWN-FOLDERS][APPLE-FILE-SYSTEM] and stay *(unverified)* as
  Horizon behaviour. A real install or the launcher source on those platforms
  is the next source.
- `docs/launcher-commands.md` at `54699dc` says an MCP tool runs its command
  with `--json` and returns what it printed, but does not show where the flag
  goes. `launcher/src/cli.rs` at the same commit declares the top-level `Cli`
  field `json: bool` with `#[arg(long, global = true)]`, so `--json` is a
  global option accepted before or after the subcommand. The toolkit's
  `horizon-launcher ... --json` calls are therefore correct.

## Wasm and native conversion

- `readWasmSections()` reads a wasm binary as data, without compiling or
  executing it. A synthetic 61 byte fixture (one `env.log` function import,
  `run` and `memory` exports, memory min 1 max 2) is the test evidence.
- A wasm artifact exposes imports, exports and memory limits only, so a native
  rebuild without source is a clean-room reimplementation. The brief is
  `docs/wasm-to-native-conversion.md`; the sized leaves are #126, #127 and
  #128.
- A native fixture with `[native]` pins, HEAD and OVERWRITE mixins, a loop,
  `rayon`/`ureq` dependencies and `std` fs/net/thread uses validates as a
  native package. Native mixins, threads, filesystem, sockets and the
  native-only `http` and `world_control` capabilities are hard blockers for
  wasm. Brief: `docs/native-to-wasm-conversion.md`; leaves #130, #131 and
  #132.

## Open research questions

These are tracked as roadmap issues under documentation and research:

- The Part page is read. The full trait method list still needs the
  `horizon-mod-api` SDK source [HORIZON-PARTS]. The native-route mixin fields
  and kinds are verified at the pinned commit.
- The launcher `--json` placement is resolved: it is a global option
  [HORIZON-LAUNCHER]. Windows and macOS Horizon home defaults are still
  unverified because Horizon documents no default home for any platform. The
  next source is a real install or the launcher source on those platforms
  [HORIZON-INSTALL].
- Horizon licence files are read and the notices are updated. Whether the
  project grants "or later" still needs its distribution notice or repository
  metadata [HORIZON-LICENSE].
- Inspect universal-modder and modporter only if a concrete feature needs them.
  They were listed in the brief and notices but were not read during the
  scaffold.
- Confirm the Horizon registry index 1 schema against a real generated index
  file. The toolkit now has a synthetic schema 1 fixture
  [HORIZON-REGISTRY-INDEX][HORIZON-MODS].
- Confirm the CurseForge Minecraft `gameId` and mods `classId`, and measure
  any request rate limit, with a key [CURSEFORGE-API].
- Confirm the Modrinth search hit schema if it becomes formally documented
  [MODRINTH-API].
- Run the P1 content pilot in a real Horizon client or server and prove the 40
  blocked parity rows. The host on 2026-12-17 had the launcher and a display,
  but no signed-in Minecraft account was available to launch a client, and the
  EULA and server world decision belongs to the user. The package validates and
  the metadata and licence-gate rows pass; the rest stay BLOCKED. Follow-up:
  #124.

## Epic #184 verification snapshot

- All four subsectors under #184 are implemented: #173 (optional bytecode
  decompilation and remapping), #185 (AST IR, symbol table and statement-level
  Rust codegen), #189 (registry, Horizon Part, config/command/network/keybind
  and Mixin lowering), and #193 (deterministic `cargo check` auto-fixer,
  minimal `HANDOFF.json`, and `auto-port` / batch modpack orchestrator).
- Synthetic `horizon-port auto-port test/fixtures/sample-mod --force --json`
  produced `layoutValid=true`, `fileCount=18`, `mechanicalCoveragePct=73`,
  `tokenEstimateRaw=2834`, `tokenEstimateHandoff=445`, `tokenSavingsRatio=0.843`
  and fail-closed `evidenceVerdict="NOT ACHIEVED"` with runtime rows kept
  `PENDING`.
- On a macOS arm64 host (Node v26.15.1, Homebrew `cargo` and `rustc` 1.100.1),
  read-only `horizon-port launcher versions --json` passed and observed
  `nightly-2026-12-13-7ec3f5b` installed.
- Gap: `cargo horizon-mod` and a local `.horizon/sdk` were absent on that host,
  so live `cargo horizon-mod build` remains not run. Passing `--check-sdk`
  reports `compileFix.status="blocked"` with `stopReason="missing-sdk"`.

## Shader Pack Subsector 2A (#197)

Verified against `horizon-rust/horizon` at commit
`73a9de5bd128389b1761df302a4a9789861eab06` (`crates/horizon-shader-api/src/manifest.rs`)
[HORIZON-SHADERS][HORIZON-SHADERS-API][HORIZON-SHADERS-REF][HORIZON-SHADER-SPEC]:

- Resolved `MAX_POST_PASSES`: `40` (not `12` from the older `docs/api/shaders.md` sample).
- Resolved `MAX_OPTIONS`: `128` (not `64` from the older summary notes).
- Verified remaining caps in `HSHADER_LIMITS`: `MAX_PAGES = 32`,
  `MAX_PAGE_ITEMS = 64`, `MAX_POST_TARGETS = 16`, `MAX_MATERIALS = 1024`,
  `MAX_ENTITY_MATERIALS = 64`, `MAX_ENTITY_MATERIAL_ID = 65535`,
  `MAX_BIOMES = 64`, `MAX_BIOME_KEY = 65535`, `MAX_TAGS = 32`,
  `MAX_TEXTURES = 8`, `MAX_TEXTURE_SIZE = 2048`, `MAX_TEXTURE_3D_SIZE = 256`,
  `MAX_TEXTURE_3D_BYTES = 16777216`, `MAX_LIGHTS = 256`,
  `MAX_PARTICLE_LIGHTS = 32`, `MAX_GPU_MS = 16.0`.
- Open gap: `naga-cli` flag syntax across wgpu releases should be probed
  defensively via `--version`/`--help` and tested with mock scripts
  *(unverified)* [WGPU-NAGA].

## Shader Pack Subsector 2B (#200)

Verified against `horizon-rust/horizon` `docs/api/shaders-reference-0.2.md`
at commit `73a9de5bd128389b1761df302a4a9789861eab06` [HORIZON-SHADERS-REF]:

- Corrected `worldTime` uniform mapping to `frame.day_time` (the earlier issue
  draft listed `frame.time_of_day`, which does not exist in `struct Frame`).
- Confirmed `horizon-shaders.toml` has no `[profiles]` preset table at
  `73a9de5`; parsed Iris `profile.*` entries are emitted to `SHADER_PORTING.md`
  instead of inventing unknown TOML keys.
- Open gap: multi-buffer deferred G-buffer pipelines (`composite0..15`,
  `deferred0..15`, `colortex1..15`, `depthtex1..2`) and geometry/tessellation
  stages (`.gsh`, `.tcs`, `.tes`) do not map 1:1 to Horizon's stage model and
  are reported as structured unresolved items in `SHADER_PORTING.md`.

## Shader Pack Subsector 2C (#203)

Completed in #291 (#204):

- `shader <inspect|validate|convert|check|parity>` is wired identically in
  `src/cli.mjs` and `src/mcp.mjs` onto `src/core.mjs`.
- Synthetic shader fixtures live under `test/fixtures/shaders/`
  (`iris-sample/` and `hshader-sample/`).
- Open gap: automated GPU image-diff execution comparing Java Iris screenshots
  against Horizon `HORIZON_STILL=1` + `horizon-ctl screenshot-sequence` PNGs
  requires a GPU and signed-in Horizon client outside CI [HORIZON-SHADERS].

## Shader Pack Epic (#196)

Stack summary (all targeting Horizon Shader API `0.2`, pinned to
`horizon-rust/horizon@73a9de5`):

- Subsector 2A (#197 / #287): #198 (#285) refs, env probe, and pack inspector;
  #199 (#286) `.hshader` validator and `horizon-shader` wrapper.
- Subsector 2B (#200 / #290): #201 (#288) preprocessor and properties-to-TOML
  converter; #202 (#289) GLSL-to-WGSL transpiler and optional `naga` backend.
- Subsector 2C (#203 / #292): #204 (#291) CLI, MCP, synthetic fixtures, skills,
  and fail-closed visual parity plan.

## Resource Pack Subsector 3A (#206)

Completed in #311 (#207) and #312 (#208), pinned to
`horizon-rust/horizon@73a9de5` [HORIZON-RESOURCE-PACKS][HORIZON-PACK-OVERLAYS]:

- `HORIZON_RESOURCEPACK_COMPATIBILITY` records 51 feature rows: **43 `works`**,
  **7 `partly`** (CEM, ETF, CTM, emissive, CIT, GUI `tile`/`stretch` scaling,
  and `shaders/core/`), and **1 `no`** (`*.png.mcmeta` `villager.hat`).
- Pure-JS `inspectResourcePack()` parses `pack.mcmeta`, overlays, filters,
  languages, Polytone directories, OptiFine/EMF/ETF/CIT/CTM/emissive/lightmap/sky
  assets, legacy 1.21 override/armor signals, and `shaders/core/` + `shaders/post/`.
- Pure-JS `validateResourcePackBudgets()` enforces cross-platform path safety
  and case-collision checks, PNG IHDR dimensions (`<= 1024x512` for CEM/CIT
  armor), Ogg Vorbis size/duration limits (`4 MiB / 16 MiB decoded / 90s` effect
  vs `24 MiB / 384 MiB decoded / 20m` stream, with deterministic `"stream": true`
  hints), the `96`-block emissive cap honoring `emissive.properties`,
  `*.png.mcmeta` checks, overlay format overlap detection, and optional `ffprobe`
  duration confirmation.

## Resource Pack Subsector 3B (#209)

Completed in #314 (#210) and #315 (#211):

- `migrateResourcePack()` deterministically upgrades `pack.mcmeta`, converts
  legacy `models/item/*.json` `overrides` into `assets/<ns>/items/*.json`
  (`range_dispatch` / `condition`), migrates vanilla
  `textures/models/armor/*_layer_{1,2}.png` into `equipment/` while keeping
  `optifine/cit/` armor layer names intact, supports opt-in
  `--auto-stream-sounds`, preserves Polytone/OptiFine files with diagnostics,
  enforces `evaluateTranspileGate()`, and writes `RESOURCEPACK_PORTING.md`.
- `auditResourcePackShaders()` inventories `shaders/core/`, `shaders/include/`,
  `shaders/post/`, `post_effect/*.json` and `polytone/shader_modifiers/`,
  resolves `#moj_import`/`#include` (including `polytone_globals.glsl`), flags
  unsupported core shader targets and legacy GLSL 120 constructs, records OIT
  and `blend = "linear"` caveats, and runs optional `naga`/`glslangValidator`
  checks when available.

## Resource Pack Subsector 3C (#212)

Completed in #317 (#213):

- `resourcepack <inspect|validate|migrate|parity>` is wired identically in
  `src/cli.mjs` and `src/mcp.mjs` onto `src/core.mjs`.
- `triageModpack()` detects and summarizes bundled `resourcepacks/` and
  `overrides/resourcepacks/` entries deterministically.
- Synthetic fixtures live under `test/fixtures/resourcepacks/`
  (`legacy-1-21/` and `sample-26-3/`).
- `test/run-tests.mjs` now enforces a 5-minute default timeout, and
  `startServer(t)` in `test/mcp.test.mjs` fails fast when `t` is omitted.

## Resource Pack Epic (#205)

Stack summary (targeting Horizon 26.3 resource pack compatibility pinned to
`horizon-rust/horizon@73a9de5`):

- Subsector 3A (#206 / #313): #207 (#311) refs, inspector and 51-row
  compatibility classifier; #208 (#312) budget, path safety, PNG/Ogg header,
  96-emissive and overlay validator.
- Subsector 3B (#209 / #316): #210 (#314) deterministic 1.21-26.2 to 26.3
  JSON/layout migrator; #211 (#315) core/post shader audit and optional
  `naga`/`glslangValidator` checks.
- Subsector 3C (#212 / #318): #213 (#317) CLI, MCP, parity plan, skills,
  synthetic fixtures, `triageModpack()` `resourcepacks/` support, 5-minute
  test timeout and fail-fast `startServer(t)` guard.

## Data Pack Subsector 4A (#215)

Completed in #321 (#216), #322 (#217), and #323 (#218), pinned to
`horizon-rust/horizon@73a9de5` [HORIZON-DATAPACK-UPGRADE][HORIZON-MODPACKS-DOC]:

- Added `[HORIZON-DATAPACK-UPGRADE]` to `docs/refs.md` and extended
  `probeHorizonEnv()` (`docs/env-probe.md`) with optional
  `datapackTools.horizonPortPackCli`.
- Pure-JS `inspectDataPack()` and `classifyDataPack()` support standalone
  folder and `.zip` data packs (`pack.mcmeta` + `data/`), detect conservative
  licences (defaulting to `unknown`), flag `world_preset` as unsupported, and
  report 26.2-to-26.3 worldgen upgrades and plural directory renames.
- Optional `runHorizonDatapackUpgrade()` wraps
  `horizon-port-pack-cli upgrade-datapack` and returns `blocked` cleanly when
  absent.
- Pure-JS `src/core/datapack-upgrade.mjs` upgrades `pack.mcmeta` (format
  `121`), `worldgen/noise` (`NormalNoise.createParity`), `density_function`,
  `noise_settings`/router (`final_density`+`beardifier`, `aquifers`,
  `chunk_surface_level`, `ore_vein`, `material_rule`, `spawn_target`), block
  states, carvers, features, placed features, biomes (preserving empty spawner
  categories), structures, dimension types, plural directory renames, and emits
  deterministic `DATAPACK_UPGRADE.md`.
- Open gap: pack-specific custom density-function types stay `leftAsIs`,
  composed/removed feature types (`seagrass`, `kelp`, `basalt_columns`, etc.)
  and custom carver `lava_level`/`replaceable`/`debug_settings` are flagged
  `notFaithful`, and full worldgen block-for-block fidelity requires vanilla
  26.2 and 26.3 dedicated servers outside CI.

## Data Pack Subsector 4B (#219)

Completed in #325 (#220) and #326 (#221):

- `src/core/mcfunction.mjs` parses `.mcfunction` comments, trailing-`\` line
  continuations, `$()` macro lines, `execute` chains, target selectors, and
  `function`/`#tag` references (detecting dangling calls within pack-defined
  namespaces), migrates `functions/` to `function/`, rewrites unambiguous
  legacy item NBT (`CustomModelData`, `Unbreakable`, `Damage`), and flags
  dynamic macros and ambiguous NBT as manual-review items.
- `datapack <inspect|upgrade|package|parity>` is wired identically in
  `src/cli.mjs` and `src/mcp.mjs` onto `src/core.mjs` (supporting
  `--backend builtin|horizon-cli|auto`).
- `packageDataPackAsHmod()` generates validated `horizon-mod.toml` (`api = "0.2"`,
  `side = "server"`, `ported_from`) and passes `validateHmodLayout()`, while
  enforcing `evaluateTranspileGate()`.
- `triageModpack()` detects and summarizes bundled `datapacks/` and
  `overrides/datapacks/` entries deterministically.
- Synthetic 26.2 data pack fixture lives under
  `test/fixtures/datapacks/legacy-26-2/`.
- Open gap: dynamic `$()` macro expansion at runtime and vanilla 26.2 vs 26.3
  dedicated-server chunk fidelity remain outside static CI verification; the
  `dp-server-fidelity` parity row stays `unsupported`/blocked until run
  externally.

## Data Pack Epic (#214)

Stack summary (standalone data pack porting, 26.2 to 26.3 worldgen upgrade,
and `.mcfunction` migration pinned to `horizon-rust/horizon@73a9de5`):

- Subsector 4A (#215 / #324): #216 (#321) refs, `probeHorizonEnv()` CLI probe,
  inspector, classifier, and optional `horizon-port-pack-cli` wrapper; #217
  (#322) pure-JS `NormalNoise.createParity`, density function, and noise-router
  upgrader; #218 (#323) block states, carvers, features, placed features,
  biomes, structures, dimension types, plural renames, and
  `DATAPACK_UPGRADE.md`.
- Subsector 4B (#219 / #327): #220 (#325) deterministic `.mcfunction` parser,
  syntax migrator, and in-pack call-graph auditor; #221 (#326) CLI, MCP,
  `.hmod` packaging, schema-1 parity plan, `triageModpack()` `datapacks/`
  support, synthetic 26.2 fixture, docs, and skills.
## Multi-Version Subsector 1A (#224)

Completed in #330 (#225) and #331 (#226):

- Added `[HORIZON-VERSION-PORTS]`, `[MCP-CONFIG]`, `[MCP-ARCHIVE]`, and
  `[SPECIAL-SOURCE]` to `docs/refs.md` and documented pre-1.21 upgrade hops
  alongside Horizon's 1.21 launcher floor in `docs/upstream.md`.
- Extended `scanBytecode()` in `src/core/inspect.mjs` to record
  `classfileVersion: { min, max }` and legacy `packagePrefixes`.
- Added `src/core/mc-version.mjs` implementing `detectMinecraftEra()`,
  `resolveTargetVersion()` (`explicit`, `latest-shared`, and
  `latest-stable-horizon` excluding nightly/snapshot builds by default), and
  `planVersionUpgradeHops()` with deterministic hop ordering.
- Added `src/core/mappings-parser.mjs` implementing pure-JS `.srg`, `.tsrg`,
  `Tiny v1/v2`, `ProGuard`, and MCP CSV parsers plus `remapSourceSymbols()`
  with explicit collision diagnostics and provenance tags.
- Extended `probeHorizonEnv()` and `remapModJar()` for optional
  `HORIZON_SPECIALSOURCE_JAR` and `HORIZON_MAPPINGS_PATH`.

## Multi-Version Subsector 1B (#227)

Completed in #333 (#228), #334 (#229), and #335 (#230):

- Added `src/core/mc-upgrade-ids.mjs` with pre-1.13 Flattening tables,
  1.13-1.20.6 block/item/entity/biome renames, `OreDictionary` to
  `c:`/`minecraft:` tag mapping, wildcard `32767` warnings, and custom ID
  overrides without guessing unknown numeric IDs.
- Added `src/core/mc-upgrade-data.mjs` converting pre-1.20.5 item NBT to typed
  Data Components (preserving custom keys in `minecraft:custom_data`),
  upgrading legacy recipes (`result.item`/`data`/`nbt`/`forge:ore_dict`) and
  loot tables (`set_nbt` -> `set_components`), and converting `.lang` files to
  UTF-8 `.json` with overwrite/containment guards.
- Added `src/core/mc-upgrade-api.mjs` normalizing legacy 1.7.10-1.20.6
  Java/Kotlin imports and types toward Horizon/26.3 equivalents and flagging
  non-mechanical deltas (`opengl-immediate-mode`, `legacy-int-coords`,
  `null-itemstack`, `game-registry-call`, `registry-event`, `forge-config`,
  `fml-lifecycle`).

## Multi-Version Subsector 1C (#231)

Completed in #337 (#232) and #338 (#262):

- Added `src/core/mc-upgrade.mjs` orchestrating era detection, target
  resolution, licence gating, data upgrading, API rewriting, and era-delta
  parity plans through one implementation shared by CLI (`upgrade-mc`) and MCP
  (`upgrade_mc`).
- Extended `createParityPlan()` in `src/core/parity.mjs` to emit `era-delta`
  rows for every non-target upgrade hop.
- Updated `skills/triage/SKILL.md` and `skills/convert/SKILL.md` with the
  `upgrade-mc` / `upgrade_mc` workflow.
- Added `src/core/mc-upgrade-handoff.mjs` producing token-budgeted
  `UPGRADE_HANDOFF.json` bundles and deterministic gap-closure evaluation,
  wired via `--emit-handoff` / `emitHandoff`.

## Multi-Version Historical Porting Epic (#223)

Stack summary (multi-hop pre-1.21 upgrade pipeline targeting resolved Horizon
versions, currently 26.3):

- Subsector 1A (#224 / #332): #225 (#330) refs, `docs/upstream.md`, bytecode
  `classfileVersion` min/max, `mc-version.mjs` era detector, shared target
  resolver, and hop planner; #226 (#331) pure-JS `.srg`/`.tsrg`/`Tiny v1/v2`/
  `ProGuard`/MCP CSV parsers, collision diagnostics, and `SpecialSource`
  adapter.
- Subsector 1B (#227 / #336): #228 (#333) pre-1.13 Flattening tables,
  1.13-1.20.6 renames, and `OreDictionary` tag mapping; #229 (#334) NBT to Data
  Components, recipes, loot tables, and `.lang` -> `.json`; #230 (#335) legacy
  Java API rewriter and era-delta reporting.
- Subsector 1C (#231 / #339): #232 (#337) `upgrade-mc` CLI, `upgrade_mc` MCP,
  `era-delta` parity rows, and skill updates; #262 (#338) token-budgeted
  `UPGRADE_HANDOFF.json` and gap-closure evaluation.

## Subsector 2A: Horizon Surface Diffing and Modernization Analysis (#234)

Leaves implemented in this subsector:

- #235 (#344): added `[HORIZON-SDK-SURFACE]`, `[HORIZON-NATIVE-CHECK]`,
  `[HORIZON-NATIVE-REBUILDS]`, `[HORIZON-MODPROFILE]`, and `[HORIZON-WASM-MODS]`
  to `docs/refs.md` and `docs/horizon.md`; implemented
  `src/core/hmod-upgrade-audit.mjs` (`diffHorizonSurfaces()`,
  `runHorizonSurfaceCommand()`, `auditHmodUpgrade()`), preserving exact `fits`
  exit codes (`0` fits, `1` does not fit, `2` cannot judge) and resolving target
  Horizon versions via `resolveTargetVersion()`.
- #236 (#345): implemented `src/core/hmod-modernize-rules.mjs`
  (`MODERNIZE_RULE_CATALOG`, `parseModProfile()`, `analyzeHmodModernization()`)
  for `[[native.mixin]]` replacement discovery, tick-loop polling and
  `bulk-block-edits` detection, hot-path allocation checks, deprecated surface
  references, Wasm `Wire` batching candidates, and `/modprofile` Marker Table
  ranking.

Open gaps preserved:

- Exact internal JSON field names of `surface.json`, `uses.json`, and
  `/modprofile` output beyond the documented fields remain *(unverified)* and
  fail closed on unknown schema versions or malformed tables.
- Full Rust macro expansion is out of scope for pure-JS scanning, so
  `macro_rules!` definitions emit `AUDIT_MACRO_HIDDEN_USAGE`.

## Subsector 2B: Deterministic Lossy-Rewrite Upgrader (#237)

Leaves implemented in this subsector:

- #238 (#347): implemented `src/core/hmod-upgrade-manifest.mjs`
  (`upgradeHmodManifestLayout()`, `LOCAL_SDK_API_PATH`) to scrap retired
  `horizon-mixin.toml`, `horizon-native.json`, `[[inject]]`,
  `[[native.state]]`, and outdated `api` metadata, normalize `Cargo.toml` local
  SDK paths, preserve `ported_from`, and clear stale `[wasm]` build stamps
  only on source-backed crates.
- #239 (#348): implemented `src/core/hmod-upgrade-code.mjs`
  (`rewriteHorizonRustSource()`, `upgradeHmodCrate()`), defaulting to
  `replace-eol` mode with `keep-deprecated` opt-out, conservative
  `macro_rules!` skipping into `HANDOFF.json`, and fail-closed
  `evaluateTranspileGate()` licence checks.
- #240 (#349): implemented `src/core/modprofile.mjs` (`compareModProfiles()`,
  `modProfileCompareToText()`, `verifyUpgradedHmod()`) with an 8 MiB profile
  size cap, log2 bucket shifts, regression thresholds, and honest `blocked`
  reporting when Horizon build/`fits` tools are absent.

Open gaps preserved:

- `/modprofile` measures native mod calls only per `[HORIZON-MODPROFILE]`;
  Wasm performance deltas require external tick-time benchmarks.
- Future Horizon manifest schemas (`api = "0.3+"`) will extend the upgrade
  rules table once released.

## Subsector 2C: Future Upgrade CLI, MCP, Skills, and Parity Proof (#241)

Leaves implemented in this subsector:

- #242 (#351): exposed `audit-hmod-upgrade`, `upgrade-hmod`, and
  `compare-modprofile` in `src/cli.mjs` and `src/mcp.mjs` (backed by
  `src/core.mjs`), added `generateUpgradeParityPlan()` in `src/core/parity.mjs`
  with schema-valid `planDigest`, updated `docs/cli.md` and skills, and verified
  CLI/MCP deep-equal JSON parity.
- #263 (#352): implemented `src/core/hmod-upgrade-handoff.mjs`
  (`buildHmodModernizeHandoff()`, `evaluateHmodModernizeProgress()`), wired
  `--emit-handoff` / `emitHandoff` and `modernize-handoff-status` /
  `modernize_handoff_status` into CLI and MCP, and documented Wasm-only
  clean-room rebuild directives in `skills/convert/SKILL.md`.

Open gaps preserved:

- In-game execution of upgraded `.hmod` binaries remains an external
  verification step recorded in parity evidence rows.
- Wasm performance verification relies on external tick-time benchmarks until
  Horizon emits Wasm `/modprofile` markers.

## Future Horizon Mod Upgrading & Modernization Epic (#233)

Stack summary (deterministic-first future upgrading and performance
modernization for native and Wasm Horizon `.hmod` packages):

- Subsector 2A (#234 / #346): #235 (#344) SDK surface refs,
  `diffHorizonSurfaces()`, `runHorizonSurfaceCommand()`, `auditHmodUpgrade()`,
  and retired-layout detection; #236 (#345) `MODERNIZE_RULE_CATALOG`,
  `parseModProfile()`, and `analyzeHmodModernization()`.
- Subsector 2B (#237 / #350): #238 (#347) `upgradeHmodManifestLayout()` and
  `LOCAL_SDK_API_PATH`; #239 (#348) `rewriteHorizonRustSource()` and
  `upgradeHmodCrate()` (`replace-eol` default, `keep-deprecated` opt-out);
  #240 (#349) `compareModProfiles()`, `modProfileCompareToText()`, and
  `verifyUpgradedHmod()`.
- Subsector 2C (#241 / #353): #242 (#351) `audit-hmod-upgrade`, `upgrade-hmod`,
  and `compare-modprofile` CLI/MCP parity, `generateUpgradeParityPlan()`, and
  docs/skills updates; #263 (#352) `buildHmodModernizeHandoff()`,
  `evaluateHmodModernizeProgress()`, `--emit-handoff`, and
  `modernize-handoff-status`.

## Legacy Loader Manifest Readers & Archive Format Detection (#244)

Subsector 3A of Epic #243 extends archive handling and `readModMetadata()` with
zero third-party runtime dependencies:

- #245 (#356): added `.litemod` support in `src/core/archive.mjs`,
  `parseClassMetadata()` in `src/core/classfile.mjs`, `forge-legacy`
  (`mcmod.info` array and `modListVersion: 2`, `@Mod` bytecode fallback,
  `META-INF/*_at.cfg`), `rift` (`riftmod.json`), `liteloader` (`litemod.json`),
  and Epic 3 reference keys in `docs/refs.md`. Modern loaders stay primary in
  priority order.
- #246 (#357): added `parseYamlLite()` in `src/core/yaml-lite.mjs` (emitting
  warnings for multi-document markers, merge keys, anchors/aliases and custom
  tags), `risugami-modloader` (`BaseMod`/`BaseModMp`), `base-edit-jar`,
  `subFlavor` tagging (`legacy-fabric`, `ornithe`, `babric`), and `sponge`,
  `paper` and `bukkit` readers targeting `side = "server"`.

Open gaps preserved:

- Pre-1.13 `mcmod.info` placeholders such as `${version}` remain verbatim and
  are flagged in `manifestWarnings` rather than guessed.
- Raw `base-edit-jar` archives cannot be mechanically diffed against vanilla
  bytecode without a user-supplied local vanilla JAR.

## Legacy Loader API Mapping & Lowering (#247)

Subsector 3B of Epic #243 maps legacy and server-plugin APIs to target-version
Horizon equivalents under the default `replace-eol` policy:

- #248 (#359): added `forge-legacy-event`, `liteloader-event`, `rift-event`
  and `modloader-event` detection, added `forge-legacy-api`, `liteloader-api`,
  `rift-api`, `risugami-modloader-api` and blocking `base-edit-jar` mapping
  rules, routed `classTransformers` into `coremod-asm`, implemented
  `lowerLegacyLoaderMod()` with `resolveTargetVersion()` and deterministic
  numeric ID naming, and updated `docs/porting-playbook.md`.
- #249 (#360): added `paper-event` and `sponge-event` detection, flagged
  CraftBukkit/NMS under blocking `jvm-internals`, wired `bukkit-paper-events`
  to `matchHooksByCounterpart(..., { loader: 'paper' })` over the 33 verified
  Paper counterparts already collected in `src/horizon-hooks.mjs`, and extended
  `lowerLegacyLoaderMod()` to emit `side = "server"`, `#[command]`,
  `delayed-tasks`, `register_configs` and explicit Vault/LuckPerms/proxy/NMS
  porting notes.

Open gaps preserved:

- Vault/LuckPerms integrations, BungeeCord/Velocity proxy channels and
  CraftBukkit NMS hacks have no 1:1 Horizon counterpart and are reported as
  manual redesign items.
- Legacy `IClassTransformer`, `IFMLLoadingPlugin` and `classTransformerClasses`
  remain blocking `coremod-asm` items.

## Legacy Format Fixtures, Modpack Triage, CLI/MCP Parity & Handoff (#250)

Subsector 3C of Epic #243 verifies legacy loaders end-to-end across synthetic
fixtures, historic modpack triage, CLI/MCP parity and gap-closing handoffs:

- #251 (#362): added 8 synthetic manifest fixtures under
  `test/fixtures/legacy-loaders/`, extended `triageModpack()` to scan
  `.litemod`, `mods/`, `minecraft/mods/` and `coremods/` with top-level
  `byLoader`, `byEra` and `targetVersion`, updated `skills/triage/SKILL.md`,
  `skills/convert/SKILL.md` and `docs/testing.md`, and verified CLI/MCP
  deep-equal JSON output.
- #264 (#363): added `buildLegacyLoaderHandoff()` and
  `evaluateLegacyLoaderHandoffProgress()` in
  `src/core/legacy-loader-handoff.mjs`, exposed
  `legacy-loader-handoff-status` / `legacy_loader_handoff_status` in CLI and
  MCP, documented the four-bucket gap-closing playbook in
  `skills/parity/SKILL.md`, and enforced clean-room zero source leakage,
  byte-budget truncation and fail-closed `parityAchieved: false`.

Open gaps preserved:

- Diffing a `base-edit-jar` against vanilla bytecode requires a user-supplied
  matching historical vanilla JAR locally; otherwise the handoff defaults to
  clean-room black-box reconstruction.

## Legacy Mod Loader & Historical Format Support Epic (#243)

Stack summary (inspect, classify, map, lower and hand off historical Minecraft
mod loaders and server plugins under the default `replace-eol` policy):

- Subsector 3A (#244 / #358): #245 (#356) `.litemod` archives,
  `parseClassMetadata()`, `forge-legacy`, `rift`, `liteloader` and Epic 3
  `docs/refs.md` keys; #246 (#357) `parseYamlLite()`, `risugami-modloader`,
  `base-edit-jar`, `legacy-fabric`/`ornithe`/`babric` `subFlavor` tagging and
  `sponge`/`paper`/`bukkit` readers.
- Subsector 3B (#247 / #361): #248 (#359) legacy loader API signals,
  classifier rules, blocking `base-edit-jar` and `lowerLegacyLoaderMod()` with
  `resolveTargetVersion()`; #249 (#360) Bukkit/Spigot/Paper and Sponge mapping
  via Horizon's 33 verified `paper` hook counterparts, CraftBukkit/NMS
  `jvm-internals` blocking and `side = "server"` lowering.
- Subsector 3C (#250 / #364): #251 (#362) 8 synthetic fixtures under
  `test/fixtures/legacy-loaders/`, `.litemod`/`coremods/` modpack triage and
  CLI/MCP parity; #264 (#363) `buildLegacyLoaderHandoff()`,
  `evaluateLegacyLoaderHandoffProgress()`, `legacy-loader-handoff-status`
  CLI/MCP parity and four-bucket gap-closing playbook.

## Legacy Texture Pack & Historical Resource Pack Upgrader (Subsector #253)

Completed deterministic pre-1.6 texture pack and 1.6-1.20.6 resource pack
upgraders under the default `replace-eol` policy and fail-closed
`evaluateTranspileGate()` licence checks:

- Leaf #254 (#367): `src/core/png-slice.mjs` pure-JS 8-bit non-interlaced PNG
  decoder/cropper/slicer/encoder using `node:zlib` only (all five scanline
  filters, indexed `PLTE`+`tRNS`, CRC-32 validation, fail-closed rejection of
  interlaced and non-8-bit PNGs) and `src/core/legacy-texturepack.mjs`
  (`detectLegacyTexturePack()`, `convertLegacyTexturePack()`). Converts
  `pack.txt` to `pack.mcmeta`, slices `terrain.png` and `gui/items.png` at
  dynamic `width / 16` tile sizes, relocates legacy directories, and omits
  scrapped EOL monoliths by default.
- Leaf #255 (#368): `src/core/legacy-resourcepack.mjs`
  (`upgradeLegacyResourcePack()`) for 1.6-1.20.6 resource packs. Performs
  Flattening texture/model/blockstate renames, converts `.lang` to `.json` via
  `upgradeLegacyLangFile()`, relocates `mcpatcher/` to `optifine/` with numeric
  ID upgrades in `.properties`, slices 1.14 painting and 1.20.2 widget atlases,
  chains into `migrateResourcePack()`, and adds `[OPTIFINE-REPO]` to
  `docs/refs.md`.

### Open gaps

- Interlaced (Adam7) and non-8-bit PNGs fail closed with explicit diagnostics.
- 1.15 double-chest and shulker UV inversion and custom nine-slice
  `.png.mcmeta` GUI metadata require in-game visual verification.

## Historical Data Pack, Pre-1.13 Functions & Auxiliary Converters (Subsector #256)

Completed deterministic data pack, NBT `.schematic`, and declarative script
converters under the default `replace-eol` policy:

- Leaf #257 (#370): `src/core/legacy-datapack.mjs`
  (`upgradeLegacyMcfunctionLine()`, `upgradeLegacyDataPack()`) for pre-1.13
  world data and 1.13-1.20.6 data packs. Rewrites `/execute`, `detect`,
  `/testfor`, `/testforblock`, `/replaceitem`, numeric block/item IDs, and
  `item{NBT}` / `grass` syntax, upgrades `set_nbt` loot functions to
  `set_components`, moves plural folders to singular target layouts, comments
  unsupported `/stats` commands with warnings, and flags pre-1.18
  `noise_settings` lacking `noise_router`.
- Leaf #258 (#371): `src/core/nbt.mjs` bounded pure-JS big-endian NBT codec
  (Tags 0-12, optional gzip via `node:zlib` with `maxOutputLength` cap) and
  `src/core/legacy-aux-packs.mjs` (`convertLegacySchematicToStructureNbt()`,
  `extractCraftTweakerRecipes()`, `extractKubeJsRecipes()`). Converts legacy
  `.schematic` arrays to modern structure `.nbt` palettes and extracts
  declarative `.zs` and KubeJS recipes/tags strictly as static data without
  executing script inputs.

### Open gaps

- Imperative `.zs`/KubeJS statements, pre-1.18 custom `noise_settings`,
  `/stats` commands, and legacy `.schematic` `TileEntities` are flagged for
  AI-agent gap-closing handoff in subsector #259.

## Legacy Shader Pack Upgrader & Unified CLI/MCP Integration (Subsector #259)

Completed deterministic legacy shader pre-modernization, unified CLI/MCP
dispatch, and token-budgeted AI-agent gap-closing handoff bundles:

- Leaf #260 (#373): `src/core/legacy-shaderpack.mjs`
  (`detectLegacyShaderPack()`, `modernizeLegacyGlsl120()`,
  `upgradeLegacyBlockProperties()`, `upgradeLegacyShaderPack()`) upgrades GLSL
  120/130 syntax, extracts `/* DRAWBUFFERS */` and `shadowMapResolution`
  directives, flattens numeric `block.properties` IDs, and upgrades retired
  Horizon Shader API `0.1` manifests to `0.2` with sRGB-to-linear advisories.
- Leaf #261 (#374): `src/core/legacy-pack-dispatch.mjs`
  (`detectLegacyPackKind()`, `upgradeLegacyPack()`,
  `createLegacyPackParityPlan()`) wired to `upgrade-legacy-pack` in
  `src/cli.mjs` and `upgrade_legacy_pack` in `src/mcp.mjs` with deep-equal JSON
  output.
- Leaf #265 (#375): `src/core/legacy-pack-handoff.mjs`
  (`buildLegacyPackHandoff()`, `evaluateLegacyPackHandoffProgress()`) wired to
  `pack-handoff-status` / `pack_handoff_status`.
- Leaf #266 (#376): `src/core/legacy-shader-handoff.mjs`
  (`buildLegacyShaderHandoff()`, `evaluateLegacyShaderHandoffProgress()`) wired
  to `shader-handoff-status` / `shader_handoff_status`.

### Open gaps

- In-game visual verification (`HORIZON_STILL=1` and `horizon-ctl
  screenshot-sequence`) and live `horizon-shader check` runs remain external
  parity steps outside unit tests.

## Legacy Resource, Data, Shader & Auxiliary Formats Epic (#252)

Stack summary (deterministic pre-1.6 texture packs, 1.6-1.20.6 resource packs,
pre-1.13/1.13-1.20.6 data packs, `.schematic`/`.zs`/KubeJS converters, GLSL 120
and Shader API 0.1 pre-modernizer, unified CLI/MCP dispatch, and handoffs):

- Subsector 4A (#253 / #369): #254 (#367) pure-JS PNG atlas slicer and pre-1.6
  texture pack converter; #255 (#368) 1.6-1.20.6 resource pack upgrader with
  Flattening paths, `.lang` to `.json`, `mcpatcher/` to `optifine/`, painting
  and widget atlas splits, and `[OPTIFINE-REPO]` ref.
- Subsector 4B (#256 / #372): #257 (#370) pre-1.13 and 1.13-1.20.6 data pack
  and `.mcfunction` upgrader; #258 (#371) bounded pure-JS NBT codec and static
  `.schematic`/`.zs`/KubeJS converters.
- Subsector 4C (#259 / #377): #260 (#373) GLSL 120 and Shader API 0.1
  pre-modernizer; #261 (#374) unified `upgrade-legacy-pack` CLI/MCP dispatch
  and parity plan; #265 (#375) `LEGACY_PACK_HANDOFF.json` and
  `pack-handoff-status`; #266 (#376) `LEGACY_SHADER_HANDOFF.json` and
  `shader-handoff-status`.

All four epics under Phase 4 roadmap (#222) are now implemented across PR
stacks: #223 (multi-version upgrades), #233 (future Horizon `.hmod` upgrades),
#243 (legacy mod loaders), and #252 (legacy packs, shaders, and auxiliary
formats).

## Phase 5.1 Zero-Dependency Fallbacks and Graceful Degradation Epic (#296)

Stack summary (minimal Node.js 20+ host fallbacks across every pipeline with
explicit partial-coverage and fail-closed reporting):

- #300 (#380): added `fallbackReadiness` to `probeHorizonEnv()` and
  `probeHorizonEnvToText()`, documented the zero-external-tool readiness matrix
  in `docs/env-probe.md`, and added `test/zero-tool.test.mjs` covering offline
  CLI commands, blocked external commands, and MCP parity with an empty `PATH`.
- #301 (#381): added pure-JS `.class` metadata fallback (`classfile-metadata`,
  `methodBodiesRecovered: false`) in `src/core/decompile.mjs` using
  `parseClassMetadata()`, opted `src/core/transpile.mjs` into
  `classfileFallback: true`, and preserved `evaluateDecompileGate()` and
  default `blocked` behaviour.
- #302 (#382): attached structured `fallback` summaries
  (`unremapped-passthrough`, `symbolsVerified: false`, `missingTool`,
  `preservedClasses`) to `remapModJar()` skip results for missing mappings,
  remapper JARs, and JVM.
- #303 (#383): standardized structured `fallback` diagnostics in
  `src/core/java-ast.mjs` (`tree-sitter`), `src/core/shader-convert.mjs`
  (`naga`), and `src/core/hshader.mjs` (`horizon-shader`) with CLI/MCP parity
  for `shader check`.
- #304 (#384): attached `fallback` (`builtin-upgrader`) to
  `runHorizonDatapackUpgrade()` when `horizon-port-pack-cli` is absent and
  verified blocked/offline zero-tool paths across build, launcher, search, and
  resource pack budget validation.

Open gaps preserved:

- Pure-JS method-body recovery, mapping parsers, expanded AST grammars, GLSL/WGSL
  static validation, and external oracle comparisons remain scoped to Phase 5.2
  (`#297`).

## Phase 5.2 In-Project Replacements and Oracle-Validated Optional Dependencies Epic (#297)

Stack summary (pure-Node deterministic in-project implementations with optional
external oracle harnesses that skip cleanly when absent):

- #305 (#387): added `CLASSFILE_DISASM_SCHEMA_VERSION`, `parseClassDisassembly()`,
  and `renderJavaStubFromClass()` in `src/core/classfile.mjs` to recover access
  flags, interfaces, `SourceFile`, `Signature`, annotations, and `Code` attribute
  references while flagging unsupported opcodes (`invokedynamic`, `tableswitch`,
  `lookupswitch`, `wide`, `jsr`, `ret`, `exception-handlers`), plus
  `test/oracle-classfile.test.mjs` with an optional `javac`/`javap` oracle test.
- #306 (#388): added `remapJvmDescriptor()` and `remapClassBuffer()` in
  `src/core/mappings-parser.mjs` to rewrite `.class` constant-pool entries
  deterministically without a JVM while failing closed on ambiguous collisions
  and shared `CONSTANT_Utf8` slots, plus `test/oracle-remap.test.mjs` covering
  Tiny v1/v2, SRG, TSRG, ProGuard, MCP CSV, and optional external remapper JARs.
- #307 (#389): added `src/core/ast-extra.mjs` (`parseKotlinAst()`,
  `parseRustAst()`, `parseGlslAst()`, `compareWithTreeSitterOracle()`) with
  comment/string stripping, sorted deterministic outputs, and explicit
  unsupported-syntax diagnostics, plus `test/oracle-ast.test.mjs`.
- #308 (#390): added `src/core/shader-validate.mjs` (`validateWgslStatic()`,
  `validateGlslStatic()`, `probeShaderOracles()`) checking delimiters, entry
  points, `@workgroup_size`, duplicate bindings/locations, and `#version`,
  labelled `verification: 'static-only'`, plus `test/oracle-shader.test.mjs`
  verified live against `glslangValidator`.
- #309 (#391): added `readPngInfo()` in `src/core/resourcepack.mjs` decoding
  PNG `width`, `height`, `bitDepth`, `colorType`, `colorTypeName`, and
  `interlace`, plus `test/oracle-media.test.mjs` verified live against `ffprobe`
  on synthetic PNGs (with optional `ffmpeg`/`libvorbis` Ogg Vorbis comparison).
- #310 (#392): added `test/oracle-toolchain.test.mjs` comparing pure-Node
  `materialize()` byte-for-byte against `unzip` on
  `test/fixtures/samplecraft-1.2.3.jar`, testing zero-tool `.hmod`, WASM, and
  `surface.json` checks, and documenting the oracle suite in `docs/testing.md`.

Non-replaceable host-only capabilities preserved:

- Native Rust compilation (`cargo`, `rustc`, `cargo horizon-mod`) and live
  Horizon game execution (`horizon-client`, `horizon-server`) remain optional
  host capabilities.
- Full obfuscated bytecode decompilation (`Vineflower`, `CFR`), full GPU shader
  type-checking/SPIR-V optimization (`naga`, `glslangValidator`, `spirv-cross`,
  `horizon-shader`), and compiler-grade AST recovery (`tree-sitter`) remain
  optional external oracles.

## Phase 5 Roadmap Summary (#295)

Both Phase 5 epics under roadmap `#295` are now implemented across PR stacks:

- Phase 5.1 (`#296`, merged): zero-dependency fallbacks and graceful
  degradation across all pipelines (`#300` through `#304`, PRs `#380` through
  `#385`).
- Phase 5.2 (`#297`): pure-Node deterministic in-project implementations and
  optional oracle validation harnesses (`#305` through `#310`, PRs `#387`
  through `#393`).
