# CLI contract

`horizon-port` is the command-line interface in `src/cli.mjs`. Every command
calls the shared implementation in `src/core.mjs`, and the MCP server exposes
the same functions. This document is the contract for command arguments, text
output, JSON output and exit codes.

```sh
horizon-port <command> [options]
```

No arguments, `help`, `--help` and `-h` print the usage text to stdout and exit
0.

## Option syntax

- Options are `--name value` or `--name=value`. Boolean flags take no value.
- `--` ends option parsing; everything after it is positional.
- `--root` may be repeated and accumulates. Other value options keep the last
  value.
- `-` is treated as a positional argument, not an option.
- Paths are ordinary argv entries. A path with spaces, quotes or other shell
  characters works when the caller passes it as one argument; the CLI never
  builds a shell command. Quote paths in your own shell (`"a b"`), not for the
  CLI.
- Relative paths are accepted for every input and output option; the process
  resolves them against its working directory. File output locations in JSON
  (`outDir`, `reportPath`) are reported as absolute paths. Reports use paths
  relative to the inspected root. The `env` probe reports the `--game` value as
  given, so pass an absolute path if its JSON must contain absolute paths.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success, including help and no arguments. |
| `1` | Runtime error: missing or unreadable input, invalid JSON, refused extraction, archive failure. `search` also exits `1` when an opt-in launcher or online source reports an error, after printing its result. `build` and `launcher` exit `1` for a failed or timed-out run after printing their evidence. `validate-layout` exits `1` for an invalid layout after printing its document. |
| `2` | Usage error: unknown command or option, missing required argument or option value, invalid option value, unexpected positional argument, or an unknown `parity`, `build` or `launcher` subcommand. |

Usage errors print `horizon-port: <message>` and the usage text to stderr.
Runtime errors print `horizon-port: <message>` to stderr. No JSON document is
written to stdout for a usage or runtime error, with three exceptions that print
their result first: `search` exits `1` for a failed opt-in source, `build` and
`launcher` exit `1` for a failed or timed-out run, and `validate-layout` exits
`1` for an invalid layout.

Reports are deterministic: no timestamps, sorted collections, and no temporary
extraction paths.

## JSON document versions

Every `--json` document carries `schemaVersion` and `kind`. The current version
is `1`. Adding an optional field keeps the version. Renaming, removing or
retyping a field bumps it. Consumers must ignore unknown fields.

| Command | `kind` |
| --- | --- |
| `inspect --json` | `horizon-port-inspection` |
| `classify --json` | `horizon-port-classification` |
| `report --json` | Composite, see below; each embedded document has its own `kind`. |
| `extract --json` | `horizon-port-extraction` |
| `parity plan --json` | `horizon-port-parity-plan` |
| `parity compare --json` | `horizon-port-parity-comparison` |
| `search --json` | `horizon-port-search` |
| `env --json` | `horizon-port-env-probe` (see `docs/env-probe.md`) |
| `build --json` | `horizon-port-build-evidence` |
| `launcher --json` | `horizon-port-launcher-evidence` |
| `validate-layout --json` | `horizon-port-hmod-layout` |
| `inspect-wasm --json` | `horizon-port-wasm-inventory` |
| `triage-modpack --json` | `horizon-port-modpack-triage` |
| `scaffold --json` | `horizon-port-scaffold` |
| `migrate-data --json` | `horizon-port-data-migration` |
| `transpile --json` | `horizon-port-transpile` |
| `auto-port --json` | `horizon-port-auto-port` (or `horizon-port-auto-port-modpack` with `--modpack`) |

## auto-port

```sh
horizon-port auto-port <path> --out <dir> [--modpack] [--target auto|content|native|wasm]
  [--decompile] [--backend auto|vineflower|cfr|javap] [--decompiler-jar <path>]
  [--remapper-jar <path>] [--mappings <path>] [--include-libraries]
  [--usage personal|public] [--accept-responsibility] [--written-permission <note>]
  [--skip-compile-fix] [--check-sdk] [--max-iterations <n>] [--cargo <path>]
  [--horizon-commit <hex>] [--mixins-commit <hex>] [--force] [--json]
```

