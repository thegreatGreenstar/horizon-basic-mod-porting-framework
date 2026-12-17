# Observation evidence record

Use this template for a mod whose source is unavailable or whose licence allows
observation only. It records what was observed, how it was measured and what
could not be observed. Keep filled records in the external port workspace with
the port notes. Never commit captures, logs or assets from a real mod to this
repository.

The workflow is in `docs/porting-playbook.md` and `skills/triage/SKILL.md`. This
file is a text template: no binaries, no code excerpts and no game content.

## Subject

- Mod: `<name>` `<id>` `<version>`
- File: `<file name>` sha256=`<64 hex>`
- Licence decision: `<all rights reserved | no derivatives | non-commercial | unknown>`
- Evidence authority: `live-observation`

## Environment

- Game: `<Horizon build id or Minecraft version>`
- Side: `<client | server | both>`
- Config: `<only the settings that matter>`
- Launch: `<command without personal paths>`

## Scenario `<id>`

- Input: `<player action, command, block, item or world state>`
- Expected observable: `<what a player can see or measure>`
- Runs: `<n>`
- Observed:

  | Run | Output | Measurement | Notes |
  | --- | --- | --- | --- |
  | 1 | `<output>` | `<number>` | `<notes>` |

- Range: `<min..max or exact>`
- Limitations: `<what could not be observed, what is ambiguous, what the capture missed>`

## Requirement rows

| Row | Requirement | Evidence | Status |
| --- | --- | --- | --- |
| `PAR-001` | `<behaviour>` | scenario `<id>` | `<PASS | PENDING | BLOCKED>` |

A row is `PASS` only when the scenario evidence exists. Missing, ambiguous or
unmeasured behaviour stays `PENDING` or `BLOCKED`.

## Publication

- Permission: `<none | requested | written permission on file>`
- Where the port may be published: `<private only | authorized>`

Redaction: no account names, hostnames, tokens or absolute home paths.
