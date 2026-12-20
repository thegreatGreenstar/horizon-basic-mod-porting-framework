# Horizon Port Kit

A dependency-free toolkit, CLI, stdio MCP server and agent skill set for
porting Minecraft Java mods (Fabric, Quilt, Forge, NeoForge) to Horizon
`.hmod` mods and proving feature parity with text-based, reproducible reports.

This is a basic scaffold. Horizon runs Rust mods only, so a Java JAR never runs
on Horizon as is. A port is content carry-over, often with a clean-room Rust
reimplementation. See `docs/policy.md` and `docs/horizon.md` for the rules and
source references.

## What works now

- `src/core.mjs`: deterministic inspection of mod directories, `.jar`, `.zip`
  and `.hmod` archives, Works / Partly / Doesn't-run classification,
  Java-to-Horizon API mapping, content extraction with SHA-256 digests, parity
  plan and fail-closed comparison, offline registry search, a local Horizon
  environment probe, `.hmod` layout validation and static wasm inventory.
- `src/cli.mjs`: `inspect`, `classify`, `report`, `extract`, `parity`, `search`,
  `env`, `build`, `validate-layout`, `inspect-wasm`, `triage-modpack`,
  `scaffold` and `migrate-data` commands. JSON results carry a stable `kind`
  and `schemaVersion`; `docs/cli.md` documents every command contract and exit
  code.
- `src/mcp.mjs`: a zero-dependency stdio MCP server exposing the same thirteen
  tools through `initialize`, `tools/list` and `tools/call`.
- `skills/`: `triage`, `convert`, `build-verify` and `parity` skills.
- `docs/`: porting playbook, research notes with source keys, policy, Horizon
  and upstream notes, test contract and roadmap guide.
- `test/`: synthetic Java mod fixture, archive fixture, unit tests, CLI tests,
  docs checks and a scripted MCP handshake and tool-call test.

All runtime code uses Node.js 20 or newer built-in modules only. There are no
third-party dependencies.

## Tests and CI

`node test/run-tests.mjs` runs the dependency-free suite. The
`.github/workflows/test.yml` workflow runs the same wrapper on Node 20, 22 and
24 with read-only permissions, no install step and only the checkout and
setup-node actions. `test/workflows.test.mjs` guards that configuration and
`test/docs.test.mjs` guards the dependency-free import rule and the bin
metadata. Release steps are in `docs/release.md`.

## Quick start

```sh
node src/cli.mjs env
node src/cli.mjs inspect test/fixtures/sample-mod
node src/cli.mjs classify test/fixtures/sample-mod
node src/cli.mjs report test/fixtures/sample-mod
node src/cli.mjs extract test/fixtures/sample-mod --out /tmp/sample-extracted
node src/cli.mjs parity plan test/fixtures/sample-mod --out /tmp/plan.json
node src/cli.mjs search registry
node test/run-tests.mjs
```

Reports are text based and reproducible. They contain no timestamps and no
temporary extraction paths.

## MCP server

Run the server with `node src/mcp.mjs` or the package bin
`horizon-port-mcp`. Standard MCP clients launch it as a stdio server with no
environment variables required:

```json
{
  "mcpServers": {
    "horizon-port-kit": {
      "command": "node",
      "args": ["/absolute/path/to/horizon-port-kit/src/mcp.mjs"]
    }
  }
}
```

The server speaks JSON-RPC 2.0 over stdin and stdout in either
newline-delimited JSON or Content-Length framing (`Content-Length: N\r\n\r\n`
plus N UTF-8 bytes). Framing is detected per message and each response uses the
framing of its request. Diagnostics go to stderr.