Chains inspection, licence gating, optional decompilation, data migration, deep
transpilation, `.hmod` layout validation, bounded `cargo check` auto-fixing,
`HANDOFF.json`, parity planning and initial mechanical evidence generation.
Runtime and gameplay parity rows stay `PENDING` (fail-closed, verdict
`NOT ACHIEVED`). Pass `--modpack` to run batch carry-over across a modpack
directory, `.mrpack` or CurseForge pack, skipping remote-only, `Doesn't-run` and
known library mods.

## inspect

```sh
horizon-port inspect <path> [--json]
```

`<path>` is a mod directory, `.jar`, `.zip` or `.hmod`. Extra positional
arguments are a usage error.

Text output is one labelled line each for the mod name/id/version, loader,
manifest, licence, input type, resource root, Java and Kotlin file counts,
class/source file count, mixin config count, and asset and data totals with
sorted category counts.

JSON output adds `schemaVersion`, `kind`, `input` (absolute path), `sourceType`
(`directory` or `archive`), `resourceRoot` (relative), `metadata`, `mixins`,
`content` (`assets` and `data`), `classes`, `nestedJars` and `source`.

Missing input exits `1` with `Not found: <path>`.

## classify

```sh
horizon-port classify <path> [--json]
```

Text output is `Classification`, `Score`, `Counts` and one `Reason` line per
reason. JSON output adds `schemaVersion`, `kind`, `classification`, `score`,
`reasons`, `counts` (`supported`, `partial`, `unsupported`, `blocking`,
`total`), `blockers`, `partial` and `unsupported`. The classification is
`Works`, `Partly` or `Doesn't-run`.

## report

```sh
horizon-port report <path> [--json]
```

The default output is the Markdown report starting with
`# Horizon Port Report:`. Its sections are Source, Classification, Inventory,
API Mapping, Horizon Hook Reference, Parity Plan and Next Steps.

`--json` returns a composite object:

| Field | Contents |
| --- | --- |
| `report` | The Markdown text, identical to the default output. |
| `inspection` | The `horizon-port-inspection` document. |
| `mapping` | The Java-to-Horizon mapping document with a `mappings` array. |
| `classification` | The `horizon-port-classification` document. |
| `plan` | The `horizon-port-parity-plan` document. |

The embedded documents follow their own contracts and each carries its own
`schemaVersion` and `kind`; the composite object has no separate identifier.

## extract

```sh
horizon-port extract <path> --out <dir> [--force] [--inventory] [--json]
```

`--out` is required. Extraction writes `extraction-report.txt` (sorted relative
paths and SHA-256 digests) and, with `--inventory`, `inventory-report.txt`
(source and class paths, sizes and digests, no file bodies). File bodies and
reports are written under `<dir>` only; the input tree is never modified.

An existing output directory is refused unless `--force` is given. The refusal
is a runtime error (`1`) naming the directory, and the existing output is left
untouched. Extraction stages into a sibling temporary directory and renames it
into place, so a failed extraction leaves neither a partial output nor a
staging directory.

JSON output adds `schemaVersion`, `kind`, `outDir` and `reportPath` (absolute),
`files` (relative paths, sorted), `digests` (path to SHA-256), `mod`
(`id`, `name`, `version`, `loader`), `report` (the report text) and, with
`--inventory`, `inventory` with `reportPath`, `report`, `files`, `counts`
(`java`, `kotlin`, `class`), `total` and `bytes`.

## parity plan

```sh
horizon-port parity plan <path> [--out <plan.json>] [--mechanics <values.json>] [--json]
```

Text output starts with `# Parity Plan:` and lists classification, plan digest,
loader, licence, row counts and a Markdown row table.

`--out` writes the plan as indented JSON. The plan contract, digest rules and
stale-plan behaviour are documented in `docs/parity-plan-schema.md`. The plan
has `schemaVersion: 1`, `kind: "horizon-port-parity-plan"`, `mod`, `rows`,
`summary` and `planDigest`.

`--mechanics` reads a JSON array, or an object with a `mechanics` array, of
`{ name, group, value, unit, source }` objects and adds mechanics rows. Invalid
mechanics JSON is a runtime error (`1`). A missing input is a runtime error and
no plan file is written.

## parity compare

