# Horizon porting playbook

This playbook describes the basic end-to-end path from a Minecraft Java mod
(Fabric, Quilt, Forge or NeoForge) to a Horizon `.hmod` port with evidence of
feature parity. It matches the current scaffold in `src/core.mjs`, `src/cli.mjs`
and `src/mcp.mjs`. Follow `docs/policy.md` for licence and clean-room rules and
`docs/horizon.md` for Horizon facts and sources.

## 1. Mental model

This repository is the framework and tooling only. All port outputs, including
the ported `.hmod`, Rust crate, extracted assets and evidence from real mods,
must be written to a caller-supplied workspace outside this repository and are
never committed here. `docs/policy.md` gives the rule.

Horizon is a Rust rewrite of Minecraft Java 26.3. Java JARs do not run on
Horizon [MAKE-A-MOD][HORIZON-MODPACKS]. A port has two parts:

1. Content carry-over: assets, data, models, textures, language files and
   metadata extracted from the original mod.
2. Behaviour reimplementation: Rust code using `horizon-mod-api` that recreates
   commands, registries, hooks, networking, config and rendering in Horizon.

Open-source mods get the strongest automation because source files make
feature extraction easier. Closed-source and unlicensed mods stay in scope
through black-box observation and clean-room reimplementation. Never copy or
translate third-party code into a port [HORIZON-MODPACKS].

The classifier uses three labels. The rules are checked in this order:

1. `Doesn't-run` when there is no recognized manifest, at least one blocking
   mapping, or no detected mappings at all.
2. `Works` when every detected mapping is supported.
3. `Partly` when at least one mapping is supported or partial, and at least one
   mapping is partial or non-blocking unsupported.
4. `Doesn't-run` otherwise, when only non-blocking unsupported mappings remain.

| Label | Meaning | Common case |
| --- | --- | --- |
| `Works` | Every detected feature has a deterministic carry-over or direct scaffold target. | A content-only mod with a recognized manifest. |
| `Partly` | At least one feature needs a manual Rust rewrite, but a baseline scaffold exists. | Most Java mods with code, mixins, events, commands, config, networking or rendering. |
| `Doesn't-run` | A baseline port cannot start without a redesign or missing information. | Missing manifest, JNI native library, JVM coremod or ASM transformation, or JVM instrumentation. |

`Works` does not mean a Java JAR runs on Horizon. Horizon loads Rust mods only,
so the label means the detected work is carry-over or scaffolding
[HORIZON-MODPACKS]. `Doesn't-run` is a triage result, not a ban on porting:
redesign the feature as Hooks, a pinned native mixin or an external process,
then port it [HORIZON-HOOKS].

### Score

`score = round(100 * (supported + 0.5 * partial) / max(total, 1))`

Each detected mapping counts once. A supported mapping weighs 1, a partial
mapping weighs 0.5 and an unsupported mapping, blocking or not, weighs 0.
Worked examples:

| Mappings | Score |
| --- | --- |
| 3 supported | 100 |
| 1 supported, 2 partial | 67 |
| 1 supported, 1 partial, 1 unsupported | 50 |
| 1 supported, 1 partial, 3 blocking | 30 |
| no manifest, 1 Java source mapping | 50 |
| no mappings | 0 |

The score measures mapping coverage, not the chance that a port succeeds. A
`Doesn't-run` result can keep a non-zero score when features were detected but
the manifest is missing or a blocker is present.

`counts.unsupported` excludes blocking mappings, which `counts.blocking` counts,
so `supported + partial + unsupported + blocking = total`. The `unsupported`
array includes blocking ids.

### Reason order

Reasons are deterministic for one inspection and always appear in this order:

1. missing manifest,
2. blocking features, with ids sorted,
3. no detected features,
4. partial rewrite, with ids sorted,
5. non-blocking unsupported mappings, with ids sorted,
6. the label note: the `Works` note, or the baseline note for a missing manifest.

The `blockers`, `partial` and `unsupported` id arrays are sorted by code unit.
The rubric is implemented by `classifyInspection()` in `src/core.mjs`.

## 2. Check the licence and clean-room boundary

