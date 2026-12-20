# Environment probe schema

`horizon-port env --json` and the MCP `env` tool return one JSON object built by
`probeHorizonEnv()` in `src/core.mjs`. This document is the contract for that
object. The text form from `horizon-port env` is a human view and is not part of
the contract.

The current version is `schemaVersion: 1` with `kind: "horizon-port-env-probe"`.
The version constant is exported as `ENV_PROBE_SCHEMA_VERSION`.

## Versioning

- `schemaVersion` is an integer and `kind` identifies the document.
- Adding an optional field, or filling a field that was documented as nullable,
  keeps the version.
- Renaming, removing or retyping a field, or changing what a field means, bumps
  the version.
- Consumers must ignore fields they do not know and must not treat the text
  output as stable.

## Path resolution

Paths are always derived from options and environment variables, never
hardcoded. The order is:

| Path | Order |
| --- | --- |
| `horizonHome` | `HORIZON_HOME`, otherwise `<data home>/horizon` |
| `gameDir` | `--game` option (`gameDir`), `HORIZON_GAME_DIR`, `HORIZON_HOME`, otherwise `<data home>/horizon` |
| `contentModsDir` | `<gameDir>/horizon-mods` |
| `nativeModsDir` | `<gameDir>/horizon-native-mods` |
| `enabledModsFile` | `<gameDir>/horizon-mods.txt` |
| `sdkBase` | Reported from `HORIZON_SDK_BASE` only; never resolved or created |

The data home comes from `resolveDataHome()`:

| Platform | Data home |
| --- | --- |
| `win32` | `LOCALAPPDATA` when it is absolute, otherwise `<home>/AppData/Local` |
| `darwin` | `<home>/Library/Application Support` |
| Everything else, including the BSDs | `XDG_DATA_HOME` when it is absolute, otherwise `<home>/.local/share` |

`home` is `HOME`, then `USERPROFILE`, then the operating system home.

Verified: the Linux default `$HOME/.local/share/horizon` was observed on device
with the Horizon launcher. The XDG rules follow [XDG-BASEDIR].

Unverified: Horizon's own documentation does not state a default home directory
for any platform. It only says the game folder is the folder that holds
`options.txt` [HORIZON-INSTALL]. The Windows and macOS layouts are the toolkit's
platform conventions from [MS-KNOWN-FOLDERS] and [APPLE-FILE-SYSTEM], not
observed Horizon behaviour. They stay *(unverified)* until the launcher is run
on those platforms.

## Top-level fields

| Field | Type | Meaning |
| --- | --- | --- |
| `schemaVersion` | integer | Contract version, currently `1`. |
| `kind` | string | Always `horizon-port-env-probe`. |
| `platform` | object | `os` (`process.platform`), `arch` (`process.arch`) and `node` (`process.version`). |
| `tools` | array | One entry per probed tool, in a fixed order: `horizon-launcher`, `horizon-ctl`, `cargo`, `rustc`, `java`, `javap`, `javac`, `tree-sitter`, `horizon-shader`, `naga`, `glslangValidator`, `spirv-cross`, `horizon-port-pack-cli`. |
| `cargoHorizonMod` | object | Result of `cargo horizon-mod --help`. |
| `horizon` | object | `launcher` and `rust` probe results. |
| `decompile` | object | Optional Java runtime major version, `javap` fallback status, and configured decompiler/remapper JAR probes. |
| `parsers` | object | Optional `tree-sitter` and `javac` parser adapter availability with redacted paths. |
| `shaderTools` | object | Optional `horizonShader`, `naga`, `glslangValidator` and `spirvCross` availability with redacted paths. |
| `datapackTools` | object | Optional `horizonPortPackCli` availability with redacted path. |
| `paths` | object | Resolved directories and the SDK base. |
| `readiness` | object | `inspect`, `build` and `launch` readiness with missing items. |
| `fallbackReadiness` | object | Zero-external-tool fallback mode, active backend and optional host tools per pipeline. |
| `summary` | object | Boolean readiness copies and installed mod entry counts. |

## `tools[]`

Each entry has:

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | string | Tool name. |
| `found` | boolean | An executable was found on `PATH`. |
| `path` | string or null | Absolute executable path, or `null` when missing. |
| `version` | string or null | First line of `--version` output, or `null` when missing or not run. |
| `purpose` | string | Fixed description of what the tool is used for. |

## `cargoHorizonMod`

| Field | Type | Meaning |
| --- | --- | --- |
| `available` | boolean | `cargo horizon-mod --help` exited 0. |
| `detail` | string | Version line, `cargo not found`, `probe timed out or failed` or `exit status <n>`. |
| `firstLine` | string or null | The printed version line when there is one. |

