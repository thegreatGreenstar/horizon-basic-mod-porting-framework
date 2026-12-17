# Pilot ports

Selection record for the three open-source pilot mods. It covers one mod per
tier so the toolkit meets different port shapes: pure data, Java logic and
block-entity behaviour [HORIZON-MODPACKS]. It records the choice only; triage
and port briefs are separate leaves.

Project metadata, versions and file hashes were read from the public Modrinth
API on 2026-12-17 [MODRINTH-API]. Each project's own licence and source
repository are named below. Versions target Minecraft 1.21.1, because Horizon
plays 26.3 and its port pipeline upgrades from 1.21.

## Selection

| Pilot | Mod | Tier | Loader | Version | File | SHA-512 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | Farmer's Delight | data/content | NeoForge | `1.21.1-1.3.4` | `FarmersDelight-1.21.1-1.3.4.jar` | `1f6f8796469f747cff36f477b4f589a3d69613882399f9ee7f86db36c7bca9aa4828731f43db15dc6c7f5a4c1bbe3d4092a232e8cef010b09cec0581848fda90` |
| P2 | AppleSkin | logic/client | Fabric | `3.0.6+mc1.21` | `appleskin-fabric-mc1.21-3.0.6.jar` | `accbb36b863bdeaaeb001f7552534f3bdf0f27556795cf8e813f9b32e7732450ec5133da5e0ec9b92dc22588c48ffb61577c375f596dc351f15c15ce6a6f4228` |
| P3 | Comforts | block entity/machine | NeoForge | `9.0.5+1.21.1` | `comforts-neoforge-9.0.5+1.21.1.jar` | `e9de2952545e9e773a6e78fc501e8cd231ea19750c30404355b71df9928eb5bd0921a4429aeca9d0fa10e67717f77fcf7a2aae117ac953b8f7de246b0ad685e4` |

## Licence decisions

Each decision follows the matrix in `docs/policy.md`. `horizon-port classify`
and the parity plan's `licence-gate` row are the workflow gate, not legal
advice, and the decision recorded in the port notes stays authoritative.

| Pilot | Source | Licence | Licence tier | Allowed evidence sources | Publication gate |
| --- | --- | --- | --- | --- | --- |
| P1 | https://github.com/vectorwing/FarmersDelight | MIT | Permissive | Source for requirements, original as oracle, independently written port | Publish under MIT with attribution and `ported_from` |
| P2 | https://github.com/squeek502/AppleSkin | The Unlicense | Permissive | Source for requirements, original as oracle, independently written port | Publish under the Unlicense terms with `ported_from`; attribution is not required but is kept |
| P3 | https://github.com/illusivesoulworks/comforts | LGPL-3.0-or-later | Copyleft | Source for requirements, original as oracle, independently written port | Publish only with the required source, notices and licence terms, or with permission |

The clean-room rule applies to all three. Extract requirements and observed
behaviour, then write the port independently. Do not translate or copy the
original code, and do not vendor assets without a compatible licence.

## Triage results

The three pilots were triaged in an external workspace with the toolkit CLI on
2026-12-17. The jars were verified against the SHA-512 hashes above before any
command ran. No real mod file is committed here.

| Pilot | Classification | Score | Plan rows | Assets | Data | Class/source files | Brief |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Partly | 75 | 42 | 995 | 927 | 292 | #119 |
| P2 | Partly | 70 | 10 | 22 | 0 | 677 | #120 |
| P3 | Partly | 80 | 19 | 173 | 170 | 117 | #121 |

`inspect`, `classify`, `report`, `extract --inventory` and `parity plan` all
completed for every pilot. No blocking feature was found and no toolkit bug was
observed, so no bug issue was filed. Commands and artifacts live in the external
workspace; only counts are recorded here.

## Why these three

- **P1 Farmer's Delight** is mostly JSON assets and data with recipes, loot
  tables, tags and models, plus a cooking pot block entity. It proves the data
  migration path and one stateful block.
- **P2 AppleSkin** is a small client-heavy logic mod: HUD rendering, tooltips,
  config and a network payload. It proves the client render hooks, the
  client/server split and config handling.
- **P3 Comforts** adds sleeping bag and hammock block entities with interaction
  and sleep logic. It proves block-entity state and item interactions, and it is
  the copyleft licence case so the publication gate is exercised.

## External workspace

All three mod files, extracted assets, port crates and `.hmod` outputs live in a
caller-supplied workspace outside this repository, for example
`<workspace>/pilots/<pilot>/`. Nothing from the workspace is committed here. The
repository keeps this record only.
