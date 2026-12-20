// Mod metadata, licence classification, content scanning and source inspection.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { NESTED_ARCHIVE_MAX_DEPTH, extractArchiveToTemp, materialize, resolveArchiveLimits } from './archive.mjs';
import { INSPECTION_KIND, RESULT_SCHEMA_VERSION, comparePaths, exists, readJson, readText, relative, sortedObjectEntries, walkFiles } from './shared.mjs';
import { parseClassConstantPool, parseClassMetadata } from './classfile.mjs';
import { parseTomlLite } from './toml.mjs';
import { parseYamlLite } from './yaml-lite.mjs';

export function resourceRoot(root) {
  for (const candidate of ['src/main/resources', 'src/client/resources', 'src/main/resource', 'resources']) {
    const full = path.join(root, candidate);
    if (exists(full)) return full;
  }
  return root;
}

function firstExisting(root, candidates) {
  for (const candidate of candidates) {
    const full = path.join(root, candidate);
    if (exists(full)) return full;
  }
  return null;
}

export function asText(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function asLicense(value) {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const parts = value.map(asLicense).filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof value === 'object') return asText(value.name ?? value.id ?? value.url);
  return String(value);
}

function asVersionSpec(value) {
  if (value == null) return '*';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(asVersionSpec).join(', ');
  if (typeof value === 'object') {
    if (Array.isArray(value.any)) return value.any.map(asVersionSpec).join(' || ');
    if (Array.isArray(value.all)) return value.all.map(asVersionSpec).join(' && ');
    return JSON.stringify(value);
  }
  return String(value);
}

function addLoaderDependencies(meta, entries, { target = 'depends', optionalToRecommends = false } = {}) {
  for (const raw of Array.isArray(entries) ? entries : entries == null ? [] : [entries]) {
    const entry = typeof raw === 'string' ? { id: raw } : raw;
    if (!entry || typeof entry !== 'object') continue;
    const id = asText(entry.id ?? entry.modId);
    if (!id) continue;
    const spec = asVersionSpec(entry.versions ?? entry.versionRange ?? entry.version) || '*';
    if (optionalToRecommends && String(entry.optional).toLowerCase() === 'true') meta.recommends[id] = spec;
    else meta[target][id] = spec;
  }
}

function addForgeDependencies(meta, entries) {
  for (const entry of entries ?? []) {
    const id = asText(entry.modId ?? entry.id);
    if (!id) continue;
    const spec = asVersionSpec(entry.versionRange ?? entry.version) || '*';
    const type = String(entry.type ?? '').toLowerCase()
      || (String(entry.mandatory ?? '').toLowerCase() === 'false' ? 'optional' : 'required');
    if (type === 'optional') meta.recommends[id] = spec;
    else if (type === 'incompatible') meta.breaks[id] = spec;
    else if (type === 'discouraged') meta.discouraged[id] = spec;
    else meta.depends[id] = spec;
  }
}

function addTableDependencies(meta, table, target = 'depends') {
  for (const [id, raw] of Object.entries(table ?? {})) {
    if (!id) continue;
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { version: raw };
    const spec = asVersionSpec(entry.version) || '*';
    if (target === 'depends' && String(entry.optional).toLowerCase() === 'true') meta.recommends[id] = spec;
    else meta[target][id] = spec;
  }
}

function mixinConfigs(value) {
  const out = [];
  for (const entry of Array.isArray(value) ? value : value == null ? [] : [value]) {
    if (typeof entry === 'string') out.push(entry);
    else if (entry && typeof entry === 'object' && entry.config) out.push(entry.config);
  }
  return out.filter(Boolean);
}

function accessWidenerText(value) {
  if (value == null) return null;
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ') || null;
  return asText(value);
}

const FORGE_COREMOD_SERVICE = 'META-INF/services/cpw.mods.modlauncher.api.ITransformationService';

function readForgeCoreModSignals(resRoot) {
  const signals = [];
  const manifest = firstExisting(resRoot, ['META-INF/MANIFEST.MF']);
  if (manifest) {
    for (const line of (readText(manifest) || '').split(/\r?\n/)) {
      const match = line.match(/^(FMLCorePlugin|FMLCorePluginContainsFMLMod)\s*:\s*(.+)$/i);
      if (match) signals.push(`META-INF/MANIFEST.MF ${match[1]}=${match[2].trim()}`);
    }
  }
  if (exists(path.join(resRoot, 'META-INF/coremods.json'))) signals.push('META-INF/coremods.json');
  if (exists(path.join(resRoot, FORGE_COREMOD_SERVICE))) signals.push(FORGE_COREMOD_SERVICE);
  if (exists(path.join(resRoot, 'coremods'))) signals.push('coremods/');
  return signals.sort();
}

function readLegacyAccessTransformer(resRoot) {
  const metaInf = path.join(resRoot, 'META-INF');
  if (!exists(metaInf)) return null;
  const found = [];
  for (const entry of fs.readdirSync(metaInf)) {
    if (/_at\.cfg$/i.test(entry)) found.push(`META-INF/${entry}`);
  }
  found.sort(comparePaths);
  return found[0] ?? null;
}

