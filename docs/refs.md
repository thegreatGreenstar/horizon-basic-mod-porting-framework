# References

Every outside fact used in this repository and its issues gets a stable key.
Never reuse or renumber a key. Cite the key in brackets in docs and issues.
"Accessed" dates record when the source was checked during the initial
scaffold. Licences marked "not verified" have not been confirmed from a
licence file and must be checked before reusing anything.

## Horizon and Minecraft tooling

* **[HORIZON-DOCS]** Horizon documentation, "What Horizon is", accessed 2026-12-16. Licence: docs site, not verified. It states Horizon is Minecraft: Java Edition 26.3 rewritten in Rust and plays 26.3 only, upgrading older worlds. URL: https://playhorizon.dev/docs
* **[HORIZON-MOD-BROWSER]** horizon-rust/horizon `docs/mod-browser.md`, accessed 2026-12-16. Licence: unresolved, the project brief says LGPL-3.0-or-later while GitHub reported NOASSERTION and the repository has GPL-3.0 and MIT files; verify before reusing text. It lists the Java mod loaders the port pipeline handles and the 1.21 floor: the newest file for 1.21 or later is used, and a jar made for 1.20 or older is "Doesn't run". URL: https://github.com/horizon-rust/horizon/blob/main/docs/mod-browser.md
* **[MAKE-A-MOD]** Horizon documentation, accessed 2026-12-16. Licence: docs site, not verified. URL: https://playhorizon.dev/docs/make-a-mod
* **[HORIZON-MANIFEST]** horizon-rust/horizon `docs/modding/src/reference/manifest.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. Verify repo licence files before vendoring. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/reference/manifest.md
* **[HORIZON-CONTENT]** horizon-rust/horizon `docs/modding/src/how-to/content-mods.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/how-to/content-mods.md
* **[HORIZON-INSTALL]** horizon-rust/horizon `docs/modding/src/start/installing.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. Checked again for issue #22: it states no default home for any platform and defines the game folder as the folder holding `options.txt`. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/start/installing.md
* **[HORIZON-HOOKS]** horizon-rust/horizon `docs/modding/src/concepts/hooks-and-the-host.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/54699dc201d14644885729d2de040141ff730b15/docs/modding/src/concepts/hooks-and-the-host.md
* **[HORIZON-HOOKS-DIR]** horizon-rust/horizon `crates/horizon-mod-vocab/src/hooks`, observed at commit `54699dc` (872 hook source files), accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/tree/54699dc201d14644885729d2de040141ff730b15/crates/horizon-mod-vocab/src/hooks
* **[HORIZON-PHASES]** horizon-rust/horizon `docs/modding/src/concepts/load-phases.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/concepts/load-phases.md
* **[HORIZON-PARTS]** horizon-rust/horizon `docs/modding/src/concepts/parts.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. It defines six part traits (`BlockPart`, `BlockEntityPart`, `ItemPart`, `MenuPart`, `FluidPart`, `EntityPart`) implemented with `#[mod_api::horizon_part]`. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/concepts/parts.md
* **[HORIZON-NATIVE]** horizon-rust/horizon `docs/modding/src/concepts/native-route.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/concepts/native-route.md
* **[HORIZON-NATIVE-MIXINS]** horizon-rust/horizon `docs/modding/src/native-route/2-mixins.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/native-route/2-mixins.md
* **[HORIZON-NEOFORGE]** horizon-rust/horizon `docs/design/mod-api/neoforge-extensions.md`, the NeoForge counterparts reference (extension methods and events mapped to Horizon hooks), observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief, verify licence files before reusing text. URL: https://github.com/horizon-rust/horizon/blob/54699dc201d14644885729d2de040141ff730b15/docs/design/mod-api/neoforge-extensions.md
* **[HORIZON-NEOFORGE-DATA]** horizon-rust/horizon `docs/design/mod-api/neoforge-data.md`, NeoForge data files and holder sets mapped to Horizon content JSON, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/54699dc201d14644885729d2de040141ff730b15/docs/design/mod-api/neoforge-data.md
* **[HORIZON-COMMANDS]** horizon-rust/horizon `docs/modding/src/reference/sdk/05-commands.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. It documents that `run` uses `--game` first, then a nonempty `HORIZON_CLIENT`, then the SDK client. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/reference/sdk/05-commands.md
* **[HORIZON-REGISTRY-INDEX]** horizon-rust/horizon `docs/modding/src/reference/registry-index.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/reference/registry-index.md
* **[HORIZON-MODPACKS]** horizon-rust/horizon `docs/modding/src/modpacks.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/modding/src/modpacks.md
* **[HORIZON-LAUNCHER]** horizon-rust/horizon `docs/launcher-commands.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. Checked again for issue #22: it states no default game home, names `XDG_DATA_HOME` only for the Linux desktop entry and `~/.local/bin` for the macOS CLI link, and documents `HORIZON_CLIENT`. URL: https://github.com/horizon-rust/horizon/blob/main/docs/launcher-commands.md
* **[HORIZON-PARITY]** horizon-rust/horizon `docs/port-ledger.md` and `.claude/skills/vanilla-parity/SKILL.md`, observed at commit `54699dc`, accessed 2026-12-16. Licence: LGPL-3.0-or-later per project brief. URL: https://github.com/horizon-rust/horizon/blob/main/docs/port-ledger.md
* **[HORIZON-LICENSE]** horizon-rust/horizon licence files, accessed 2026-12-16. Project brief says LGPL-3.0-or-later. GitHub licence detection reported NOASSERTION and the repo contains `LICENSES/GPL-3.0.txt` and `LICENSES/MIT.txt`, so verify before copying code. URL: https://github.com/horizon-rust/horizon/blob/main/LICENSE
* **[HORIZON-TEMPLATE]** horizon-rust/horizon-mod-template, observed at HEAD `f1bb66f`, accessed 2026-12-16. Licence: MIT (per README and repository metadata, verify licence file before vendoring). URL: https://github.com/horizon-rust/horizon-mod-template
* **[HORIZON-MODS]** horizon-rust/horizon-mods registry repository, accessed 2026-12-16. Licence: MIT (repository metadata). URL: https://github.com/horizon-rust/horizon-mods
* **[HORIZON-TRANSLATOR]** merenotnoonereal/Horizon-Translator, README and repository page, accessed 2026-12-16. Licence: no licence file found, all rights reserved. Reference only, no code copied. URL: https://github.com/merenotnoonereal/Horizon-Translator
* **[MC-MODDING-MCP]** adhi-jp/minecraft-modding-mcp, package metadata and docs, accessed 2026-12-16. Licence: MIT. Reference only, no code copied. URL: https://github.com/adhi-jp/minecraft-modding-mcp

