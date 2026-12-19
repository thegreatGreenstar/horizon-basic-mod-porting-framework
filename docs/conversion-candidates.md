# Conversion candidates for future real ports

Candidate record for issue #143. It answers which real mods look useful to
port to a native Horizon mod and which look useful to port to a wasm Horizon
mod. It does not make any of them a target for issues #126 to #132.

## Scope

Maintainer decision recorded on 2026-12-18: keep #126 to #132 scoped to
synthetic fixtures. Real mod ports are limited to mods the maintainer
personally uses and intends to maintain. Every entry below stays a candidate
until the maintainer picks it and a licence decision is recorded for it, as
in `docs/pilot-ports.md`. Behaviour notes and anything marked *(unverified)*
have not been checked against mod source, so each pick needs its own triage
before porting starts.

Counts, licences and game versions were read from the Modrinth API
`GET /v2/project/<slug>` on 2026-12-19 [MODRINTH-API]. Whether a mod already
has a Horizon port was checked against the Horizon mod index
[HORIZON-MOD-INDEX]. A mod with an existing Horizon port is listed as
excluded, not ranked, so no new port duplicates it.

## Native candidates

Native mods run unsandboxed and are the only route that may use native
mixins, hook tables, loops and threads. That pays off for mods that live in
per-tick hot paths, spawn worker threads, or patch engine internals. Wasm is
the worse route for these because the sandbox has no native tables and no
engine threads.

Filter applied on 2026-12-19 at the maintainer's direction: the aim is a
simple mod, and Horizon already does a lot of optimization itself. A native
pick should therefore be content or plain logic first, not an optimization
mod. Under that filter the table below stays as the research record, but the
optimization-first entries are deprioritized despite their download counts:
Lithium, FerriteCore, C2ME, Spark, Chunky and Noisium all reimplement work
Horizon already does. Revised native order under the filter: 1 Mouse Tweaks
(simple inventory logic, no rendering), 2 VillagerConfig (contained gameplay
logic), 3 Carpet (one rule per session only), 4 Ksyxis (small tweak). None of
these is picked yet. The first native proof, if the maintainer picks one,
should be one of Mouse Tweaks or VillagerConfig at fixture scale.

| Rank | Mod | Licence | Downloads | Newest MC listed | Native payoff | Porting risk | Synthetic fixture fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Lithium | LGPL-3.0-only | 152,810,379 | 26.4.1 | Tick loop, mob AI, collisions, redstone and POI patches. Each patch is a separate native slice | High. Parity is per patch against exact vanilla behaviour | High. Deterministic rules such as redstone power and collision boxes |
| 2 | FerriteCore | MIT | 176,275,067 | 26.4 | Blockstate neighbour tables and model instance dedupe as pure data structures | Medium. The JVM object layout win becomes a reimplementation of the idea | High. Assert counts and sharing on synthetic blockstate sets |
| 3 | C2ME | LGPL-3.0-only | 44,362,303 | 26.4.1-rc | Multithreaded chunk generation and IO. Rust threads fit directly | High. Races and nondeterminism are hard to prove absent | Medium. Same seed chunk equality tests |
| 4 | Mouse Tweaks | BSD-3-Clause | 67,923,589 | 26.4.1 | Inventory click routing, wheel transfer and drag logic with no rendering | Medium. Needs input and screen hooks *(unverified)* | High. Pure click routing tests per slot and modifier |
| 5 | Carpet | MIT | 12,296,266 | 26.4.x | Technical rules, tick warp, logging and hopper counters. One rule per session | Medium. Wide rule surface, small per rule | High. Command driven scenario per rule |
| 6 | Spark | GPL-3.0-only | 25,587,600 | 26.4 | Sampling profiler with threads. Useful to every maintainer | High. Async sampling at low overhead is hard to get right | Medium. Assert sample attribution on a synthetic workload |
| 7 | Chunky | GPL-3.0-only | 21,525,176 | 26.4.1 | Multithreaded chunk pregeneration as pure compute and IO | Medium to high. Depends on worldgen and chunk IO surfaces | Medium. Deterministic chunk set and task progress |
| 8 | VillagerConfig | LGPL-3.0-only | 5,088,389 | 26.4.1 | Villager trades, AI and POI behaviour as contained pure logic | Low to medium | High. Trade table and POI scenarios |
| 9 | Noisium | LGPL-3.0-only | 25,603,848 | 1.21.6 | Worldgen noise math with parallel potential and bit-identical output | Low to medium | Very high. Golden noise values |
| 10 | Ksyxis | MIT | 9,743,367 | 26.4.1-rc | Removes always loaded spawn chunks. Small surface | Low | Very high. Spawn chunk count before and after |

Excluded as already on Horizon: AppleSkin (Unlicense, native), Easy Magic
(MPL-2.0, native), Clumps (MIT, port listed as a non-native mod, whether wasm
or content only is *(unverified)*) and Mouse Wheelie (native, adjacent to
Mouse Tweaks). Starlight (LGPL-3.0-only, 16,661,386 downloads) is a strong
native light engine case but its mod line is archived at 1.20.4.

## Wasm candidates

