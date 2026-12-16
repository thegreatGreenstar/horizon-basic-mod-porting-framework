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
  `#[mod_api::horizon_mod] impl Hooks`. The Hooks trait has roughly 940 method
  names under `crates/horizon-mod-vocab/src/hooks`. Hook kinds include
  listeners, cancellable hooks, replacement hooks and collection hooks.
  Load phases are Packages, Registration, Setup, Config and World. Hosts split
  into ServerHost, ClientHost and Host. Parts cover per-object behaviour
  [HORIZON-HOOKS][HORIZON-HOOKS-DIR][HORIZON-PHASES][HORIZON-PARTS].
- Commands use `#[command]` or `register_commands`. Networking uses typed
  `PayloadCodec` payloads or raw play packets. Configs use `register_configs`
  and settings stored under `horizon-mods/.horizon-mod-data/<id>/`. Rendering
  uses client hooks, entity renderers and render pipelines. Game tests use
  `register_game_tests` [HORIZON-HOOKS][HORIZON-HOOKS-DIR].
- Java Mixin does not exist. Native mods may use `[[native.mixin]]` against an
  exact Horizon commit and run unsandboxed. Observed kind names include `HEAD`,
  `RETURN`, `BEFORE_CALL`, `AFTER_CALL`, `WRAP_OPERATION`, `MODIFY_ARG`,
  `MODIFY_ARGS`, `MODIFY_VARIABLE`, `MODIFY_CONSTANT`, `OVERWRITE`, `GET`,
  `SET` and `INVOKE` [HORIZON-NATIVE-MIXINS]. Exact native-route mixin field
  names are *(unverified)*.
- `cargo horizon-mod` commands: `new`, `build`, `check`, `run`, `hooks`,
  `sdk diff`, `fits`, `registry`, `use-jar`, `internals`, `update`,
  `wasm-std`. Output is `target/horizon-mod/<id>.hmod`. The crate dependency
  must use the local `.horizon/sdk/api/crates/horizon-mod-api` path or
  `E_SDK_SOURCE` is returned. `HORIZON_SDK_BASE` can set a mirror
  [HORIZON-COMMANDS][HORIZON-MANIFEST].
- Installation uses the game folder containing `options.txt`. Content and wasm
  `.hmod` files go in `horizon-mods/` and native mod sources in
  `horizon-native-mods/`. Enable lines are `mod.<id>:true` in `horizon-mods.txt`
  [HORIZON-INSTALL]. The game home defaults to `$HOME/.local/share/horizon` or
  `HORIZON_HOME`. Windows and macOS layouts were not verified *(unverified)*.
- Launcher commands documented include `versions [--installed]`, `instance
  list`, `mods list`, `mods search [TEXT] [--kind] [--source]`, `mods check`,
  `mods install`, `mods enable`, `mods disable`, `mods remove`, `modpack
  import`, `modpack port`, `native-build [--trust-native-code]`, `mcp` and
  `agent-config`. The launcher MCP note says each tool runs its command with
  `--json`; exact global flag placement is *(unverified)* [HORIZON-LAUNCHER].
- Registry index schema 1 is documented in [HORIZON-REGISTRY-INDEX]. The
  registry repository `horizon-rust/horizon-mods` is MIT and accepts
  `mods/<id>.toml` pull requests [HORIZON-MODS]. Mod pages are browsable at
  https://playhorizon.dev/mods per the project brief *(unverified)*.
- Horizon's modpack documentation describes licence tiers and forbids reading
  or paraphrasing mod code in its own porting pipeline. Ports must be published
  only with compatible licences or permission and must record provenance
  [HORIZON-MODPACKS].
- Licence caution: the project brief states Horizon is LGPL-3.0-or-later.
  GitHub licence detection reported NOASSERTION and the repository contains
  `LICENSES/GPL-3.0.txt` and `LICENSES/MIT.txt`. Verify before copying any
  Horizon file [HORIZON-LICENSE].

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

## On-device probe during scaffold

A local `horizon-port env` probe on the scaffold host observed Linux x64 with
Node 24.22.3. `horizon-launcher`, `cargo`, `rustc`, `java` and `unzip` were
found in the system binary path. `horizon-ctl` was absent and
`cargo horizon-mod --help` failed with "no such command: horizon-mod", so the
build toolchain is not ready on that host. The default Horizon home under the
user profile existed with `options.txt`, one entry in `horizon-mods/`,
`horizon-native-mods/` absent, `horizon-mods.txt` present and
`HORIZON_SDK_BASE` unset. Machine paths and user names are omitted here. Use
`horizon-port env` on the target host instead of relying on this snapshot.

## Open research questions

These are tracked as roadmap issues under documentation and research:

- Read the full Hooks trait and `docs/modding/src/neoforge-counterparts.md` to
  build a verified Java-to-Horizon mapping table [HORIZON-NEOFORGE]
  [HORIZON-HOOKS-DIR].
- Read the native-route mixin pages and Part trait pages to verify exact field
  names and method names [HORIZON-NATIVE][HORIZON-NATIVE-MIXINS]
  [HORIZON-PARTS].
- Verify Windows and macOS Horizon game home defaults and launcher `--json`
  flag placement [HORIZON-LAUNCHER].
- Verify Horizon licence files and update `THIRD_PARTY_NOTICES.md` if needed
  [HORIZON-LICENSE].
- Inspect universal-modder and modporter only if a concrete feature needs them.
  They were listed in the brief and notices but were not read during the
  scaffold.
- Confirm the Horizon registry index 1 schema with a real index file and add a
  fixture [HORIZON-REGISTRY-INDEX][HORIZON-MODS].
