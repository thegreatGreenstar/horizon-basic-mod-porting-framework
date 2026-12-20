# Phase 5: Optional dependencies, fallbacks and in-project versions

This document records the dependency direction for the framework and for future
epics and Phase 5 issues (tracked in `#295`, with child epics `#296` and
`#297`).

## Core principle

The project aims to need no external dependencies to run, while still benefiting
heavily from optional dependencies when they are present on a host.

Per `docs/policy.md`, the runtime (`src/core.mjs`, `src/core/*.mjs`,
`src/cli.mjs`, `src/mcp.mjs` and `test/`) uses Node.js 20 or newer built-in
modules only. Outside the Node runtime, current modules and planned Phase 3 to
Phase 4 epics invoke or probe optional external host tools (decompilers,
remappers, parsers, shader compilers, media probers, and the Rust and Horizon
toolchains). Phase 5 reduces how much of the toolkit depends on those external
tools at all.

## What Phase 5 covers

Phase 5 has two halves:

1. **First half: stronger fallbacks.**
   Make more workflows and fallbacks work when external tools or optional
   dependencies are absent, so a minimal device degrades cleanly with clear
   limits instead of failing early.
2. **Second half: in-project versions and oracle validation.**
   Build in-project implementations (full where feasible, partial otherwise) of
   capabilities that previously relied on external dependencies. Move as many
   external dependencies as possible into two optional roles:
   - **Optional alternatives:** faster, fuller or native-host implementations
     used when available.
   - **Validators (oracles):** reference tools used during development and
     testing to verify that the in-project implementation produces the same
     results, so the toolkit can still work on a device with none of them
     installed.

## Full dependency coverage (current toolkit and Phases 1 to 4 epics)

The table below inventories the external tools and optional dependencies
observed across `src/core/` and the Phase 1 to Phase 4 roadmap epics and leaves
(`#1`, `#145`, `#173`, `#183`, `#184`, `#196`, `#205`, `#214`, `#222`, `#223`,
`#233`, `#243`, `#252`). Listing a planned epic tool here does not claim that
the tool integration or its in-project replacement already exists.

| Category | External / optional dependencies | Where used (code / epics) | Phase 5 fallback and in-project direction |
| --- | --- | --- | --- |
| Archives and compression | `unzip` | Already replaced in `src/core/archive.mjs` with pure Node `node:zlib` extraction (`#147`, `#148`), still probed in `src/core/env.mjs`. | Keep `node:zlib` as the zero-dependency archive engine. Keep `unzip` only as an optional host oracle and validator. |
| Decompilers and JVM tools | `Vineflower` (`HORIZON_VINEFLOWER_JAR`), `CFR` (`HORIZON_CFR_JAR`, `HORIZON_DECOMPILER_JAR`), `java`, `javac`, `javap` | `src/core/decompile.mjs`, `src/core/env.mjs` and transpilation epics (`#173`, `#176`, `#184` to `#186`). | Expand pure-JS `.class` bytecode (`src/core/classfile.mjs`), constant-pool, signature and structural-lifting fallbacks (full where possible, partial otherwise) so triage and basic recovery work without a JVM. Keep Vineflower, CFR, `javap` and `javac` as optional deep decompilers/compilers and correctness oracles. |
| Bytecode remappers and mappings | `tiny-remapper` (`HORIZON_REMAPPER_JAR`), `AutoRenamingTool` (ART), `SpecialSource` (`HORIZON_SPECIALSOURCE_JAR`), `mapping-io` / mapping archives (`HORIZON_MAPPINGS_PATH`: Tiny, SRG, TSRG, MCP CSV, ProGuard) | `src/core/remap.mjs`, `src/core/env.mjs` and historical pre-1.21 upgrade epics (`#173`, `#177`, `#184`, `#222` to `#226`). | Build pure-JS parsers for Tiny, SRG, TSRG, MCP CSV and ProGuard plus in-project symbol and constant-pool remapping (partial or full). Keep `tiny-remapper`, `AutoRenamingTool` and `SpecialSource` as optional full remappers and oracles. |
| Source and AST parsing | `tree-sitter` CLI | Deep Java/Kotlin transpilation epic (`#184` to `#186`), alongside pure-JS `src/core/java-ast.mjs` and `src/core/toml.mjs`. | Strengthen in-project JS parsers (Java, Kotlin, Rust, GLSL, TOML, YAML) so AST extraction and rewrites run without `tree-sitter`. Keep `tree-sitter` as an optional parser and oracle. |
| Shader compilers and validators | `glslangValidator` (`glslang`), `naga` / `naga-cli` (`wgpu`), `spirv-cross`, `horizon-shader` | `src/core/hshader.mjs`, `src/core/shader-convert.mjs`, `src/core/env.mjs` and shader/resource-pack epics (`#196` to `#205`, `#209`, `#211`, `#222`, `#252`). | Expand pure-JS GLSL pre-modernizers, WGSL translators (`src/core/shader-preprocess.mjs`, `src/core/shader-convert.mjs`) and static `.hshader` layout/syntax checkers (`src/core/hshader.mjs`) so common packs convert and audit without native shader binaries. Keep `glslangValidator`, `naga`, `spirv-cross` and `horizon-shader` as optional full compilers/validators and oracles. |
| Media and pack asset probing | `ffprobe` | Resource pack audit epic (`#205`, `#206`, `#208`). | Use pure-JS Ogg Vorbis and PNG header, duration and atlas-slicing readers (`#205`, `#252`) for zero-dependency checks. Keep `ffprobe` as an optional confirmation tool and oracle. |
| Horizon and Rust toolchain | `cargo`, `rustc`, `cargo horizon-mod`, `horizon-launcher`, `horizon-ctl`, `horizon-client`, `horizon-server`, `horizon-prepare`, `horizon-stage`, `horizon-port-pack-cli` | `src/core/env.mjs`, `src/core/build.mjs`, `src/core/search.mjs` and Phases 1 to 4 epics (`#1`, `#139`, `#184`, `#196`, `#214`, `#222`, `#233`, `#252`). | Keep offline static checks (`.hmod` layout, manifest, wasm sections, `surface.json`/`uses.json`, data-pack and worldgen upgraders, offline registry search) working in pure JS with none of these installed. Keep the binaries as optional build, runtime, upgrade and validation oracles (native compilation and live game runs stay host-tool capabilities). |
| Online APIs and repo tooling | Modrinth API, CurseForge API, `gh`, `git` | Opt-in online search in `src/core/search.mjs` (`#141`, `#173`, `#212`) and issue sync in `scripts/sync-issues.mjs` (`#42`, `#143`). | Keep offline local roots, local registry indexes and `--dry-run` issue validation working with no network or `gh`. Keep online APIs and `gh` strictly opt-in. |

## Guidance for current and future epics

When an epic or issue introduces or relies on an external tool or optional
dependency:

- **Keep it optional by default.** Do not make a host tool a hard prerequisite
  for unrelated commands. Report clearly when an optional tool is missing.
- **Add it to this table as a Phase 5 candidate.** Record what the dependency
  does, what fallback exists today, whether a full or partial in-project version
  is feasible using Node built-ins, and how the external tool acts as a
  correctness oracle.
- **Prefer oracle-backed replacement.** When implementing an in-project version
  in Phase 5, compare its outputs against the external tool on synthetic
  fixtures and record any deliberate partial-coverage limits.
- **Never claim parity without proof.** A partial in-project fallback must state
  what it handles and what still requires the optional tool, following the
  fail-closed evidence rules in `docs/policy.md`.