```sh
horizon-port parity compare <plan.json> <evidence.txt> [--json]
```

Text output starts with `# Parity Comparison:` and includes the result, the
plan digest, the row summary, a Markdown row table and any plan, unplanned-id or
evidence parse errors. `PARITY ACHIEVED` requires a valid plan, matching plan
digests, no parse errors, no unplanned evidence and a `PASS` status for every
row.

JSON output adds `schemaVersion`, `kind`, `achieved`, `result`, `planDigest`,
`planErrors`, `mod`, `summary`, `rows`, `unplanned` and `parseErrors`.

Exactly two file paths are required. Missing, unreadable or invalid-JSON files
are runtime errors (`1`) that name the file.

## search

```sh
horizon-port search <query> [--root <dir>] [--index <index.json>] [--limit <n>]
                   [--launcher] [--launcher-timeout <ms>] [--modrinth]
                   [--curseforge] [--online] [--online-limit <n>] [--json]
```

The query is every positional argument joined with spaces. It searches the
built-in API map by default, plus any `--root` mod roots, `--index` registry
index, opt-in `--launcher` results and opt-in online sources. `--modrinth` and
`--curseforge` select online sources; `--online` selects both. Online search is
opt-in, uses TLS 1.3 or later and makes one request per source.

`--limit` must be a positive integer. `--launcher-timeout` must be a positive
integer. `--online-limit` must be an integer from 1 to 25. Invalid values are
usage errors (`2`).

Text output starts with `# Registry Search:` and a `Results:` summary line,
optional `Index:`, `Local:`, `Launcher:` and `Online <source>:` lines, then one
`- [<kind>] <id>: <summary>` line per result with an optional `source:` line.

JSON output adds `schemaVersion`, `kind`, `query`, `results`, `index`, `local`,
`launcher`, `online` and `summary` (`total`, `api`, `mod`, `launcherMod`,
`onlineMod`, `registryProject`, `registryRevoked`, `registrySkipped`).
`launcher` and `online` are `null` unless requested. Each result has a `kind`
such as `api`, `mod`, `registry-project`, `launcher-mod` or `online-mod`.

A launcher or online source failure is reported inside the result and makes the
command exit `1`. A missing or unreadable `--index` file is reported as
`index.error` while the search still exits `0`, because the other sources were
searched. A `--root` that does not exist contributes no mods.

## env

```sh
horizon-port env [--game <dir>] [--no-versions] [--json]
```

Probes tools, launcher versions and paths. `--no-versions` skips version
queries. `--json` returns the contract documented in `docs/env-probe.md`
(`schemaVersion: 1`, `kind: "horizon-port-env-probe"`). The text form is a
human view and is not part of the contract. Positional arguments are a usage
error.

## build

```sh
horizon-port build [build|check|hooks|fits|sdk-diff|use-jar]
                   [--mod <file>] [--wasm] [--kind <kind>]
                   [--query <text>] [--all] [--build <name>]
                   [--from <build>] [--to <build>]
                   [--jar <path>] [--take <prefix>]
                   [--cargo <path>] [--timeout <ms>] [--json]
```

Runs `cargo horizon-mod` subcommands (`build`, `check`, `hooks`, `fits`,
`sdk diff` and `use-jar`) through `runHorizonModCommand()` and prints
deterministic evidence (`schemaVersion: 1`,
`kind: "horizon-port-build-evidence"`). `--mod` is required for `check`,
optional for `fits` and rejected for `build`. `--wasm` adds `--wasm` to a
build. `--query` is required for `hooks` (with optional `--all`). `--build` may
be repeated for `fits`. `--from` and `--to` are required for `sdk-diff`.
`--jar` is required for `use-jar` (with repeatable `--take` prefixes).
`--cargo` overrides the cargo executable and `--timeout` is in milliseconds.
`--trust-native-code` is never passed.

`status` is one of `passed`, `failed`, `blocked` or `timeout`. A host without
the `cargo horizon-mod` subcommand produces `blocked`, never a pass. When
`horizon-launcher` is on `PATH`, a blocked result also reports the launcher
native-build route as an `alternative`. Captured output is bounded (200 lines
and 64 KiB by default), machine roots become `<workspace>`, `<home>`, `<tmp>`,
`<bin>` and `<sdk>` labels, timestamps and durations are masked, and `digest`
is the SHA-256 of the canonical evidence. A `failed` or `timeout` result exits
`1`; a `blocked` result exits `0` because the command itself ran correctly.

