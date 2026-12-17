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
| `1` | Runtime error: missing or unreadable input, invalid JSON, refused extraction, archive failure. `search` also exits `1` when an opt-in launcher or online source reports an error, after printing its result. |
| `2` | Usage error: unknown command or option, missing required argument or option value, invalid option value, unexpected positional argument, or an unknown `parity` subcommand. |

Usage errors print `horizon-port: <message>` and the usage text to stderr.
Runtime errors print `horizon-port: <message>` to stderr. No JSON document is
written to stdout for a usage or runtime error; `search` is the only command that
prints a result and still exits `1`, and only for a failed opt-in source.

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
horizon-port build [build|check] [--mod <file>] [--wasm] [--kind <kind>]
                   [--cargo <path>] [--timeout <ms>] [--json]
```

Runs `cargo horizon-mod build` or `cargo horizon-mod check <file> --json`
through `runHorizonModCommand()` and prints deterministic build evidence
(`schemaVersion: 1`, `kind: "horizon-port-build-evidence"`). `--mod` is
required for `check` and rejected for `build`. `--wasm` adds `--wasm` to a
build. `--cargo` overrides the cargo executable and `--timeout` is in
milliseconds.

`status` is one of `passed`, `failed`, `blocked` or `timeout`. A host without
the `cargo horizon-mod` subcommand produces `blocked`, never a pass. When
`horizon-launcher` is on `PATH`, a blocked result also reports the launcher
native-build route as an `alternative`. Captured output is bounded (200 lines
and 64 KiB by default), machine roots become `<workspace>`, `<home>`, `<tmp>`,
`<bin>` and `<sdk>` labels, timestamps and durations are masked, and `digest`
is the SHA-256 of the canonical evidence. A `failed` or `timeout` result exits
`1`; a `blocked` result exits `0` because the command itself ran correctly.