Before reading code or extracting anything, decide which row of the licence
matrix in `docs/policy.md` applies. Record the mod licence, source URL and the
allowed evidence sources. For ports, fill `ported_from = { id, version,
license, url }` in `horizon-mod.toml` [HORIZON-MANIFEST]. Assets and data can
still be copyrighted even when code is not. Do not redistribute original assets
without permission or a compatible licence. No game files or real mod JARs
belong in this repository.

`horizon-port report` prints the classifier's tier, allowed evidence sources and
publication gate. `horizon-port parity plan` adds a `licence-gate` row with the
same fields plus a `ported_from` reminder. The classifier is a workflow hint, not
legal advice, so the decision recorded in the port notes stays authoritative.

### Black-box workflow for closed-source and unlicensed mods

When no source is available, or the licence forbids reading it, recover
requirements from permitted observation only [REA-SKILL][CRAFT-CLEANROOM].
Allowed sources are public documentation, the mod's own metadata and resource
files, runtime logs, and scenario inputs and outputs. Do not decompile, read
code as source, translate it or copy strings and structure from the original
into the port. Class metadata may be counted, never read as source.

1. Record the licence decision first: all rights reserved, no derivatives,
   non-commercial or unknown. Unknown is treated as all rights reserved until
   verified.
2. Write the observation scenario before running it: the mod file name and
   SHA-256, the game and Horizon versions, the config, the exact inputs, the
   expected observable outputs and what is out of scope.
3. Run the original in an isolated game folder, capture the log and outputs,
   and measure numbers (damage, cooldown, drop rate, tick timing) over several
   runs. Record a range or the exact distribution, not one lucky sample.
4. Redact account names, hostnames, tokens and absolute home paths from every
   capture.
5. Turn observations into parity plan rows: one row per observable behaviour,
   with the scenario id and measurement as the evidence note.
6. Reimplement the behaviour independently against the Horizon API. The
   observation record is the specification; the original code is never the
   input.
7. Record limitations: what could not be observed, what is ambiguous, and
   which rows stay `PENDING` or `BLOCKED`.

`docs/observation-evidence.md` is the record template. No-licence and
all-rights-reserved ports may stay private or be authorized by the
rightsholder. Publishing needs permission; without it, keep the port in the
external workspace and do not distribute it.

## 3. Triage a mod

Probe the local environment first:

```sh
horizon-port env
```

The probe checks `horizon-launcher`, `horizon-ctl`, `cargo`, `rustc`, `java`,
the `cargo horizon-mod` subcommand, `HORIZON_HOME`, `HORIZON_SDK_BASE`
and the `horizon-mods` / `horizon-native-mods` directories. Current readiness
is reported separately for inspect, build and launch. Treat probe output as
machine data, not repository content.

Inspect, classify and report the mod:

```sh
horizon-port inspect <mod-dir-or-jar> --json
horizon-port classify <mod-dir-or-jar>
horizon-port report <mod-dir-or-jar>
```

The inspection reads the manifest (`fabric.mod.json`, `quilt.mod.json`,
`META-INF/mods.toml`, `META-INF/neoforge.mods.toml` or `horizon-mod.toml`),
mixin configs, source structure, assets, data and dependency metadata. Nested
jars such as Fabric `META-INF/jars/` entries and Forge jarjar jars are opened
up to a depth of two levels. Each nested jar is listed in `nestedJars` with its
relative path and depth, and skipped jars carry `skipped: true` with a reason.
Inspected entries record their inner metadata and class counts. Nested classes
are included in the aggregate `classes` counts and in `classes.origins` under
the nested jar path, with nested paths separated by `!/`. Reports are
deterministic text: sorted collections, no timestamps and no temporary
extraction paths.

Use `skills/triage/SKILL.md` for the full triage procedure. The MCP tools
`env`, `inspect`, `classify`, `report`, `extract` and `parity` expose the same
operations.

### Registry search input

`horizon-port search <query> [--root <dir>] [--index <index.json>]` and the MCP
`search` tool read the built-in API map, local mod roots and an optional offline
registry index. The index is schema 1 of the Horizon registry `index.json`
[HORIZON-REGISTRY-INDEX]:

