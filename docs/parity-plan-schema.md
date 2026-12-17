# Parity plan schema (version 1)

This document describes the plan object produced by `createParityPlan()` and
the comparison object produced by `compareParity()` in `src/core.mjs`. The
dependency-free checker is `validateParityPlan(plan)`, and the identity helper
is `planDigest(plan)`. Both are exported from `src/core.mjs`.

The digest binds a proof set to one exact plan revision. That follows the
obligation revision and stale-digest rejection idea in [REA-LEDGERS] and the
proof binding and dependency scope idea in [REA-COVERAGE].

## Plan object

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `schemaVersion` | integer | yes | Must be `1`. |
| `kind` | string | yes | Must be `horizon-port-parity-plan`. |
| `planDigest` | string | no | `sha256:` followed by 64 lowercase hex characters. Identity of the plan content as described below. Generated plans always include it. |
| `mod` | object | yes | Source mod metadata. |
| `mod.id` | string or null | yes | Mod id from the recognized manifest. |
| `mod.name` | string or null | yes | Display name. |
| `mod.version` | string or null | yes | Mod version. |
| `mod.loader` | string or null | yes | Detected Java loader, or `horizon` for an existing Horizon mod. |
| `mod.license` | string or null | yes | Declared licence. |
| `mod.manifest` | string or null | yes | Relative manifest path that was read. |
| `classification` | string | yes | Non-empty classification such as `Works`, `Partly` or `Doesn't-run`. |
| `rows` | array | yes | Plan rows. A generated plan has at least one row. |
| `summary.total` | integer | yes | Must equal `rows.length`. |
| `summary.byMappingStatus` | object | yes | Exact counts for `supported`, `partial` and `unsupported` over the rows. |

## Row object

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | yes | Stable unique row id such as `PAR-001`. Evidence refers to it. |
| `category` | string | yes | Non-empty feature area such as `metadata`, `assets`, `data`, `mixins` or a mapping category. |
| `mappingStatus` | string | yes | One of `supported`, `partial` or `unsupported`. |
| `requirement` | string | yes | What the port must preserve or migrate. |
| `horizonTarget` | string | yes | Where the behaviour lives in the Horizon port. |
| `originalEvidence` | array of strings | yes | Paths, counts or observations from the original mod. May be empty. |
| `verification` | string | yes | How the row is proven in Horizon. |
| `mappingId` | string | no | Mapping table id when the row came from the Java-to-Horizon map. |
| `requiredAuthority` | string | no | Minimum evidence authority tier for a PASS. One of the tiers in `docs/porting-playbook.md`. |

Row ids are unique within a plan. Row order is part of the plan content and is
preserved by the digest.

## Plan digest

`planDigest(plan)` hashes canonical plan content:

1. Copy the plan and remove the top-level `planDigest` field, so a plan can
   carry its own digest without changing it.
2. Serialize as canonical JSON: object keys are sorted at every level, array
   order is preserved, strings use JSON escaping and no whitespace is added.
3. Hash the UTF-8 bytes with SHA-256 and prefix the lowercase hex result with
   `sha256:`.

Equivalent plans produce the same digest whatever key order the caller built
them with. A changed row, metadata value, classification or summary produces a
different digest. SHA-256 is collision resistant, so a digest match means the
content matches for practical purposes.

## Stale plan detection

`validateParityPlan()` reports an error when `planDigest` is present but does
not match the recomputed content digest. `compareParity()` includes those
errors in `planErrors` and can never return `PARITY ACHIEVED` while any of them
remains, even when every evidence row passes. This rejects a plan that was
edited after its digest was written.

A missing `planDigest` is accepted for older plan files. The comparison result
always reports the digest computed from the plan that was actually compared, so
a caller can detect a stale plan by comparing that value with the revision the
evidence was written against. Evidence format v2 can bind a line to a plan
digest, and `compareParity()` rejects a mismatch. See
`docs/porting-playbook.md`.

## Comparison object

| Field | Type | Meaning |
| --- | --- | --- |
| `achieved` | boolean | True only when the plan is valid, every row passes, every PASS note is non-empty and there are no parse errors or unplanned ids. |
| `result` | string | `PARITY ACHIEVED` or `NOT ACHIEVED`. |
| `planDigest` | string | Digest computed from the compared plan. |
| `planErrors` | array of strings | Schema and stale-digest errors from `validateParityPlan()`. Empty means valid. |
| `mod` | object or null | Copied from the plan. |
| `summary` | object | Counts for `total`, `pass`, `fail`, `blocked`, `missing`, `invalid`, `pending` and `unplanned`. |
| `rows` | array | One result per plan row with `id`, `category`, `mappingStatus`, `status`, `evidence`, `requirement`, `authority`, `artifact`, `sha256`, `planDigest` and `requiredAuthority`. |
| `unplanned` | array of strings | Evidence ids that are not plan rows, sorted. |
| `parseErrors` | array of strings | Evidence syntax errors, sorted. |

Row status values are `pass`, `fail`, `blocked`, `pending`, `missing` and
`invalid`. A PASS with an empty note becomes `invalid`.

## Validation boundary

`validateParityPlan()` returns a deterministic array of human-readable errors.
An empty array means the plan matches this schema.

`compareParity()` throws only when the plan is not an object or `rows` is not
an array, because it cannot compare without rows. Every other schema problem is
reported in `planErrors` and forces `NOT ACHIEVED`. It never claims parity from
a malformed plan.