Wasm mods run sandboxed, which suits mods whose work is pure logic, data,
config, commands, permissions or persistence. The sandbox isolates untrusted
input such as chat packets and command logic, and one binary runs on every
host without a per-platform native build.

| Rank | Mod | Licence tier | Downloads | Newest MC listed | Why wasm | Porting risk | Synthetic fixture fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | No Chat Reports | A, WTFPL | 64.4M | 1.21.11 | Chat signing and protocol data only, no rendering | Medium. Protocol churn and crypto *(unverified)* | High. Packet in and out as JSON fixtures |
| 2 | Leaves Be Gone | B, MPL-2.0 | 14.0M | 1.21.11 | Tiny tick and block logic with config | Low *(unverified)* | High. Break a leaf, assert scheduled decay |
| 3 | Carpet Mod | A, MIT | 12.3M | 1.21.11 | Commands and tick rules, server only, no rendering | Medium to high. Deep server hooks, so one rule per session *(unverified)* | High. Command output with fixed tick logs |
| 4 | Nature's Compass | C, CC-BY-NC-SA-4.0 | 28.7M | 1.21.11 | Deterministic biome search as pure compute | Low to medium. Registry search and GUI *(unverified)* | High. Synthetic biome registry |
| 5 | Comforts | B, LGPL-3.0-or-later | 25.3M | 1.21.11 | Sleep and item logic plus config. Already pilot P3, so a wasm route would reopen that choice | Medium. Sleep, spawn and block entity behaviour *(unverified)* | High. Night use, assert spawn point |
| 6 | Universal Graves | B, LGPL-3.0 | 5.3M | 1.21.11 | Death storage, commands and protection | Medium. Storage format and block entity *(unverified)* | High. Death inventory, assert grave data |
| 7 | AntiXray | A, MIT | 651k | 1.21.11 | Server chunk obfuscation compute, no client rendering | Medium. Chunk packet timing *(unverified)* | High. Chunk palette, assert visible set |
| 8 | Villager Names | A, MIT | 386k | 1.21.11 | Tiny server data logic with almost no runtime surface. Best first wasm proof | Low *(unverified)* | Very high. Deterministic name assignment |
| 9 | Open Parties and Claims | B, LGPL-3.0 | 24.8M | 1.21.11 | Party and claim state with permission checks the sandbox suits | Medium to high. Scope, persistence and UI *(unverified)* | Medium. State machine fixtures |
| 10 | Waystones | C, All Rights Reserved | 29.4M | 1.21.11 | Teleport, data and GUI, mostly server logic. Licence blocks strong automation | Medium *(unverified)* | Medium. Waystone registry and teleport |

Suggested fixture-first order for a wasm proof: Villager Names, Leaves Be
Gone, No Chat Reports, then one Carpet rule, then Nature's Compass and
Universal Graves. No Chat Reports was picked by the maintainer on 2026-12-19
as the wasm candidate to file first, ahead of that size order, because its
packet only surface fits the wasm sandbox. Issue #149 ("Wasm pilot: No Chat
Reports packet-only port proof", parent #145) is filed for it [NO-CHAT-REPORTS].
Its first leaf is triage plus synthetic packet fixtures only. Real packet
parity in Horizon is a follow-up leaf, not part of #149. Suggested first native proofs
under the simple content filter above: Mouse Tweaks for pure logic and
VillagerConfig for contained gameplay logic, both at fixture scale, because
a whole mod is never one session.

Poor wasm fits excluded on purpose: rendering and client GUI mods such as
Sodium, Iris, Jade, REI and AppleSkin (already a native Horizon port), and
JVM internal patches such as Lithium and FerriteCore, which appear above as
native candidates because a wasm port would have little parity to prove
*(unverified)*. Carpet appears on both lists because different slices suit
different routes. Pick one route per mod at triage and record it, never both.

Licence tiers follow `docs/policy.md`. Tier C entries (Nature's Compass,
Waystones) stay in scope only through black-box observation and public
documentation. LGPL entries in a distributed wasm module carry relinking and
source offer duties, so they need a legal check before any published port,
not before a private personal port.

Source repositories named by the Modrinth API on 2026-12-19: Lithium
`CaffeineMC/lithium`, FerriteCore, C2ME, `mouse-tweaks`, Carpet
`gnembon/fabric-carpet`, Spark, Chunky, `villagerconfig`, Noisium and Ksyxis
for native, and `Aizistral-Studios/No-Chat-Reports`, `Fuzss/leavesbegone`,
`MattCzyr/NaturesCompass`, `illusivesoulworks/comforts`,
`Patbox/UniversalGraves`, `DrexHD/FabricAntiXray`, `OverlordsIII/VillagerNames`,
`thexaero/open-parties-and-claims` and `TwelveIterations/Waystones` for wasm.
Each full source URL belongs in that mod's own triage record, not here.

## What does not change

Nothing here retargets #126 to #132. Those leaves stay synthetic fixture
exercises. A candidate becomes a real pilot only through a maintainer pick,
a recorded licence decision, and a one-session leaf split, exactly as the
four pilots in `docs/pilot-ports.md` are recorded now.