- `schema` is read. A missing schema is treated as 1. A newer schema is refused
  with an "update Horizon" note instead of being misread.
- `projects[]` fields are type-checked. A project needs a valid unique
  `[a-z0-9_]{1,64}` id, a `license` and a `source`. Malformed projects, versions
  and revoked entries are skipped and counted, never guessed at.
- `revoked[]` entries match by project id (every version) or by file `sha256`
  (that version). Fully revoked projects are labelled with the reason and
  counted separately from available projects.
- `versions[]` is newest first, so the latest-version summary uses the first
  readable version.
- Output is sorted and deterministic. It carries no `generated` timestamp and no
  absolute path.

Local roots may be directories or `.jar`, `.zip`, `.hmod` or `.hpack` archives.
Archives are unpacked for their manifest and labelled with their extension, for
example `local hmod archive sample.hmod`. Discovery dedupes roots and copies by
manifest SHA-256, falling back to the manifest path, and stops at 500 mods by
default. Pass `--limit <n>` (MCP `limit`) to change the cap. The result's
`local` object reports the root count, returned mods, duplicates and whether the
cap truncated the walk.

Launcher search is opt-in: `--launcher` on the CLI or `launcher: true` on the
MCP tool runs `horizon-launcher mods search <query> --json` with a timeout
(`--launcher-timeout <ms>`, default 10000). It may use the network, so it never
runs without the flag, and an offline search never starts a process. The
launcher's source labels are returned unchanged. The toolkit reads no
credentials and prints no raw launcher output. A missing launcher, timeout,
non-zero exit, invalid JSON or unrecognized JSON shape is reported in the
result's `launcher.error` and in the text output. The offline results are still
returned, and the CLI exits 1 so a script cannot mistake the failure for
success.

Online project search is a separate opt-in: `--modrinth`, `--curseforge` or
`--online` on the CLI, or `sources` on the MCP tool. It makes at most one
request per source, asks for 10 results by default (`--online-limit`, maximum
25) and never retries. Requests use HTTPS with TLS 1.3 or later, certificate
validation on, no redirects and a 10 s timeout. A rate limit, HTTP error,
invalid JSON or unrecognized shape is reported per source and the CLI exits 1,
while the offline results are still printed. CurseForge needs
`CURSEFORGE_API_KEY` in the environment. The key is sent only to CurseForge and
is never printed. Modrinth needs no key. Only the query, a descriptive
User-Agent and, for CurseForge, the API key are sent. Response bodies are never
echoed, and results are not cached, matching the CurseForge terms. Modrinth
results link to `https://modrinth.com/<type>/<slug>`, and CurseForge results
use the `links.websiteUrl` the API returns
[MODRINTH-API][MODRINTH-TERMS][CURSEFORGE-API][CURSEFORGE-API-TERMS].

## 4. Extract content

```sh
horizon-port extract <mod-dir-or-jar> --out <work-dir>/extracted
```

Extraction copies `assets/`, `data/`, the recognized manifest, mixin configs,
`pack.mcmeta` and access wideners into `<work-dir>/extracted/resources/`. It
writes `extraction-report.txt` with sorted relative paths and SHA-256 digests.
The report is reproducible and contains no output directory path.

Add `--inventory` (MCP `inventory: true`) for clean-room planning. It also
writes `inventory-report.txt`, which lists every Java, Kotlin and class file as
a relative path with its size and SHA-256 digest. It never copies a file body
into the report or the extraction output. Use it to record what a source or
bytecode set covers without carrying third-party code into a port.

The output directory is caller supplied. Extraction refuses a filesystem root,
an output that contains the input and an output inside the input. An existing
output is kept unless `--force` is given, and `--force` replaces it only after
the new extraction succeeds. Files are staged beside the output first, so a
failed run leaves no partial directory. Use `--force` only when replacing a
known extraction directory.

Resource paths must work on every common filesystem. Absolute paths, `..`
segments, backslashes, Windows reserved names, trailing dots or spaces, control
characters and characters such as `:` or `?` are rejected, and paths that
collide case-insensitively are refused. Extraction uses `path.join` and
`os.tmpdir()`, so it follows the host separator and temporary directory rules.
On Unix-like systems, including Linux and the BSDs, the environment probe reads
`XDG_DATA_HOME` for the Horizon home when it holds an absolute path, as the XDG
base directory spec requires [XDG-BASEDIR]. On Windows it uses `LOCALAPPDATA`,
the local non-roaming application data folder [MS-KNOWN-FOLDERS], and on macOS
it uses `~/Library/Application Support` [APPLE-FILE-SYSTEM].