| Tool | Purpose |
| --- | --- |
| `inspect` | Inspect a directory, `.jar`, `.zip` or `.hmod` and return JSON. |
| `classify` | Classify a mod as Works, Partly or Doesn't-run. |
| `report` | Return the deterministic Markdown port report. |
| `extract` | Extract resources and metadata and write `extraction-report.txt`. |
| `parity` | Action `plan` builds a parity plan with a deterministic plan digest. Action `compare` compares a plan with evidence and rejects a stale or malformed plan. |
| `search` | Search the built-in API map, local mod roots, an optional registry index, opt-in launcher results and opt-in Modrinth or CurseForge results. |
| `env` | Probe the local Horizon environment and toolchain. Its JSON contract is documented in `docs/env-probe.md`. |
| `build` | Run `cargo horizon-mod build` or `check` with a timeout and return deterministic evidence. |
| `validate-layout` | Validate a `.hmod` package layout and return the install target. It does not read `mod.wasm` or run the mod. |
| `inspect-wasm` | Inventory a wasm module's sections, imports, exports and memory limits without running it. |
| `triage-modpack` | Triage a mod directory, Modrinth `.mrpack` archive or CurseForge manifest offline, reporting remote-only entries as `uninspected`. |
| `scaffold` | Generate a deterministic, validated `.hmod` skeleton (`horizon-mod.toml`, carried `assets/` and `data/`, and `Cargo.toml`/`src/lib.rs` with `PAR-xxx` anchors for code mods). |
| `migrate-data` | Migrate documented Minecraft 1.21 data-pack layouts and NeoForge data files into Horizon 26.3 paths and report unmapped schemas explicitly. |

## Classification meanings

- `Works`: all detected features are supported for carry-over or direct
  scaffolding. A content-only mod with a valid manifest is the usual case. It
  does not mean the original Java JAR runs on Horizon.
- `Partly`: some features need manual Rust rewriting, such as entrypoints,
  registries, events, commands, networking, config, rendering, mixins or
  Java-only integrations.
- `Doesn't-run`: baseline scaffolding is blocked, for example by a missing
  manifest, JVM coremod or ASM transformation, JNI native libraries or JVM
  instrumentation. This is a triage result, not a ban on porting.

## Policy summary

This repository is the toolkit, skills, docs and synthetic tests only. Ported
mods, `.hmod` outputs, extracted mod assets and port crates are written to an
external workspace and are never committed to this repository.

The toolkit is designed to support every mod in theory. Open-source mods get
the strongest automation. Closed-source, all-rights-reserved and unlicensed
mods stay in scope through black-box observation and clean-room
reimplementation. Never copy third-party code or commit game content or real
mod JARs. Read `docs/policy.md` for the full policy.

## Repository map

| Path | Purpose |
| --- | --- |
| `src/core.mjs` | Shared implementation for all commands and tools |
| `src/cli.mjs` | Dependency-free CLI |
| `src/mcp.mjs` | Dependency-free stdio MCP server |
| `skills/triage/SKILL.md` | Start a port, check licences, inspect and plan |
| `skills/convert/SKILL.md` | Build manifest, content layout and Rust hooks |
| `skills/build-verify/SKILL.md` | Probe toolchain, build and capture verification |
| `skills/parity/SKILL.md` | Write and compare parity evidence |
| `docs/porting-playbook.md` | End-to-end porting workflow |
| `docs/research-notes.md` | Research findings, URLs and open questions |
| `docs/refs.md` | Stable reference keys for outside facts |
| `docs/policy.md` | Licence, clean-room, evidence and dependency policy |
| `docs/phase-5-dependencies.md` | Phase 5 direction for optional dependencies, fallbacks and in-project versions |
| `docs/parity-plan-schema.md` | Parity plan and comparison schema, digest and stale-plan rules |
| `docs/cli.md` | CLI commands, JSON contracts, path rules and exit codes |
| `docs/todo.md` | Issue roadmap contract and hierarchy |
| `docs/testing.md` | Test rules and layout |
| `docs/release.md` | Release checklist: version, tests, docs, licence and tag |
| `docs/horizon.md` | Horizon mod best practice and sources |
| `docs/upstream.md` | Upstream Java mod behaviour notes |
| `docs/roadmap.json` | Machine-readable issue tree |
| `docs/roadmap-links.json` | Generated issue numbers and URLs for the roadmap tree |
| `AGENTS.md` / `CLAUDE.md` | Agent rules and repository workflow |
| `test/` | Fixtures, unit tests, CLI tests and MCP scripted test |

## License

MIT. See `LICENSE` and `THIRD_PARTY_NOTICES.md`. Horizon and referenced
projects keep their own licences. No Horizon or third-party code is bundled.