## Upstream Minecraft Java modding

* **[FABRIC-DOCS]** Fabric documentation, accessed 2026-12-16. Licence: docs site, not verified. URL: https://docs.fabricmc.net/develop/
* **[QUILT-DOCS]** Quilt documentation, accessed 2026-12-16. Licence: docs site, not verified. URL: https://quiltmc.org/en/
* **[NEOFORGE-DOCS]** NeoForge documentation, accessed 2026-12-16. Licence: docs site, not verified. URL: https://docs.neoforged.net/docs/gettingstarted/
* **[FORGE-DOCS]** MinecraftForge documentation, accessed 2026-12-16. Licence: docs site, not verified. URL: https://docs.minecraftforge.net/
* **[FORGE-LEGACY-DOCS]** MinecraftForge 1.12.x documentation, "Structuring Your Mod", accessed 2026-12-16. Licence: docs site, not verified. It documents the `mcmod.info` format used before 1.13. URL: https://docs.minecraftforge.net/en/1.12.x/gettingstarted/structuring
* **[LITELOADER]** LiteLoader download page, accessed 2026-12-16. Licence: not verified. It lists 1.12.2 as the newest Minecraft version with a LiteLoader build. URL: https://www.liteloader.com/download
* **[MIXIN-WIKI]** SpongePowered Mixin wiki, accessed 2026-12-16. Licence: docs site, not verified. URL: https://github.com/SpongePowered/Mixin/wiki
* **[MODRINTH-API]** Modrinth API v2 documentation, "Search projects" operation, accessed 2026-12-16. Licence: API docs CC0-1.0 per the docs repository licence file, and the Modrinth Terms of Use apply to API use. It documents `GET https://api.modrinth.com/v2/search`, a mandatory identifying `User-Agent` and a 300 requests/minute rate limit. URL: https://docs.modrinth.com/api/operations/searchprojects
* **[MODRINTH-TERMS]** Modrinth Terms of Use, accessed 2026-12-16. Licence: terms of service, not a code licence. URL: https://modrinth.com/legal/terms
* **[CURSEFORGE-API]** CurseForge Core API documentation, accessed 2026-12-16. Licence: docs site, not verified. It documents `GET https://api.curseforge.com/v1/mods/search` with an `x-api-key` header, a required `gameId`, a `pageSize` cap of 50 and a 10,000 result cap. URL: https://docs.curseforge.com/rest-api
* **[CURSEFORGE-API-TERMS]** CurseForge 3rd Party API Terms and Conditions, accessed 2026-12-16. Licence: terms, not a code licence. URL: https://support.curseforge.com/en/support/solutions/articles/9000207405-curse-forge-3rd-party-api-terms-and-conditions

## Filesystem and platform references