function readJsonStrict(filePath, relPath) {
  const text = readText(filePath);
  if (text == null) return { ok: false, value: null, error: `Unreadable JSON manifest: ${relPath}` };
  try {
    return { ok: true, value: JSON.parse(text), error: null };
  } catch (err) {
    return { ok: false, value: null, error: `Malformed JSON in ${relPath}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function flagUnresolvedPlaceholder(warnings, relPath, field, value) {
  if (typeof value === 'string' && /\$\{[^}]+\}/.test(value)) {
    warnings.push(`Unresolved placeholder in ${relPath} ${field}: ${value}`);
  }
}

// Manifest files the toolkit recognizes. Modern loaders win primary selection
// first (Horizon, Fabric, Quilt, NeoForge, Forge), followed by legacy loaders
// (Legacy Forge, Rift, LiteLoader) and server plugin formats (Sponge, Paper,
// Bukkit). See docs/upstream.md.
export const MANIFEST_FILES = [
  { loader: 'horizon', path: 'horizon-mod.toml' },
  { loader: 'fabric', path: 'fabric.mod.json' },
  { loader: 'quilt', path: 'quilt.mod.json' },
  { loader: 'neoforge', path: 'META-INF/neoforge.mods.toml' },
  { loader: 'forge', path: 'META-INF/mods.toml' },
  { loader: 'forge-legacy', path: 'mcmod.info' },
  { loader: 'rift', path: 'riftmod.json' },
  { loader: 'liteloader', path: 'litemod.json' },
  { loader: 'sponge', path: 'META-INF/sponge_plugins.json' },
  { loader: 'paper', path: 'paper-plugin.yml' },
  { loader: 'bukkit', path: 'plugin.yml' },
];

function emptyModMetadata() {
  return {
    loader: null,
    subFlavor: null,
    id: null,
    name: null,
    version: null,
    license: null,
    environment: null,
    entrypoints: {},
    depends: {},
    recommends: {},
    breaks: {},
    discouraged: {},
    mixinConfigs: [],
    classTransformers: [],
    manifestPath: null,
    manifests: [],
    conflicts: [],
    manifestErrors: [],
    manifestWarnings: [],
    api: null,
    side: null,
    portedFrom: null,
    accessWidener: null,
    accessTransformer: null,
    coreMods: [],
    capabilities: [],
    pluginCommands: [],
    pluginPermissions: [],
  };
}

function detectFabricSubFlavor(json) {
  const deps = json?.depends && typeof json.depends === 'object' ? json.depends : {};
  const depKeys = Object.keys(deps).map((k) => k.toLowerCase());
  const mcRaw = asText(deps.minecraft) ?? '';
  if (depKeys.includes('babric') || depKeys.includes('stationapi') || depKeys.includes('fabric-loader-babric') || /\bb1\.\d/i.test(mcRaw)) {
    return 'babric';
  }
  if (depKeys.includes('osl') || depKeys.includes('ornithe-standard-libraries') || depKeys.includes('ornithe') || Boolean(json?.custom?.ornithe)) {
    return 'ornithe';
  }
  if (depKeys.includes('legacy-fabric-api') || /\b(?:a1|b1)\.\d|\b1\.(?:[0-9]|1[0-3])(?:\.|\b)/.test(mcRaw)) {
    return 'legacy-fabric';
  }
  return null;
}

function readOneManifest(resRoot, candidate) {
  const meta = emptyModMetadata();
  meta.loader = candidate.loader;
  meta.manifestPath = path.join(resRoot, candidate.path);

  if (candidate.loader === 'horizon') {
    const toml = parseTomlLite(readText(meta.manifestPath) || '');
    const first = toml.mods[0] ?? {};
    meta.id = asText(toml.top.id ?? first.modId);
    meta.name = asText(toml.top.name ?? first.displayName);
    meta.version = asText(toml.top.version ?? first.version);
    meta.license = asLicense(toml.top.license);
    meta.environment = asText(toml.top.side);
    meta.api = asText(toml.top.api);
    meta.side = asText(toml.top.side);
    meta.portedFrom = toml.top.ported_from ?? toml.tables.ported_from ?? null;
    meta.loaderVersion = asText(toml.top.api);
    meta.capabilities = Array.isArray(toml.top.capabilities) ? toml.top.capabilities.map(asText).filter(Boolean) : [];
    addTableDependencies(meta, toml.tables.dependencies);
    addTableDependencies(meta, toml.tables.incompatible, 'breaks');
    addTableDependencies(meta, toml.tables.discouraged, 'discouraged');
  } else if (candidate.loader === 'fabric') {
    const json = readJson(meta.manifestPath) || {};
    meta.id = asText(json.id);
    meta.name = asText(json.name);
    meta.version = asText(json.version);
    meta.license = asLicense(json.license);
    meta.environment = asText(json.environment);
    meta.entrypoints = json.entrypoints ?? {};
    meta.depends = json.depends ?? {};
    meta.recommends = json.recommends ?? {};
    meta.breaks = json.breaks ?? {};
    meta.accessWidener = accessWidenerText(json.accessWidener);
    meta.mixinConfigs = mixinConfigs(json.mixins);
    meta.loaderVersion = json.depends?.fabricloader ?? null;
    meta.subFlavor = detectFabricSubFlavor(json);
  } else if (candidate.loader === 'quilt') {
    const json = readJson(meta.manifestPath) || {};
    const loader = json.quilt_loader ?? {};
    meta.id = asText(loader.id);
    meta.name = asText(loader.metadata?.name);
    meta.version = asText(loader.version);
    meta.license = asLicense(loader.metadata?.license);
    meta.environment = asText(json.minecraft?.environment);
    meta.entrypoints = loader.entrypoints ?? {};
    meta.accessWidener = accessWidenerText(json.access_widener);
    meta.mixinConfigs = mixinConfigs(json.mixin);
    addLoaderDependencies(meta, loader.depends, { optionalToRecommends: true });
    addLoaderDependencies(meta, loader.breaks, { target: 'breaks' });
    meta.loaderVersion = meta.depends.quilt_loader ?? null;
  } else if (candidate.loader === 'forge-legacy') {
    const parsed = readJsonStrict(meta.manifestPath, candidate.path);
    if (!parsed.ok) {
      meta.manifestErrors.push(parsed.error);
    } else {
      const raw = parsed.value;
      const list = Array.isArray(raw)
        ? raw
        : (raw && Array.isArray(raw.modList) ? raw.modList : (raw && typeof raw === 'object' ? [raw] : []));
      const first = list[0] && typeof list[0] === 'object' ? list[0] : {};
      meta.id = asText(first.modid ?? first.id);
      meta.name = asText(first.name);
      meta.version = asText(first.version);
      meta.license = asLicense(first.license ?? first.licence);
      flagUnresolvedPlaceholder(meta.manifestWarnings, candidate.path, 'version', meta.version);
      const mcversion = asText(first.mcversion);
      if (mcversion) {
        meta.depends.minecraft = mcversion;
        flagUnresolvedPlaceholder(meta.manifestWarnings, candidate.path, 'mcversion', mcversion);
      }
      addLoaderDependencies(meta, first.requiredMods);
      addLoaderDependencies(meta, first.dependencies);
    }
    meta.accessTransformer = readLegacyAccessTransformer(resRoot)
      ?? (exists(path.join(resRoot, 'META-INF/accesstransformer.cfg')) ? 'META-INF/accesstransformer.cfg' : null);
    meta.coreMods = readForgeCoreModSignals(resRoot);
  } else if (candidate.loader === 'rift') {
    const parsed = readJsonStrict(meta.manifestPath, candidate.path);
    if (!parsed.ok) {
      meta.manifestErrors.push(parsed.error);
    } else {
      const json = parsed.value && typeof parsed.value === 'object' ? parsed.value : {};
      meta.id = asText(json.id);
      meta.name = asText(json.name);
      meta.version = asText(json.version);
      meta.license = asLicense(json.license ?? json.licence);
      meta.mixinConfigs = mixinConfigs(json.mixins);
      if (Array.isArray(json.listeners) && json.listeners.length) {
        meta.entrypoints = { rift: json.listeners.map(asText).filter(Boolean) };
      }
    }
  } else if (candidate.loader === 'liteloader') {
    const parsed = readJsonStrict(meta.manifestPath, candidate.path);
    if (!parsed.ok) {
      meta.manifestErrors.push(parsed.error);
    } else {
      const json = parsed.value && typeof parsed.value === 'object' ? parsed.value : {};
      meta.id = asText(json.id ?? json.name);
      meta.name = asText(json.name);
      meta.version = asText(json.version ?? json.revision);
      meta.license = asLicense(json.license ?? json.licence);
      const mcversion = asText(json.mcversion);
      if (mcversion) {
        meta.depends.minecraft = mcversion;
        flagUnresolvedPlaceholder(meta.manifestWarnings, candidate.path, 'mcversion', mcversion);
      }
      meta.mixinConfigs = mixinConfigs(json.mixinConfigs);
      meta.classTransformers = Array.isArray(json.classTransformerClasses)
        ? json.classTransformerClasses.map(asText).filter(Boolean).sort(comparePaths)
        : [];
      addLoaderDependencies(meta, json.dependsOn);
    }
  } else if (candidate.loader === 'sponge') {
    const parsed = readJsonStrict(meta.manifestPath, candidate.path);
    if (!parsed.ok) {
      meta.manifestErrors.push(parsed.error);
    } else {
      const json = parsed.value && typeof parsed.value === 'object' ? parsed.value : {};
      const plugins = Array.isArray(json.plugins) ? json.plugins : [];
      const first = plugins[0] && typeof plugins[0] === 'object' ? plugins[0] : {};
      meta.id = asText(first.id);
      meta.name = asText(first.name);
      meta.version = asText(first.version);
      meta.license = asLicense(json.license ?? json.licence ?? first.license ?? first.licence);
      meta.environment = 'server';
      meta.side = 'server';
      meta.loaderVersion = asText(json.loader?.version);
      if (first.entrypoint) meta.entrypoints = { sponge: [asText(first.entrypoint)].filter(Boolean) };
      addLoaderDependencies(meta, first.dependencies, { optionalToRecommends: true });
    }
  } else if (candidate.loader === 'paper') {
    const text = readText(meta.manifestPath);
    if (text == null) {
      meta.manifestErrors.push(`Unreadable YAML manifest: ${candidate.path}`);
    } else {
      const { data, warnings } = parseYamlLite(text);
      meta.manifestWarnings.push(...warnings.map((w) => `${candidate.path}: ${w}`));
      meta.id = asText(data.name) ? asText(data.name).toLowerCase().replace(/[^a-z0-9_.-]+/g, '_') : null;
      meta.name = asText(data.name);
      meta.version = asText(data.version);
      meta.environment = 'server';
      meta.side = 'server';
      meta.api = asText(data['api-version']);
      const entry = {};
      if (data.main) entry.main = [asText(data.main)].filter(Boolean);
      if (data.bootstrapper) entry.bootstrapper = [asText(data.bootstrapper)].filter(Boolean);
      if (data.loader) entry.loader = [asText(data.loader)].filter(Boolean);
      meta.entrypoints = entry;
      const deps = data.dependencies && typeof data.dependencies === 'object' ? data.dependencies : {};
      for (const section of ['server', 'bootstrap']) {
        const group = deps[section];
        if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
        for (const [depId, cfg] of Object.entries(group)) {
          const required = cfg && typeof cfg === 'object' ? Boolean(cfg.required) : false;
          if (required) meta.depends[depId] = '*';
          else meta.recommends[depId] = '*';
        }
      }
      if (data['api-version']) meta.depends.minecraft = asText(data['api-version']);
    }
  } else if (candidate.loader === 'bukkit') {
    const text = readText(meta.manifestPath);
    if (text == null) {
      meta.manifestErrors.push(`Unreadable YAML manifest: ${candidate.path}`);
    } else {
      const { data, warnings } = parseYamlLite(text);
      meta.manifestWarnings.push(...warnings.map((w) => `${candidate.path}: ${w}`));
      meta.id = asText(data.name) ? asText(data.name).toLowerCase().replace(/[^a-z0-9_.-]+/g, '_') : null;
      meta.name = asText(data.name);
      meta.version = asText(data.version);
      meta.environment = 'server';
      meta.side = 'server';
      meta.api = asText(data['api-version']);
      if (data.main) meta.entrypoints = { main: [asText(data.main)].filter(Boolean) };
      addLoaderDependencies(meta, data.depend);
      addLoaderDependencies(meta, data.softdepend, { target: 'recommends' });
      if (data['api-version']) meta.depends.minecraft = asText(data['api-version']);
      if (data.commands && typeof data.commands === 'object' && !Array.isArray(data.commands)) {
        meta.pluginCommands = Object.keys(data.commands).sort(comparePaths);
      }
      if (data.permissions && typeof data.permissions === 'object' && !Array.isArray(data.permissions)) {
        meta.pluginPermissions = Object.keys(data.permissions).sort(comparePaths);
      }
    }
  } else {
    const toml = parseTomlLite(readText(meta.manifestPath) || '');
    const first = toml.mods[0] ?? {};
    meta.id = asText(first.modId);
    meta.name = asText(first.displayName);
    meta.version = asText(first.version);
    meta.license = asLicense(toml.top.license);
    meta.loaderVersion = asText(toml.top.loaderVersion);
    addForgeDependencies(meta, toml.dependencies);
    meta.mixinConfigs = (toml.arrays.mixins ?? []).map((entry) => asText(entry.config)).filter(Boolean);
    const declaredTransformer = (toml.arrays.accessTransformers ?? []).map((entry) => asText(entry.file)).filter(Boolean)[0] ?? null;
    meta.accessTransformer = declaredTransformer
      ?? readLegacyAccessTransformer(resRoot)
      ?? (exists(path.join(resRoot, 'META-INF/accesstransformer.cfg')) ? 'META-INF/accesstransformer.cfg' : null);
    meta.coreMods = readForgeCoreModSignals(resRoot);
  }
  return meta;
}

const LEGACY_FORGE_MOD_ANNOTATIONS = new Set([
  'Lcpw/mods/fml/common/Mod;',
  'Lnet/minecraftforge/fml/common/Mod;',
]);

function detectLegacyForgeModAnnotation(resRoot) {
  const classFiles = [];
  walkFiles(resRoot, (file) => {
    if (/\.class$/i.test(file)) classFiles.push(file);
  }, { skipDirs: ['.git', 'build', 'target', '.gradle'] });
  classFiles.sort((a, b) => comparePaths(relative(resRoot, a), relative(resRoot, b)));

  for (const file of classFiles) {
    let parsed;
    try {
      parsed = parseClassMetadata(file);
    } catch {
      continue;
    }
    const modAnn = parsed.annotations.find((ann) => LEGACY_FORGE_MOD_ANNOTATIONS.has(ann.type));
    if (!modAnn) continue;
    const meta = emptyModMetadata();
    meta.loader = 'forge-legacy';
    meta.manifestPath = file;
    meta.id = asText(modAnn.elements.modid ?? modAnn.elements.value);
    meta.name = asText(modAnn.elements.name);
    meta.version = asText(modAnn.elements.version);
    const mcversion = asText(modAnn.elements.acceptedMinecraftVersions);
    if (mcversion) meta.depends.minecraft = mcversion;
    meta.accessTransformer = readLegacyAccessTransformer(resRoot);
    meta.coreMods = readForgeCoreModSignals(resRoot);
    return meta;
  }
  return null;
}

function relativeManifestPath(resRoot, meta) {
  return meta.manifestPath ? relative(resRoot, meta.manifestPath) : null;
}

function mergeDependencyField(parsed, resRoot, field, conflicts) {
  const byId = new Map();
  for (const meta of parsed) {
    for (const [id, value] of Object.entries(meta[field] ?? {})) {
      if (!id) continue;
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push({ loader: meta.loader, path: relativeManifestPath(resRoot, meta), value });
    }
  }
  const merged = {};
  for (const id of [...byId.keys()].sort()) {
    const entries = byId.get(id);
    merged[id] = entries[0].value;
    if (new Set(entries.map((entry) => JSON.stringify(entry.value))).size > 1) {
      conflicts.push({ field, id, values: entries });
    }
  }
  return merged;
}

function mergeIdentityField(parsed, resRoot, field, conflicts) {
  const entries = parsed
    .filter((meta) => meta[field] != null)
    .map((meta) => ({ loader: meta.loader, path: relativeManifestPath(resRoot, meta), value: meta[field] }));
  if (entries.length > 1 && new Set(entries.map((entry) => JSON.stringify(entry.value))).size > 1) {
    conflicts.push({ field, values: entries });
  }
}

const BASEMOD_SUPERCLASSES = new Set([
  'BaseMod',
  'BaseModMp',
  'net/minecraft/src/BaseMod',
  'net/minecraft/src/BaseModMp',
]);

function detectRisugamiModLoader(resRoot) {
  const entries = fs.existsSync(resRoot) ? fs.readdirSync(resRoot) : [];
  const rootClasses = entries
    .filter((name) => /^mod_.*\.class$/i.test(name))
    .sort(comparePaths);
  for (const name of rootClasses) {
    const file = path.join(resRoot, name);
    let parsed;
    try {
      parsed = parseClassMetadata(file);
    } catch {
      continue;
    }
    if (!parsed.superClass || !BASEMOD_SUPERCLASSES.has(parsed.superClass)) continue;
    const baseName = name.replace(/\.class$/i, '');
    const meta = emptyModMetadata();
    meta.loader = 'risugami-modloader';
    meta.manifestPath = file;
    meta.id = baseName.toLowerCase();
    meta.name = baseName;
    meta.entrypoints = { modloader: [parsed.thisClass ?? baseName] };
    meta.manifestWarnings.push('Risugami ModLoader (Alpha to 1.5.2) mod detected; requires clean-room or historical API lowering.');
    return meta;
  }
  return null;
}

function detectBaseEditJar(resRoot) {
  const entries = fs.existsSync(resRoot) ? fs.readdirSync(resRoot) : [];
  const obfuscatedRoot = entries
    .filter((name) => /^[a-z]{1,3}\.class$/.test(name))
    .sort(comparePaths);
  const hasVanillaClient = exists(path.join(resRoot, 'net/minecraft/client/Minecraft.class'));
  const hasVanillaServer = exists(path.join(resRoot, 'net/minecraft/server/MinecraftServer.class'));
  if (!obfuscatedRoot.length && !hasVanillaClient && !hasVanillaServer) return null;
  const meta = emptyModMetadata();
  meta.loader = 'base-edit-jar';
  meta.manifestPath = null;
  meta.manifestWarnings.push(
    'Direct base-class overwrite jar mod detected (no manifest). Requires clean-room black-box analysis or a user-supplied vanilla JAR diff.',
  );
  return meta;
}

export function readModMetadata(resRoot) {
  const parsed = MANIFEST_FILES
    .filter((candidate) => exists(path.join(resRoot, candidate.path)))
    .map((candidate) => readOneManifest(resRoot, candidate));
  if (!parsed.length) {
    const annotated = detectLegacyForgeModAnnotation(resRoot);
    if (annotated) parsed.push(annotated);
    else {
      const modLoader = detectRisugamiModLoader(resRoot);
      if (modLoader) parsed.push(modLoader);
      else {
        const baseEdit = detectBaseEditJar(resRoot);
        if (baseEdit) parsed.push(baseEdit);
      }
    }
  }
  const primary = parsed[0] ?? null;
  const meta = primary ? { ...emptyModMetadata(), ...primary } : emptyModMetadata();
  const conflicts = [];

  for (const field of ['depends', 'recommends', 'breaks', 'discouraged']) {
    meta[field] = mergeDependencyField(parsed, resRoot, field, conflicts);
  }
  mergeIdentityField(parsed, resRoot, 'id', conflicts);
  mergeIdentityField(parsed, resRoot, 'version', conflicts);
  meta.mixinConfigs = [...new Set(parsed.flatMap((entry) => entry.mixinConfigs ?? []))].sort();
  meta.classTransformers = [...new Set(parsed.flatMap((entry) => entry.classTransformers ?? []))].sort();
  meta.coreMods = [...new Set(parsed.flatMap((entry) => entry.coreMods ?? []))].sort();
  meta.manifestErrors = [...new Set(parsed.flatMap((entry) => entry.manifestErrors ?? []))].sort();
  meta.manifestWarnings = [...new Set(parsed.flatMap((entry) => entry.manifestWarnings ?? []))].sort();
  meta.pluginCommands = [...new Set(parsed.flatMap((entry) => entry.pluginCommands ?? []))].sort();
  meta.pluginPermissions = [...new Set(parsed.flatMap((entry) => entry.pluginPermissions ?? []))].sort();
  meta.accessTransformer = parsed.map((entry) => entry.accessTransformer).find(Boolean) ?? null;
  meta.manifests = parsed.map((entry) => ({
    loader: entry.loader,
    path: relativeManifestPath(resRoot, entry),
    id: entry.id,
    version: entry.version,
  }));
  const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  conflicts.sort((a, b) => (a.field === b.field
    ? compareText(String(a.id ?? ''), String(b.id ?? ''))
    : compareText(a.field, b.field)));
  meta.conflicts = conflicts;

  // A few mods ship a META-INF/MANIFEST.MF with a license even without a loader file.
  if (!meta.license) {
    const manifest = firstExisting(resRoot, ['META-INF/MANIFEST.MF']);
    if (manifest) {
      const line = (readText(manifest) || '').split(/\r?\n/).find((l) => /^License/i.test(l));
      if (line) meta.license = line.split(':').slice(1).join(':').trim();
    }
  }
  return meta;
}

// Licence classification is a workflow hint, not legal advice. It maps a
// manifest licence string to one row of the matrix in docs/policy.md so reports,
// plans and skills can show the evidence sources and publication gate that
// apply. Unknown and ambiguous values fall back to restrictive handling.
const LICENSE_EVIDENCE_ORDER = [
  'source',
  'jar-metadata',
  'resource-files',
  'runtime-oracle',
  'runtime-observation',
  'public-docs',
  'logs',
  'scenario-outputs',
];

const LICENSE_POLICIES = {
  permissive: {
    label: 'Permissive open source',
    automation: 'strongest automation and source mapping',
    evidenceSources: ['source', 'jar-metadata', 'resource-files', 'runtime-oracle', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publish with attribution, the original licence terms and ported_from',
    publishable: true,
    cleanRoom: false,
    note: 'Source may be read for requirements. Reimplement cleanly and keep the notice.',
  },
  copyleft: {
    label: 'Copyleft open source',
    automation: 'strong automation and source mapping',
    evidenceSources: ['source', 'jar-metadata', 'resource-files', 'runtime-oracle', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publish only with the required source, notices and licence terms, or with permission',
    publishable: true,
    cleanRoom: false,
    note: 'Check licence obligations before distributing the port.',
  },
  'all-rights-reserved': {
    label: 'All rights reserved',
    automation: 'black-box support',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: publish only an independently written port after a legal check and permission review',
    publishable: false,
    cleanRoom: true,
    note: 'Do not copy code. Recover behaviour from observation and public docs.',
  },
  'no-derivatives': {
    label: 'No derivatives',
    automation: 'triage and private research only',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: never publish without written permission from the rightsholder',
    publishable: false,
    cleanRoom: true,
    note: 'Observe and record requirements only. Do not create a derivative without permission.',
  },
  'non-commercial': {
    label: 'Non-commercial',
    automation: 'triage and private research only',
    evidenceSources: ['jar-metadata', 'resource-files', 'runtime-observation', 'public-docs', 'logs', 'scenario-outputs'],
    publication: 'publication checkpoint: never publish for a commercial purpose without written permission; confirm the non-commercial terms',
    publishable: false,
    cleanRoom: true,
    note: 'Observe and record requirements only. Do not publish under non-commercial terms without permission.',
  },
  unknown: {
    label: 'Unknown or unclear licence',
    automation: 'metadata and observed behaviour only',
    evidenceSources: ['jar-metadata', 'public-docs', 'runtime-observation'],
    publication: 'publication checkpoint: verify the licence and record the maintainer decision before publishing',
    publishable: false,
    cleanRoom: true,
    note: 'Treat as all rights reserved until the licence is verified.',
  },
};

// Most restrictive first. A compound licence expression is read
// conservatively: the most restrictive recognizable term decides the tier.
const LICENSE_TIER_ORDER = ['no-derivatives', 'non-commercial', 'all-rights-reserved', 'unknown', 'copyleft', 'permissive'];

function licenseTerms(text) {
  const terms = new Set();
  if (!text) return terms;
  if (/(?:^|[^a-z0-9])(?:nd|no-?deriv(?:ative)?s?|non-?deriv)/.test(text)) terms.add('no-derivatives');
  if (/(?:^|[^a-z0-9])(?:nc|non-?commercial)/.test(text)) terms.add('non-commercial');
  if (/all rights reserved|any rights reserved|proprietary|closed[- ]source|unlicen[cs]ed|\barr\b|no licen[cs]e/.test(text)) terms.add('all-rights-reserved');
  if (/(?:^|[^a-z0-9])(?:unknown|unclear|custom|other)\b|see licen[cs]e|licen[cs]e (?:file|text)\b|licen[cs]eref|\bbusl\b|business source|elastic-2/.test(text)) terms.add('unknown');
  if (/gpl|agpl|mpl|epl|cddl|eupl|\bosl\b|cc[- ]by[- ]sa|share[- ]alike|copyleft|cecill|artistic|\bofl\b/.test(text)) terms.add('copyleft');
  if (/mit|apache|bsd|isc|unlicen[cs]e|cc0|cc[- ]by\b|zlib|bsl-1\.0|0bsd|x11|wtfpl|ms-pl|public domain|postgresql|python-2/.test(text)) terms.add('permissive');
  return terms;
}

function licenseTier(terms) {
  for (const tier of LICENSE_TIER_ORDER) {
    if (terms.has(tier)) return tier;
  }
  return 'unknown';
}

export function classifyLicense(value) {
  const raw = asLicense(value);
  const text = String(raw ?? '').trim().toLowerCase();
  const terms = licenseTerms(text);
  const tier = licenseTier(terms);
  const policy = LICENSE_POLICIES[tier];
  const notes = [policy.note];
  if (!text) notes.push('No licence metadata was found.');
  if (terms.size > 1) notes.push(`Compound licence text matched ${[...terms].sort().join(', ')}; the most restrictive term decides the tier.`);
  if (tier === 'unknown' && text) notes.push('The licence text was not recognized. Ask the maintainer before publishing.');
  return {
    license: raw ?? null,
    tier,
    label: policy.label,
    matched: [...terms].sort(),
    automation: policy.automation,
    evidenceSources: [...policy.evidenceSources].sort((a, b) => LICENSE_EVIDENCE_ORDER.indexOf(a) - LICENSE_EVIDENCE_ORDER.indexOf(b)),
    publication: policy.publication,
    publishable: policy.publishable,
    cleanRoom: policy.cleanRoom,
    hints: notes,
  };
}

export function normalizePortedFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = {};
  for (const key of ['id', 'version', 'license', 'url']) {
    const text = asText(value[key]);
    if (text) fields[key] = text;
  }
  return Object.keys(fields).length ? fields : null;
}

export function missingPortedFromFields(portedFrom) {
  return ['id', 'version', 'license', 'url'].filter((key) => !portedFrom?.[key]);
}

export function readMixinConfigs(resRoot, metadata) {
  const configs = [];
  const seen = new Set();

  const add = (configPath, source) => {
    if (!configPath) return;
    const clean = String(configPath).replace(/^\/+/, '');
    const full = path.join(resRoot, clean);
    if (!exists(full) || seen.has(full)) return;
    seen.add(full);
    const json = readJson(full) || {};
    const classes = [];
    for (const key of ['mixins', 'client', 'server']) {
      for (const entry of json[key] ?? []) classes.push({ name: entry, env: key });
    }
    configs.push({
      path: relative(resRoot, full),
      source,
      package: json.package ?? null,
      required: json.required ?? null,
      plugin: json.plugin ?? null,
      compatibilityLevel: json.compatibilityLevel ?? null,
      mixins: classes,
    });
  };

  for (const config of metadata.mixinConfigs ?? []) add(config, 'manifest');

  // Also catch configs the manifest forgot to list.
  walkFiles(resRoot, (file) => {
    const base = path.basename(file);
    if (/\.mixins\.json$/i.test(base) || /^mixins\..*\.json$/i.test(base)) add(relative(resRoot, file), 'discovered');
  }, { skipDirs: ['.git', 'build', 'target', '.gradle'] });

  return configs;
}

const ASSET_CATEGORIES = ['models', 'textures', 'lang', 'blockstates', 'sounds', 'shaders', 'particles', 'font', 'atlases'];
const DATA_CATEGORIES = ['recipes', 'recipe', 'loot_tables', 'loot_table', 'tags', 'worldgen', 'advancements', 'advancement', 'functions', 'structures', 'dimension', 'damage_type', 'enchantment'];

function categorize(relPath) {
  const parts = relPath.split('/');
  // assets/<ns>/<category>/... or data/<ns>/<category>/...
  const category = parts[2] ?? 'other';
  return category;
}

export function scanContent(resRoot) {
  const assets = { total: 0, byCategory: {}, namespaces: new Set() };
  const data = { total: 0, byCategory: {}, namespaces: new Set() };
  const files = [];

  for (const kind of ['assets', 'data']) {
    const dir = path.join(resRoot, kind);
    if (!exists(dir)) continue;
    const bucket = kind === 'assets' ? assets : data;
    walkFiles(dir, (file) => {
      const rel = relative(resRoot, file);
      const parts = rel.split('/');
      if (parts[1]) bucket.namespaces.add(parts[1]);
      const category = categorize(rel);
      bucket.byCategory[category] = (bucket.byCategory[category] ?? 0) + 1;
      bucket.total += 1;
      if (files.length < 500) files.push(rel);
    });
  }

  assets.namespaces = [...assets.namespaces].sort();
  data.namespaces = [...data.namespaces].sort();
  return { assets, data, files };
}

const BYTECODE_EVENT_PATTERNS = [
  { kind: 'fabric-event', re: /\b(ClientTickEvents|ServerTickEvents|HudRenderCallback|WorldRenderEvents|ScreenEvents|KeyBindingHelper|PayloadTypeRegistry|ServerPlayConnectionEvents|PlayerBlockBreakEvents)\b/ },
  { kind: 'neoforge-event', re: /\b(SubscribeEvent|EventBusSubscriber|ClientTickEvent|ServerTickEvent|TickEvent|RenderLevelStageEvent|RegisterKeyMappingsEvent|RegisterGuiLayersEvent|RegisterEvent|FMLCommonSetupEvent|FMLClientSetupEvent|BuildCreativeModeTabContentsEvent|RegisterCapabilitiesEvent|ModLifecycleEvent|PlayerEvent|LevelEvent)\b/ },
  { kind: 'entrypoint', re: /\b(ClientModInitializer|ModInitializer|DedicatedServerModInitializer|PreLaunchEntrypoint|QuiltModInitializer|ModLoadingContext|FMLModContainer)\b/ },
  { kind: 'registry', re: /\b(DeferredRegister|BlockEntityType|EntityType|Registries)\b/ },
  { kind: 'config', re: /\b(YACL|YetAnotherConfigLib|ConfigScreen|ClothConfig|ConfigBuilder|ConfigManager)\b/ },
  { kind: 'keybind', re: /\b(KeyMapping|KeyBinding)\b/ },
  { kind: 'render', re: /\b(GuiGraphics|PoseStack|MultiBufferSource|RenderType|ShaderInstance|RenderSystem)\b/ },
  { kind: 'sodium', re: /\b(Sodium|Embeddium|Iris|OptiFine)\b/ },
  { kind: 'command', re: /\b(CommandRegistrationCallback|CommandDispatcher|LiteralArgumentBuilder)\b/ },
  { kind: 'network', re: /\b(PayloadTypeRegistry|ServerPlayNetworking|ClientPlayNetworking|CustomPacketPayload|SimpleChannel|NetworkRegistry|PayloadCodec)\b/ },
  { kind: 'accesswidener', re: /\b(AccessWidener|ClassTweaker)\b/ },
  { kind: 'forge-legacy-event', re: /\b(FMLPreInitializationEvent|FMLInitializationEvent|FMLPostInitializationEvent|FMLServerStartingEvent|FMLCommonHandler|GameRegistry|OreDictionary|SimpleNetworkWrapper|CommandBase|ICommand|TileEntity|ITickable)\b/ },
  { kind: 'liteloader-event', re: /\b(LiteMod|RenderListener|HUDRenderListener|ChatFilter|PluginChannelListener|InitCompleteListener)\b/ },
  { kind: 'rift-event', re: /\b(BlockAdder|ItemAdder|CommandAdder|ClientTickable|MinecraftStartListener)\b/ },
  { kind: 'modloader-event', re: /\b(BaseMod|BaseModMp|ModLoader|onTickInGame)\b/ },
  { kind: 'paper-event', re: /\b(EventHandler|JavaPlugin|CommandExecutor|BukkitScheduler|FileConfiguration|EntityTameEvent|PlayerArmorStandManipulateEvent|EntityChangeBlockEvent|PlayerInteractEvent|EntityInteractEvent|PlayerJoinEvent|PlayerQuitEvent|BlockBreakEvent|BlockPlaceEvent|AsyncPlayerChatEvent)\b/ },
  { kind: 'sponge-event', re: /\b(Listener|ServerLifecycleEvent|ConstructPluginEvent|StartingEngineEvent|RegisterCommandEvent|Sponge)\b/ },
];

const BYTECODE_RISK_PATTERNS = [
  { kind: 'coremod-asm', re: /(?:^|[/$.])(org\/objectweb\/asm|IClassTransformer|ILaunchPluginService|IExtensionPoint|ModLauncher|cpw\/mods\/modlauncher|IFMLLoadingPlugin|ITransformationService|FMLCorePlugin)(?:[/$.;]|$)/ },
  { kind: 'jni-native', re: /(?:java\/lang\/System\.loadLibrary|java\/lang\/System\.load|JNIEnv|com\/sun\/jna|Native\.load)/ },
  { kind: 'jvm-internals', re: /(?:sun\/misc\/Unsafe|java\/lang\/instrument|URLClassLoader|defineClass|net\/minecraft\/server\/v1_|org\/bukkit\/craftbukkit)/ },
  { kind: 'reflection', re: /(?:java\/lang\/reflect|java\/lang\/Class\.forName|getDeclaredField|setAccessible)/ },
];

const BYTECODE_MIXIN_ANNOTATION_RE = /^L(org\/spongepowered\/asm\/mixin\/Mixin|org\/spongepowered\/asm\/mixin\/injection\/(Inject|Redirect|ModifyArg|ModifyArgs|ModifyVariable|ModifyConstant|Overwrite)|com\/llamalad7\/mixinextras\/injector\/(WrapOperation|WrapWithCondition));$/;
const BYTECODE_INTERMEDIARY_RE = /(?:^|\/|L)net\/minecraft\/class_\d+(?:$|[/$.;])|(?:^|\.)(?:method|field|comp)_\d+$/;
const BYTECODE_SRG_RE = /(?:^|\/|L)net\/minecraft\/src\/C_\d+_?(?:$|[/$.;])|(?:^|\.)(?:m|f|C)_\d+_$/;
const BYTECODE_UNOBFUSCATED_MC_RE = /(?:^|\/|L)net\/minecraft\/(?!class_\d+|src\/C_\d+)[a-z][a-z0-9_]*\/[A-Z][A-Za-z0-9_$]*/;

function scanBytecode(root, nestedRoots = []) {
  let scanned = 0;
  const errors = [];
  const events = [];
  const signals = [];
  const mixinTargets = [];
  const injectors = [];
  const seenEvents = new Set();
  const seenSignals = new Set();
  const obfuscation = { intermediary: 0, srg: 0, unobfuscated: 0 };
  let minMajorVersion = null;
  let maxMajorVersion = null;
  const packagePrefixes = new Set();

  const scanDir = (base, originPrefix) => {
    walkFiles(base, (file) => {
      if (!/\.class$/i.test(file)) return;
      const rel = originPrefix ? `${originPrefix}!/${relative(base, file)}` : relative(base, file);
      let parsed;
      try {
        parsed = parseClassConstantPool(file);
      } catch (err) {
        errors.push({ file: rel, reason: err instanceof Error ? err.message : String(err) });
        return;
      }
      scanned += 1;
      if (Number.isInteger(parsed.majorVersion) && parsed.majorVersion > 0) {
        minMajorVersion = minMajorVersion === null ? parsed.majorVersion : Math.min(minMajorVersion, parsed.majorVersion);
        maxMajorVersion = maxMajorVersion === null ? parsed.majorVersion : Math.max(maxMajorVersion, parsed.majorVersion);
      }

      const symbols = [...parsed.classes, ...parsed.refs];
      for (const sym of symbols) {
        if (sym.startsWith('cpw/mods/fml/')) packagePrefixes.add('cpw/mods/fml/');
        else if (sym.startsWith('net/minecraftforge/fml/')) packagePrefixes.add('net/minecraftforge/fml/');
        else if (sym.startsWith('net/minecraft/world/level/')) packagePrefixes.add('net/minecraft/world/level/');
        else if (sym.startsWith('net/minecraft/core/')) packagePrefixes.add('net/minecraft/core/');
        else if (sym.startsWith('net/minecraft/util/math/')) packagePrefixes.add('net/minecraft/util/math/');
        else if (sym.startsWith('net/minecraft/block/state/')) packagePrefixes.add('net/minecraft/block/state/');
        else if (sym.startsWith('net/minecraft/tileentity/')) packagePrefixes.add('net/minecraft/tileentity/');
        if (BYTECODE_INTERMEDIARY_RE.test(sym)) obfuscation.intermediary += 1;
        else if (BYTECODE_SRG_RE.test(sym)) obfuscation.srg += 1;
        else if (BYTECODE_UNOBFUSCATED_MC_RE.test(sym)) obfuscation.unobfuscated += 1;
        for (const pattern of BYTECODE_EVENT_PATTERNS) {
          const m = sym.match(pattern.re);
          if (!m) continue;
          const key = `${pattern.kind}\0${rel}\0${m[0]}`;
          if (seenEvents.has(key)) continue;
          seenEvents.add(key);
          events.push({ kind: pattern.kind, match: m[0], file: rel, origin: 'bytecode' });
        }
        for (const risk of BYTECODE_RISK_PATTERNS) {
          const m = sym.match(risk.re);
          if (!m) continue;
          const key = `${risk.kind}\0${rel}\0${sym}`;
          if (seenSignals.has(key)) continue;
          seenSignals.add(key);
          signals.push({ kind: risk.kind, match: sym, file: rel, origin: 'bytecode' });
        }
      }

      for (const desc of parsed.utf8) {
        const m = desc.match(BYTECODE_MIXIN_ANNOTATION_RE);
        if (!m) continue;
        const injectorKind = m[2];
        if (!injectorKind) {
          mixinTargets.push({ target: desc, file: rel, origin: 'bytecode' });
        } else {
          injectors.push({ kind: injectorKind, methods: [], at: null, atTarget: null, file: rel, origin: 'bytecode' });
        }
      }
    });
  };

  scanDir(root, null);
  for (const nested of nestedRoots) scanDir(nested.root, nested.origin);

  const byFile = (a, b) => comparePaths(a.file, b.file) || comparePaths(a.match ?? a.kind ?? '', b.match ?? b.kind ?? '');
  errors.sort((a, b) => comparePaths(a.file, b.file) || comparePaths(a.reason, b.reason));
  events.sort(byFile);
  signals.sort(byFile);
  mixinTargets.sort((a, b) => comparePaths(a.file, b.file) || comparePaths(a.target, b.target));
  injectors.sort((a, b) => comparePaths(a.file, b.file) || comparePaths(a.kind, b.kind));

  const annotations = {};
  if (mixinTargets.length) annotations.mixin = mixinTargets.slice(0, 1000);
  if (injectors.length) annotations.injectors = injectors.slice(0, 1000);

  const classfileVersion = minMajorVersion === null
    ? null
    : { min: minMajorVersion, max: maxMajorVersion };

  return {
    scanned,
    errors: errors.slice(0, 200),
    events: events.slice(0, 1000),
    signals: signals.slice(0, 1000),
    annotations,
    obfuscation,
    classfileVersion,
    packagePrefixes: [...packagePrefixes].sort(),
  };
}

// Well-known shaded or bundled third-party library package prefixes.
// Matched by exact package name or dot-separated child prefix so class counts
// do not conflate bundled library code with mod-owned classes.
export const LIBRARY_PACKAGE_PREFIXES = Object.freeze([
  'blue.endless.jankson',
  'com.electronwill.nightconfig',
  'com.google',
  'com.llamalad7.mixinextras',
  'com.terraformersmc.modmenu',
  'dev.architectury',
  'dev.isxander.yacl3',
  'io.netty',
  'it.unimi.dsi.fastutil',
  'kotlin',
  'kotlinx',
  'me.shedaniel',
  'net.fabricmc',
  'net.minecraftforge',
  'net.neoforged',
  'org.apache',
  'org.jetbrains',
  'org.objectweb.asm',
  'org.quiltmc',
  'org.slf4j',
  'org.spongepowered.asm',
]);

export function isLibraryPackage(pkg) {
  if (!pkg || pkg === '(root)') return false;
  for (const prefix of LIBRARY_PACKAGE_PREFIXES) {
    if (pkg === prefix || pkg.startsWith(`${prefix}.`)) return true;
  }
  return false;
}

export function scanClasses(root, sourceType, nestedRoots = []) {
  const byPackage = {};
  const origins = [];
  let total = 0;
  let modOwned = 0;
  let nestedOrLibrary = 0;
  const scan = (base, origin, want) => {
    const originByPackage = {};
    let originTotal = 0;
    walkFiles(base, (file) => {
      if (!want.test(file)) return;
      originTotal += 1;
      total += 1;
      const rel = relative(base, file);
      const parts = rel.split('/');
      const pkg = parts.slice(0, Math.max(0, parts.length - 1)).join('.') || '(root)';
      byPackage[pkg] = (byPackage[pkg] ?? 0) + 1;
      if (origin) {
        originByPackage[pkg] = (originByPackage[pkg] ?? 0) + 1;
        nestedOrLibrary += 1;
      } else if (isLibraryPackage(pkg)) {
        nestedOrLibrary += 1;
      } else {
        modOwned += 1;
      }
    });
    if (origin) origins.push({ origin, total: originTotal, byPackage: Object.fromEntries(sortedObjectEntries(originByPackage)) });
  };
  scan(root, null, sourceType === 'archive' ? /\.class$/ : /\.(java|kt)$/);
  for (const nested of nestedRoots) scan(nested.root, nested.origin, /\.class$/);
  origins.sort((a, b) => (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
  const bytecode = sourceType === 'archive' || nestedRoots.length
    ? scanBytecode(root, nestedRoots)
    : { scanned: 0, errors: [], events: [], signals: [], annotations: {} };
  return { total, modOwned, nestedOrLibrary, byPackage: Object.fromEntries(sortedObjectEntries(byPackage)), origins, bytecode };
}

const EVENT_PATTERNS = [
  { kind: 'fabric-event', re: /\b(ClientTickEvents|ServerTickEvents|HudRenderCallback|WorldRenderEvents|ScreenEvents|KeyBindingHelper|PayloadTypeRegistry|ServerPlayConnectionEvents|PlayerBlockBreakEvents)\b/ },
  { kind: 'neoforge-event', re: /\b(SubscribeEvent|@EventBusSubscriber|EventBusSubscriber|ClientTickEvent|ServerTickEvent|TickEvent|RenderLevelStageEvent|RegisterKeyMappingsEvent|RegisterGuiLayersEvent|RegisterEvent|FMLCommonSetupEvent|FMLClientSetupEvent|BuildCreativeModeTabContentsEvent|RegisterCapabilitiesEvent|ModLifecycleEvent|PlayerEvent|LevelEvent)\b/ },
  { kind: 'entrypoint', re: /\b(ClientModInitializer|ModInitializer|DedicatedServerModInitializer|PreLaunchEntrypoint|QuiltModInitializer)\b/ },
  { kind: 'entrypoint', re: /(@Mod\b|ModLoadingContext|FMLModContainer|net\.minecraftforge\.fml|net\.neoforged\.fml)/ },
  { kind: 'registry', re: /\b(Registry\.register|Registries\.|DeferredRegister|BlockEntityType|EntityType|Item\.Properties)\b/ },
  { kind: 'config', re: /\b(YACL|YetAnotherConfigLib|ConfigScreen|ClothConfig|ConfigBuilder|ConfigManager)\b/ },
  { kind: 'keybind', re: /\b(KeyMapping|KeyBinding)\b/ },
  { kind: 'render', re: /\b(GuiGraphics|PoseStack|MultiBufferSource|RenderType|ShaderInstance|RenderSystem)\b/ },
  { kind: 'sodium', re: /\b(Sodium|Embeddium|Iris|OptiFine)\b/ },
  { kind: 'command', re: /\b(CommandRegistrationCallback|CommandDispatcher|LiteralArgumentBuilder|registerCommands|@command|SimpleCommand)\b/ },
  { kind: 'network', re: /\b(PayloadTypeRegistry|ServerPlayNetworking|ClientPlayNetworking|CustomPacketPayload|SimpleChannel|NetworkRegistry|PayloadCodec)\b/ },
  { kind: 'accesswidener', re: /\b(AccessWidener|accessWidener|ClassTweaker)\b/ },
  { kind: 'forge-legacy-event', re: /\b(FMLPreInitializationEvent|FMLInitializationEvent|FMLPostInitializationEvent|FMLServerStartingEvent|FMLCommonHandler|GameRegistry|OreDictionary|SimpleNetworkWrapper|CommandBase|ICommand|TileEntity|ITickable)\b/ },
  { kind: 'liteloader-event', re: /\b(LiteMod|RenderListener|HUDRenderListener|ChatFilter|PluginChannelListener|InitCompleteListener)\b/ },
  { kind: 'rift-event', re: /\b(BlockAdder|ItemAdder|CommandAdder|ClientTickable|MinecraftStartListener)\b/ },
  { kind: 'modloader-event', re: /\b(BaseMod|BaseModMp|ModLoader|onTickInGame)\b/ },
  { kind: 'paper-event', re: /\b(EventHandler|JavaPlugin|CommandExecutor|BukkitScheduler|FileConfiguration|EntityTameEvent|PlayerArmorStandManipulateEvent|EntityChangeBlockEvent|PlayerInteractEvent|EntityInteractEvent|PlayerJoinEvent|PlayerQuitEvent|BlockBreakEvent|BlockPlaceEvent|AsyncPlayerChatEvent)\b/ },
  { kind: 'sponge-event', re: /\b(ServerLifecycleEvent|ConstructPluginEvent|StartingEngineEvent|RegisterCommandEvent)\b/ },
];

const RISK_PATTERNS = [
  { kind: 'coremod-asm', re: /\b(org\.objectweb\.asm|IClassTransformer|ILaunchPluginService|IExtensionPoint|ModLauncher|CoreMod|cpw\.mods\.modlauncher|IFMLLoadingPlugin|ITransformationService|FMLCorePlugin)\b/ },
  { kind: 'jni-native', re: /\b(System\.loadLibrary|System\.load\(|JNIEnv|com\.sun\.jna|Native\.load)\b/ },
  { kind: 'jvm-internals', re: /\b(sun\.misc\.Unsafe|java\.lang\.instrument|URLClassLoader|defineClass|net\.minecraft\.server\.v1_[0-9_]+|org\.bukkit\.craftbukkit)\b/ },
  { kind: 'reflection', re: /\b(java\.lang\.reflect|Class\.forName|getDeclaredField|setAccessible)\b/ },
];

const MIXIN_INJECTOR_KINDS = [
  'Inject', 'Redirect', 'ModifyArg', 'ModifyArgs', 'ModifyVariable',
  'ModifyConstant', 'Overwrite', 'WrapOperation', 'WrapWithCondition',
];

// Slice a parenthesised call from openIndex, ignoring parentheses inside
// string literals so descriptors such as "Lnet/minecraft/Gui;render()V" work.
function readBalancedCall(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (!depth) return text.slice(openIndex + 1, i);
    }
  }
  return text.slice(openIndex + 1);
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

function quotedStrings(text) {
  return [...String(text ?? '').matchAll(/"([^"]*)"/g)].map((match) => match[1]);
}

function compareInjectors(a, b) {
  return comparePaths(a.file, b.file)
    || a.line - b.line
    || comparePaths(a.kind, b.kind)
    || comparePaths(a.at ?? '', b.at ?? '')
    || comparePaths(a.atTarget ?? '', b.atTarget ?? '')
    || comparePaths(a.methods.join(','), b.methods.join(','));
}

// Read Mixin annotations from the whole file text so annotations split over
// several lines keep their method and @At values. Only annotation arguments
// are recorded; no third-party code is copied.
function scanMixinAnnotations(text, rel) {
  const mixins = [];
  const injectors = [];
  const pattern = new RegExp(`@(Mixin|${MIXIN_INJECTOR_KINDS.join('|')})\\b`, 'g');
  let match;
  while ((match = pattern.exec(text))) {
    const kind = match[1];
    const line = lineNumberAt(text, match.index);
    let cursor = match.index + match[0].length;
    let args = '';
    const open = text.slice(cursor).match(/^\s*\(/);
    if (open) {
      const openIndex = cursor + open[0].length - 1;
      args = readBalancedCall(text, openIndex);
      cursor = openIndex + args.length + 2;
    }
    if (kind === 'Mixin') {
      const target = args.match(/([A-Za-z0-9_$.]+)\.class/);
      if (target) mixins.push({ target: target[1], file: rel, line });
    } else {
      const method = args.match(/\bmethod\s*=\s*(\{[^}]*\}|"[^"]*")/);
      const atMatch = args.match(/(?:@\s*)?(?:[A-Za-z0-9_$.]+\.)?At\s*\(/);
      let at = null;
      let atTarget = null;
      if (atMatch) {
        const atArgs = readBalancedCall(args, atMatch.index + atMatch[0].length - 1);
        at = atArgs.match(/\bvalue\s*=\s*"([A-Z_]+)"/)?.[1]
          ?? atArgs.match(/"([A-Z_]+)"/)?.[1]
          ?? null;
        atTarget = atArgs.match(/\btarget\s*=\s*"([^"]*)"/)?.[1] ?? null;
      }
      injectors.push({ kind, methods: quotedStrings(method?.[1]), at, atTarget, file: rel, line });
    }
    pattern.lastIndex = cursor;
  }
  return { mixins, injectors };
}

function summarizeInjectors(injectors) {
  const byKind = {};
  for (const injector of injectors) byKind[injector.kind] = (byKind[injector.kind] ?? 0) + 1;
  return {
    total: injectors.length,
    byKind: Object.fromEntries(Object.entries(byKind).sort(([a], [b]) => comparePaths(a, b))),
    targets: [...new Set(injectors.flatMap((injector) => injector.methods))].sort(comparePaths),
    at: [...new Set(injectors.map((injector) => injector.at).filter(Boolean))].sort(comparePaths),
  };
}

export function scanSource(root) {
  const imports = new Set();
  const events = [];
  const signals = [];
  const mixinTargets = [];
  const injectors = [];
  let javaFiles = 0;
  let kotlinFiles = 0;

  walkFiles(root, (file) => {
    if (!/\.(java|kt)$/.test(file)) return;
    if (/\.java$/.test(file)) javaFiles += 1;
    else kotlinFiles += 1;
    const rel = relative(root, file);
    const lines = (readText(file) || '').split(/\r?\n/);
    lines.forEach((line, i) => {
      const imp = line.match(/^\s*import\s+([A-Za-z0-9_.*]+)\s*;?/);
      if (imp) imports.add(imp[1]);
      for (const pattern of EVENT_PATTERNS) {
        const m = line.match(pattern.re);
        if (m) events.push({ kind: pattern.kind, match: m[0], file: rel, line: i + 1 });
      }
      for (const risk of RISK_PATTERNS) {
        const m = line.match(risk.re);
        if (m) signals.push({ kind: risk.kind, match: m[0], file: rel, line: i + 1 });
      }
    });
    const scanned = scanMixinAnnotations(lines.join('\n'), rel);
    mixinTargets.push(...scanned.mixins);
    injectors.push(...scanned.injectors);
    for (const injector of scanned.injectors) {
      events.push({
        kind: 'inject',
        match: injector.kind,
        method: injector.methods.join('|'),
        at: injector.at,
        file: rel,
        line: injector.line,
      });
    }
  });

  const annotations = {};
  if (mixinTargets.length) annotations.mixin = mixinTargets.sort((a, b) => comparePaths(a.file, b.file) || a.line - b.line);
  if (injectors.length) {
    injectors.sort(compareInjectors);
    annotations.inject = injectors.length;
    annotations.injectors = injectors;
    annotations.injectorSummary = summarizeInjectors(injectors);
  }

  return {
    javaFiles,
    kotlinFiles,
    imports: [...imports].sort(),
    annotations,
    events: events.slice(0, 1000),
    signals: signals.slice(0, 1000),
  };
}

function listNestedJarFiles(root) {
  const found = [];
  walkFiles(root, (file) => {
    if (path.extname(file).toLowerCase() !== '.jar') return;
    found.push(relative(root, file));
  });
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function collectNestedJars(root, limits, cleanups) {
  const records = [];
  const origins = [];
  const visit = (baseRoot, prefix, depth) => {
    for (const rel of listNestedJarFiles(baseRoot)) {
      const label = prefix ? `${prefix}!/${rel}` : rel;
      const jarDepth = depth + 1;
      if (jarDepth > NESTED_ARCHIVE_MAX_DEPTH) {
        records.push({
          path: label,
          depth: jarDepth,
          skipped: true,
          reason: `Nested jar depth ${jarDepth} exceeds the maximum depth of ${NESTED_ARCHIVE_MAX_DEPTH}`,
          metadata: null,
          classes: null,
        });
        continue;
      }
      const tmp = extractArchiveToTemp(path.join(baseRoot, rel), limits);
      cleanups.push(() => fs.rmSync(tmp, { recursive: true, force: true }));
      const nestedResRoot = resourceRoot(tmp);
      const metadata = readModMetadata(nestedResRoot);
      if (metadata.manifestPath) metadata.manifestPath = relative(nestedResRoot, metadata.manifestPath);
      records.push({ path: label, depth: jarDepth, skipped: false, metadata, classes: null });
      origins.push({ origin: label, root: tmp });
      visit(tmp, label, jarDepth);
    }
  };
  visit(root, null, 0);
  records.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { records, origins };
}

export function inspectMod(input, limitOverrides = {}) {
  const mat = materialize(input, limitOverrides);
  const nestedCleanups = [];
  try {
    const resRoot = resourceRoot(mat.root);
    const metadata = readModMetadata(resRoot);
    if (metadata.manifestPath) metadata.manifestPath = relative(resRoot, metadata.manifestPath);
    const mixins = readMixinConfigs(resRoot, metadata);
    const content = scanContent(resRoot);
    const nested = collectNestedJars(mat.root, resolveArchiveLimits(limitOverrides), nestedCleanups);
    const classes = scanClasses(mat.root, mat.sourceType, nested.origins);
    const classOrigins = new Map((classes.origins ?? []).map((entry) => [entry.origin, {
      total: entry.total,
      byPackage: entry.byPackage,
    }]));
    const nestedJars = nested.records.map((record) => (record.skipped
      ? record
      : { ...record, classes: classOrigins.get(record.path) ?? { total: 0, byPackage: {} } }));
    const source = scanSource(mat.root);
    return {
      schemaVersion: RESULT_SCHEMA_VERSION,
      kind: INSPECTION_KIND,
      input: path.resolve(String(input)),
      sourceType: mat.sourceType,
      resourceRoot: relative(mat.root, resRoot),
      metadata,
      mixins,
      content,
      classes,
      nestedJars,
      source,
    };
  } finally {
    for (const cleanup of nestedCleanups.reverse()) cleanup();
    mat.cleanup();
  }
}