## launcher

```sh
horizon-port launcher [versions|instance-list|mods-list|mods-check]
                      [--installed] [--launcher <path>] [--timeout <ms>] [--json]
```

Runs a read-only `horizon-launcher` inspection command (`versions`,
`instance list`, `mods list` or `mods check`, with `--json`) through
`runHorizonLauncherCommand()` and prints deterministic evidence
(`schemaVersion: 1`, `kind: "horizon-port-launcher-evidence"`). `--installed`
applies to `versions`. `--launcher` overrides the launcher executable and
`--timeout` is in milliseconds. `--trust-native-code` is never passed.

Output normalization, bounding, digest calculation and exit codes match
`build`: a missing launcher returns `status: "blocked"` and exits `0`, while
`failed` and `timeout` exit `1`.

## validate-layout

```sh
horizon-port validate-layout <path> [--json]
```

`<path>` is a `.hmod` package directory or archive. The command runs
`validateHmodLayout()`, the same function the MCP `validate-layout` tool calls.
It validates the package layout only: manifest presence and id pattern,
portable paths (forward slashes, no symlinks, no dot segments), the entry limit,
assets/data namespace agreement, native/wasm marker pairing, native pins and
refused fields, icon PNG limits, and the install target. It does not read
`mod.wasm` contents or `sha512`, build the package, run it, or check behaviour
or parity.

Text output starts with `# Horizon .hmod layout:` and lists validity, manifest,
markers, namespaces, counts, the install target and every error or warning with
its code and relative path.

JSON output is the `horizon-port-hmod-layout` document with `schemaVersion: 1`,
`sourceType`, `valid`, `errors`, `warnings`, `manifest`, `markers`,
`namespaces`, `counts` and `install`. Issues use paths relative to the package
root, never absolute paths.

Exit code is `0` when the layout is valid and `1` when it has errors, after the
text or JSON document is printed. A missing or unreadable path is also `1`, with
no document.

The name says what the function proves. `validateHmodLayout()` validates the
layout, not the mod: it never parses the wasm binary, verifies its `sha512`,
builds, runs or compares behaviour, so a bare `validate` would overclaim.
`check-layout` was rejected because the command does thorough validation and
returns structured errors and an install target, not a trivial check.

## inspect-wasm

```sh
horizon-port inspect-wasm <path> [--json]
```

`<path>` is a wasm module file. The command runs `readWasmSections()`, the same
function the MCP `inspect-wasm` tool calls. It reads the binary as data and
reports the header version, the section table, custom section names, imports,
memory limits, exports and the start function index. The module is never
instantiated or executed, and the type, function, code, data and element section
bodies are not decoded.

Text output starts with `# Wasm inventory` and lists the byte length, the
section table, imports, exports, memories, start function, custom sections and
import modules.

JSON output is the `horizon-port-wasm-inventory` document with `schemaVersion:
1`, `byteLength`, `sections`, `imports`, `exports`, `memories` and `summary`.

A file that is not a wasm module or is malformed exits `1` with the parser error
and no document. A missing path is also `1`.

The name states the mode. `readWasmSections()` is a shallow static inventory,
never instantiated, that does not fully decode the module or check its semantic
validity, so a bare `wasm` would overclaim. `inspect-wasm` says it inspects.

## triage-modpack

```sh
horizon-port triage-modpack <path> [--json]
```

`<path>` is a directory of mod archives, a Modrinth `.mrpack` archive, or a
CurseForge `manifest.json` (or `modrinth.index.json`). The command runs
`triageModpack()`, the same function the MCP `triage-modpack` tool calls. It
runs offline only: local archives are inspected and classified, shared library
IDs are deduplicated, and remote-only entries are reported as `uninspected`
without making network requests.

Text output renders deterministic Markdown starting with `# Modpack triage`.
JSON output is the `horizon-port-modpack-triage` document with `schemaVersion:
1`, `format`, `source`, `summary`, `entries`, `deduplicated` and
`nestedLibraryIds`.

