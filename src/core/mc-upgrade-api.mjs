// Deterministic legacy Java/Kotlin mod API rewriter (1.7.10-1.20.6 -> modern Horizon/26.3 IR).
// Pure JS, zero third-party runtime dependencies.
// Internal module of src/core.mjs.

import fs from 'node:fs';
import path from 'node:path';

export const MC_API_UPGRADE_SCHEMA_VERSION = 1;

const IMPORT_REWRITES = Object.freeze([
  ['cpw.mods.fml.common.Mod', 'net.minecraftforge.fml.common.Mod'],
  ['cpw.mods.fml.common.event.FMLPreInitializationEvent', 'horizon.lifecycle.SetupPhase'],
  ['cpw.mods.fml.common.event.FMLInitializationEvent', 'horizon.lifecycle.SetupPhase'],
  ['cpw.mods.fml.common.event.FMLPostInitializationEvent', 'horizon.lifecycle.SetupPhase'],
  ['cpw.mods.fml.common.registry.GameRegistry', 'horizon.registry.Registries'],
  ['net.minecraftforge.fml.common.registry.GameRegistry', 'horizon.registry.Registries'],
  ['net.minecraftforge.fml.common.network.simpleimpl.SimpleNetworkWrapper', 'horizon.network.PayloadCodec'],
  ['net.minecraftforge.common.config.Configuration', 'horizon.config.register_configs'],
  ['net.minecraft.util.math.BlockPos', 'net.minecraft.core.BlockPos'],
  ['net.minecraft.tileentity.TileEntity', 'net.minecraft.world.level.block.entity.BlockEntity'],
  ['net.minecraft.world.World', 'net.minecraft.world.level.Level'],
  ['net.minecraft.world.WorldServer', 'net.minecraft.server.level.ServerLevel'],
  ['net.minecraft.entity.player.EntityPlayer', 'net.minecraft.world.entity.player.Player'],
  ['net.minecraft.entity.player.EntityPlayerMP', 'net.minecraft.server.level.ServerPlayer'],
  ['net.minecraft.entity.EntityLivingBase', 'net.minecraft.world.entity.LivingEntity'],
  ['net.minecraft.nbt.NBTTagCompound', 'net.minecraft.nbt.CompoundTag'],
  ['net.minecraft.util.EnumFacing', 'net.minecraft.core.Direction'],
  ['net.minecraft.util.EnumHand', 'net.minecraft.world.InteractionHand'],
]);

const TYPE_REWRITES = Object.freeze([
  ['WorldServer', 'ServerLevel'],
  ['EntityPlayerMP', 'ServerPlayer'],
  ['EntityLivingBase', 'LivingEntity'],
  ['EntityPlayer', 'Player'],
  ['TileEntity', 'BlockEntity'],
  ['NBTTagCompound', 'CompoundTag'],
  ['EnumFacing', 'Direction'],
  ['EnumHand', 'InteractionHand'],
  ['TextComponentString', 'Component.literal'],
  ['ChatComponentText', 'Component.literal'],
  ['SimpleNetworkWrapper', 'PayloadCodec'],
  ['IGuiHandler', 'MenuPart'],
  ['GuiContainer', 'MenuPart'],
  ['World', 'Level'],
]);

const DELTA_RULES = Object.freeze([
  {
    id: 'opengl-immediate-mode',
    re: /\b(?:GL11\.glBegin|Tessellator\.instance|ISimpleBlockRenderingHandler)\b/,
    severity: 'blocker',
    message: 'Direct OpenGL 1.1 immediate-mode rendering cannot be lowered mechanically; rewrite using Horizon client render hooks.',
  },
  {
    id: 'legacy-int-coords',
    re: /\b(?:setBlock|getBlock|getTileEntity)\s*\([^)]*,\s*[^)]*,\s*[^)]*,\s*[^)]*\)/,
    severity: 'advisory',
    message: 'Legacy (x, y, z) integer coordinate calls should be migrated to BlockPos.',
  },
  {
    id: 'null-itemstack',
    re: /\b(?:ItemStack|stack)\b[^;\n]*(?:==|!=)\s*null\b/,
    severity: 'advisory',
    message: 'Pre-1.11 null ItemStack checks must be migrated to ItemStack.EMPTY / isEmpty().',
  },
  {
    id: 'game-registry-call',
    re: /\bGameRegistry\.(?:registerBlock|registerItem|addShapedRecipe|addSmelting)\b/,
    severity: 'rewrite',
    message: 'GameRegistry registration/recipe calls map to Horizon data/<id>/horizon/ JSON and Hooks registration.',
  },
  {
    id: 'registry-event',
    re: /\bRegistryEvent\.Register\s*</,
    severity: 'rewrite',
    message: 'RegistryEvent.Register maps to Horizon Registration phase and data/<id>/horizon/ content JSON.',
  },
  {
    id: 'forge-config',
    re: /\b(?:Configuration|@Config)\b/,
    severity: 'rewrite',
    message: 'Legacy Forge Configuration/@Config maps to Horizon register_configs.',
  },
  {
    id: 'fml-lifecycle',
    re: /\bFML(?:Pre|Post)?InitializationEvent\b/,
    severity: 'rewrite',
    message: 'FML lifecycle events map to Horizon Hooks Setup/Config/World phases.',
  },
]);

