# Third-party notices

This project is MIT licensed (see LICENSE). It does not bundle the components
below. They are invoked, adapted or referenced separately, and each keeps its
own license and copyright. No code from the projects marked "reference only"
was copied into this repository.

## Runtime-invoked (not bundled)

- **Horizon** - https://github.com/horizon-rust/horizon
  Project brief states LGPL-3.0-or-later. GitHub license detection reported
  NOASSERTION and the repository contains `LICENSES/GPL-3.0.txt` and
  `LICENSES/MIT.txt`, so verify the license files before vendoring any Horizon
  code. We invoke the installed `horizon-launcher`, `horizon-ctl` and
  `cargo horizon-mod`. No Horizon source is copied into this project. If
  Horizon code is ever vendored here, that directory must carry the right
  license and this project's distribution terms must be re-checked.

## Vendored or adapted (only if actually incorporated)

- **horizon-mod-template** - https://github.com/horizon-rust/horizon-mod-template
  MIT. Keep the copyright and permission notice.
- **minecraft-modding-mcp** - https://github.com/adhi-jp/minecraft-modding-mcp
  MIT. Keep the copyright and permission notice.
- **universal-modder** - https://github.com/rehan-remade/universal-modder
  MIT. Keep the copyright and permission notice.
- **modporter** - https://github.com/CrabMods/modporter
  Apache-2.0. Keep its LICENSE and NOTICE, and state what was changed.
- **mc-mod-porter** - https://github.com/reqsery/mc-mod-porter
  MIT with the Commons Clause. Reuse is allowed, selling is not.

## Reference only (no code used)

- **Horizon-Translator** - https://github.com/merenotnoonereal/Horizon-Translator
  No license file found at 2026-12-16, all rights reserved. Studied for
  behaviour only. Not copied, not vendored, not redistributed.
- **Porting Lib** - https://github.com/Fabricators-of-Create/Porting-Lib
  LGPL-2.1-or-later.
- **Sinytra Connector** - https://github.com/Sinytra/Connector
  MIT.
- **MixinMCP** - https://github.com/muon-rw/MixinMCP
  GPL-3.0. Excluded on purpose, its copyleft would spread to this project.
- **Shine** - https://github.com/tapeQz/Shine
  Proprietary (PolyForm Shield 1.0.0; Modrinth lists ARR). Excluded. No code is
  reused, and any port waits for written permission from the author.
- **morluto/rea** - https://github.com/morluto/rea
  MIT, Copyright 2026 morluto. Referenced for evidence vocabulary, obligation
  ledgers and readiness concepts only. No code copied.
- **storytold/craft-anything** - https://github.com/storytold/craft-anything
  MIT OR Apache-2.0, Copyright 2026 ArtCraft Team. Referenced for self-test,
  mechanics-sheet, clean-room and evidence concepts only. No code copied.
- **ULTRAKILL-my-crafting** - https://github.com/thegreatGreenstar/ULTRAKILL-my-crafting
  License not verified during setup. Referenced for AGENTS.md structure,
  complete issue briefs and skills layout only. No code copied.
- **ScarletNX/XSPE** - https://github.com/ScarletNX/XSPE
  License not verified during setup. Referenced for AGENTS.md rules, skills
  layout and PR contract ideas only. No code copied.

## Game files

No Minecraft code, assets or data are included, downloaded or redistributed by
this project. It operates on copies the user already owns, as Horizon requires.
Test fixtures are synthetic. Real mod JARs and game content must never enter
git.