A missing path, invalid manifest JSON or malformed archive exits `1` with an
error message and no document.

## scaffold

```sh
horizon-port scaffold <path> --out <dir> [--kind content|native|wasm]
  [--horizon-commit <40-hex>] [--mixins-commit <40-hex>] [--force] [--json]
```

`<path>` is a mod directory, `.jar`, `.zip` or `.hmod` archive. The command
runs `scaffoldPort()`, the same function the MCP `scaffold` tool calls. It
writes a deterministic, clean-room Horizon `.hmod` skeleton into `--out` (a
caller-supplied directory outside this repository) with `horizon-mod.toml`,
carried `assets/` and `data/` files, and (for `native` or `wasm`) `Cargo.toml`
pointing at `.horizon/sdk/api/crates/horizon-mod-api` plus `src/lib.rs` with
`#[mod_api::horizon_mod]` and `TODO(PAR-xxx)` anchors from the parity plan.

No third-party Java or Kotlin code is copied or transpiled. When `--kind` is
omitted, the generator chooses `native` if code or behaviour signals are
detected and `content` otherwise. For `native` scaffolds, `[native]` commit
pins are emitted only when both `--horizon-commit` and `--mixins-commit` are
supplied as 40-character hex commits. For `wasm` scaffolds, no `[wasm]` table
is emitted until `mod.wasm` exists.

Output is written to a sibling staging directory and validated with
`validateHmodLayout()` before replacing `--out`. Existing output without
`--force`, overlapping input/output paths, missing manifests, non-portable
resource paths and invalid commit pins fail closed and leave no partial output
or staging directory.

Text output renders deterministic metadata, SHA-256 digests and any layout
warnings without printing the output directory path. JSON output is the
`horizon-port-scaffold` document with `schemaVersion: 1`, `target`, `outDir`,
`mod`, `namespaces`, `nativePinsEmitted`, `planDigest`, `todoAnchors`, `files`,
`digests` and `layout`.

## migrate-data

```sh
horizon-port migrate-data <path> --out <dir> [--force] [--json]
```

`<path>` is a mod directory, `.jar`, `.zip` or `.hmod` archive. The command runs
`migrateData()`, the same function the MCP `migrate-data` tool calls. It reads
`data/` files using the rules verified against pinned Horizon commit `54699dc`
in `[HORIZON-CONTENT]` and `[HORIZON-NEOFORGE-DATA]`:

- Horizon registry declarations (`block`, `item`, `creative_tab`, `mob_effect`,
  `entity_type`, `menu`, `fluid`, `vanilla_block_shapes`) stay under
  `data/<ns>/horizon/<category>/`.
- Standard 26.3 data-pack files live under `data/<ns>/<category>/`, not under
  `data/<ns>/horizon/`. Pre-1.21 plural folders (`recipes`, `loot_tables`,
  `advancements`, `item_modifiers`, `predicates` and plural `tags/*` folders)
  are renamed to singular, and `worldgen/configured_feature` and
  `worldgen/configured_carver` are renamed to `worldgen/feature` and
  `worldgen/carver`.
- Documented NeoForge biome modifiers and the six built-in `entity_type` data
  maps are carried with validated `neoforge:conditions` and holder sets.
- Unmapped or unsupported files (custom recipe serializers, custom biome
  modifier types, global loot modifiers, structure modifiers, unsupported
  `neoforge:conditions` or holder sets, unverified categories, namespace-fence
  violations and non-JSON files) are not rewritten or copied into the output
  data tree. They are recorded explicitly in `unmapped` with relative path,
  SHA-256, rule code, reason and citation.

Output is staged into a sibling temporary directory and writes
`migration-report.json` and `migration-report.txt` (relative paths and SHA-256
digests only, no timestamps or absolute paths). The input directory is never
modified. Existing output without `--force`, overlapping input/output paths,
malformed JSON, non-portable paths and case or target-path collisions fail
closed and leave no partial output or staging directory. Migrated files are not
verified to load unchanged until checked with `cargo horizon-mod check` or a
Horizon run.

JSON output is the `horizon-port-data-migration` document with
`schemaVersion: 1`, `note`, `summary`, `migrated`, `carried`, `unmapped`,
`outDir`, `reportPath`, `reportJsonPath` and `report`.

