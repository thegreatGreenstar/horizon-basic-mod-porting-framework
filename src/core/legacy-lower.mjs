// Deterministic scrap-and-replace lowering for legacy Minecraft mod loaders
// (forge-legacy, liteloader, rift, risugami-modloader, base-edit-jar).
// Composes with resolveTargetVersion() and mc-upgrade-ids.mjs, dropping EOL
// loader shims by default to emit clean target-version Horizon equivalents.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { resolveTargetVersion } from './mc-version.mjs';
import { upgradeOreDictToTag } from './mc-upgrade-ids.mjs';
import { comparePaths } from './shared.mjs';

export const LEGACY_LOWER_SCHEMA_VERSION = 1;
export const LEGACY_LOADERS = Object.freeze([
  'forge-legacy',
  'liteloader',
  'rift',
  'risugami-modloader',
  'base-edit-jar',
]);

function sanitizeIdPart(raw, fallback = 'entry') {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

const LEGACY_SHIM_DROPS = Object.freeze({
  'forge-legacy': [
    'cpw.mods.fml.common.Mod',
    'cpw.mods.fml.common.FMLCommonHandler',
    'cpw.mods.fml.common.event.FMLPreInitializationEvent',
    'cpw.mods.fml.common.event.FMLInitializationEvent',
    'cpw.mods.fml.common.event.FMLPostInitializationEvent',
    'cpw.mods.fml.common.registry.GameRegistry',
    'net.minecraftforge.oredict.OreDictionary',
  ],
  liteloader: [
    'com.mumfrey.liteloader.LiteMod',
    'com.mumfrey.liteloader.Tickable',
    'com.mumfrey.liteloader.RenderListener',
    'com.mumfrey.liteloader.HUDRenderListener',
    'com.mumfrey.liteloader.ChatFilter',
  ],
  rift: [
    'org.dimdev.rift.listener.BlockAdder',
    'org.dimdev.rift.listener.ItemAdder',
    'org.dimdev.rift.listener.CommandAdder',
    'org.dimdev.rift.listener.ClientTickable',
    'org.dimdev.rift.listener.MinecraftStartListener',
  ],
  'risugami-modloader': [
    'BaseMod',
    'BaseModMp',
    'ModLoader.registerBlock',
    'ModLoader.addRecipe',
    'ModLoader.addShapelessRecipe',
    'ModLoader.addSmelting',
    'ModLoader.addName',
  ],
  'base-edit-jar': [],
});

export function lowerLegacyLoaderMod(inspection, sourceTexts = [], options = {}) {
  const meta = inspection?.metadata ?? {};
  const loader = meta.loader ?? null;
  const eolPolicy = options.eolPolicy === 'keep-deprecated' ? 'keep-deprecated' : 'replace-eol';
  const modId = sanitizeIdPart(meta.id ?? meta.name ?? 'legacy_mod', 'legacy_mod');
  const modVersions = meta.depends?.minecraft ? [String(meta.depends.minecraft)] : [];
  const target = resolveTargetVersion(
    modVersions,
    options.horizonVersions ?? [],
    { explicitTarget: options.targetVersion ?? null, allowUnstable: Boolean(options.allowUnstable) },
  );

  const droppedShims = eolPolicy === 'replace-eol' ? [...(LEGACY_SHIM_DROPS[loader] ?? [])].sort(comparePaths) : [];
  const emittedTargets = new Set();
  const generatedIds = [];
  const portingNotes = [];
  const files = {};

  if (loader === 'base-edit-jar') {
    portingNotes.push('base-edit-jar has no manifest; requires clean-room black-box analysis or a user-supplied matching vanilla JAR diff.');
  }
  if ((meta.coreMods ?? []).length) {
    portingNotes.push(`Coremod signatures require manual Hook/mixin redesign: ${meta.coreMods.join(', ')}`);
  }
  if ((meta.classTransformers ?? []).length) {
    portingNotes.push(`Class transformers require manual Hook/mixin redesign: ${meta.classTransformers.join(', ')}`);
  }

  const combined = Array.isArray(sourceTexts) ? sourceTexts.join('\n') : String(sourceTexts ?? '');

  // Detect OreDictionary entries and lower directly to Horizon tags.
  for (const m of combined.matchAll(/OreDictionary\.registerOre\s*\(\s*"([^"]+)"/g)) {
    const tag = upgradeOreDictToTag(m[1]);
    emittedTargets.add('data/<id>/horizon/');
    portingNotes.push(`OreDictionary "${m[1]}" -> tag "${tag}"`);
  }

  // Detect pre-1.7.10 numeric block/item IDs in BaseMod / legacy constructors.
  const seenNumIds = new Set();
  for (const m of combined.matchAll(/(?:registerBlock|Block|Item)\s*\(\s*(\d{2,4})\s*(?:,\s*"([^"]+)")?/g)) {
    const numericId = Number(m[1]);
    const label = m[2] ?? `legacy_${numericId}`;
    const key = `${numericId}:${label}`;
    if (seenNumIds.has(key)) continue;
    seenNumIds.add(key);
    const namespaced = `${modId}:${sanitizeIdPart(label, `legacy_${numericId}`)}`;
    generatedIds.push({ numericId, generatedId: namespaced, source: m[0] });
    emittedTargets.add('Parts');
    portingNotes.push(`Numeric ID ${numericId} assigned generated ID ${namespaced}`);
  }

  if (/\b(?:GameRegistry\.registerBlock|BlockAdder|registerBlock)\b/.test(combined)) emittedTargets.add('Parts');
  if (/\b(?:GameRegistry\.addRecipe|ModLoader\.addRecipe|addShapelessRecipe|addSmelting)\b/.test(combined)) emittedTargets.add('data/<id>/horizon/');
  if (/\b(?:SimpleNetworkWrapper|PluginChannelListener)\b/.test(combined)) emittedTargets.add('PayloadCodec');
  if (/\b(?:CommandBase|ICommand|CommandAdder)\b/.test(combined)) emittedTargets.add('#[command]');
  if (/\b(?:Configuration|config\.yml|ConfigManager)\b/.test(combined)) emittedTargets.add('register_configs');
  if (/\b(?:Tickable|ClientTickable|RenderListener|HUDRenderListener|ChatFilter|onTickInGame|InitCompleteListener|MinecraftStartListener|FMLInitializationEvent|FMLCommonHandler)\b/.test(combined)) {
    emittedTargets.add('Hooks');
  }

  // Always emit a clean target-version Horizon manifest skeleton for recognized non-base-edit loaders.
  if (loader && loader !== 'base-edit-jar') {
    files['horizon-mod.toml'] = [
      `id = "${modId}"`,
      `name = "${String(meta.name ?? modId).replace(/"/g, '\\"')}"`,
      `version = "${String(meta.version ?? '0.1.0').replace(/"/g, '\\"')}"`,
      `api = "0.2"`,
      `side = "${meta.side ?? 'both'}"`,
      `horizon = "${target.target}"`,
      '',
    ].join('\n');
    const rustHooks = [...emittedTargets].filter((t) => t !== 'data/<id>/horizon/').sort(comparePaths);
    files['src/lib.rs'] = [
      `// Deterministically lowered from ${loader} (eolPolicy=${eolPolicy}) for Horizon ${target.target}.`,
      `// Horizon targets: ${rustHooks.length ? rustHooks.join(', ') : 'none detected'}.`,
      '',
    ].join('\n');
  }

  return {
    schemaVersion: LEGACY_LOWER_SCHEMA_VERSION,
    loader,
    modId,
    eolPolicy,
    targetVersion: target.target,
    targetReason: target.reason,
    droppedShims,
    emittedTargets: [...emittedTargets].sort(comparePaths),
    generatedIds: generatedIds.sort((a, b) => a.numericId - b.numericId || comparePaths(a.generatedId, b.generatedId)),
    portingNotes: [...new Set(portingNotes)].sort(comparePaths),
    files,
  };
}