* **[XDG-BASEDIR]** freedesktop.org, "XDG Base Directory Specification", accessed 2026-12-16. Licence: specification, not verified. It defines `XDG_DATA_HOME` and says a relative value is invalid and must be ignored. URL: https://specifications.freedesktop.org/basedir-spec/latest/
* **[MS-KNOWN-FOLDERS]** Microsoft, "Known Folders", accessed 2026-12-16. Licence: docs site, not verified. It defines `FOLDERID_LocalAppData` (`%LOCALAPPDATA%`) for local, non-roaming user data. URL: https://learn.microsoft.com/en-us/windows/win32/shell/known-folders
* **[APPLE-FILE-SYSTEM]** Apple, "File System Programming Guide: File System Overview", accessed 2026-12-16. Licence: docs site, not verified. It places per-user application data in `~/Library/Application Support`. URL: https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileSystemOverview/FileSystemOverview.html

## Agent setup and methodology references

* **[ULTRAKILL]** thegreatGreenstar/ULTRAKILL-my-crafting, accessed 2026-12-16. Licence: not verified during setup, reference only, no code copied. URL: https://github.com/thegreatGreenstar/ULTRAKILL-my-crafting
* **[ULTRAKILL-AGENTS]** ULTRAKILL-my-crafting `AGENTS.md`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/thegreatGreenstar/ULTRAKILL-my-crafting/blob/main/AGENTS.md
* **[ULTRAKILL-TODO]** ULTRAKILL-my-crafting `docs/todo.md`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/thegreatGreenstar/ULTRAKILL-my-crafting/blob/main/docs/todo.md
* **[ULTRAKILL-SKILLS]** ULTRAKILL-my-crafting `.opencode/skills/`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/thegreatGreenstar/ULTRAKILL-my-crafting/tree/main/.opencode/skills
* **[XSPE]** ScarletNX/XSPE, accessed 2026-12-16. Licence: not verified during setup, reference only, no code copied. URL: https://github.com/ScarletNX/XSPE
* **[XSPE-AGENTS]** XSPE `AGENTS.md`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/ScarletNX/XSPE/blob/main/AGENTS.md
* **[XSPE-CLAUDE]** XSPE `.claude/`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/ScarletNX/XSPE/tree/main/.claude
* **[XSPE-PR]** XSPE `.github/workflows/pr-contract.yml`, accessed 2026-12-16. Licence: not verified, reference only. URL: https://github.com/ScarletNX/XSPE/blob/main/.github/workflows/pr-contract.yml
* **[REA]** morluto/rea, accessed 2026-12-16. Licence: MIT, Copyright 2026 morluto. Reference only, no code copied. URL: https://github.com/morluto/rea
* **[REA-SKILL]** rea `.agents/skills/reverse-engineer-anything/SKILL.md`, accessed 2026-12-16. Licence: MIT. URL: https://github.com/morluto/rea/blob/main/.agents/skills/reverse-engineer-anything/SKILL.md
* **[REA-LEDGERS]** rea `docs/reference/reconstruction-obligation-ledgers.md`, accessed 2026-12-16. Licence: MIT. URL: https://github.com/morluto/rea/blob/main/docs/reference/reconstruction-obligation-ledgers.md
* **[REA-READINESS]** rea `docs/development/reconstruction-readiness.md`, accessed 2026-12-16. Licence: MIT. URL: https://github.com/morluto/rea/blob/main/docs/development/reconstruction-readiness.md
* **[REA-COVERAGE]** rea `docs/reconstruction-coverage.md`, accessed 2026-12-16. Licence: MIT. URL: https://github.com/morluto/rea/blob/main/docs/reconstruction-coverage.md
* **[CRAFT-ANYTHING]** storytold/craft-anything, accessed 2026-12-16. Licence: MIT OR Apache-2.0, Copyright 2026 ArtCraft Team. Reference only, no code copied. URL: https://github.com/storytold/craft-anything
* **[CRAFT-SELFTEST]** craft-anything `crates/ai/src/rebuild/kinds/self_test.rs`, accessed 2026-12-16. Licence: MIT OR Apache-2.0. URL: https://github.com/storytold/craft-anything/blob/main/crates/ai/src/rebuild/kinds/self_test.rs
* **[CRAFT-MECHANICS]** craft-anything `crates/engine/src/mechanics.rs`, accessed 2026-12-16. Licence: MIT OR Apache-2.0. URL: https://github.com/storytold/craft-anything/blob/main/crates/engine/src/mechanics.rs
* **[CRAFT-CLEANROOM]** craft-anything `crates/engine/src/clean_room.rs`, accessed 2026-12-16. Licence: MIT OR Apache-2.0. URL: https://github.com/storytold/craft-anything/blob/main/crates/engine/src/clean_room.rs