## `shader <inspect|validate|convert|check|parity>`

```sh
horizon-port shader inspect <path> [--json]
horizon-port shader validate <path> [--json]
horizon-port shader convert <path> --out <dir> [--id <id>] [--usage personal|public] [--accept-responsibility] [--naga <path>] [--json]
horizon-port shader check <path> [--horizon-shader <path>] [--json]
horizon-port shader parity <path> [--json]
```

Inspect, validate, convert, compile-check, or build a fail-closed parity plan
for an Iris/OptiFine GLSL `shaders/` pack or a Horizon Shader API 0.2
`.hshader` package [HORIZON-SHADERS][HORIZON-SHADERS-API][HORIZON-SHADERS-REF]
[HORIZON-SHADER-SPEC]. Every subcommand calls the same `src/core.mjs` functions
as the MCP `shader` tool and returns matching JSON when `--json` is passed.

- `inspect`: returns `{ inspection, classification }`.
- `validate`: validates `horizon-shaders.toml` schema 1 (`api = "0.2"`),
  stage dependencies, `HSHADER_LIMITS` caps, archive safety and WGSL static
  lint rules. Exits `1` when invalid.
- `convert`: enforces the fail-closed licence gate (`--usage`,
  `--accept-responsibility`), expands `#include` graphs, generates
  `horizon-shaders.toml`, translates stages to Horizon API 0.2 WGSL, writes
  `SHADER_PORTING.md` and runs `validateHshaderLayout()`. Optionally invokes
  `naga` when `--naga` or `HORIZON_NAGA_BIN` is provided.
- `check`: runs `horizon-shader check --json` and returns `status: "blocked"`
  when the binary is unavailable or times out (never upgrading blocked to pass).
- `parity`: builds a `horizon-port-parity-plan` schema 1 document compatible
  with `parity compare`, including `SHADER-CHK-001` and `SHADER-VIS-001`
  (`HORIZON_STILL=1` + `horizon-ctl screenshot-sequence`).

## `resourcepack <inspect|validate|migrate|parity>`

```sh
horizon-port resourcepack inspect <path> [--json]
horizon-port resourcepack validate <path> [--use-ffprobe] [--validate-with naga|glslang] [--json]
horizon-port resourcepack migrate <path> --out <dir> [--target-format <n>] [--auto-stream-sounds] [--force] [--usage personal|public] [--accept-responsibility] [--written-permission <ref>] [--json]
horizon-port resourcepack parity <path> [--json]
```

Inspect, validate budgets/shaders, deterministically migrate, or build a
fail-closed parity plan for a standalone Minecraft resource pack directory or
`.zip` archive [HORIZON-RESOURCE-PACKS][HORIZON-PACK-OVERLAYS]. Every
subcommand calls the same `src/core.mjs` functions as the MCP `resourcepack`
tool and returns matching JSON when `--json` is passed.

- `inspect`: returns `{ inspection, classification }` mapped against the 51-row
  Horizon 26.3 compatibility table (43 `works`, 7 `partly`, 1 `no`).
- `validate`: returns `{ budget, shaders }`, enforcing cross-platform path
  safety, PNG IHDR dimensions (`<= 1024x512` armor/CEM), Ogg Vorbis size and
  duration limits (`4 MiB / 90s` effect vs `24 MiB / 20m` stream), the
  `96`-block emissive cap, `*.png.mcmeta` checks, overlay format overlap, and
  `shaders/core/` / `shaders/post/` lints. Exits `1` on budget errors or failed
  external shader checks.
- `migrate`: enforces the fail-closed licence gate (`--usage`,
  `--accept-responsibility`, `--written-permission`), upgrades `pack.mcmeta`,
  converts legacy `models/item/*.json` `overrides` to `items/*.json`, migrates
  vanilla armor layers to `equipment/` (preserving `optifine/cit/` armor names),
  optionally rewrites oversized sounds to `"stream": true`, preserves Polytone
  and OptiFine files with diagnostics, and writes `RESOURCEPACK_PORTING.md`.
