# Testing contract

Tests use Node.js 20 or newer built-in modules only. There is no install step.
Run the full suite from the repository root:

```sh
node test/run-tests.mjs
```

`npm test` runs the same wrapper. CI runs the wrapper on Node 20, 22 and 24, and
`test/workflows.test.mjs` guards the workflow trigger, matrix, permissions and
action allowlist.

## Rules

- No Minecraft game content, real mod JARs or third-party mod assets in tests.
  Fixtures under `test/fixtures/` are synthetic and labelled as fixtures.
- Assert relations and invariants, not incidental chosen values. A test that
  only restates a constant is not proof.
- Reports and generated files must be deterministic. Compare repeated runs and
  assert that output has no timestamps or temporary absolute paths.
- Never delete or weaken a test to make a change pass.
- Every bug fix needs a test that fails without the fix.
- Parity tests must prove fail-closed behaviour: missing, failed, blocked,
  malformed, duplicate, empty-note and unplanned evidence cannot produce
  `PARITY ACHIEVED`.
- Keep CLI and MCP results on the same core functions. Add a parity test when a
  command or tool result shape changes.
- Keep `src/core.mjs` (the barrel over `src/core/*.mjs`), `src/cli.mjs`,
  `src/mcp.mjs` and tests free of bare
  third-party imports. The docs test enforces the import boundary and the
  empty dependency sections in `package.json`.
- Report checks that did not run as "not run", never as "passed". A passing
  summary from one layer never upgrades an unverified claim.

## Test layout

| Path | Covers |
| --- | --- |
| `test/core.test.mjs` | Inspection, classification, API and hook mapping schema, extraction, parity plan and compare, search, environment probe and reports |
| `test/cli.test.mjs` | CLI commands, JSON document contracts, exit codes, paths with spaces, relative paths, overwrite guards and failure cleanup |
| `test/mcp.test.mjs` | Scripted stdio MCP initialize with protocol version negotiation and fallback, silent notifications, unknown methods, tools/list, tools/call, tool argument validation, error codes, framing, stdout cleanliness and CLI/MCP result parity |
| `test/parity.test.mjs` | CLI and MCP parity compare agreement for achieved and every weak evidence case |
| `test/docs.test.mjs` | Skill frontmatter, docs and refs, agent rule files, templates, workflow and dependency guard |
| `test/workflows.test.mjs` | Test workflow matrix, permissions, action allowlist and the PR sign-off contract |
| `test/exports.test.mjs` | Direct calls and error paths for every exported helper and constant |
| `test/fixture-build.test.mjs` | Deterministic rebuild of `samplecraft-1.2.3.jar` and inspection of the built jar |
| `test/compile-fix.test.mjs` | Mock-`cargo` JSON diagnostic auto-fixer convergence, borrow-checker exclusion, iteration caps, path traversal rejection, blocked-toolchain handling and deterministic `HANDOFF.json` token savings |
| `test/auto-port.test.mjs` | End-to-end `autoPortMod` / `autoPortModpack` fail-closed licence gating, mechanical evidence (`PENDING` runtime rows), batch modpack skipping and CLI/MCP JSON parity |
| `test/fixtures/sample-mod/` | Synthetic Fabric Java fixture with mixins, assets and data |
| `test/fixtures/samplecraft-1.2.3.jar` | Synthetic archive fixture for jar inspection and extraction |
| `test/fixtures/loaders/` | Synthetic Quilt, Forge, NeoForge, Horizon, hybrid Fabric+Forge, conflicting-id and Forge coremod manifests with loader source patterns for metadata and classification coverage |
| `test/fixtures/registry/` | Synthetic registry index schema 1 with multiple versions, revoked entries and malformed entries for search validation |

Archive tests in `test/core.test.mjs` build synthetic zips in temp directories.
They cover valid stored and deflated extraction, `..` and absolute-path
entries, symlink entries, entry-count and size limits, extraction with an
empty `PATH` and temp-directory cleanup after each failure. Malformed or
unsupported archives (too small, no end of central directory, corrupt local
entry header, duplicate names, encryption, ZIP64 and unknown compression
methods) must fail with a clear error and leave no temp directory behind.

