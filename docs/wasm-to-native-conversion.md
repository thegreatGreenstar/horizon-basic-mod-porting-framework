# Wasm-to-native conversion brief

Task 9.3.1 (#80). This brief inventories one wasm `.hmod` fixture, classifies
what blocks a native rebuild and sizes the conversion leaves.

## Sources

- [HORIZON-MANIFEST] `[wasm]` table, native trust rules and package layout.
- [HORIZON-COMMANDS] `cargo horizon-mod build [--wasm]`, `check` and `wasm-std`.
- [HORIZON-HOOKS] Hooks and host capabilities.
- [HORIZON-NATIVE-MIXINS] native mixin kinds that wasm cannot use.
- `docs/horizon.md` and `docs/policy.md`.

## Fixture and evidence

A synthetic wasm package was created in an external workspace:
`horizon-mod.toml` with a `[wasm]` table (`sha512`, `toolchain`, `linked`,
`built_with`) and a 61 byte `mod.wasm` that is a valid module. It is synthetic,
not a real mod, and it is not committed here.

`validateHmodLayout()` returned `valid: true` with `markers.wasm: true`.
`readWasmSections()` (new in `src/core.mjs`) read the binary as data without
compiling or executing it:

| Item | Result |
| --- | --- |
| Sections | `type`, `import`, `function`, `memory`, `export`, `code` |
| Imports | `env.log` (function, type 0) |
| Exports | `run` (function), `memory` |
| Memories | one defined memory, min 1 page, max 2 pages |
| Start function | none |
| Custom sections | none |

Reproduce with the CLI, which calls the same core functions as the MCP
`validate-layout` and `inspect-wasm` tools:

```sh
node src/cli.mjs validate-layout <workspace>/sample_wasm --json
node src/cli.mjs inspect-wasm <workspace>/sample_wasm/mod.wasm --json
```

## Feasibility classification

**Needs source.** The wasm artifact exposes imports, exports and memory limits
only; the behaviour behind them is not readable from the binary. A native
rebuild also needs Rust source, the local SDK path
`.horizon/sdk/api/crates/horizon-mod-api`, exact 40 hex `horizon` and `mixins`
pins and explicit trust. Without source the only lawful route is a clean-room
reimplementation from observed behaviour, and the wasm build can serve as one
oracle.

## Blockers

- Behaviour is opaque in the artifact; only imports, exports and memory limits
  are observable.
- Wasm host capabilities have no automatic native equivalent. Each import needs
  a Horizon hook or an explicitly declared native capability.
- Native code runs unsandboxed, so the conversion increases trust requirements
  even when the behaviour is identical.
- A `[wasm]` table cannot coexist with a `[native]` table in the same package;
  the rebuild is a separate package.
- `cargo horizon-mod` is absent on the probe host, so no native build was run.

## Scope decision (#143)

Maintainer decision recorded on 2026-12-18: keep #126 to #132 scoped to
synthetic fixtures. The "wasm pilot" and "native pilot" in #126 to #128 are
the synthetic fixtures in this brief and in `docs/native-to-wasm-conversion.md`,
not real upstream mods. #126 therefore does not ask for upstream source
availability. It decides source and licence for the synthetic fixture only.
Real mod ports are limited to mods the maintainer personally uses and intends
to maintain, recorded in `docs/pilot-ports.md`. Candidate lists for future
real ports, split by native and wasm suitability, are recorded in
`docs/conversion-candidates.md` and are not targets for #126 to #132.

## Ordered plan

1. Decide source and licence: #126.
2. Reimplement the hooks natively, with pinned commits and a validated manifest:
   #127.
3. Prove parity between the wasm and native builds: #128.

Each leaf is one session. #128 depends on #127, and #127 depends on #126.

## What does not change

The sandbox boundary is not weakened in either direction. A wasm mod stays
sandboxed, a native mod is explicitly trusted, and no native mixin is added
unless no hook fits.