Extraction is inventory and carry-over, not conversion. Data paths and schemas
must be migrated to Horizon API 0.2 layouts such as `data/<id>/horizon/` and
validated with the pinned build [HORIZON-CONTENT].

Archives are checked before extraction. An entry with an absolute path, a `..`
segment or a symlink is rejected. Entries are inflated in-process with
Node.js zlib [NODE-ZLIB], so no external `unzip` binary is needed. The toolkit
also caps archives at 20000 entries, 256 MiB per entry and 1 GiB in total.
Nested jars are validated with the same path, entry-count and size limits, and
their contents are treated as data only. These caps are local defaults chosen
to stop zip bombs and entry floods, not Horizon limits. The same caps apply to
extraction from directory sources and to the inventory. Callers can override
them in code through `materialize(input, limits)` or
`extractMod(input, out, { limits })`.

## 5. Build the parity plan

```sh
horizon-port parity plan <mod-dir-or-jar> --out <work-dir>/parity-plan.json
```

The plan turns the inspection and API mapping into deterministic rows. Each
row has an id such as `PAR-001`, a category, a mapping status, a requirement, a
Horizon target, original evidence and a verification method. Plan rows cover:

- the Horizon manifest and `ported_from` metadata;
- each asset and data category found in the mod;
- Java source or bytecode, entrypoints, registries, events, commands,
  networking, config, keybindings, rendering, mixins, access wideners and
  reflection;
- blockers such as coremod ASM hooks, JNI or JVM internals.

Every row keeps the base fields `id`, `category`, `mappingStatus`,
`requirement`, `horizonTarget`, `originalEvidence` and `verification`. Some
rows add structured fields:

- `dataMigration` on `data-migration` rows: `schema`, `action`, `category`,
  `fileCount`, `namespaces`, `sourceRoot`, `horizonRoot` and `sources`. It
  separates schema and path migration from extraction for each data category
  [HORIZON-CONTENT].
- `hookSemantics` on `hook-semantics` rows: `kinds`, `contracts`,
  `cancellable`, `priority`, `receiveCancelled`, `out` and `sources`, linked to
  the mapping by `sourceMappingId`. It records listener priority, cancellation
  and output-field semantics instead of hiding them in prose [HORIZON-HOOKS].
  The three flags use `yes`, `no`, `mixed` or `unknown`; `unknown` means the
  hook family still needs checking against the pinned catalog before evidence
  is written.
- `mechanics` on `mechanics` rows: `name`, `group`, `value`, `unit` and
  `source`. Pass values with `--mechanics <values.json>` (an array or an object
  with a `mechanics` array) to record gameplay numbers as sourced claims that
  tests can check, rather than guessed constants in Rust code [CRAFT-MECHANICS].
- `licenseGate` on `licence-gate` rows: `tier`, `label`, `evidenceSources`,
  `publication`, `publishable`, `cleanRoom`, `portedFrom` and
  `portedFromMissing`. The row never blocks triage. Restrictive tiers carry a
  publication checkpoint instead of refusing to plan, and `portedFromMissing`
  names the `horizon-mod.toml` provenance fields still to fill.

New row groups are appended after the existing metadata, content and mapping
rows, so existing row ids and their order do not change. Rows are sorted by
fixed keys and repeated plans are byte-identical.

Use the plan as the checklist for the whole port. Do not drop rows because a
feature is inconvenient. If a feature is blocked, record that honestly.

## 6. Convert to a Horizon package

Follow `skills/convert/SKILL.md`.

- Create `horizon-mod.toml` with `api = "0.2"`, valid `id`, `name`, `version`,
  `license`, `side`, `capabilities`, `ported_from` and the minimal fields needed
  by the pinned Horizon build [HORIZON-MANIFEST][HORIZON-CONTENT].