- `parity`: builds a `horizon-port-parity-plan` schema 1 document compatible
  with `parity compare`, keeping `RP-RUNTIME-001` `partial` until verified in
  Horizon 26.3.

## `datapack <inspect|upgrade|package|parity>`

```sh
horizon-port datapack inspect <path> [--json]
horizon-port datapack upgrade <path> --out <dir> [--backend builtin|horizon-cli|auto] [--force] [--usage personal|public] [--accept-responsibility] [--written-permission <ref>] [--json]
horizon-port datapack package <path> --out <dir> [--id <id>] [--name <name>] [--version <ver>] [--force] [--usage personal|public] [--accept-responsibility] [--written-permission <ref>] [--json]
horizon-port datapack parity <path> [--json]
```

Inspect, upgrade (26.2 to 26.3), package as a Horizon content `.hmod`
directory, or build a fail-closed parity plan for a standalone Minecraft data
pack directory or `.zip` archive [HORIZON-DATAPACK-UPGRADE][HORIZON-MODPACKS-DOC].
Every subcommand calls the same `src/core.mjs` functions as the MCP `datapack`
tool and returns matching JSON when `--json` is passed.

- `inspect`: returns `{ inspection, classification }` including `pack.mcmeta`,
  namespaces, worldgen and gameplay inventories, `.mcfunction` paths,
  unsupported `world_preset` files, plural directory renames, and licence tier.
- `upgrade`: enforces the fail-closed licence gate, runs the pure-JS 26.2 to
  26.3 worldgen and `.mcfunction` upgrader (or optional
  `horizon-port-pack-cli upgrade-datapack` with `--backend horizon-cli|auto`),
  and writes `DATAPACK_UPGRADE.md`.
- `package`: generates a minimal `horizon-mod.toml` (`api = "0.2"`,
  `side = "server"`, `ported_from`), copies `data/`, enforces the licence gate,
  and validates with `validateHmodLayout()`.
- `parity`: builds a `horizon-port-parity-plan` schema 1 document with an
  explicit `dp-server-fidelity` row kept `blocked` until vanilla 26.2 vs 26.3
  dedicated-server comparison runs outside CI.

## `audit-hmod-upgrade`, `upgrade-hmod`, and `compare-modprofile`

Audit, upgrade, and benchmark existing native or Wasm Horizon `.hmod` packages
and Rust crates [HORIZON-SDK-SURFACE][HORIZON-NATIVE-REBUILDS][HORIZON-MODPROFILE].
Every command shares `src/core.mjs` with the matching MCP tool
(`audit_hmod_upgrade`, `upgrade_hmod`, `compare_modprofile`) and returns deep-equal
JSON when `--json` is passed.

- `audit-hmod-upgrade`: resolves the target Horizon version via
  `resolveTargetVersion()`, flags retired layouts (`horizon-mixin.toml`,
  `horizon-native.json`, `[[inject]]`, `[[native.state]]`, older `api`
  versions, `.hnmod` archives), and cross-references `uses.json` or Rust source
  scans against optional old/new `surface.json` diffs.
- `upgrade-hmod`: defaults to `replace-eol` mode (scraps retired files and
  deprecated APIs for modern target-version equivalents). Pass
  `--keep-deprecated` to inspect without dropping deprecated APIs. Enforces
  fail-closed `evaluateTranspileGate()` licence checks and writes
  `UPGRADE_CHANGES.md` plus `HANDOFF.json`.
- `compare-modprofile`: compares two `/modprofile` Marker Table JSON files (up
  to 8 MiB each), reporting call deltas, total/mean nanosecond deltas, log2
  bucket shifts, and optional `--threshold <pct>` regression checks. Exit code
  is `1` when a hook exceeds the regression threshold.
- `upgrade-legacy-pack`: auto-detects and deterministically upgrades pre-1.6
  texture packs, 1.6-1.20.6 resource packs, pre-1.13/1.13-1.20.6 data packs,
  legacy GLSL 120 / Shader API 0.1 shader packs, `.schematic` NBT structures,
  and declarative CraftTweaker `.zs` / KubeJS recipe scripts into a
  caller-supplied external workspace (`--out <dir>`). Mirrors the MCP
  `upgrade_legacy_pack` tool through `upgradeLegacyPack()` in `src/core.mjs`.
