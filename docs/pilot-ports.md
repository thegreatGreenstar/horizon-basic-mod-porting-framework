# Pilot ports

Selection record for the four pilot mods. It covers one mod per tier so the
toolkit meets different port shapes: client rendering, Java logic,
block-entity behaviour and pure data [HORIZON-MODPACKS]. It records the choice
only; triage and port briefs are separate leaves.

Reconciliation decision (issue #143, 2026-12-19): the active roster is
**P1 Shine first** (the maintainer's first choice, ahead of the mod it
replaces), P2 AppleSkin, P3 Comforts, **P4 Farmer's Delight fourth**. Roadmap
Task 9.2.1 in `docs/roadmap.json` stays as the historical record of the
original three-open-source-pilot selection. The active four-pilot roster is
tracked here and in issues #119 to #124, not as a new roadmap sector, so no
closed roadmap issue is renamed.

Project metadata, versions and file hashes for P2 to P4 were read from the
public Modrinth API on 2026-12-17 [MODRINTH-API]. P1 Shine metadata was read
from issue #119 on 2026-12-19 [SHINE]. Each project's own licence and source
repository are named below. P2 to P4 target Minecraft 1.21.1, because Horizon
plays 26.3 and its port pipeline upgrades from 1.21. P1 Shine targets
`1.0.0+1.21.11`.

## Selection

| Pilot | Mod | Tier | Loader | Version | File | SHA-512 |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | Shine | client/rendering | Fabric | `1.0.0+1.21.11` | `shine-1.0.0.jar` | `892b305f75df3098a7d0eca254fca8635f2597e44b4465bb6e0039a4c74a9c8672901a7be70bcc4463d9ce863b4720b8c3c9c585ff8cb58f00058b17993ebe82` |
| P2 | AppleSkin | logic/client | Fabric | `3.0.6+mc1.21` | `appleskin-fabric-mc1.21-3.0.6.jar` | `accbb36b863bdeaaeb001f7552534f3bdf0f27556795cf8e813f9b32e7732450ec5133da5e0ec9b92dc22588c48ffb61577c375f596dc351f15c15ce6a6f4228` |
| P3 | Comforts | block entity/machine | NeoForge | `9.0.5+1.21.1` | `comforts-neoforge-9.0.5+1.21.1.jar` | `e9de2952545e9e773a6e78fc501e8cd231ea19750c30404355b71df9928eb5bd0921a4429aeca9d0fa10e67717f77fcf7a2aae117ac953b8f7de246b0ad685e4` |
| P4 | Farmer's Delight | data/content | NeoForge | `1.21.1-1.3.4` | `FarmersDelight-1.21.1-1.3.4.jar` | `1f6f8796469f747cff36f477b4f589a3d69613882399f9ee7f86db36c7bca9aa4828731f43db15dc6c7f5a4c1bbe3d4092a232e8cef010b09cec0581848fda90` |

## Licence decisions

Each decision follows the matrix in `docs/policy.md`. `horizon-port classify`
and the parity plan's `licence-gate` row are the workflow gate, not legal
advice, and the decision recorded in the port notes stays authoritative.

| Pilot | Source | Licence | Licence tier | Allowed evidence sources | Publication gate |
| --- | --- | --- | --- | --- | --- |
| P1 | https://github.com/tapeQz/Shine | All Rights Reserved / PolyForm Shield 1.0.0 | Unknown | Observe jar resources, runtime behaviour and public docs as an oracle, independently written port | Private personal use only. Nothing from the original without permission |
| P2 | https://github.com/squeek502/AppleSkin | The Unlicense | Permissive | Source for requirements, original as oracle, independently written port | Publish under the Unlicense terms with `ported_from`; attribution is not required but is kept |
| P3 | https://github.com/illusivesoulworks/comforts | LGPL-3.0-or-later | Copyleft | Source for requirements, original as oracle, independently written port | Publish only with the required source, notices and licence terms, or with permission |
| P4 | https://github.com/vectorwing/FarmersDelight | MIT | Permissive | Source for requirements, original as oracle, independently written port | Publish under MIT with attribution and `ported_from` |

The clean-room rule applies to all four. Extract requirements and observed
behaviour, then write the port independently. Do not translate or copy the
original code, and do not vendor assets without a compatible licence.

## Triage results

P2 to P4 were triaged in an external workspace with the toolkit CLI on
2026-12-17, and P1 Shine triage is recorded in issue #119. The jars were
verified against the SHA-512 hashes above before any command ran. No real mod
file is committed here.

| Pilot | Classification | Score | Plan rows | Assets | Data | Class/source files | Brief |
| --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | Partly | 70 | 11 | 11 | 0 | 30 | #119 |
| P2 | Partly | 70 | 10 | 22 | 0 | 677 | #120 |
| P3 | Partly | 80 | 19 | 173 | 170 | 117 | #121 |
| P4 | Partly | 75 | 42 | 995 | 927 | 292 | #124 |

`inspect`, `classify`, `report`, `extract --inventory` and `parity plan` all
completed for every pilot. No blocking feature was found and no toolkit bug was
observed, so no bug issue was filed. Commands and artifacts live in the external
workspace; only counts are recorded here.

## Why these four

- **P1 Shine** is the maintainer's first choice: a client rendering port. It
  proves the client render hooks first, ahead of every other pilot. Its
  licence above limits it to private personal use.
- **P2 AppleSkin** is a small client-heavy logic mod: HUD rendering, tooltips,
  config and a network payload. It proves the client render hooks, the
  client/server split and config handling.
- **P3 Comforts** adds sleeping bag and hammock block entities with interaction
  and sleep logic. It proves block-entity state and item interactions, and it is
  the copyleft licence case so the publication gate is exercised.
- **P4 Farmer's Delight** (fourth, moved from P1 by the 2026-12-19 decision)
  is mostly JSON assets and data with recipes, loot tables, tags and models,
  plus a cooking pot block entity. It proves the data migration path and one
  stateful block.

## One-session sizing (#143)

No pilot brief is one session as a whole port. Each brief (#119 Shine, #120
AppleSkin, #121 Comforts, #124 Farmer's Delight) is a parent for one-session
leaves, split in this order: (1) content and data migration, (2) Rust
hook/part implementation, (3) Horizon runtime parity verification. The
#119/#124 overlap is resolved: #119 covers Shine only, and #124 covers the
Farmer's Delight content package as P4 only, with no duplicate start from
extraction.

## External workspace

All four mod files, extracted assets, port crates and `.hmod` outputs live in a
caller-supplied workspace outside this repository, for example
`<workspace>/pilots/<pilot>/`. Nothing from the workspace is committed here. The
repository keeps this record only.