## `horizon.launcher`

Version probes run only when `horizon-launcher` is found and versions are not
disabled with `--no-versions`.

| Field | Type | Meaning |
| --- | --- | --- |
| `queried` | boolean | Launcher version probes ran. |
| `installedVersions` | string array or null | Sorted installed versions, `null` when not queried or failed. |
| `selectedVersion` | string or null | Selected version. |
| `instances` | object | `queried`, `count`, `selected`, `labels` (sorted) and `error`. |
| `mods` | object | `queried`, `count`, `enabled`, `disabled`, `unknownEnabled`, `sources`, `items` and `error`. |
| `error` | string or null | Versions query error. |

`mods.sources[]` is `{ source, count }`, sorted by source. `mods.items[]` is
`{ id, title, version, number, enabled, source, kind, file }`, sorted by id,
version and file. `enabled` is `true`, `false` or `null` when unknown. `file` is
a path relative to a known root label or a bare file name, never a raw machine
path.

## `horizon.rust`

`queried`, `available`, `pinned`, `host`, `version`, `installPath` and `error`.
Values are `null` when the launcher did not report them.

## `decompile`

Optional decompilation and remapping probe. Reports the parsed Java major version
(from `java -version`), whether Java 17+ is satisfied for Vineflower [VINEFLOWER],
whether `javap` is available on `PATH`, and whether optional tool JARs were
configured via options or environment variables:

| Key in `decompile.jars` | Option | Environment variable |
| --- | --- | --- |
| `decompiler` | `decompilerJar` | `HORIZON_DECOMPILER_JAR` |
| `vineflower` | `vineflowerJar` | `HORIZON_VINEFLOWER_JAR` |
| `cfr` | `cfrJar` | `HORIZON_CFR_JAR` |
| `remapper` | `remapperJar` | `HORIZON_REMAPPER_JAR` |

| Field | Type | Meaning |
| --- | --- | --- |
| `javaMajor` | integer or null | Parsed major version (e.g. `8` for `1.8.0_402`, `21` for `21.0.13.0.3`, `25` for `25`), or `null` when missing or not queried. |
| `javaRaw` | string or null | Raw first line of `java -version` output, or `null`. |
| `vineflowerJavaOk` | boolean | `true` when `javaMajor >= 17`. |
| `javapAvailable` | boolean | `true` when `javap` was found on `PATH`. |
| `jars` | object | Fixed keys `decompiler`, `vineflower`, `cfr`, `remapper`. Each entry is `{ configured, exists, backend, label }` with `label` redacted to `<game>`, `<horizon>`, `<data>`, `<home>` relative labels or a bare file name. |
| `availableBackends` | string array | Ready backends in fixed order (`vineflower`, `cfr`, `javap`). |
| `remapperReady` | boolean | `true` when `java` is found and the configured remapper JAR exists. |

Adding `decompile` is additive and keeps `schemaVersion: 1`.

## `parsers`

Optional external AST parser and syntax-checker availability. `tree-sitter`
[TREE-SITTER] is discovered on `PATH` or via `HORIZON_TREE_SITTER_BIN`
(`treeSitterBin` option). Optional prebuilt grammar directories can be set via
`HORIZON_TREE_SITTER_GRAMMAR_DIR` (`treeSitterGrammarDir` option).

| Field | Type | Meaning |
| --- | --- | --- |
| `treeSitter.available` | boolean | `true` when `tree-sitter` was found on `PATH` or configured binary exists. |
| `treeSitter.configured` | boolean | `true` when `HORIZON_TREE_SITTER_BIN` or `treeSitterBin` was explicitly set. |
| `treeSitter.label` | string or null | Redacted binary label (`<game>`, `<horizon>`, `<data>`, `<home>` relative or bare filename). |
| `treeSitter.version` | string or null | First line of `tree-sitter --version` when discovered on `PATH`. |
| `treeSitter.grammarDirConfigured` | boolean | `true` when `HORIZON_TREE_SITTER_GRAMMAR_DIR` or `treeSitterGrammarDir` was set. |
| `treeSitter.grammarDirExists` | boolean | `true` when the configured grammar directory exists. |
| `treeSitter.grammarDirLabel` | string or null | Redacted grammar directory label or `null`. |
| `javac.available` | boolean | `true` when `javac` was found on `PATH`. |
| `javac.version` | string or null | First line of `javac -version` or `null`. |
| `javac.major` | integer or null | Parsed major version from `javac -version` or `null`. |

Adding `parsers` and the `javac`/`tree-sitter` tool entries is additive and keeps `schemaVersion: 1`.

## `shaderTools`