- Copy assets under `assets/<id>/` and migrated data under `data/<id>/` in the
  `.hmod` package layout.
- For code mods, create a Rust crate using `horizon-mod-api` from the local SDK
  path. Use `#[mod_api::horizon_mod] impl Hooks for X {}` and move registration
  into `Hooks::register(Registrar)` [HORIZON-HOOKS][HORIZON-TEMPLATE].
- Map events to Hook listeners with matching priority and cancellation
  semantics, map commands to `#[command]` or `register_commands`, map networking
  to typed payloads or raw play packets, map configs to config hooks, and map
  rendering to client hooks [HORIZON-HOOKS].
- Replace Java mixins with Hook listeners first. Summarize each injector's kind,
  method target and `@At` value, then find the hook that covers the same
  behaviour. Only native mods can use `[[native.mixin]]`, and only when no hook
  fits. Those entries pin `horizon` and `mixins` to exact commits and run
  unsandboxed with the player's rights [HORIZON-NATIVE][HORIZON-NATIVE-MIXINS].
- Record ported gameplay numbers and behaviours in a mechanics sheet or plan
  annotations so tests can check them against the original
  [CRAFT-MECHANICS].

## 7. Build and verify

```sh
horizon-port env
horizon-port build build            # cargo horizon-mod build
horizon-port build check --mod target/horizon-mod/<id>.hmod
cargo horizon-mod new <port-dir> --template native
# edit the generated crate and manifest
cargo horizon-mod build
cargo horizon-mod check target/horizon-mod/<id>.hmod --json
```

`horizon-port build` wraps the cargo commands with a timeout, bounded
deterministic output and an explicit blocked status. Use it when you want
evidence you can paste into a port issue, and use cargo directly while
iterating. The wrapper never turns a missing toolchain into a pass.

`cargo horizon-mod` provides `new`, `build`, `check`, `run`, `hooks`, `sdk
diff`, `fits`, `registry`, `use-jar`, `internals`, `update` and `wasm-std`
[HORIZON-COMMANDS]. The build output is `target/horizon-mod/<id>.hmod`.
Installed content and wasm mods go in the game folder's `horizon-mods/`
directory. Native mod sources go in `horizon-native-mods/`. Enable a mod with
`mod.<id>:true` in `horizon-mods.txt` [HORIZON-INSTALL].

Native mods run unsandboxed. Use `--trust-native-code` explicitly and never
silently trust unknown code. If `cargo horizon-mod` or the SDK is missing on a
host, record build checks as "not run" or "blocked". Do not fake a pass. The
initial probe host had `cargo` and `rustc` but not the `cargo horizon-mod`
subcommand, so build verification could not run there during the scaffold.

Follow `skills/build-verify/SKILL.md`. Capture exact command lines, exit codes
and relevant output excerpts for evidence.

### When the build toolchain is missing

A content-only package can still be assembled and validated without
`cargo horizon-mod`:

1. Build the package in the external workspace with `horizon-mod.toml`
   (`ported_from`, licence, `api = "0.2"`), assets and migrated data.
2. Validate the layout with `validateHmodLayout()` from `src/core.mjs`. It
   checks the manifest, id pattern, slash paths, symlinks, namespaces, markers
   and install target, and it accepts a directory or a `.hmod` archive.
3. Record the exact command you could not run, for example
   `cargo horizon-mod check <workspace>/<id>.hmod --json`, as "not run".
4. On a host with the toolchain, run that command and keep the JSON result
   outside this repository.

Layout validation is not feature parity. A package that validates still needs
every parity row proved with real evidence.

## 8. Prove parity

Create an evidence file with one line per plan row:

```text
PASS PAR-001 | cargo horizon-mod check passed; manifest fields inspected
FAIL PAR-003 | client scenario rendered no HUD overlay
BLOCKED PAR-004 | waiting for pinned Horizon commit build
PENDING PAR-005 | scenario not written yet
```

Lines without v2 attributes keep exactly this version 1 meaning. A v2 line adds
optional `key=value` attributes between the row id and the `|`:

```text
PASS PAR-001 authority=controlled-replay artifact=target/horizon-mod/sample.hmod sha256=<64 hex> plan=sha256:<64 hex> | cargo horizon-mod check passed
```