The synthetic `test/fixtures/samplecraft-1.2.3.jar` is rebuilt from
`test/fixtures/sample-mod/src/main/resources` plus a synthetic class stub:

```sh
node scripts/build-fixture-jar.mjs            # rewrite the committed fixture
node scripts/build-fixture-jar.mjs --check    # verify it is current
node scripts/build-fixture-jar.mjs --out /tmp/samplecraft.jar
```

The build fixes entry order, DOS timestamps and Unix modes, so two builds in
the same runtime are byte-identical. Deflate output can differ between the zlib
versions bundled with Node releases, so `--check` and `test/fixture-build.test.mjs`
compare the archive entries (name, data, timestamp and mode) instead of whole-file
bytes, and a freshly built jar is inspected like the committed fixture.

Nested archive tests build jar-in-jar fixtures in temp directories for Fabric
`META-INF/jars` and Forge `META-INF/jarjar` paths.
They check the inner manifest and class counts with the nested jar recorded as
the class origin, skipping jars deeper than the depth limit with a recorded
reason, entry and size limits on nested archives, and temp-directory cleanup
after failure. None of them use a real mod JAR.

Search tests build a mock `horizon-launcher` script in a temporary directory.
They cover opt-in launcher JSON parsing, raw source labels, deduplication,
timeout, non-zero exit, invalid JSON, an unrecognized shape and a missing
launcher, and they assert that an offline search never starts the process.
Local discovery tests cover duplicate roots, `.jar` and `.hmod` archive labels
and the result limit.
Environment probe tests build the same kind of mock launcher. They cover
versions, instance list and mods list parsing, sorted deterministic output,
redaction of machine paths, malformed JSON, an unrecognized payload, timeout,
a missing launcher and the `--no-versions` opt-out. Path tests cover `--game`,
`HORIZON_HOME`, `HORIZON_GAME_DIR`, `HORIZON_SDK_BASE`, missing directories and
the schema 1 key contract documented in `docs/env-probe.md`.

Build evidence tests build a mock `cargo` script. They cover a passed build, a
failed build, a timeout, a missing `cargo horizon-mod` subcommand (blocked,
with and without the launcher alternative), path and timestamp normalization,
digest stability across working directories, the check command arguments and
output bounding. A blocked or timed-out result never counts as a pass.

`.hmod` layout tests build synthetic packages. They cover manifest presence and
id pattern, forward-slash paths, symlink rejection, archive traversal rejection,
assets/data namespace agreement with declared namespaces, native pins and
refused native fields, native/wasm marker conflicts, wasm binary/table pairing,
icon limits and the install directory, enable line and native trust flag.

Online search tests inject a fake transport into `searchRegistryOnline`.
They cover URL construction, one request per source, response parsing, source
labels, deduplication, rate-limit and error reporting, a missing CurseForge key
and the opt-in default, without opening a socket. The TLS 1.3 floor,
certificate validation and real Modrinth or CurseForge responses are not
exercised by the suite. The TLS option negotiation was checked manually once
against a public host, and the live API responses remain unverified.

Parity plan tests cover digest stability across equivalent plans, key-order
independence, a digest change when a row, metadata value or row order changes,
and a stale digest blocking `PARITY ACHIEVED` even with complete evidence. They
also cover schema rejection for duplicate row ids, an unknown mapping status, a
wrong summary count and a missing rows array. The schema is documented in
`docs/parity-plan-schema.md` and checked by `validateParityPlan()`.

Parity interface tests in `test/parity.test.mjs` run the same `parity compare`
through the CLI (`--json` and the default text output) and the MCP `parity`
tool, and assert both parse to the same object. They cover complete text and
object evidence and every weak case: missing, failed, blocked, pending,
malformed, duplicate, empty-note and unplanned evidence all produce
`NOT ACHIEVED` through both interfaces. CLI tests in `test/cli.test.mjs` also cover unreadable plan and
evidence files, invalid plan JSON and the usage exit code. MCP tests in
`test/mcp.test.mjs` cover `planPath` and `evidencePath` input and missing
operands.

Extraction tests also cover a `src/main/resources` source tree, binary byte and
digest preservation, overlapping output refusal, `--force` replacement,
portable path and case-collision rejection, extraction caps and the opt-in
source/class inventory. Inventory reports contain relative paths, sizes and
digests only, never file bodies or absolute temporary paths.

