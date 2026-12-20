---
name: build-verify
description: Probe the local Horizon toolchain, build and check a .hmod port, run it in a controlled way and capture real verification evidence. Use it when a port scaffold is ready to compile or when checking the local Horizon environment.
---

# Build and verify a Horizon port

Read `docs/horizon.md`, `docs/policy.md` and `docs/testing.md`. This skill
produces build facts and verification evidence. It never marks feature parity
by itself. Build and run only in the external port workspace or an installed
Horizon game folder. Never copy built mods, installed mods or evidence from
real mods into the framework repository.

## Steps

1. Probe the host with `horizon-port env` or MCP `env`. Check readiness
   separately for inspect, build and launch. The probe checks `horizon-launcher`,
   `cargo`, `rustc`, `java`, the `cargo horizon-mod` subcommand,
   `HORIZON_HOME`, `HORIZON_SDK_BASE` and the mod directories. Use `--game` or
   environment variables for non-default paths.

2. If `cargo horizon-mod` is missing, record build checks as blocked or not run.
   Do not install system packages, do not use `sudo` and do not pretend a build
   succeeded. `horizon-port build build --json` (MCP `build`) returns
   `status: "blocked"` with a reason, and reports the launcher native-build
   route as an alternative when `horizon-launcher` is present on the host.
   Follow the Horizon documentation to install the build tool when the host
   owner allows it [HORIZON-COMMANDS][HORIZON-MANIFEST].

3. Confirm the SDK and manifest pins. New native and wasm mods can be created
   with `cargo horizon-mod new <path> --template native` or `--template
   content`. `Cargo.toml` must use the local SDK path
   `.horizon/sdk/api/crates/horizon-mod-api` or the build fails with
   `E_SDK_SOURCE`. `HORIZON_SDK_BASE` can point to a mirror
   [HORIZON-COMMANDS][HORIZON-MANIFEST]. Check `horizon-mod.toml` fields and
   the git commit pins for `horizon` and `mixins` under `[native]`.

4. Build the package with `cargo horizon-mod build`, adding `--wasm` for wasm
   output. Capture the exit code and the relevant error or success lines. Output
   goes to `target/horizon-mod/<id>.hmod` [HORIZON-COMMANDS]. Prefer
   `horizon-port build build --json` when you need a deterministic evidence
   record: it captures the exit code, bounded normalized output and a digest.

5. Validate the package with `cargo horizon-mod check
   target/horizon-mod/<id>.hmod --json` and `cargo horizon-mod check` without
   `--json` when a readable report is useful. Save the JSON result outside
   generated reports or reference its path and hash. A check that did not run is
   recorded as not run. `horizon-port build check --mod <file> --json` wraps the
   same command with a timeout. When `cargo horizon-mod` is installed, you can
   also reuse its deterministic inspection commands via `horizon-port build`:
   `hooks --query <text> [--all]`, `fits [--mod <file>] [--build <name>]`,
   `sdk-diff --from <build> --to <build>`, and `use-jar --jar <path>
   [--take <prefix>]`.

6. Install and run only in a controlled workspace or game folder. Content and
   wasm `.hmod` files go in the game folder's `horizon-mods/` directory, native
   mod sources go in `horizon-native-mods/`, and enable lines use
   `mod.<id>:true` in `horizon-mods.txt` [HORIZON-INSTALL]. Use
   `horizon-launcher mods list --json` (or `horizon-port launcher mods-list
   --json`, `mods-check`, `versions`, `instance-list`) for read-only
   observation when available [HORIZON-LAUNCHER].

7. Native mods run unsandboxed. Use `--trust-native-code` only when the host
   owner explicitly trusts the code, and never add it to scripts silently
   [HORIZON-LAUNCHER].

8. Record evidence for the parity skill: exact commands, exit codes, pinned
   Horizon commit, build output path, `check --json` result, run scenario
   inputs and outputs, logs or screenshots referenced by path or hash, and any
   checks that did not run. Then hand off to `skills/parity`.

## Do not

- Do not use `sudo`, install system packages or run `pkill` or `killall`.
- Do not print a whole build log or generated file when a targeted excerpt is
  enough.
- Do not fake a check result or claim a build passed when the toolchain is
  absent.
- Do not include real mod binaries, game content or personal paths in the
  repository or issue text.

## Example

The subcommand surface on the current toolchain:

```text
$ cargo horizon-mod
error: usage: cargo horizon-mod new <path> [--name "Name"] [--template content|native|wasm [--horizon <build>]] | update [--horizon <build>] | internals sync [--repo <path>] | internals add <path>… [--kind <kind>] | build [--wasm] | wasm-std <out.wasm> | run [--game <horizon-client>] [-- <game args>] | check [--uses] | check <file> [--kind <kind>] [--key <public key> --signature <file.minisig>] [--json] | hooks <text> [--all] | sdk diff <build> <build> | fits [<file.hmod>] [--build <name>]… | registry build|review|check|list | use-jar <path> [--take <prefix>]...
```

`horizon-port env` also prints host-specific tool paths and versions, so it is
not quoted here. Run it on the target host, redact personal paths, and paste
only the lines that decide build readiness into the port issue.

## Comparing `/modprofile` results

When upgrading native Horizon mods, compare before/after `/modprofile` Marker
Table JSON captures with `horizon-port compare-modprofile <before.json>
<after.json> --threshold 10 --json` (or MCP `compare_modprofile`). Treat
missing or blocked `cargo horizon-mod build`/`check`/`fits` tools as `blocked`,
never `passed`. Remember that `/modprofile` covers native mods only; Wasm mods
require external tick-time benchmarks.