- `authority` is the evidence authority tier, strongest first:
  `shipped-artifact`, `controlled-replay`, `live-observation`, `external`.
  The tier names follow the comparable-authority vocabulary in [REA-COVERAGE].
  Unknown tiers are parse errors. `shipped-artifact` means the shipped package
  itself was inspected, `controlled-replay` a scripted or repeatable run,
  `live-observation` an observed session, and `external` an outside report or
  documentation.
- `artifact` names the file the evidence came from and `sha256` is its SHA-256
  digest (64 hexadecimal characters). A path with spaces must be quoted,
  `artifact="target/out dir/sample.hmod"`, or passed through JSON.
- `plan` is the plan digest the evidence was written against. When the plan
  carries `planDigest`, a different value is rejected as stale.
- Authority is required whenever `artifact`, `sha256` or `plan` is present.
- A plan row may declare `requiredAuthority`. A PASS row then needs a known
  authority at least as strong as that tier. Missing or weaker authority makes
  the row invalid instead of passing.

JSON evidence accepts the same fields per entry:

```json
{
  "PAR-001": {
    "status": "pass",
    "evidence": "cargo horizon-mod check passed",
    "authority": "controlled-replay",
    "artifact": "target/horizon-mod/sample.hmod",
    "sha256": "<64 hex>",
    "planDigest": "sha256:<64 hex>"
  }
}
```

`planDigest` and `plan` are aliases in JSON input. The comparison table renders
v2 metadata in brackets before the note, so the output stays deterministic
text.

Compare:

```sh
horizon-port parity compare <work-dir>/parity-plan.json <work-dir>/evidence.txt
```

`PASS` requires a non-empty concrete evidence note. Missing rows, failures,
blocks, pending rows, invalid rows, empty PASS notes, parse errors, duplicate
rows and unplanned evidence ids all produce `NOT ACHIEVED`. Only a complete
match produces `PARITY ACHIEVED`.

`parity compare` exits 0 whenever the comparison ran, including a
`NOT ACHIEVED` result, so read `result` or `achieved` instead of the exit code.
A usage error exits 2. An unreadable plan or evidence file, or a plan that is
not valid JSON, exits 1 with the message on stderr.

The default output is a Markdown summary with the result, the plan digest, the
row counts (`total`, `pass`, `fail`, `blocked`, `missing`, `invalid`, `pending`,
`unplanned`), one table row per plan row, then any plan validation errors,
unplanned evidence ids and evidence parse errors. `--json` prints the same
comparison as an object with `achieved`, `result`, `planDigest`, `planErrors`,
`mod`, `summary`, `rows`, `unplanned` and `parseErrors`. Each row carries `id`,
`category`, `mappingStatus`, `status`, `evidence`, `requirement`, `authority`,
`artifact`, `sha256`, `planDigest` and `requiredAuthority`. The MCP `parity`
tool with action `compare` returns the same JSON object, so CLI and MCP results
are interchangeable.

The plan carries a deterministic `planDigest` over its canonical content. Keep
the plan file unchanged while collecting evidence, or regenerate the digest
after editing it. `parity compare` reports the digest and returns
`NOT ACHIEVED` with a plan validation error when the embedded digest no longer
matches the plan content. A missing digest is accepted for older plan files.
Evidence format v2 can bind a line to the digest and is rejected when it
disagrees. The schema, digest rules and comparison fields are documented in
`docs/parity-plan-schema.md`.

Good evidence for a code mod combines:

- `cargo horizon-mod check --json` output and the pinned Horizon commit;
- scenario tests using Horizon game test hooks or a controlled server or client
  run [HORIZON-HOOKS-DIR];
- original-versus-port behaviour comparison from the Java oracle harness when
  available [HORIZON-MODPACKS];
- extracted resource inventory and digest comparison;
- screenshots, logs or command output stored outside generated reports and
  referenced by path, hash or short observation.

Follow `skills/parity/SKILL.md`. Re-run the plan and evidence when the Horizon
commit changes, because native mixins and hooks target specific builds.

## 9. Walkthrough: the sample fixture

