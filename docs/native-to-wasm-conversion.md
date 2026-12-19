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

Verified with synthetic fixtures in `test/native-to-wasm.test.mjs` and
`validateHmodLayout()` in `src/core/hmod.mjs`:

- `[wasm]` table validation now checks `sha512`, `toolchain`, `linked` and
  `built_with`, compares 128-hex `sha512` against the actual `mod.wasm`
  SHA-512 digest (`HMOD_WASM_SHA512_MISMATCH` on mismatch; warnings for missing
  fields or non-128-hex digests), and rejects `native.*` tables or arrays inside
  a wasm package (`HMOD_MARKER_CONFLICT`).
- Synthetic `sample_native` and `sample_wasm` packages pass layout validation
  with `trustNativeCode: true` for native (`horizon-native-mods`) and
  `trustNativeCode: false` for wasm (`horizon-mods`).
- `readWasmSections()` reads the synthetic minimal `mod.wasm` header cleanly.
- `runHorizonModCommand({ action: 'check' })` reports `status: "blocked"` when
  `cargo horizon-mod` is unavailable.
- `compareParity()` and CLI `parity compare --json` both fail closed at
  `NOT ACHIEVED` when runtime/toolchain rows are `BLOCKED`.

Checks not run / named blockers:

- `cargo horizon-mod build --wasm` and `cargo horizon-mod check <file.hmod> --json`:
  blocked on this host (`cargo horizon-mod` unavailable, only
  `x86_64-unknown-linux-gnu` Rust target installed, `horizon-launcher` and
  `horizon-ctl` missing).
- Live native-vs-wasm scenario parity: blocked (no signed-in Horizon client or
  server available for live observation).
- Upstream synthetic conversion steps #130 (rewrite native mixins/loops) and
  #131 (replace threads, filesystem, network) remain open.

