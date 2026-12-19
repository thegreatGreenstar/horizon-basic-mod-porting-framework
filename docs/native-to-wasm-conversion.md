# Native-to-wasm conversion brief

Task 9.3.2 (#81). This brief inventories one native `.hmod` fixture, classifies
what blocks a wasm rebuild and sizes the conversion leaves.

## Sources

- [HORIZON-MANIFEST] `[native]` table, `[wasm]` table and sandbox rules.
- [HORIZON-COMMANDS] `cargo horizon-mod build --wasm`, `wasm-std` and `check`.
- [HORIZON-NATIVE-MIXINS] native mixin kinds that wasm cannot use.
- [HORIZON-HOOKS] Hooks, configs and networking.
- `docs/horizon.md` and `docs/policy.md`.

## Fixture and evidence

A synthetic native package was created in an external workspace. It is not a
real mod and it is not committed here:

- `horizon-mod.toml`: id `sample_native`, MIT, `api = "0.2"`, `side = "both"`,
  `[native]` with `game = "26.3"`, 40 hex `horizon` and `mixins` pins,
  `http = true`, `world_control = true`, two `[[native.mixin]]` entries
  (`HEAD` and `OVERWRITE` on `net.minecraft.world.level.Level`) and one
  `[[native.loop]]`.
- `Cargo.toml`: `horizon-mod-api` from the local SDK path, `rayon` and `ureq`.
- `src/lib.rs`: `std::fs`, `std::net` and `std::thread` uses.

`validateHmodLayout()` returned `valid: true` with `markers.native: true`.
The inventory was read with `parseTomlLite()` and a source scan:

| Item | Result | Wasm verdict | Route |
| --- | --- | --- | --- |
| `horizon-mod-api` hooks | API surface shared with wasm | wasm-safe | Keep, build with `wasm-std` |
| Content and data | Assets and data files | wasm-safe | Keep |
| `[[native.mixin]]` HEAD | Native-only table | hard blocker | Rewrite as a Hooks listener or record no equivalent (#130) |
| `[[native.mixin]]` OVERWRITE | Native-only table | hard blocker | Rewrite as a Hooks listener or record no equivalent (#130) |
| `[[native.loop]]` | Needs a native tick loop | needs rewrite | Map to a tick hook or record no equivalent (#130) |
| `std::thread`, `rayon` | Threads are not in the wasm sandbox | hard blocker | Remove or replace with hooks (#131) |
| `std::fs` | No direct filesystem in wasm | hard blocker | Use config registration and the mod data directory (#131) |
| `std::net`, `ureq`, `http = true` | Raw sockets and the native `http` capability | hard blocker | Use typed payload networking or record the missing capability (#131) |
| `world_control = true` | Native-only capability | hard blocker | Record it; wasm has no native table (#131) |

## Feasibility classification

**Convertible with rewrites, blocked where no host capability exists.** The
API and content parts convert. Native mixins, threads, direct filesystem,
sockets and native-only capabilities do not survive as-is, and each must be
rewritten as a hook or recorded as a blocker.

## Wasm manifest requirements

The wasm package needs a `[wasm]` table with `sha512`, `toolchain`, `linked` and
`built_with`, plus `mod.wasm`. It has no `[native]` table, no native mixins and
no native trust flag.

## Scope decision (#143)

Maintainer decision recorded on 2026-12-18: keep #126 to #132 scoped to
synthetic fixtures. The "native pilot" in #130 to #132 is the synthetic
fixture in this brief, not a real upstream mod. Real mod ports are limited to
mods the maintainer personally uses and intends to maintain, recorded in
`docs/pilot-ports.md`. Candidate lists for future real ports, split by native
and wasm suitability, are recorded in `docs/conversion-candidates.md` and are
not targets for #126 to #132.

## Ordered plan

1. Rewrite native mixins and loops as hooks: #130.
2. Replace threads, filesystem and network: #131.
3. Build the wasm package and prove parity: #132.

#132 depends on #131, and #131 depends on #130.

## Sandbox boundary

The conversion does not weaken the sandbox in either direction: the wasm build
runs sandboxed without native trust, and the native build keeps its explicit
trust. A behaviour that only works unsandboxed is a blocker, not a reason to
add a native table to the wasm package.

## #132 verification status

Verified with synthetic fixtures in `test/native-to-wasm.test.mjs`,
`validateHmodLayout()` in `src/core/hmod.mjs`, and on-device checks against
`Horizon Nightly 2026-12-13 · 7ec3f5b` (`darwin arm64`):

- `[wasm]` table validation checks `sha512`, `toolchain`, `linked` and
  `built_with` (including inline `wasm = { ... }` and `native = { ... }`
  tables).
- `[wasm].sha512` requires 128 lowercase hex digits and must match the actual
  `mod.wasm` SHA-512 digest. Malformed or uppercase digests report the
  non-fatal validation error `HMOD_WASM_SHA512_INVALID`, and digest mismatches
  report `HMOD_WASM_SHA512_MISMATCH`.
- `[wasm].linked` is optional. When present, it must be a map of module names
  to 128 lowercase hex SHA-512 digests (`HMOD_WASM_LINKED_INVALID` otherwise).
- `native.*` tables or arrays (and inline `native = { ... }` tables) inside a
  wasm package are rejected with `HMOD_MARKER_CONFLICT`.
- Synthetic `sample_native` and `sample_wasm` packages pass layout validation
  with `trustNativeCode: true` for native (`horizon-native-mods`) and
  `trustNativeCode: false` for wasm (`horizon-mods`).
- `readWasmSections()` reads the synthetic minimal `mod.wasm` header and the
  on-device `horizon-wasm-std.wasm` (652,958 bytes, 9 sections, 7 imports from
  `GOT.mem` and `env`, 1560 exports, 1 memory, `dylink.0` custom section).
- `runHorizonModCommand({ action: 'check' })` reports `status: "blocked"` when
  `cargo horizon-mod` is unavailable.
- `compareParity()` and CLI `parity compare --json` both fail closed at
  `NOT ACHIEVED` when runtime/toolchain rows are `BLOCKED`.

On-device `horizon-client` manifest checks (`nightly-2026-12-13-7ec3f5b`,
`--game-dir` in an external temp workspace, observed):

- `linked = false` rejected: `invalid type: boolean 'false', expected a map`.
- `linked = "no"` rejected: `invalid type: string "no", expected a map`.
- `linked = { "horizon-wasm-std" = "0.1.0" }` rejected:
  `[wasm] linked horizon-wasm-std must be 128 lowercase hex digits`.
- `sha512 = "00"` and uppercase 128-hex `sha512` rejected:
  `[wasm] sha512 must be 128 lowercase hex digits`.
- Wrong 128-hex lowercase `sha512` rejected:
  `mod.wasm doesn't match its [wasm] sha512`.
- Missing `capabilities` rejected (`missing field 'capabilities'`), and empty
  `capabilities = []` rejected (`a content mod has capabilities = ["registries"]`).
- `[[native.mixin]]` inside a wasm package rejected:
  `a mod is [native] or [wasm], not both; only [native] tables compile game code, so a wasm mod has no mixin, bridge, state or module`.
- With `capabilities = ["registries"]`, valid lowercase `sha512`, and
  `linked = {}` (or omitted), the synthetic 8-byte minimal `mod.wasm` passed
  manifest and SHA-512 validation and stopped at loader validation:
  `mod.wasm is not a valid shared group member`.

Checks not run / named blockers:

- `cargo horizon-mod build --wasm` and `cargo horizon-mod check <file.hmod> --json`:
  blocked on this host (`cargo horizon-mod` unavailable, `rustup` not
  installed, portable Rust `1.99.1-aarch64-apple-darwin` has no `wasm32-*`
  target).
- Live native-vs-wasm scenario parity: blocked until a real `dylink.0`
  shared-group `mod.wasm` can be built and loaded past the shared group member
  check in `horizon-client` / `horizon-server` (and upstream synthetic
  conversion steps #130 and #131 remain open).