`test/fixtures/sample-mod` is a synthetic Fabric mod, so every command below can
be run in this repository. Send outputs to a workspace outside the repository,
for example `WORK="$(mktemp -d)"`, and keep generated files out of git.

Triage:

```sh
horizon-port inspect test/fixtures/sample-mod
horizon-port classify test/fixtures/sample-mod
```

```text
Mod: SampleCraft (samplecraft) 1.2.3
Loader: fabric
Manifest: fabric.mod.json
License: MIT
Input type: directory
Resource root: src/main/resources
Java files: 6
Kotlin files: 0
Class/source files: 6
Mixin configs: 1
Assets: 2 (lang=1, models=1)
Data: 2 (loot_tables=1, recipes=1)
Classification: Partly
Score: 62
Counts: supported=3, partial=10, unsupported=0, blocking=0, total=13
Reason: Manual rewrite required for: commands, config, entrypoint, fabric-events, java-source, keybind, mixin, networking, registry, render.
```

The report adds the licence gate from section 2:

```sh
horizon-port report test/fixtures/sample-mod
```

```text
- License: MIT
- Licence tier: permissive (Permissive open source)
- Allowed evidence: source, jar-metadata, resource-files, runtime-oracle, public-docs, logs, scenario-outputs
- Publication gate: publish with attribution, the original licence terms and ported_from
- Clean-room: not required for this licence tier
- Ported from: missing from horizon-mod.toml (required fields: id, version, license, url)
```

Extract the content:

```sh
horizon-port extract test/fixtures/sample-mod --out "$WORK/extracted"
```

```text
# Horizon port kit extraction report
# Deterministic output: sorted relative paths and SHA-256 digests, no timestamps.
mod: samplecraft (SampleCraft) version=1.2.3 loader=fabric
manifest: fabric.mod.json
assets: 2
data: 2
files: 6
sha256 645d646d3cf54d5e83f7ac03f667624ba749ed295211347efbf4044f24a8d358  assets/samplecraft/lang/en_us.json
sha256 fe56b9a6b889b07ce952608afaeb098880df59633f84b75b8484574d53a7b226  assets/samplecraft/models/item/ruby.json
sha256 5d23728265080fcc6bbf879e9ee6049cae422840344720959c41b9be3d0dcf91  data/samplecraft/loot_tables/blocks/ruby_ore.json
sha256 0608875609b3c6442009dba66c50bf7ec3ce2ff85a03cf87cac17fe6421bc45d  data/samplecraft/recipes/ruby_block.json
sha256 0e6a2b95dbf5df1d8e1f4faff1118c349ab82dfd83e545511a9da321b5d971dc  fabric.mod.json
sha256 e1386dc06b28cd12b6ca7d27aae24cd040522d09ad6e256b6ec8399e28db848c  samplecraft.mixins.json
```

The report names no output directory, so the same excerpt appears wherever
`$WORK` points.

Build the plan:

```sh
horizon-port parity plan test/fixtures/sample-mod --out "$WORK/parity-plan.json"
```

```text
# Parity Plan: SampleCraft (samplecraft) 1.2.3

- Classification: Partly
- Plan digest: sha256:9545fd78327e35cc88ba50c046d8b2da2253fdd06f588be9e8a8ba80b1707079
- Loader: fabric
- License: MIT
- Rows: 24 (supported=8, partial=16, unsupported=0)
```

Write evidence for two rows and compare:

```sh
cat > "$WORK/evidence.txt" <<'EOF'
PASS PAR-001 | manifest fields inspected in the walkthrough
PENDING PAR-002 | walkthrough example only
EOF
horizon-port parity compare "$WORK/parity-plan.json" "$WORK/evidence.txt"
```

```text
# Parity Comparison: SampleCraft (samplecraft) 1.2.3

Result: NOT ACHIEVED
Plan digest: sha256:9545fd78327e35cc88ba50c046d8b2da2253fdd06f588be9e8a8ba80b1707079
Rows: total=24 pass=1 fail=0 blocked=0 missing=22 invalid=0 pending=1 unplanned=0

| ID | Category | Status | Evidence |
| --- | --- | --- | --- |
| PAR-001 | metadata | pass | manifest fields inspected in the walkthrough |
| PAR-002 | assets | pending | walkthrough example only |
| PAR-003 | assets | missing | (none) |
| PAR-004 | data | missing | (none) |
```