Optional Horizon shader pack validation and GLSL/SPIR-V/WGSL tool availability.
Each tool is discovered on `PATH` or through an option or environment override:

| Key in `shaderTools` | Option | Environment variable | `PATH` binary |
| --- | --- | --- | --- |
| `horizonShader` | `horizonShaderBin` | `HORIZON_SHADER_BIN` | `horizon-shader` [HORIZON-SHADERS] |
| `naga` | `nagaBin` | `HORIZON_NAGA_BIN` | `naga` [WGPU-NAGA] |
| `glslangValidator` | `glslangValidatorBin` | `HORIZON_GLSLANG_BIN` | `glslangValidator` [GLSLANG] |
| `spirvCross` | `spirvCrossBin` | `HORIZON_SPIRV_CROSS_BIN` | `spirv-cross` [SPIRV-CROSS] |

Each entry is `{ available, configured, label, version }` with `label` redacted
to `<game>`, `<horizon>`, `<data>`, `<home>` relative labels or a bare file
name. Adding `shaderTools` and its tool entries is additive and keeps
`schemaVersion: 1`.

## `paths`

| Field | Fields |
| --- | --- |
| `horizonHome` | `path`, `source`, `exists`, `entryCount` |
| `gameDir` | `path`, `source`, `exists`, `entryCount`, `hasOptionsTxt` |
| `contentModsDir` | `path`, `exists`, `entryCount` |
| `nativeModsDir` | `path`, `exists`, `entryCount` |
| `enabledModsFile` | `path`, `exists` |
| `sdkBase` | `configured`, `path` |

`source` is `option` for `--game`, `HORIZON_GAME_DIR`, `HORIZON_HOME` or
`default`. `entryCount` counts directory entries and is `0` when the directory
is missing or unreadable. `sdkBase.path` is `null` unless `HORIZON_SDK_BASE` is
set.

## `readiness`

Each of `inspect`, `build` and `launch` is `{ ready, missing }`. `ready` is
`missing.length === 0`, so a missing path or tool always reports false.
`missing` uses stable names such as `cargo`, `rustc`, `cargo-horizon-mod`,
`horizon-launcher`, `Horizon installed version` and `Horizon game directory`.
Archives are read in-process, so `inspect` needs no external tool and its
`missing` list is always empty.

## `summary`

`inspectReady`, `buildReady`, `launchReady` copy the readiness booleans.
`installedContentMods` and `installedNativeMods` copy the two mod directory
entry counts.

## `fallbackReadiness`

Each pipeline entry is `{ mode, activeBackend, optionalTools }` keyed by sorted
pipeline name (`archive`, `ast`, `build`, `datapack`, `decompile`, `inspect`,
`launch`, `remap`, `resourcepack`, `search`, `shader`). `mode` is one of:

- `native`: runs completely in Node.js 20+ built-ins with no external tool.
- `partial`: runs a pure-JS fallback when optional tools are absent; full
  verification or lifting still needs an optional host tool.
- `external`: an optional external tool or toolchain is currently detected.
- `blocked`: requires an external host toolchain that is currently missing.

Zero-external-tool readiness matrix (empty `PATH`, all `HORIZON_*` tool env
vars unset):

| Pipeline | Zero-tool mode | Active backend | Optional host tools |
| --- | --- | --- | --- |
| `archive` | `native` | `node:zlib` | `unzip` |
| `ast` | `partial` | `java-ast` | `tree-sitter`, `javac` |
| `build` | `blocked` | `null` | `cargo`, `rustc`, `cargo-horizon-mod` |
| `datapack` | `partial` | `builtin-upgrader` | `horizon-port-pack-cli` |
| `decompile` | `partial` | `classfile-metadata` | `java`, `javap`, `vineflower`, `cfr` |
| `inspect` | `native` | `pure-js` | (none) |
| `launch` | `blocked` | `null` | `horizon-launcher` |
| `remap` | `partial` | `unremapped-passthrough` | `java`, `tiny-remapper`, `specialsource`, `mappings` |
| `resourcepack` | `partial` | `pure-js-media` | `ffprobe` |
| `search` | `native` | `offline-local` | `horizon-launcher`, `modrinth-api`, `curseforge-api` |
| `shader` | `partial` | `pure-js-static` | `horizon-shader`, `naga`, `glslangValidator`, `spirv-cross` |

Adding `fallbackReadiness` is additive and keeps `schemaVersion: 1`.

## Determinism and privacy

One environment produces one document: no timestamps, sorted lists and fixed
tool order. Absolute machine paths appear only in `paths` and `tools[].path`.
Launcher output is reduced to `<game>`, `<horizon>`, `<data>` or `<home>`
relative labels, or a bare file name.
