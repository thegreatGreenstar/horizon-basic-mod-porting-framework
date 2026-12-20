---
name: parity
description: Write evidence for every Horizon parity plan row, compare it fail-closed and report whether feature parity is achieved. Use it when a port has build or run evidence and needs a proof or when reviewing a parity claim.
---

# Prove feature parity

Read `docs/policy.md`, `docs/horizon.md`, `docs/upstream.md`,
`docs/porting-playbook.md` and `docs/testing.md`. Parity is a claim backed by
evidence for every planned row. It is never inferred from a build or from a
source-reading summary. Keep plans, evidence files and logs from real mods in
the external port workspace. Never commit ported mods or their artifacts to
this framework repository.

## Steps

1. Load the parity plan produced by triage: `horizon-port parity plan <input>
   --out <plan.json>`. Confirm it still matches the current mod files and
   Horizon commit. If the Horizon pin changed, regenerate the plan and refresh
   native mixin rows before collecting evidence [HORIZON-NATIVE-MIXINS]. Record
   the plan's `planDigest` with the evidence so the proof names the exact plan
   revision it was written against.

2. For each row id such as `PAR-001`, collect concrete evidence using the
   verification method in that row. Good evidence includes:

   - build and `cargo horizon-mod check <file.hmod> --json` output bound to the
     Horizon commit [HORIZON-COMMANDS];
   - original-versus-port scenario tests using Horizon game test hooks or a
     controlled server or client run [HORIZON-HOOKS-DIR];
   - resource inventory and SHA-256 digest comparison from
     `extraction-report.txt`;
   - command output, decoded payload values, saved screenshots or log excerpts
     referenced by path or digest;
   - the Java oracle harness result when an original runtime is available
     [HORIZON-MODPACKS].

   For closed-source or unlicensed mods, record observed inputs, outputs and
   measurements from the original. Never include copied code or assets.

3. Write the evidence file with one line per plan row:

   ```text
   PASS PAR-001 | manifest inspected and cargo horizon-mod check passed on <commit>
   FAIL PAR-003 | expected HUD overlay missing in client scenario
   BLOCKED PAR-004 | pinned Horizon build lacks the needed client hook
   PENDING PAR-005 | scenario not written yet
   ```

   `PASS` must have a non-empty evidence note. Do not use `PASS` for a check
   that did not run. Use `FAIL` for observed mismatch, `BLOCKED` for an external
   dependency, and `PENDING` for unfinished work. JSON evidence objects with
   `status` and `evidence` fields are also accepted.

   Version 2 adds optional attributes before the `|`:
   `authority=<tier>`, `artifact=<path>`, `sha256=<64 hex>` and
   `plan=<plan digest>`. Known authority tiers, strongest first, are
   `shipped-artifact`, `controlled-replay`, `live-observation` and `external`.
   Authority is required when the other v2 fields are present. A row with
   `requiredAuthority` only passes on evidence at least that strong, and a
   `plan` value that disagrees with the plan's `planDigest` is rejected as
   stale. Lines without these attributes keep their v1 meaning. The full
   format is in `docs/porting-playbook.md`.

4. Compare with the CLI:

   ```sh
   horizon-port parity compare <plan.json> <evidence.txt>
   ```

   Or call MCP tool `parity` with action `compare`, passing the plan object or
   `planPath` and the evidence text or `evidencePath`. The CLI and MCP compare
   use the same core function.

5. Interpret the result fail-closed. `PARITY ACHIEVED` requires every plan row
   to be `pass`, no parse errors, no duplicate rows, no empty PASS notes, no
   unplanned evidence ids and no plan validation errors. Any missing row, fail,
   block, pending row, invalid row, unplanned id or stale plan digest produces
   `NOT ACHIEVED`. Fix the evidence, regenerate the plan digest or fix the port
   instead of deleting the row or weakening the check. The comparison result
   carries the `planDigest` it computed and a `planErrors` list. The plan schema
   is in `docs/parity-plan-schema.md`.

6. Report the exact result, counts, commands and files referenced. State what
   was not run. Keep reports text based and deterministic with no timestamps.
   If rows were added, update the plan file and the conversion notes.

## Plan row fields

Each row keeps `id`, `category`, `mappingStatus`, `requirement`,
`horizonTarget`, `originalEvidence` and `verification`. Structured extras:

- `dataMigration` on `data-migration` rows: `schema`, `action`, `category`,
  `fileCount`, `namespaces`, `sourceRoot`, `horizonRoot` and `sources`. Check
  the migrated paths and schema, not only the extracted file count
  [HORIZON-CONTENT].
- `hookSemantics` on `hook-semantics` rows: `kinds`, `contracts`,
  `cancellable`, `priority`, `receiveCancelled`, `out` and `sources`, linked
  to the mapping by `sourceMappingId`. Flags are `yes`, `no`, `mixed` or
  `unknown`; resolve every `unknown` against the pinned catalog and prove
  cancellation and ordering behaviour, not just the hook name
  [HORIZON-HOOKS].
- `mechanics` on `mechanics` rows: `name`, `group`, `value`, `unit` and
  `source`. Add values with `horizon-port parity plan <input> --mechanics
  <values.json>` and prove each with an original-versus-port observation
  [CRAFT-MECHANICS].

New row groups are appended after existing rows, so ids stay stable. Regenerate
the plan after a Horizon pin change and re-collect evidence for the affected
rows.

## Do not

- Do not mark `PASS` from reading source alone when the row verification needs a
  runtime observation. Use `PENDING` or `BLOCKED` until the observation exists.
- Do not copy third-party code, game content or assets into evidence.
- Do not hide a blocked feature by removing its plan row.
- Do not report a passed check that was not executed.

## Example

Captured from the current CLI on `test/fixtures/sample-mod`, with two `PASS`
rows in `parity-evidence.txt` and the plan table rows elided:

```text
$ horizon-port parity plan test/fixtures/sample-mod --out parity-plan.json
# Parity Plan: SampleCraft (samplecraft) 1.2.3

- Classification: Partly
- Plan digest: sha256:6affb0ac0eaa9331fc32a075bb7918a997e8b805d20b07aa158328e8864e7b40
- Loader: fabric
- License: MIT
- Rows: 23 (supported=7, partial=16, unsupported=0)
...

$ horizon-port parity compare parity-plan.json parity-evidence.txt
# Parity Comparison: SampleCraft (samplecraft) 1.2.3

Result: NOT ACHIEVED
Plan digest: sha256:6affb0ac0eaa9331fc32a075bb7918a997e8b805d20b07aa158328e8864e7b40
Rows: total=23 pass=2 fail=0 blocked=0 missing=21 invalid=0 pending=0 unplanned=0
```

Two passing rows are not parity. The result stays `NOT ACHIEVED` until every
row passes with evidence.

## Shader pack visual parity

For shader packs, generate the plan with `horizon-port shader parity <path> --json`
(or MCP `shader` with `action: "parity"`). Compare evidence with the same
fail-closed `horizon-port parity compare <plan.json> <evidence.txt>` command.
Keep `SHADER-CHK-001` (`horizon-shader check --json`) and `SHADER-VIS-001`
(`HORIZON_STILL=1` + `horizon-ctl screenshot-sequence`) as `BLOCKED` or
`PENDING` until the real check or visual capture runs [HORIZON-SHADERS].

## Upgraded `.hmod` parity plans

For upgraded Horizon crates, `generateUpgradeParityPlan()` produces a
deterministic fail-closed parity plan covering manifest migration, scrapped
retired files, rewrite rules, unresolved `HANDOFF.json` items, and performance
thresholds. Validate evidence with `horizon-port parity compare <plan.json>
<evidence.txt>`. Never mark an unresolved handoff item or unmeasured
performance threshold row as `PASS`.

## Legacy-loader gap-closing playbook

When closing residual items from `LEGACY_LOADER_HANDOFF.json`, track progress
with `horizon-port legacy-loader-handoff-status <handoff.json> <workspace-dir> --json`
(or MCP `legacy_loader_handoff_status`). `parityAchieved` stays `false` until
external runtime verification evidence proves every row:

1. **Coremods and class transformers:** redesign `FMLCorePlugin` /
   `IClassTransformer` / LiteLoader `classTransformerClasses` onto Horizon
   `Hooks` or `Parts` (`[[native.mixin]]` only as last resort).
2. **Base-edit jar mods:** without a user-supplied matching local vanilla JAR,
   reconstruct behavior from clean-room observation and public docs only.
3. **Server-plugin ecosystem gaps:** replace CraftBukkit/NMS, Vault/LuckPerms
   and proxy messaging channels directly against Horizon server APIs.
4. **Closed-source legacy JARs:** public ports remain strictly clean-room
   (`sourceSlicesIncluded: false`) using observed mechanics sheets only.