Bytecode constant-pool tests in `test/core.test.mjs` generate minimal valid
JVM `.class` buffers (`0xCAFEBABE`, major version 65) inside a temporary JAR
with zero `.java` files. They verify deterministic extraction of Fabric events,
NeoForge events, render, networking, config, Mixin annotations, ASM and JNI
blockers, `[bytecode]` evidence tagging, and no leaked temporary directory
paths. Negative tests assert that wrong-magic, truncated and invalid-tag
classfiles fail closed and are recorded cleanly in `classes.bytecode.errors`.

## Manual smoke checks

These supplement the suite and do not replace it:

```sh
node src/cli.mjs help
node src/cli.mjs inspect test/fixtures/sample-mod
node src/cli.mjs classify test/fixtures/sample-mod
node src/cli.mjs report test/fixtures/sample-mod
node src/cli.mjs search registry --root test/fixtures/sample-mod
node src/cli.mjs env --no-versions
node test/run-tests.mjs
```

For MCP changes, the scripted test in `test/mcp.test.mjs` sends raw JSON-RPC
messages to `node src/mcp.mjs` and checks initialize with supported and unknown
protocol versions, notifications that produce no response, unknown methods
(-32601), tools/list, inspect, classify, report, extract, parity plan, parity
compare, search and env, unknown tools (-32602), missing or invalid tool
arguments, and that parsed MCP tool text deep-equals CLI `--json` output for
inspect, classify, parity plan, parity compare through file paths, search and
env. It covers both newline-delimited and Content-Length framing, frames
coalesced in one chunk, frames split across chunks, a multi-byte body,
per-message framing detection and malformed or truncated Content-Length
errors. Stdout must contain JSON-RPC messages only. Diagnostics belong on
stderr, and the server exits 0 after stdin ends.

## Synthetic legacy-loader fixtures

`test/fixtures/legacy-loaders/` holds minimal, clearly labelled synthetic
manifest directories for `forge-legacy-1.12`, `liteloader-1.12`, `rift-1.13`,
`babric-b1.7`, `ornithe-1.8`, `sponge-8`, `paper-1.21` and `bukkit-1.20`.
No real third-party mod JARs or assets are stored in the repository. Tests in
`test/core.test.mjs` and `test/mcp.test.mjs` assert inspection, classification,
modpack triage (including `.litemod` and `coremods/`) and CLI/MCP deep-equal
JSON output across these fixtures.

## Optional oracle validation suite

Phase 5.2 adds dedicated oracle tests that run pure-Node implementations on
every host and compare them against optional external validators when present:

| Test file | Pure-Node implementation | Optional oracle(s) |
| --- | --- | --- |
| `test/oracle-classfile.test.mjs` | `parseClassDisassembly()`, `renderJavaStubFromClass()` | `javac`, `javap` (and `Vineflower`/`CFR` when configured) |
| `test/oracle-remap.test.mjs` | Mapping parsers, `remapJvmDescriptor()`, `remapClassBuffer()` | `tiny-remapper`, `AutoRenamingTool`, `SpecialSource` JARs |
| `test/oracle-ast.test.mjs` | `parseKotlinAst()`, `parseRustAst()`, `parseGlslAst()`, TOML/YAML-lite | `tree-sitter` CLI |
| `test/oracle-shader.test.mjs` | `validateWgslStatic()`, `validateGlslStatic()` | `glslangValidator`, `naga`, `spirv-cross`, `horizon-shader` |
| `test/oracle-media.test.mjs` | `readPngInfo()`, `readPngDimensions()`, `readOggVorbisInfo()` | `ffprobe` (plus `ffmpeg` with `libvorbis`) |
| `test/oracle-toolchain.test.mjs` | `materialize()`, `validateHmodLayout()`, `readWasmSections()`, `diffHorizonSurfaces()` | `unzip`, `cargo horizon-mod`, `horizon-stage`, `horizon-port-pack-cli`, `horizon-launcher` |

Absent oracles skip with an explicit `oracle not installed` note and are never
reported as passed. Native Rust compilation (`cargo`, `rustc`) and live Horizon
game execution (`horizon-client`, `horizon-server`) remain host-only
capabilities that pure Node does not replace.