export function rewriteLegacyJavaSource(source, eraInfo = {}, options = {}) {
  const era = typeof eraInfo === 'string' ? eraInfo : (eraInfo?.era ?? '1.6-1.12.2');
  const lines = String(source ?? '').split(/\r?\n/);
  const rewrittenLines = [];
  const rewrites = [];
  const deltas = [];
  const seenDeltaIds = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    const lineNum = i + 1;

    if (/^\s*import\s+/.test(line)) {
      for (const [from, to] of IMPORT_REWRITES) {
        if (line.includes(from)) {
          line = line.replaceAll(from, to);
          rewrites.push({ line: lineNum, kind: 'import', from, to });
        }
      }
    } else {
      for (const [from, to] of TYPE_REWRITES) {
        const re = new RegExp(`\\b${from}\\b`, 'g');
        if (re.test(line)) {
          line = line.replace(re, to);
          rewrites.push({ line: lineNum, kind: 'type', from, to });
        }
      }
    }

    for (const rule of DELTA_RULES) {
      if (rule.re.test(lines[i])) {
        if (!seenDeltaIds.has(`${rule.id}:${lineNum}`)) {
          seenDeltaIds.add(`${rule.id}:${lineNum}`);
          deltas.push({
            id: rule.id,
            line: lineNum,
            severity: rule.severity,
            era,
            message: rule.message,
          });
          if (options.annotateTodos !== false) {
            rewrittenLines.push(`// TODO(mc-upgrade:${era}) [${rule.id}] ${rule.message}`);
          }
        }
      }
    }

    rewrittenLines.push(line);
  }

  rewrites.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind) || a.from.localeCompare(b.from));
  deltas.sort((a, b) => a.line - b.line || a.id.localeCompare(b.id));

  return {
    schemaVersion: MC_API_UPGRADE_SCHEMA_VERSION,
    era,
    source: rewrittenLines.join('\n'),
    rewrites,
    deltas,
    blockerCount: deltas.filter((d) => d.severity === 'blocker').length,
  };
}

export function renderUpgradeReportMarkdown(summary) {
  const lines = [
    '# Historical Upgrade Report',
    '',
    `- Source era: ${summary.era}`,
    `- Files scanned: ${summary.files.length}`,
    `- Total rewrites: ${summary.totalRewrites}`,
    `- Total deltas: ${summary.totalDeltas}`,
    `- Blockers: ${summary.blockerCount}`,
    '',
    '## Deltas',
    '',
  ];
  if (summary.deltas.length === 0) {
    lines.push('No non-mechanical era deltas detected.');
  } else {
    for (const d of summary.deltas) {
      lines.push(`- [${d.severity}] \`${d.file}:${d.line}\` (${d.id}): ${d.message}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

export function upgradeLegacyModSources(sourceTree, eraInfo = {}, options = {}) {
  const root = path.resolve(sourceTree);
  const era = typeof eraInfo === 'string' ? eraInfo : (eraInfo?.era ?? '1.6-1.12.2');
  const files = [];
  const allDeltas = [];
  let totalRewrites = 0;

  const visit = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!/\.(java|kt)$/i.test(entry.name)) continue;
      const rel = path.relative(root, full).split(path.sep).join('/');
      const res = rewriteLegacyJavaSource(fs.readFileSync(full, 'utf8'), era, options);
      totalRewrites += res.rewrites.length;
      for (const d of res.deltas) {
        allDeltas.push({ file: rel, ...d });
      }
      files.push({
        file: rel,
        rewriteCount: res.rewrites.length,
        deltaCount: res.deltas.length,
        blockerCount: res.blockerCount,
        rewrittenSource: res.source,
      });
    }
  };

  visit(root);
  files.sort((a, b) => a.file.localeCompare(b.file));
  allDeltas.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id));

  const summary = {
    schemaVersion: MC_API_UPGRADE_SCHEMA_VERSION,
    era,
    files,
    deltas: allDeltas,
    totalRewrites,
    totalDeltas: allDeltas.length,
    blockerCount: allDeltas.filter((d) => d.severity === 'blocker').length,
  };

  return {
    ...summary,
    reportMarkdown: renderUpgradeReportMarkdown(summary),
  };
}