The result stays `NOT ACHIEVED` because most rows have no evidence. Only a
complete evidence file produces `PARITY ACHIEVED`.

Build steps are blocked when the host has no `cargo horizon-mod` subcommand:

```sh
horizon-port env
horizon-port build build --json
```

`horizon-port env` reports which tool is missing. `horizon-port build` returns
`status: "blocked"` with a reason and never a fake pass. Record the build check
as "blocked" or "not run", never as passed. The initial probe host had `cargo`
and `rustc` but not the subcommand.

## 10. Current limitations

- The scaffold parses manifests heuristically and does not validate every
  loader field or schema version.
- The built-in API map is a small seed table. Expanding it against the Horizon
  Hooks trait and NeoForge counterparts is roadmap work.
- Environment probing checks tool presence and basic versions. Launcher JSON
  queries and cross-platform paths are roadmap work.
- Parity comparison is text and JSON evidence only. Evidence v2 records
  authority tiers, artifact digests and plan digests, and rejects a stale plan
  digest when the plan carries one. Plan content is protected by an embedded
  digest. Generated plans carry a plan digest but no required authority rows.
- Registry search is offline by default over the built-in API map, local roots
  and an optional index file. Launcher-backed online search is roadmap work.
- The MCP server uses newline-delimited JSON-RPC. Content-Length framing
  compatibility is roadmap work.

## 11. Legacy loader classification rubric

When triaging pre-1.21 historical loaders, apply the same fail-closed rubric
with the default `replace-eol` policy (scrap EOL loader shims and emit clean
target-version Horizon equivalents resolved via `resolveTargetVersion()`):

- `forge-legacy` (`mcmod.info` or `@Mod` bytecode): maps to `forge-legacy-api`
  (`Partly`). Coremods (`FMLCorePlugin`, `IFMLLoadingPlugin`) and
  `IClassTransformer` always trigger the blocking `coremod-asm` rule.
- `liteloader` (`.litemod` / `litemod.json`): maps to `liteloader-api`
  (`Partly`). Entries in `classTransformerClasses` always trigger `coremod-asm`.
- `rift` (`riftmod.json`): maps to `rift-api` (`Partly`). Targets 1.13.2, so
  Flattening IDs already apply.
- `risugami-modloader` (`mod_*.class` extending `BaseMod`): maps to
  `risugami-modloader-api` (`Partly`). Numeric pre-1.7.10 IDs receive
  deterministic generated `<modid>:<sanitized_name>` IDs logged in porting
  notes.
- `base-edit-jar` (manifestless obfuscated root classes or vanilla overwrites):
  always triggers the blocking `base-edit-jar` rule (`Doesn't-run`) and routes
  to clean-room black-box analysis or a user-supplied matching vanilla JAR diff.

## 12. Pre-1.6 texture pack atlas slicing

`src/core/png-slice.mjs` and `src/core/legacy-texturepack.mjs` convert pre-1.6
Minecraft texture packs using Node.js built-in `node:zlib` only [NODE-ZLIB]:

- Supported PNG inputs: 8-bit non-interlaced grayscale, RGB, indexed (`PLTE`
  plus optional `tRNS`), grayscale+alpha and RGBA with all five scanline
  filters (None, Sub, Up, Average and Paeth). Interlaced (Adam7) and non-8-bit
  PNGs fail closed with explicit diagnostics.
- `terrain.png` and `gui/items.png` are sliced as 16x16 grids at arbitrary
  power-of-two tile sizes (`width / 16`) using `TERRAIN_TILE_MAP` and
  `ITEMS_TILE_MAP`. Fully transparent tiles are skipped.
- `pack.txt` converts to `pack.mcmeta` targeting the version resolved by
  `resolveTargetVersion()`. EOL monoliths (`pack.txt`, `terrain.png` and
  `gui/items.png`) are scrapped from output by default (`replaceEol: true`).
- Output stays strictly in a caller-supplied external workspace and enforces
  `evaluateTranspileGate()` fail-closed licence checks.
