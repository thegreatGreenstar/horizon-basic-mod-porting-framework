import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  materialize,
  inspectMod,
  scanSource,
  readModMetadata,
  lowerLegacyLoaderMod,
  buildLegacyLoaderHandoff,
  evaluateLegacyLoaderHandoffProgress,
  classifyLicense,
  parseTomlLite,
  classifyMod,
  classifyInspection,
  mapJavaToHorizon,
  createParityPlan,
  planToJson,
  planDigest,
  validateParityPlan,
  parityPlanToText,
  compareParity,
  compareParityToText,
  parseEvidenceText,
  extractMod,
  buildSourceInventory,
  portablePathProblem,
  buildReport,
  renderReport,
  reportMod,
  searchRegistry,
  searchRegistryOnline,
  searchRegistryToText,
  listApiMappings,
  listHookCatalog,
  listHookMappings,
  hookMappingSource,
  matchHooksByCounterpart,
  ENV_PROBE_SCHEMA_VERSION,
  VINEFLOWER_MIN_JAVA_MAJOR,
  parseJavaVersion,
  RESULT_SCHEMA_VERSION,
  INSPECTION_KIND,
  CLASSIFICATION_KIND,
  EXTRACTION_KIND,
  PARITY_COMPARISON_KIND,
  SEARCH_KIND,
  probeHorizonEnv,
  probeHorizonEnvToText,
  DATAPACK_SCHEMA_VERSION,
  DATAPACK_INSPECTION_KIND,
  DATAPACK_CLASSIFICATION_KIND,
  DATAPACK_CLI_KIND,
  DATAPACK_TARGET_PACK_FORMAT,
  inspectDataPack,
  classifyDataPack,
  runHorizonDatapackUpgrade,
  DATAPACK_UPGRADE_KIND,
  upgradePackMcmetaJson,
  upgradeNoiseJson,
  upgradeDensityFunctionJson,
  upgradeNoiseSettingsJson,
  upgradeBlockStateJson,
  upgradeCarverJson,
  upgradeFeatureJson,
  upgradePlacedFeatureJson,
  upgradeBiomeJson,
  upgradeStructureJson,
  upgradeDimensionTypeJson,
  renderDatapackUpgradeMarkdown,
  upgradeDataPack,
  MCFUNCTION_AUDIT_KIND,
  parseMcfunction,
  migrateMcfunction,
  auditDataPackFunctions,
  resolveDataHome,
  runHorizonModCommand,
  runHorizonLauncherCommand,
  buildEvidenceToText,
  BUILD_ACTIONS,
  BUILD_STATUSES,
  BUILD_OUTPUT_LIMITS,
  LAUNCHER_ACTIONS,
  LAUNCHER_EVIDENCE_KIND,
  validateHmodLayout,
  hmodInstallTarget,
  HMOD_LAYOUT_KIND,
  HMOD_LAYOUT_SCHEMA_VERSION,
  readWasmSections,
  LIBRARY_PACKAGE_PREFIXES,
  isLibraryPackage,
  MODPACK_TRIAGE_KIND,
  MODPACK_TRIAGE_SCHEMA_VERSION,
  triageModpack,
  modpackTriageToMarkdown,
  SCAFFOLD_KIND,
  SCAFFOLD_SCHEMA_VERSION,
  SCAFFOLD_KINDS,
  scaffoldPort,
  DATA_MIGRATION_KIND,
  DATA_MIGRATION_SCHEMA_VERSION,
  TRANSPILE_KIND,
  TRANSPILE_GATE_KIND,
  DECOMPILE_GATE_KIND,
  TRANSPILE_SCHEMA_VERSION,
  TRANSPILE_USAGES,
  TRANSPILE_TARGETS,
  RESTRICTIVE_LICENSE_TIERS,
  RESPONSIBILITY_DISCLAIMER,
  PRIVATE_ONLY_DISCLAIMER,
  AST_IR_SCHEMA_VERSION,
  PARSER_BACKENDS,
  TREE_SITTER_LIMITS,
  SYMBOL_TABLE_SCHEMA_VERSION,
  KNOWN_EXTERNAL_TYPES,
  buildSymbolTable,
  resolveSymbol,
  classifyInheritance,
  translateExpression,
  translateMethodBody,
  renderPojoImplRs,
  estimateStatementsTokenSavings,
  REGISTRY_LOWERING_SCHEMA_VERSION,
  REGISTRY_FOLDER_MAP,
  parsePropertiesBuilder,
  extractRegistryEntries,
  extractClassOverrides,
  lowerRegistries,
  API_LOWERING_SCHEMA_VERSION,
  extractConfigSchemas,
  extractNetworkingPayloads,
  extractBrigadierCommands,
  extractKeyMappings,
  lowerApis,
  MIXIN_LOWERING_SCHEMA_VERSION,
  lookupHookInCatalog,
  parseDetailedMixins,
  validateNativeMixinSection,
  lowerMixins,
  tokenizeModSource,
  parseGenericType,
  runTreeSitterAdapter,
  parseModSourceFile,
  evaluateTranspileGate,
  evaluateDecompileGate,
  transpileMod,
  transpileToText,
  DATA_MIGRATION_RULES,
  migrateData,
  dataMigrationToText,
  scaffoldToText,
  WASM_SECTION_NAMES,
  DECOMPILE_SCHEMA_VERSION,
  DECOMPILE_KIND,
  DECOMPILE_BACKENDS,
  DECOMPILE_LIMITS,
  decompileMod,
  decompileToText,
  REMAP_SCHEMA_VERSION,
  REMAP_KIND,
  REMAP_BACKENDS,
  REMAP_LIMITS,
  detectObfuscationNamespace,
  remapModJar,
  SHADER_INSPECTION_SCHEMA_VERSION,
  SHADER_INSPECTION_KIND,
  SHADER_CLASSIFICATION_KIND,
  SHADER_INCLUDE_MAX_DEPTH,
  inspectShaderPack,
  classifyShaderPack,
  RESOURCEPACK_SCHEMA_VERSION,
  RESOURCEPACK_INSPECTION_KIND,
  RESOURCEPACK_CLASSIFICATION_KIND,
  RESOURCEPACK_BUDGET_KIND,
  RESOURCEPACK_LIMITS,
  HORIZON_RESOURCEPACK_COMPATIBILITY,
  inspectResourcePack,
  classifyResourcePack,
  checkResourcePackPath,
  readPngDimensions,
  readOggVorbisInfo,
  validateResourcePackBudgets,
  RESOURCEPACK_MIGRATION_SCHEMA_VERSION,
  RESOURCEPACK_MIGRATION_KIND,
  migrateResourcePack,
  resourcepackMigrationToText,
  RESOURCEPACK_SHADER_AUDIT_SCHEMA_VERSION,
  RESOURCEPACK_SHADER_AUDIT_KIND,
  auditResourcePackShaders,
  HSHADER_LAYOUT_SCHEMA_VERSION,
  HSHADER_LAYOUT_KIND,
  HSHADER_LIMITS,
  validateHshaderLayout,
  hshaderLayoutToText,
  runHorizonShaderCommand,
  sanitizeWgslOptionId,
  expandShaderIncludes,
  evaluatePreprocessorConditionals,
  parseLangFile,
  extractShaderOptions,
  parseBlockProperties,
  convertShaderPropertiesToManifest,
  IRIS_UNIFORM_TO_HORIZON,
  mapIrisProgramToStage,
  translateGlslToHorizonWgsl,
  runOptionalNagaBackend,
  convertShaderPack,
  MC_ERA_SCHEMA_VERSION,
  MC_ERAS,
  detectMinecraftEra,
  resolveTargetVersion,
  planVersionUpgradeHops,
  isStableVersion,
  compareMcVersions,
  MAPPINGS_PARSER_SCHEMA_VERSION,
  MAPPING_PROVENANCE_TAGS,
  parseSrgMappings,
  parseTsrgMappings,
  parseTinyMappings,
  parseProguardMappings,
  parseMcpCsvMappings,
  mergeSymbolIndexes,
  remapSourceSymbols,
  MC_ID_UPGRADE_SCHEMA_VERSION,
  upgradeBlockId,
  upgradeItemId,
  upgradeEntityId,
  upgradeBiomeId,
  upgradeOreDictToTag,
  upgradeIdentifierMap,
  MC_DATA_UPGRADE_SCHEMA_VERSION,
  convertItemNbtToComponents,
  upgradeLegacyLangFile,
  upgradeLegacyRecipeJson,
  upgradeLegacyLootTableJson,
  upgradeModDataTree,
  MC_API_UPGRADE_SCHEMA_VERSION,
  rewriteLegacyJavaSource,
  upgradeLegacyModSources,
  MC_UPGRADE_HANDOFF_SCHEMA_VERSION,
  MC_UPGRADE_HANDOFF_KIND,
  buildHistoricalUpgradeHandoff,
  evaluateHistoricalHandoffProgress,
} from '../src/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'sample-mod');
const JAR = path.join(ROOT, 'test', 'fixtures', 'samplecraft-1.2.3.jar');
const LOADERS = path.join(ROOT, 'test', 'fixtures', 'loaders');
const REGISTRY = path.join(ROOT, 'test', 'fixtures', 'registry', 'index.json');

function tempDir(t, prefix = 'hzk-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function writeMockLauncher(dir, body) {
  const file = path.join(dir, 'horizon-launcher');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  return file;
}

function makeFabricManifest(id, name = id) {
  return JSON.stringify({
    schemaVersion: 1,
    id,
    version: '1.0.0',
    name,
    license: 'MIT',
    environment: '*',
    entrypoints: {},
  }, null, 2);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function patchZipDeclaredSize(buffer, uncompressedSize) {
  const copy = Buffer.from(buffer);
  for (let i = 0; i <= copy.length - 4; i += 1) {
    if (copy.readUInt32LE(i) !== 0x02014b50) continue;
    copy.writeUInt32LE(uncompressedSize, i + 24);
    return copy;
  }
  throw new Error('zip central directory not found');
}

// Minimal zip writer, so malicious or unusual entries can be built without
// checking real archives into the repository. Entries are stored by default,
// and `method`, `flags`, `crc`, `compressed`, `centralUncompressedSize`,
// `centralCompressedSize` and `zip64Extra` let a test write an entry that a
// well-formed archive would not contain.
function makeZip(file, entries, options = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data ?? '');
    const method = entry.method ?? 0;
    const flags = entry.flags ?? 0;
    const compressed = entry.compressed ?? (method === 8 ? zlib.deflateRawSync(data) : data);
    const crc = entry.crc ?? crc32(data);
    const extra = entry.zip64Extra ? Buffer.from([0x01, 0x00, 0x00, 0x00]) : Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(flags & 0x8 ? 0 : crc, 14);
    local.writeUInt32LE(flags & 0x8 ? 0 : compressed.length, 18);
    local.writeUInt32LE(flags & 0x8 ? 0 : data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const descriptor = Buffer.alloc(flags & 0x8 ? 16 : 0);
    if (flags & 0x8) {
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(compressed.length, 8);
      descriptor.writeUInt32LE(data.length, 12);
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.centralCompressedSize ?? compressed.length, 20);
    central.writeUInt32LE(entry.centralUncompressedSize ?? data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(((entry.mode ?? 0o100644) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed, descriptor);
    centrals.push(central, name, extra);
    offset += local.length + name.length + compressed.length + descriptor.length;
  }
  const directory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(options.diskNumber ?? 0, 4);
  eocd.writeUInt16LE(options.directoryDisk ?? 0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, directory, eocd]));
  return file;
}

// Point os.tmpdir() at a scratch directory so cleanup after a failure can be
// asserted without racing other test files over the shared system temp dir.
function useScratchTmp(t) {
  const scratch = path.join(tempDir(t), 'scratch');
  fs.mkdirSync(scratch, { recursive: true });
  const keys = ['TMPDIR', 'TMP', 'TEMP'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) process.env[key] = scratch;
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  return scratch;
}

function withPath(t, value) {
  const saved = process.env.PATH;
  process.env.PATH = value;
  t.after(() => {
    if (saved === undefined) delete process.env.PATH;
    else process.env.PATH = saved;
  });
}

test('inspectMod reads a Java fixture directory deterministically', () => {
  const first = inspectMod(FIXTURE);
  const second = inspectMod(FIXTURE);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(first.sourceType, 'directory');
  assert.equal(first.metadata.loader, 'fabric');
  assert.equal(first.metadata.id, 'samplecraft');
  assert.equal(first.metadata.name, 'SampleCraft');
  assert.equal(first.metadata.license, 'MIT');
  assert.equal(first.metadata.manifestPath, 'fabric.mod.json');
  assert.equal(first.resourceRoot, 'src/main/resources');
  assert.equal(first.mixins.length, 1);
  assert.equal(first.mixins[0].mixins.length, 2);
  assert.equal(first.content.assets.total, 2);
  assert.equal(first.content.data.total, 2);
  assert.equal(first.source.javaFiles, 6);
  assert.equal(first.source.kotlinFiles, 0);
  assert.ok(first.source.events.some((event) => event.kind === 'entrypoint'));
  assert.ok(first.source.events.some((event) => event.kind === 'fabric-event'));
  assert.ok(first.source.events.some((event) => event.kind === 'registry'));
  assert.ok(first.source.events.some((event) => event.kind === 'command'));
  assert.ok(first.source.events.some((event) => event.kind === 'network'));
  assert.ok(first.source.events.some((event) => event.kind === 'render'));
});

test('inspectMod reads a jar archive without leaking temp paths', () => {
  const result = inspectMod(JAR);
  assert.equal(result.sourceType, 'archive');
  assert.equal(result.metadata.loader, 'fabric');
  assert.equal(result.metadata.id, 'samplecraft');
  assert.equal(result.metadata.manifestPath, 'fabric.mod.json');
  assert.equal(result.source.javaFiles, 0);
  assert.equal(result.classes.total, 1);
  assert.equal(result.content.assets.total, 2);
  assert.equal(result.content.data.total, 2);
  assert.ok(!JSON.stringify(result).includes(path.join(os.tmpdir(), 'horizon-port-')));
});

test('readModMetadata recognizes legacy Forge, Rift and LiteLoader below modern loaders (#245)', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'mcmod.info', JSON.stringify([
    { modid: 'legacyforge', name: 'Legacy Forge Sample', version: '2.0.0', mcversion: '1.12.2' },
  ]));
  writeFile(dir, 'litemod.json', JSON.stringify({
    id: 'liteloadersample', name: 'LiteLoader Sample', version: '1.2.0', mcversion: '1.12.2',
  }));
  const meta = readModMetadata(dir);
  assert.equal(meta.loader, 'forge-legacy');
  assert.equal(meta.id, 'legacyforge');
  assert.equal(meta.version, '2.0.0');
  assert.deepEqual(meta.depends, { minecraft: '1.12.2' });
  assert.deepEqual(meta.manifests, [
    { loader: 'forge-legacy', path: 'mcmod.info', id: 'legacyforge', version: '2.0.0' },
    { loader: 'liteloader', path: 'litemod.json', id: 'liteloadersample', version: '1.2.0' },
  ]);
  assert.deepEqual(meta.conflicts.map((c) => c.field), ['id', 'version']);

  // Adding a modern manifest keeps the modern loader as primary.
  writeFile(dir, 'fabric.mod.json', JSON.stringify({
    schemaVersion: 1, id: 'modern', version: '3.0.0',
  }));
  assert.equal(readModMetadata(dir).loader, 'fabric');
});

function buildSyntheticAnnotatedClass({
  major = 52,
  thisClass = 'com/example/LegacyMod',
  superClass = 'java/lang/Object',
  annotations = [],
} = {}) {
  const utf8Entries = [];
  const utf8Index = new Map();
  const addUtf8 = (s) => {
    if (utf8Index.has(s)) return utf8Index.get(s);
    utf8Entries.push(s);
    const idx = utf8Entries.length;
    utf8Index.set(s, idx);
    return idx;
  };
  const classEntries = [];
  const addClass = (internal) => {
    const nameIdx = addUtf8(internal);
    classEntries.push(nameIdx);
    return nameIdx;
  };
  const thisNameIdx = addClass(thisClass);
  const superNameIdx = addClass(superClass);
  const rvaNameIdx = annotations.length ? addUtf8('RuntimeVisibleAnnotations') : null;
  const encodedAnns = annotations.map((ann) => ({
    typeIdx: addUtf8(ann.type),
    pairs: Object.entries(ann.elements ?? {}).map(([k, v]) => ({
      keyIdx: addUtf8(k),
      valIdx: addUtf8(String(v)),
    })),
  }));

  const parts = [];
  const u1 = (v) => parts.push(Buffer.from([v & 0xff]));
  const u2 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); parts.push(b); };
  const u4 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); parts.push(b); };

  u4(0xcafebabe);
  u2(0); // minor
  u2(major);
  const cpCount = 1 + utf8Entries.length + classEntries.length;
  u2(cpCount);
  for (const s of utf8Entries) {
    const raw = Buffer.from(s, 'utf8');
    u1(1);
    u2(raw.length);
    parts.push(raw);
  }
  const classBase = 1 + utf8Entries.length;
  for (const nameIdx of classEntries) {
    u1(7);
    u2(nameIdx);
  }
  void thisNameIdx;
  void superNameIdx;
  u2(0x0021); // ACC_PUBLIC | ACC_SUPER
  u2(classBase); // this_class
  u2(classBase + 1); // super_class
  u2(0); // interfaces
  u2(0); // fields
  u2(0); // methods

  if (encodedAnns.length) {
    const annBufs = [];
    const ab2 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); annBufs.push(b); };
    ab2(encodedAnns.length);
    for (const ann of encodedAnns) {
      ab2(ann.typeIdx);
      ab2(ann.pairs.length);
      for (const p of ann.pairs) {
        ab2(p.keyIdx);
        annBufs.push(Buffer.from([0x73])); // 's' (string)
        ab2(p.valIdx);
      }
    }
    const rvaBody = Buffer.concat(annBufs);
    u2(1); // attributes_count
    u2(rvaNameIdx);
    u4(rvaBody.length);
    parts.push(rvaBody);
  } else {
    u2(0);
  }
  return Buffer.concat(parts);
}

test('readModMetadata parses mcmod.info v2, placeholder warnings, _at.cfg, @Mod fallback, riftmod.json, .litemod and malformed JSON (#245)', (t) => {
  // mcmod.info modListVersion 2 + placeholder + access transformer
  const v2Dir = tempDir(t);
  writeFile(v2Dir, 'mcmod.info', JSON.stringify({
    modListVersion: 2,
    modList: [{
      modid: 'v2mod',
      name: 'V2 Legacy',
      version: '${version}',
      mcversion: '1.7.10',
      requiredMods: ['forge'],
      dependencies: ['otherlib'],
    }],
  }));
  writeFile(v2Dir, 'META-INF/v2mod_at.cfg', 'public net.minecraft.block.Block field_1\n');
  const v2 = readModMetadata(v2Dir);
  assert.equal(v2.loader, 'forge-legacy');
  assert.equal(v2.id, 'v2mod');
  assert.equal(v2.version, '${version}');
  assert.equal(v2.accessTransformer, 'META-INF/v2mod_at.cfg');
  assert.deepEqual(v2.depends, { forge: '*', minecraft: '1.7.10', otherlib: '*' });
  assert.ok(v2.manifestWarnings.some((w) => w.includes('${version}')));

  // Annotation-only Legacy Forge JAR fallback
  const annDir = tempDir(t);
  fs.mkdirSync(path.join(annDir, 'com/example'), { recursive: true });
  fs.writeFileSync(path.join(annDir, 'com/example/LegacyMod.class'), buildSyntheticAnnotatedClass({
    annotations: [{
      type: 'Lcpw/mods/fml/common/Mod;',
      elements: { modid: 'annmod', name: 'Annotated Mod', version: '1.0.2', acceptedMinecraftVersions: '[1.7.10]' },
    }],
  }));
  const annMeta = readModMetadata(annDir);
  assert.equal(annMeta.loader, 'forge-legacy');
  assert.equal(annMeta.id, 'annmod');
  assert.equal(annMeta.version, '1.0.2');
  assert.deepEqual(annMeta.depends, { minecraft: '[1.7.10]' });

  // Rift manifest
  const riftDir = tempDir(t);
  writeFile(riftDir, 'riftmod.json', JSON.stringify({
    id: 'riftsample',
    name: 'Rift Sample',
    version: '0.4.0',
    mixins: ['mixins.rift.json'],
    listeners: ['com.example.RiftListener'],
  }));
  const rift = readModMetadata(riftDir);
  assert.equal(rift.loader, 'rift');
  assert.equal(rift.id, 'riftsample');
  assert.deepEqual(rift.mixinConfigs, ['mixins.rift.json']);
  assert.deepEqual(rift.entrypoints, { rift: ['com.example.RiftListener'] });

  // LiteLoader .litemod archive
  const liteSrc = tempDir(t);
  writeFile(liteSrc, 'litemod.json', JSON.stringify({
    name: 'litesample',
    mcversion: '1.12.2',
    revision: '5',
    mixinConfigs: ['mixins.lite.json'],
    classTransformerClasses: ['com.example.LiteTransformer'],
  }));
  const liteArchive = path.join(tempDir(t), 'sample.litemod');
  makeZip(liteArchive, [
    { name: 'litemod.json', data: fs.readFileSync(path.join(liteSrc, 'litemod.json')) },
  ]);
  const lite = inspectMod(liteArchive);
  assert.equal(lite.metadata.loader, 'liteloader');
  assert.equal(lite.metadata.id, 'litesample');
  assert.equal(lite.metadata.version, '5');
  assert.deepEqual(lite.metadata.mixinConfigs, ['mixins.lite.json']);
  assert.deepEqual(lite.metadata.classTransformers, ['com.example.LiteTransformer']);

  // Malformed JSON fails closed into manifestErrors
  const badDir = tempDir(t);
  writeFile(badDir, 'mcmod.info', '{ invalid json');
  const bad = readModMetadata(badDir);
  assert.equal(bad.loader, 'forge-legacy');
  assert.equal(bad.id, null);
  assert.ok(bad.manifestErrors.some((e) => e.includes('mcmod.info')));
});

test('readModMetadata detects BaseMod, base-edit jars, Legacy Fabric/Ornithe/Babric, Sponge, Paper and Bukkit (#246)', (t) => {
  // Risugami ModLoader (mod_*.class extending BaseMod)
  const mlDir = tempDir(t);
  fs.writeFileSync(path.join(mlDir, 'mod_Sample.class'), buildSyntheticAnnotatedClass({
    major: 50,
    thisClass: 'mod_Sample',
    superClass: 'BaseMod',
  }));
  const ml = readModMetadata(mlDir);
  assert.equal(ml.loader, 'risugami-modloader');
  assert.equal(ml.id, 'mod_sample');
  assert.deepEqual(ml.entrypoints, { modloader: ['mod_Sample'] });

  // Base-edit jar mod (obfuscated root class, no manifest)
  const beDir = tempDir(t);
  fs.writeFileSync(path.join(beDir, 'ab.class'), buildSyntheticAnnotatedClass({
    major: 49,
    thisClass: 'ab',
    superClass: 'java/lang/Object',
  }));
  const be = readModMetadata(beDir);
  assert.equal(be.loader, 'base-edit-jar');
  assert.ok(be.manifestWarnings.some((w) => w.includes('clean-room')));

  // Legacy Fabric / Ornithe / Babric subFlavor markers
  const babricDir = tempDir(t);
  writeFile(babricDir, 'fabric.mod.json', JSON.stringify({
    schemaVersion: 1, id: 'babricsample', version: '1.0.0', depends: { minecraft: 'b1.7.3', stationapi: '*' },
  }));
  assert.equal(readModMetadata(babricDir).subFlavor, 'babric');

  const ornitheDir = tempDir(t);
  writeFile(ornitheDir, 'fabric.mod.json', JSON.stringify({
    schemaVersion: 1, id: 'ornithesample', version: '1.0.0', depends: { minecraft: '1.8.9', osl: '>=0.5.0' },
  }));
  assert.equal(readModMetadata(ornitheDir).subFlavor, 'ornithe');

  const legacyFabDir = tempDir(t);
  writeFile(legacyFabDir, 'fabric.mod.json', JSON.stringify({
    schemaVersion: 1, id: 'lfab', version: '1.0.0', depends: { minecraft: '1.12.2' },
  }));
  assert.equal(readModMetadata(legacyFabDir).subFlavor, 'legacy-fabric');

  // Sponge plugin metadata
  const spongeDir = tempDir(t);
  writeFile(spongeDir, 'META-INF/sponge_plugins.json', JSON.stringify({
    loader: { name: 'java_plain', version: '1.0' },
    license: 'MIT',
    plugins: [{
      id: 'spongesample',
      name: 'Sponge Sample',
      version: '2.1.0',
      entrypoint: 'com.example.SpongePlugin',
      dependencies: [
        { id: 'spongeapi', version: '8.0.0', optional: false },
        { id: 'economy', version: '1.0.0', optional: true },
      ],
    }],
  }));
  const sponge = readModMetadata(spongeDir);
  assert.equal(sponge.loader, 'sponge');
  assert.equal(sponge.id, 'spongesample');
  assert.equal(sponge.side, 'server');
  assert.deepEqual(sponge.depends, { spongeapi: '8.0.0' });
  assert.deepEqual(sponge.recommends, { economy: '1.0.0' });

  // Bukkit plugin.yml with commands, permissions and dependencies
  const bukkitDir = tempDir(t);
  writeFile(bukkitDir, 'plugin.yml', [
    'name: BukkitSample',
    'version: "1.4.0"',
    'main: com.example.BukkitPlugin',
    'api-version: "1.20"',
    'depend: [Vault]',
    'softdepend:',
    '  - PlaceholderAPI',
    'commands:',
    '  sample:',
    '    description: Run sample command',
    'permissions:',
    '  sample.use:',
    '    default: true',
  ].join('\n'));
  const bukkit = readModMetadata(bukkitDir);
  assert.equal(bukkit.loader, 'bukkit');
  assert.equal(bukkit.id, 'bukkitsample');
  assert.equal(bukkit.side, 'server');
  assert.deepEqual(bukkit.depends, { Vault: '*', minecraft: '1.20' });
  assert.deepEqual(bukkit.recommends, { PlaceholderAPI: '*' });
  assert.deepEqual(bukkit.pluginCommands, ['sample']);
  assert.deepEqual(bukkit.pluginPermissions, ['sample.use']);

  // Paper paper-plugin.yml with nested dependencies and unsupported YAML feature warning
  const paperDir = tempDir(t);
  writeFile(paperDir, 'paper-plugin.yml', [
    'name: PaperSample',
    'version: 3.0.0',
    'main: com.example.PaperPlugin',
    'bootstrapper: com.example.PaperBoot',
    'api-version: "1.21"',
    'dependencies:',
    '  server:',
    '    LuckPerms:',
    '      required: true',
    '    Vault:',
    '      required: false',
    'bad_alias: *missing',
  ].join('\n'));
  const paper = readModMetadata(paperDir);
  assert.equal(paper.loader, 'paper');
  assert.equal(paper.id, 'papersample');
  assert.equal(paper.side, 'server');
  assert.deepEqual(paper.entrypoints, {
    main: ['com.example.PaperPlugin'],
    bootstrapper: ['com.example.PaperBoot'],
  });
  assert.deepEqual(paper.depends, { LuckPerms: '*', minecraft: '1.21' });
  assert.deepEqual(paper.recommends, { Vault: '*' });
  assert.ok(paper.manifestWarnings.some((w) => w.includes('anchor/alias')));
});

test('legacy loaders map, classify and lower with replace-eol policy and target version resolution (#248)', (t) => {
  // Legacy Forge 1.12.2 with OreDictionary, GameRegistry, SimpleNetworkWrapper, CommandBase
  const lfDir = tempDir(t);
  writeFile(lfDir, 'mcmod.info', JSON.stringify([
    { modid: 'lfmod', name: 'Legacy Forge Mod', version: '1.0.0', mcversion: '1.12.2' },
  ]));
  writeFile(lfDir, 'src/main/java/com/example/LfMod.java', [
    'import cpw.mods.fml.common.Mod;',
    'import cpw.mods.fml.common.registry.GameRegistry;',
    'import net.minecraftforge.oredict.OreDictionary;',
    'public class LfMod {',
    '  public void init() {',
    '    OreDictionary.registerOre("ingotCopper", null);',
    '    GameRegistry.registerBlock(200, "copper_block");',
    '    GameRegistry.addRecipe(null);',
    '  }',
    '}',
  ].join('\n'));
  const lfIns = inspectMod(lfDir);
  const lfMap = mapJavaToHorizon(lfIns);
  assert.ok(lfMap.mappings.some((m) => m.id === 'forge-legacy-api'));
  const lfCls = classifyInspection(lfIns, lfMap);
  assert.equal(lfCls.classification, 'Partly');
  const lfLower = lowerLegacyLoaderMod(lfIns, [fs.readFileSync(path.join(lfDir, 'src/main/java/com/example/LfMod.java'), 'utf8')]);
  assert.equal(lfLower.eolPolicy, 'replace-eol');
  assert.ok(lfLower.droppedShims.includes('cpw.mods.fml.common.Mod'));
  assert.ok(lfLower.emittedTargets.includes('data/<id>/horizon/'));
  assert.ok(lfLower.emittedTargets.includes('Parts'));
  assert.ok(lfLower.generatedIds.some((g) => g.numericId === 200 && g.generatedId === 'lfmod:copper_block'));
  assert.ok(lfLower.files['horizon-mod.toml'].includes('horizon = "'));

  // LiteLoader with classTransformerClasses triggers coremod-asm blocker
  const llDir = tempDir(t);
  writeFile(llDir, 'litemod.json', JSON.stringify({
    name: 'llmod', mcversion: '1.12.2', revision: '2', classTransformerClasses: ['com.example.Tx'],
  }));
  const llIns = inspectMod(llDir);
  const llMap = mapJavaToHorizon(llIns);
  assert.ok(llMap.mappings.some((m) => m.id === 'liteloader-api'));
  assert.ok(llMap.mappings.some((m) => m.id === 'coremod-asm'));
  assert.equal(classifyInspection(llIns, llMap).classification, "Doesn't-run");

  // Rift maps to rift-api and lowers cleanly
  const riftDir = tempDir(t);
  writeFile(riftDir, 'riftmod.json', JSON.stringify({ id: 'riftmod', name: 'Rift Mod', version: '0.1.0' }));
  const riftIns = inspectMod(riftDir);
  assert.ok(mapJavaToHorizon(riftIns).mappings.some((m) => m.id === 'rift-api'));
  assert.equal(classifyInspection(riftIns).classification, 'Partly');

  // Risugami ModLoader maps to risugami-modloader-api
  const mlDir = tempDir(t);
  fs.writeFileSync(path.join(mlDir, 'mod_Test.class'), buildSyntheticAnnotatedClass({
    major: 50, thisClass: 'mod_Test', superClass: 'BaseMod',
  }));
  const mlIns = inspectMod(mlDir);
  assert.ok(mapJavaToHorizon(mlIns).mappings.some((m) => m.id === 'risugami-modloader-api'));
  assert.equal(classifyInspection(mlIns).classification, 'Partly');

  // Base-edit jar is blocking Doesn't-run
  const beDir = tempDir(t);
  fs.writeFileSync(path.join(beDir, 'a.class'), buildSyntheticAnnotatedClass({
    major: 49, thisClass: 'a', superClass: 'java/lang/Object',
  }));
  const beIns = inspectMod(beDir);
  assert.ok(mapJavaToHorizon(beIns).mappings.some((m) => m.id === 'base-edit-jar' && m.blocking));
  assert.equal(classifyInspection(beIns).classification, "Doesn't-run");
  const beLower = lowerLegacyLoaderMod(beIns, []);
  assert.deepEqual(beLower.files, {});
  assert.ok(beLower.portingNotes.some((n) => n.includes('clean-room')));
});

test('Bukkit, Paper and Sponge plugins map verified paper counterparts, flag NMS and emit side=server (#249)', (t) => {
  // Bukkit plugin with verified Paper counterpart event, scheduler, config, command and Vault dep
  const bukkitDir = tempDir(t);
  writeFile(bukkitDir, 'plugin.yml', [
    'name: ServerDemo',
    'version: "1.0.0"',
    'main: com.example.ServerDemo',
    'api-version: "1.20"',
    'depend: [Vault]',
    'commands:',
    '  demo:',
    '    description: Demo command',
  ].join('\n'));
  writeFile(bukkitDir, 'src/main/java/com/example/ServerDemo.java', [
    'import org.bukkit.plugin.java.JavaPlugin;',
    'import org.bukkit.event.EventHandler;',
    'import org.bukkit.event.entity.EntityTameEvent;',
    'import org.bukkit.scheduler.BukkitScheduler;',
    'import org.bukkit.configuration.file.FileConfiguration;',
    'public class ServerDemo extends JavaPlugin {',
    '  @EventHandler public void onTame(EntityTameEvent e) {}',
    '  public void setup(BukkitScheduler s) { FileConfiguration cfg = getConfig(); }',
    '}',
  ].join('\n'));
  const bkIns = inspectMod(bukkitDir);
  const bkMap = mapJavaToHorizon(bkIns);
  const bkEntry = bkMap.mappings.find((m) => m.id === 'bukkit-paper-events');
  assert.ok(bkEntry);
  assert.ok((bkEntry.hookMatches ?? []).some((h) => h.name === 'animal_tame'));
  const bkSrc = fs.readFileSync(path.join(bukkitDir, 'src/main/java/com/example/ServerDemo.java'), 'utf8');
  const bkLower = lowerLegacyLoaderMod(bkIns, [bkSrc]);
  assert.ok(bkLower.files['horizon-mod.toml'].includes('side = "server"'));
  assert.ok(bkLower.emittedTargets.includes('#[command]'));
  assert.ok(bkLower.emittedTargets.includes('delayed-tasks'));
  assert.ok(bkLower.emittedTargets.includes('register_configs'));
  assert.ok(bkLower.paperHookMatches.some((h) => h.name === 'animal_tame'));
  assert.ok(bkLower.portingNotes.some((n) => n.includes('Vault/LuckPerms')));

  // Paper plugin accessing CraftBukkit / NMS flags jvm-internals blocker
  const nmsDir = tempDir(t);
  writeFile(nmsDir, 'paper-plugin.yml', [
    'name: NmsDemo',
    'version: "2.0.0"',
    'main: com.example.NmsDemo',
    'api-version: "1.21"',
  ].join('\n'));
  writeFile(nmsDir, 'src/main/java/com/example/NmsDemo.java', [
    'import net.minecraft.server.v1_20_R3.EntityPlayer;',
    'import org.bukkit.craftbukkit.v1_20_R3.entity.CraftPlayer;',
    'public class NmsDemo {}',
  ].join('\n'));
  const nmsIns = inspectMod(nmsDir);
  const nmsMap = mapJavaToHorizon(nmsIns);
  assert.ok(nmsMap.mappings.some((m) => m.id === 'jvm-internals' && m.blocking));
  assert.equal(classifyInspection(nmsIns, nmsMap).classification, "Doesn't-run");

  // Sponge plugin maps to sponge-events and lowers to side = "server"
  const spDir = tempDir(t);
  writeFile(spDir, 'META-INF/sponge_plugins.json', JSON.stringify({
    license: 'MIT',
    plugins: [{ id: 'spdemo', name: 'Sponge Demo', version: '1.0.0', entrypoint: 'com.example.SpDemo' }],
  }));
  const spIns = inspectMod(spDir);
  assert.ok(mapJavaToHorizon(spIns).mappings.some((m) => m.id === 'sponge-events'));
  assert.equal(classifyInspection(spIns).classification, 'Partly');
  const spLower = lowerLegacyLoaderMod(spIns, []);
  assert.ok(spLower.files['horizon-mod.toml'].includes('side = "server"'));
});

test('synthetic legacy-loader fixtures and legacy .litemod/coremods modpack triage (#251)', (t) => {
  const legacyRoot = path.join(path.dirname(LOADERS), 'legacy-loaders');
  const expected = [
    ['forge-legacy-1.12', 'forge-legacy', null, 'Partly'],
    ['liteloader-1.12', 'liteloader', null, 'Partly'],
    ['rift-1.13', 'rift', null, 'Partly'],
    ['babric-b1.7', 'fabric', 'babric', 'Works'],
    ['ornithe-1.8', 'fabric', 'ornithe', 'Works'],
    ['sponge-8', 'sponge', null, 'Partly'],
    ['paper-1.21', 'paper', null, 'Partly'],
    ['bukkit-1.20', 'bukkit', null, 'Partly'],
  ];
  for (const [dirName, loader, subFlavor, cls] of expected) {
    const ins = inspectMod(path.join(legacyRoot, dirName));
    assert.equal(ins.metadata.loader, loader, dirName);
    assert.equal(ins.metadata.subFlavor ?? null, subFlavor, dirName);
    assert.equal(classifyInspection(ins).classification, cls, dirName);
  }

  // Legacy modpack with minecraft/mods/*.litemod and coremods/*.jar
  const packDir = tempDir(t);
  fs.mkdirSync(path.join(packDir, 'minecraft/mods'), { recursive: true });
  fs.mkdirSync(path.join(packDir, 'coremods'), { recursive: true });
  makeZip(path.join(packDir, 'minecraft/mods/demo.litemod'), [
    { name: 'litemod.json', data: Buffer.from(JSON.stringify({ name: 'litepackmod', mcversion: '1.12.2', revision: '1' })) },
  ]);
  makeZip(path.join(packDir, 'coremods/legacycore.jar'), [
    { name: 'mcmod.info', data: Buffer.from(JSON.stringify([{ modid: 'legacycore', name: 'Legacy Core', version: '1.0', mcversion: '1.7.10' }])) },
  ]);
  const triage = triageModpack(packDir);
  assert.equal(triage.summary.total, 2);
  assert.equal(triage.summary.inspected, 2);
  assert.equal(triage.byLoader.liteloader, 1);
  assert.equal(triage.byLoader['forge-legacy'], 1);
  assert.ok(typeof triage.targetVersion === 'string' && triage.targetVersion.length > 0);
  assert.ok(Object.keys(triage.byEra).length >= 1);
});

test('buildLegacyLoaderHandoff enforces clean-room gate, byte budget and fail-closed progress (#264)', (t) => {
  // Forge coremod with ARR license in public mode: zero source slices included
  const arrDir = tempDir(t);
  writeFile(arrDir, 'mcmod.info', JSON.stringify([
    { modid: 'arrcore', name: 'ARR Core', version: '1.0.0', mcversion: '1.7.10', license: 'All Rights Reserved' },
  ]));
  writeFile(arrDir, 'META-INF/MANIFEST.MF', 'FMLCorePlugin: com.example.CorePlugin\n');
  const arrIns = inspectMod(arrDir);
  const arrHandoff = buildLegacyLoaderHandoff(arrIns, { modId: 'arrcore', targetVersion: '26.3', eolPolicy: 'replace-eol', portingNotes: [] });
  assert.equal(arrHandoff.cleanRoomOnly, true);
  assert.equal(arrHandoff.sourceSlicesIncluded, false);
  assert.ok(arrHandoff.items.some((i) => i.bucket === 'coremod-asm' && !('sourceRef' in i)));
  assert.ok(arrHandoff.items.some((i) => i.bucket === 'clean-room-black-box'));

  // Base-edit jar without vs with user-supplied vanilla JAR
  const beDir = tempDir(t);
  fs.writeFileSync(path.join(beDir, 'ab.class'), buildSyntheticAnnotatedClass({ major: 49, thisClass: 'ab', superClass: 'java/lang/Object' }));
  const beIns = inspectMod(beDir);
  const beNoVanilla = buildLegacyLoaderHandoff(beIns, {});
  assert.ok(beNoVanilla.items.find((i) => i.bucket === 'base-edit-jar').directive.includes('No matching vanilla JAR'));
  const beWithVanilla = buildLegacyLoaderHandoff(beIns, {}, { vanillaJarSupplied: true });
  assert.ok(beWithVanilla.items.find((i) => i.bucket === 'base-edit-jar').directive.includes('user-supplied local vanilla JAR'));

  // Paper NMS + Vault handoff buckets server-ecosystem and enforces byte budget truncation
  const bkIns = {
    metadata: { id: 'bk', loader: 'paper', license: 'MIT', coreMods: [], classTransformers: [] },
  };
  const bkLower = {
    modId: 'bk',
    targetVersion: '26.3',
    eolPolicy: 'replace-eol',
    paperHookMatches: [{ name: 'animal_tame' }],
    portingNotes: [
      'Permission/economy plugin integration (Vault/LuckPerms) has no 1:1 Horizon counterpart and requires manual redesign.',
      'CraftBukkit/NMS internal access flagged as jvm-internals; rewrite against Horizon server APIs.',
    ],
  };
  const bkFull = buildLegacyLoaderHandoff(bkIns, bkLower);
  assert.equal(bkFull.sourceSlicesIncluded, true);
  assert.equal(bkFull.items.filter((i) => i.bucket === 'server-ecosystem').length, 2);
  const bkTight = buildLegacyLoaderHandoff(bkIns, bkLower, { maxBytes: 420 });
  assert.equal(bkTight.truncated, true);
  assert.ok(bkTight.droppedItemsCount > 0);

  // Progress evaluation stays fail-closed (parityAchieved: false)
  const ws = tempDir(t);
  writeFile(ws, 'horizon-mod.toml', 'id = "bk"\nversion = "0.1.0"\napi = "0.2"\n');
  const handoffPath = path.join(ws, 'LEGACY_LOADER_HANDOFF.json');
  fs.writeFileSync(handoffPath, `${JSON.stringify(bkFull, null, 2)}\n`);
  const before = evaluateLegacyLoaderHandoffProgress(handoffPath, ws);
  assert.equal(before.layoutValid, true);
  assert.equal(before.remainingItemsCount, 2);
  assert.equal(before.parityAchieved, false);
  writeFile(ws, 'LEGACY_HANDOFF_STATUS.json', JSON.stringify({ resolvedIds: [bkFull.items[0].id] }));
  const after = evaluateLegacyLoaderHandoffProgress(handoffPath, ws);
  assert.equal(after.resolvedItemsCount, 1);
  assert.equal(after.remainingItemsCount, 1);
  assert.equal(after.parityAchieved, false);
});

test('readModMetadata merges every manifest in a hybrid jar', () => {
  const hybrid = inspectMod(path.join(LOADERS, 'hybrid-fabric-forge-mod')).metadata;
  assert.equal(hybrid.loader, 'fabric');
  assert.equal(hybrid.manifestPath, 'fabric.mod.json');
  assert.equal(hybrid.id, 'hybridsample');
  assert.equal(hybrid.version, '1.0.0');
  assert.deepEqual(hybrid.manifests, [
    { loader: 'fabric', path: 'fabric.mod.json', id: 'hybridsample', version: '1.0.0' },
    { loader: 'forge', path: 'META-INF/mods.toml', id: 'hybridsample', version: '1.0.0' },
  ]);
  assert.deepEqual(hybrid.conflicts, []);
  assert.deepEqual(hybrid.depends, {
    fabricloader: '>=0.15.0',
    forge: '[47,)',
    minecraft: '[1.21,)',
    sharedlib: '>=2.0.0',
  });
  assert.deepEqual(hybrid.recommends, { 'fabric-api': '*', jei: '[15,)' });
  assert.deepEqual(hybrid.mixinConfigs, [
    'hybridsample.client.mixins.json',
    'hybridsample.forge.mixins.json',
    'hybridsample.mixins.json',
  ]);
});

test('readModMetadata picks the primary manifest in loader order', (t) => {
  const dir = tempDir(t);
  const manifests = [
    ['horizon-mod.toml', 'id = "priority"\nname = "Priority"\nversion = "1.0.0"\napi = "0.2"\n'],
    ['fabric.mod.json', JSON.stringify({ id: 'priority', version: '1.0.0' })],
    ['quilt.mod.json', JSON.stringify({ quilt_loader: { id: 'priority', version: '1.0.0' } })],
    ['META-INF/neoforge.mods.toml', '[[mods]]\nmodId = "priority"\nversion = "1.0.0"\n'],
    ['META-INF/mods.toml', '[[mods]]\nmodId = "priority"\nversion = "1.0.0"\n'],
  ];
  for (const [rel, body] of manifests) writeFile(dir, rel, body);
  const order = ['horizon', 'fabric', 'quilt', 'neoforge', 'forge'];
  assert.deepEqual(readModMetadata(dir).manifests.map((manifest) => manifest.loader), order);
  assert.equal(readModMetadata(dir).loader, 'horizon');
  for (let i = 0; i < manifests.length - 1; i += 1) {
    fs.rmSync(path.join(dir, manifests[i][0]));
    assert.equal(readModMetadata(dir).loader, order[i + 1]);
  }
});

test('readModMetadata reports id, version and dependency conflicts without dropping a manifest', () => {
  const meta = inspectMod(path.join(LOADERS, 'conflicting-id-mod')).metadata;
  assert.equal(meta.loader, 'fabric');
  assert.equal(meta.id, 'conflictfabric');
  assert.equal(meta.version, '1.0.0');
  assert.deepEqual(meta.manifests.map((manifest) => manifest.loader), ['fabric', 'forge']);
  const findConflict = (field, id) => meta.conflicts.find((entry) => entry.field === field && (id === undefined || entry.id === id));
  assert.deepEqual(findConflict('id').values.map((entry) => entry.value), ['conflictfabric', 'conflictforge']);
  assert.deepEqual(findConflict('version').values.map((entry) => entry.value), ['1.0.0', '2.0.0']);
  assert.deepEqual(findConflict('depends', 'minecraft').values.map((entry) => entry.value), ['>=1.21', '[1.21,)']);
  assert.deepEqual(findConflict('depends', 'sharedlib').values.map((entry) => entry.value), ['>=1.0.0', '>=2.0.0']);
  assert.deepEqual(meta.conflicts.map((entry) => `${entry.field}:${entry.id ?? ''}`), [
    'depends:minecraft',
    'depends:sharedlib',
    'id:',
    'version:',
  ]);
  assert.equal(meta.depends.minecraft, '>=1.21');
  assert.equal(meta.depends.sharedlib, '>=1.0.0');
  assert.equal(meta.depends.forge, '[47,)');
});

test('materialize extracts a valid synthetic archive and cleans up', (t) => {
  const dir = tempDir(t);
  const jar = makeZip(path.join(dir, 'valid.jar'), [
    { name: 'nested/file.txt', data: 'hello' },
    { name: 'top.txt', data: 'world' },
  ]);
  const mat = materialize(jar);
  assert.equal(mat.sourceType, 'archive');
  assert.equal(fs.readFileSync(path.join(mat.root, 'nested', 'file.txt'), 'utf8'), 'hello');
  const root = mat.root;
  mat.cleanup();
  assert.equal(fs.existsSync(root), false);
});

test('materialize rejects archive entries that escape the extraction directory', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const traversal = makeZip(path.join(dir, 'traversal.jar'), [
    { name: 'ok.txt', data: 'ok' },
    { name: '../escape.txt', data: 'owned' },
  ]);
  assert.throws(() => materialize(traversal), /escapes the extraction directory/);
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(fs.existsSync(path.join(dir, 'escape.txt')), false);

  const absolute = makeZip(path.join(dir, 'absolute.jar'), [{ name: '/abs.txt', data: 'x' }]);
  assert.throws(() => materialize(absolute), /absolute path/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize rejects symlink entries', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'symlink.jar'), [
    { name: 'link', data: '/etc/passwd', mode: 0o120777 },
  ]);
  assert.throws(() => materialize(jar), /symlink/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize enforces entry, per-entry and total size limits', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'limits.jar'), [
    { name: 'a.bin', data: Buffer.alloc(800) },
    { name: 'b.bin', data: Buffer.alloc(800) },
  ]);
  assert.throws(() => materialize(jar, { maxEntries: 1 }), /entry limit/);
  assert.throws(() => materialize(jar, { maxEntryBytes: 512 }), /per-entry limit/);
  assert.throws(() => materialize(jar, { maxTotalBytes: 1200 }), /total limit/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize extracts archives with an empty PATH and cleans up', (t) => {
  const scratch = useScratchTmp(t);
  withPath(t, '');
  const mat = materialize(JAR);
  assert.equal(mat.sourceType, 'archive');
  assert.ok(fs.existsSync(path.join(mat.root, 'fabric.mod.json')));
  const root = mat.root;
  mat.cleanup();
  assert.equal(fs.existsSync(root), false);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize inflates deflated entries, data descriptors and directory entries', (t) => {
  const dir = tempDir(t);
  const payload = 'deflated payload '.repeat(64);
  const jar = makeZip(path.join(dir, 'deflate.jar'), [
    { name: 'nested/deflated.txt', data: payload, method: 8 },
    { name: 'described.txt', data: 'descriptor', method: 8, flags: 0x8 },
    { name: 'empty.txt', data: '' },
    { name: 'folder/', data: '' },
  ]);
  const mat = materialize(jar);
  assert.equal(fs.readFileSync(path.join(mat.root, 'nested', 'deflated.txt'), 'utf8'), payload);
  assert.equal(fs.readFileSync(path.join(mat.root, 'described.txt'), 'utf8'), 'descriptor');
  assert.equal(fs.readFileSync(path.join(mat.root, 'empty.txt'), 'utf8'), '');
  assert.equal(fs.statSync(path.join(mat.root, 'folder')).isDirectory(), true);
  mat.cleanup();

  // A zero-byte entry that lands exactly on the total budget still extracts.
  const budget = makeZip(path.join(dir, 'budget.jar'), [
    { name: 'full.txt', data: 'abcd', method: 8 },
    { name: 'none.txt', data: '', method: 8 },
  ]);
  const limited = materialize(budget, { maxEntryBytes: 4, maxTotalBytes: 4 });
  assert.equal(fs.readFileSync(path.join(limited.root, 'full.txt'), 'utf8'), 'abcd');
  assert.equal(fs.readFileSync(path.join(limited.root, 'none.txt'), 'utf8'), '');
  limited.cleanup();
});

test('materialize rejects encrypted entries and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  for (const [label, flags] of [['encrypted.jar', 0x1], ['strong-encrypted.jar', 0x40]]) {
    const jar = makeZip(path.join(dir, label), [{ name: 'secret.txt', data: 'x', flags }]);
    assert.throws(() => materialize(jar), /Encrypted archive entries are not supported/);
    assert.deepEqual(fs.readdirSync(scratch), []);
  }
});

test('materialize rejects unsupported compression methods and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'method.jar'), [{ name: 'weird.txt', data: 'x', method: 12 }]);
  assert.throws(() => materialize(jar), /Unsupported zip compression method 12/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize rejects duplicate entry names and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const jar = makeZip(path.join(dir, 'duplicate.jar'), [
    { name: 'same.txt', data: 'first' },
    { name: 'same.txt', data: 'second' },
  ]);
  assert.throws(() => materialize(jar), /duplicate entry name/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize rejects bad CRCs, truncated deflate data and lying sizes', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);

  const badCrc = makeZip(path.join(dir, 'crc.jar'), [{ name: 'bad.txt', data: 'payload', crc: 0 }]);
  assert.throws(() => materialize(badCrc), /failed its CRC-32 check/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const compressed = zlib.deflateRawSync(Buffer.from('hello hello hello'));
  const truncated = makeZip(path.join(dir, 'truncated.jar'), [
    { name: 'cut.txt', data: 'hello hello hello', method: 8, compressed: compressed.subarray(0, compressed.length - 3) },
  ]);
  assert.throws(() => materialize(truncated), /Failed to inflate "cut\.txt"/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const lying = makeZip(path.join(dir, 'lying.jar'), [
    { name: 'lie.txt', data: 'x'.repeat(100), method: 8, centralUncompressedSize: 10 },
  ]);
  assert.throws(() => materialize(lying), /has 100 bytes but the central directory declares 10/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  // The output cap comes from the archive limits, so an entry that declares
  // little but inflates past the limit is stopped by maxOutputLength.
  const bomb = makeZip(path.join(dir, 'bomb.jar'), [
    { name: 'bomb.txt', data: 'x'.repeat(800), method: 8, centralUncompressedSize: 100 },
  ]);
  assert.throws(() => materialize(bomb, { maxEntryBytes: 200, maxTotalBytes: 200 }), /Failed to inflate "bomb\.txt"/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('materialize rejects ZIP64 and multi-disk archives and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);

  const sentinel = makeZip(path.join(dir, 'zip64-sentinel.jar'), [
    { name: 'a.txt', data: 'a', centralUncompressedSize: 0xffffffff },
  ]);
  assert.throws(() => materialize(sentinel), /ZIP64/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const extra = makeZip(path.join(dir, 'zip64-extra.jar'), [{ name: 'a.txt', data: 'a', zip64Extra: true }]);
  assert.throws(() => materialize(extra), /ZIP64/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const multiDisk = makeZip(path.join(dir, 'multi-disk.jar'), [{ name: 'a.txt', data: 'a' }], { diskNumber: 1 });
  assert.throws(() => materialize(multiDisk), /Multi-disk zip archives are not supported/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('inspectMod rejects malformed archives with a clear error and no temp leftovers', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const scratchBefore = fs.readdirSync(scratch);

  const tooSmall = path.join(dir, 'too-small.jar');
  fs.writeFileSync(tooSmall, 'not a zip');
  assert.throws(() => inspectMod(tooSmall), /Not a zip archive \(too small\)/);

  const noEocd = path.join(dir, 'no-eocd.jar');
  fs.writeFileSync(noEocd, Buffer.alloc(64, 0x41));
  assert.throws(() => inspectMod(noEocd), /Not a zip archive \(no end of central directory\)/);

  // A valid central directory whose local entry header is corrupted or carries
  // a different name must fail instead of producing a partial inspection.
  const valid = makeZip(path.join(dir, 'valid.jar'), [{ name: 'a.txt', data: 'a' }]);
  const bytes = fs.readFileSync(valid);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  const corrupt = path.join(dir, 'corrupt.jar');
  const corruptBytes = Buffer.from(bytes);
  corruptBytes.writeUInt32LE(0, 0);
  fs.writeFileSync(corrupt, corruptBytes);
  assert.throws(() => inspectMod(corrupt), /Corrupt zip local header for "a\.txt"/);

  const mismatched = path.join(dir, 'mismatched.jar');
  const mismatchedBytes = Buffer.from(bytes);
  mismatchedBytes[30] = 'b'.charCodeAt(0); // first byte of the local entry name
  fs.writeFileSync(mismatched, mismatchedBytes);
  assert.throws(() => inspectMod(mismatched), /local header name does not match the central directory/);

  assert.deepEqual(fs.readdirSync(scratch), scratchBefore, 'failed extraction left temp files behind');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['corrupt.jar', 'mismatched.jar', 'no-eocd.jar', 'too-small.jar', 'valid.jar']);
});

test('inspectMod opens nested jars, records metadata and scans classes by origin', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const deepJar = makeZip(path.join(dir, 'deep.jar'), [
    { name: 'META-INF/mods.toml', data: '[[mods]]\nmodId = "deepembedded"\nversion = "1.0.0"\n' },
    { name: 'com/example/deep/Deep.class', data: 'deep' },
  ]);
  const innerJar = makeZip(path.join(dir, 'bundledlib.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('bundledlib', 'Bundled Lib') },
    { name: 'com/example/lib/Lib.class', data: 'lib' },
    { name: 'META-INF/jarjar/deep.jar', data: fs.readFileSync(deepJar) },
  ]);
  const outerJar = makeZip(path.join(dir, 'outer.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('outermod', 'Outer Mod') },
    { name: 'com/example/outer/Outer.class', data: 'outer' },
    { name: 'META-INF/jars/bundledlib.jar', data: fs.readFileSync(innerJar) },
  ]);

  const first = inspectMod(outerJar);
  const second = inspectMod(outerJar);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(first.metadata.id, 'outermod');
  assert.equal(first.classes.total, 3);
  assert.deepEqual(first.classes.origins.map((entry) => entry.origin), [
    'META-INF/jars/bundledlib.jar',
    'META-INF/jars/bundledlib.jar!/META-INF/jarjar/deep.jar',
  ]);
  assert.equal(first.classes.origins[0].total, 1);
  assert.deepEqual(first.classes.origins[0].byPackage, { 'com.example.lib': 1 });

  assert.equal(first.nestedJars.length, 2);
  const bundled = first.nestedJars.find((entry) => entry.path === 'META-INF/jars/bundledlib.jar');
  assert.equal(bundled.depth, 1);
  assert.equal(bundled.skipped, false);
  assert.equal(bundled.metadata.loader, 'fabric');
  assert.equal(bundled.metadata.id, 'bundledlib');
  assert.equal(bundled.metadata.manifestPath, 'fabric.mod.json');
  assert.equal(bundled.classes.total, 1);
  assert.deepEqual(bundled.classes.byPackage, { 'com.example.lib': 1 });

  const deep = first.nestedJars.find((entry) => entry.path === 'META-INF/jars/bundledlib.jar!/META-INF/jarjar/deep.jar');
  assert.equal(deep.depth, 2);
  assert.equal(deep.skipped, false);
  assert.equal(deep.metadata.loader, 'forge');
  assert.equal(deep.metadata.id, 'deepembedded');
  assert.equal(deep.metadata.manifestPath, 'META-INF/mods.toml');
  assert.equal(deep.classes.total, 1);
  assert.deepEqual(deep.classes.byPackage, { 'com.example.deep': 1 });
  assert.ok(!JSON.stringify(first).includes(path.join(os.tmpdir(), 'horizon-port-')));
});

test('inspectMod skips nested jars beyond depth two with a recorded reason', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const level3 = makeZip(path.join(dir, 'level3.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('toodeep', 'Too Deep') },
    { name: 'com/example/deep/TooDeep.class', data: 'deep' },
  ]);
  const level2 = makeZip(path.join(dir, 'level2.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('leveltwo', 'Level Two') },
    { name: 'META-INF/jars/level3.jar', data: fs.readFileSync(level3) },
  ]);
  const level1 = makeZip(path.join(dir, 'level1.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('levelone', 'Level One') },
    { name: 'META-INF/jars/level2.jar', data: fs.readFileSync(level2) },
  ]);
  const outer = makeZip(path.join(dir, 'outer.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('outerdepth', 'Outer Depth') },
    { name: 'com/example/outer/Outer.class', data: 'outer' },
    { name: 'META-INF/jars/level1.jar', data: fs.readFileSync(level1) },
  ]);

  const result = inspectMod(outer);
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(result.classes.total, 1);
  assert.equal(result.nestedJars.length, 3);
  const skipped = result.nestedJars.filter((entry) => entry.skipped);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].depth, 3);
  assert.equal(
    skipped[0].path,
    'META-INF/jars/level1.jar!/META-INF/jars/level2.jar!/META-INF/jars/level3.jar',
  );
  assert.match(skipped[0].reason, /depth 3 exceeds the maximum depth of 2/);
  assert.equal(skipped[0].metadata, null);
  assert.equal(skipped[0].classes, null);
  const inspected = result.nestedJars.filter((entry) => !entry.skipped);
  assert.deepEqual(inspected.map((entry) => entry.depth), [1, 2]);
  assert.deepEqual(inspected.map((entry) => entry.metadata.id), ['levelone', 'leveltwo']);
});

test('inspectMod enforces entry and size limits on nested jars and cleans up', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);

  const crowded = makeZip(path.join(dir, 'crowded.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('crowded', 'Crowded') },
    { name: 'a.class', data: 'a' },
    { name: 'b.class', data: 'b' },
  ]);
  const outerCrowded = makeZip(path.join(dir, 'outer-crowded.jar'), [
    { name: 'META-INF/jars/crowded.jar', data: fs.readFileSync(crowded) },
  ]);
  assert.throws(() => inspectMod(outerCrowded, { maxEntries: 2 }), /entry limit/);
  assert.deepEqual(fs.readdirSync(scratch), []);

  const oversizedFile = makeZip(path.join(dir, 'oversized.jar'), [{ name: 'big.bin', data: 'x' }]);
  const oversized = patchZipDeclaredSize(fs.readFileSync(oversizedFile), 4096);
  const outerOversized = makeZip(path.join(dir, 'outer-oversized.jar'), [
    { name: 'META-INF/jars/oversized.jar', data: oversized },
  ]);
  assert.throws(() => inspectMod(outerOversized, { maxEntryBytes: 512 }), /per-entry limit/);
  assert.deepEqual(fs.readdirSync(scratch), []);
});

test('readModMetadata covers Quilt, Forge, NeoForge and Horizon manifests', () => {
  const quilt = inspectMod(path.join(LOADERS, 'quilt-mod')).metadata;
  assert.equal(quilt.loader, 'quilt');
  assert.equal(quilt.manifestPath, 'quilt.mod.json');
  assert.equal(quilt.id, 'quiltsample');
  assert.equal(quilt.name, 'Quilt Sample');
  assert.equal(quilt.version, '2.1.0');
  assert.equal(quilt.license, 'Apache-2.0');
  assert.equal(quilt.environment, 'client');
  assert.equal(quilt.accessWidener, 'quiltsample.accesswidener');
  assert.deepEqual(quilt.mixinConfigs, ['quiltsample.client.mixins.json', 'quiltsample.mixins.json']);
  assert.deepEqual(quilt.manifests, [
    { loader: 'quilt', path: 'quilt.mod.json', id: 'quiltsample', version: '2.1.0' },
  ]);
  assert.deepEqual(quilt.conflicts, []);
  assert.deepEqual(quilt.entrypoints.main, ['org.example.quiltsample.QuiltSample']);
  assert.equal(quilt.depends.quilt_loader, '>=0.20.0');
  assert.equal(quilt.depends.minecraft, '>=1.20');
  assert.equal(quilt.recommends.quilted_fabric_api, '>=7.0.0');
  assert.equal(quilt.breaks.oldlib, '<1.0.0');
  assert.equal(quilt.loaderVersion, '>=0.20.0');

  const forge = inspectMod(path.join(LOADERS, 'forge-mod')).metadata;
  assert.equal(forge.loader, 'forge');
  assert.equal(forge.manifestPath, 'META-INF/mods.toml');
  assert.equal(forge.id, 'forgesample');
  assert.equal(forge.name, 'Forge Sample');
  assert.equal(forge.version, '1.4.2');
  assert.equal(forge.license, 'MIT');
  assert.equal(forge.loaderVersion, '[47,)');
  assert.equal(forge.depends.forge, '[47,)');
  assert.equal(forge.depends.minecraft, '[1.20,1.21)');
  assert.equal(forge.recommends.jei, '[15,)');
  assert.deepEqual(forge.mixinConfigs, []);

  const neo = inspectMod(path.join(LOADERS, 'neoforge-mod')).metadata;
  assert.equal(neo.loader, 'neoforge');
  assert.equal(neo.manifestPath, 'META-INF/neoforge.mods.toml');
  assert.equal(neo.id, 'neoforgesample');
  assert.equal(neo.name, 'NeoForge Sample');
  assert.equal(neo.version, '3.0.0');
  assert.equal(neo.license, 'LGPL-3.0-only');
  assert.equal(neo.depends.neoforge, '[26.1,)');
  assert.equal(neo.depends.minecraft, '[26.3,)');
  assert.equal(neo.recommends.jei, '[20,)');
  assert.equal(neo.breaks.legacy_renderer, '*');
  assert.equal(neo.discouraged.old_config, '<2.0');
  assert.deepEqual(neo.mixinConfigs, ['neoforgesample.mixins.json']);
  assert.equal(neo.accessTransformer, 'META-INF/accesstransformer.cfg');

  const horizon = inspectMod(path.join(LOADERS, 'horizon-mod')).metadata;
  assert.equal(horizon.loader, 'horizon');
  assert.equal(horizon.manifestPath, 'horizon-mod.toml');
  assert.equal(horizon.id, 'horizonsample');
  assert.equal(horizon.name, 'Horizon Sample');
  assert.equal(horizon.version, '0.5.0');
  assert.equal(horizon.license, 'MIT');
  assert.equal(horizon.side, 'both');
  assert.equal(horizon.environment, 'both');
  assert.equal(horizon.api, '0.2');
  assert.deepEqual(horizon.capabilities, ['registries']);
  assert.deepEqual(horizon.portedFrom, {
    id: 'originalsample',
    version: '1.0.0',
    license: 'MIT',
    url: 'https://example.invalid/originalsample',
  });
  assert.equal(horizon.depends.horizon_api, '^0.2');
  assert.equal(horizon.recommends.shared_lib, '^1.2');
  assert.equal(horizon.breaks.old_horizon, '<0.2');
  assert.equal(horizon.discouraged.legacy_ui, '<1.0');
});

test('classifyLicense maps common licence strings to policy tiers conservatively', () => {
  const cases = [
    ['MIT', 'permissive'],
    ['Apache-2.0', 'permissive'],
    ['BSD-3-Clause', 'permissive'],
    ['ISC', 'permissive'],
    ['MIT OR Apache-2.0', 'permissive'],
    ['CC-BY-4.0', 'permissive'],
    ['GPL-3.0-only', 'copyleft'],
    ['LGPL-3.0-or-later', 'copyleft'],
    ['MPL-2.0', 'copyleft'],
    ['MIT AND GPL-3.0', 'copyleft'],
    ['All Rights Reserved', 'all-rights-reserved'],
    ['unlicensed', 'all-rights-reserved'],
    ['CC-BY-NC-4.0', 'non-commercial'],
    ['CC-BY-ND-4.0', 'no-derivatives'],
    ['CC-BY-NC-ND-4.0', 'no-derivatives'],
    [null, 'unknown'],
    ['', 'unknown'],
    ['custom licence see LICENSE.txt', 'unknown'],
    ['LicenseRef-Custom', 'unknown'],
  ];
  for (const [value, tier] of cases) assert.equal(classifyLicense(value).tier, tier, `${value} should be ${tier}`);

  // Unknown defaults to restrictive handling, never permissive.
  const unknown = classifyLicense('mystery terms');
  assert.equal(unknown.publishable, false);
  assert.equal(unknown.cleanRoom, true);
  assert.ok(unknown.evidenceSources.includes('jar-metadata'));
  assert.ok(!unknown.evidenceSources.includes('source'));
  assert.match(unknown.publication, /checkpoint/);

  // A permissive licence allows source evidence and publication with attribution.
  const mit = classifyLicense('MIT');
  assert.equal(mit.publishable, true);
  assert.equal(mit.cleanRoom, false);
  assert.ok(mit.evidenceSources.includes('source'));
  assert.match(mit.publication, /ported_from/);

  // Ambiguous compound text keeps every matched term but picks the restrictive one.
  const compound = classifyLicense('MIT OR GPL-3.0');
  assert.deepEqual(compound.matched, ['copyleft', 'permissive']);
  assert.equal(compound.tier, 'copyleft');

  // Classification is deterministic for the same input.
  assert.deepEqual(classifyLicense('GPL-3.0'), classifyLicense('GPL-3.0'));
});

test('parity plans carry a non-blocking licence gate and ported_from reminder for every tier', (t) => {
  const cases = [
    ['MIT', 'permissive', false],
    ['All Rights Reserved', 'all-rights-reserved', true],
    ['CC-BY-ND-4.0', 'no-derivatives', true],
    ['CC-BY-NC-4.0', 'non-commercial', true],
    ['mystery terms', 'unknown', true],
  ];
  for (const [license, tier, cleanRoom] of cases) {
    const dir = tempDir(t, `hzk-licence-${tier}-`);
    writeFile(dir, 'fabric.mod.json', JSON.stringify({
      schemaVersion: 1,
      id: `licence_${tier.replace(/-/g, '_')}`,
      version: '1.0.0',
      name: 'Licence Case',
      license,
      environment: '*',
      entrypoints: {},
    }));
    writeFile(dir, 'src/main/java/dev/example/Thing.java', 'package dev.example;\nclass Thing {}\n');
    const inspection = inspectMod(dir);
    const plan = createParityPlan(inspection, mapJavaToHorizon(inspection));
    const gate = plan.rows.find((row) => row.category === 'licence-gate');
    assert.ok(gate, `${tier} plan has no licence-gate row`);
    assert.equal(gate.mappingStatus, 'supported', 'the gate must never block triage');
    assert.equal(gate.licenseGate.tier, tier);
    assert.equal(gate.licenseGate.cleanRoom, cleanRoom);
    assert.deepEqual(gate.licenseGate.portedFromMissing, ['id', 'version', 'license', 'url']);
    // A restrictive licence still produces every feature row.
    assert.ok(plan.rows.some((row) => row.mappingId === 'java-source'), `${tier} plan lost the java-source row`);
    assert.equal(plan.rows.at(-1).category, 'licence-gate', 'the gate is appended last');
    assert.deepEqual(validateParityPlan(plan), []);
    assert.equal(plan.mod.licenseTier, tier);
    if (tier === 'permissive') {
      assert.doesNotMatch(gate.licenseGate.publication, /checkpoint/);
    } else {
      assert.match(gate.licenseGate.publication, /checkpoint/);
    }
  }

  // A Horizon package with complete ported_from passes the provenance reminder.
  const horizon = inspectMod(path.join(LOADERS, 'horizon-mod'));
  const horizonPlan = createParityPlan(horizon, mapJavaToHorizon(horizon));
  const horizonGate = horizonPlan.rows.find((row) => row.category === 'licence-gate');
  assert.deepEqual(horizonGate.licenseGate.portedFromMissing, []);
  assert.deepEqual(horizonGate.licenseGate.portedFrom, {
    id: 'originalsample',
    version: '1.0.0',
    license: 'MIT',
    url: 'https://example.invalid/originalsample',
  });
  assert.match(horizonGate.requirement, /ported_from is complete/);
});

test('parseTomlLite handles quoted comments, arrays, inline tables, duplicates and multiline strings', () => {
  const toml = parseTomlLite([
    '# leading comment',
    'title = "hash # stays"',
    "literal = 'single # stays'",
    'list = ["a", "b", "c"]',
    'nested = { any = [">=1", "<2"], flag = true }',
    'quoted = "escaped \\" quote"',
    'dupe = "first"',
    'dupe = "second"',
    'bare = 1.5',
    '[[mods]]',
    'modId = "one"',
    '[[mods]]',
    'modId = "two"',
    '[[dependencies.one]]',
    'modId = "minecraft"',
    'mandatory = true',
    '[dependencies]',
    'lib = "^1"',
    '[properties]',
    'tier = 3',
  ].join('\n'));
  assert.equal(toml.top.title, 'hash # stays');
  assert.equal(toml.top.literal, 'single # stays');
  assert.deepEqual(toml.top.list, ['a', 'b', 'c']);
  assert.deepEqual(toml.top.nested, { any: ['>=1', '<2'], flag: 'true' });
  assert.equal(toml.top.quoted, 'escaped " quote');
  assert.equal(toml.top.dupe, 'second');
  assert.equal(toml.top.bare, '1.5');
  assert.deepEqual(toml.mods.map((entry) => entry.modId), ['one', 'two']);
  assert.equal(toml.dependencies[0].mandatory, 'true');
  assert.equal(toml.tables.dependencies.lib, '^1');
  assert.equal(toml.tables.properties.tier, '3');

  const multi = parseTomlLite("description = '''line one\nline # two\nline three'''\nafter = \"ok\"\n");
  assert.equal(multi.top.description, 'line one\nline # two\nline three');
  assert.equal(multi.top.after, 'ok');
});

test('readModMetadata returns nulls for malformed manifests instead of crashing', (t) => {
  const brokenQuilt = tempDir(t);
  writeFile(brokenQuilt, 'quilt.mod.json', '{ this is not json');
  const quilt = readModMetadata(brokenQuilt);
  assert.equal(quilt.loader, 'quilt');
  assert.equal(quilt.id, null);
  assert.equal(quilt.name, null);
  assert.equal(quilt.version, null);
  assert.equal(quilt.license, null);

  const brokenForge = tempDir(t);
  writeFile(brokenForge, 'META-INF/mods.toml', '[[mods]]\nmodId =\nnot toml at all\n[[dependencies.x]]\n');
  const forge = readModMetadata(brokenForge);
  assert.equal(forge.loader, 'forge');
  assert.equal(forge.id, null);
  assert.equal(forge.version, null);
  assert.deepEqual(forge.depends, {});

  const brokenHorizon = tempDir(t);
  writeFile(brokenHorizon, 'horizon-mod.toml', 'id = "still-readable"\nname = [unterminated\nversion\nside = { broken\n');
  const horizon = readModMetadata(brokenHorizon);
  assert.equal(horizon.loader, 'horizon');
  assert.equal(horizon.id, 'still-readable');
  assert.equal(horizon.name, null);
  assert.equal(horizon.version, null);
  assert.equal(horizon.side, null);

  const empty = readModMetadata(tempDir(t));
  assert.equal(empty.loader, null);
  assert.equal(empty.id, null);
  assert.equal(empty.manifestPath, null);
});

test('classifyMod identifies Partly, Works and Doesnt-run fixtures', (t) => {
  const partly = classifyMod(FIXTURE);
  assert.equal(partly.classification, 'Partly');
  assert.ok(partly.partial.includes('mixin'));
  assert.deepEqual(partly.blockers, []);

  const contentOnly = tempDir(t);
  writeFile(contentOnly, 'fabric.mod.json', makeFabricManifest('contentonly', 'Content Only'));
  writeFile(contentOnly, 'assets/contentonly/lang/en_us.json', '{"item.contentonly.ruby":"Ruby"}\n');
  writeFile(contentOnly, 'data/contentonly/recipes/ruby.json', '{"type":"minecraft:crafting_shapeless"}\n');
  const works = classifyMod(contentOnly);
  assert.equal(works.classification, 'Works');
  assert.equal(works.counts.partial, 0);
  assert.equal(works.counts.unsupported, 0);

  const blocked = tempDir(t);
  writeFile(blocked, 'fabric.mod.json', makeFabricManifest('blocked', 'Blocked'));
  writeFile(blocked, 'src/main/java/dev/example/Blocked.java', 'package dev.example;\npublic class Blocked { static { System.loadLibrary("blocked_native"); } }\n');
  const doesNotRun = classifyMod(blocked);
  assert.equal(doesNotRun.classification, "Doesn't-run");
  assert.deepEqual(doesNotRun.blockers, ['jni-native']);

  const missing = tempDir(t);
  writeFile(missing, 'Thing.java', 'public class Thing {}\n');
  const noManifest = classifyMod(missing);
  assert.equal(noManifest.classification, "Doesn't-run");
  assert.ok(noManifest.reasons.some((reason) => reason.includes('manifest')));
});

function triageFixture(t, { id = 'rubricmod', manifest = true, files = {} } = {}) {
  const dir = tempDir(t);
  if (manifest) writeFile(dir, 'fabric.mod.json', makeFabricManifest(id, id));
  for (const [rel, content] of Object.entries(files)) writeFile(dir, rel, content);
  return dir;
}

function assertDeterministicTriage(result) {
  assert.deepEqual(result.blockers, [...result.blockers].sort());
  assert.deepEqual(result.partial, [...result.partial].sort());
  assert.deepEqual(result.unsupported, [...result.unsupported].sort());
  assert.deepEqual(result.reasons, [...new Set(result.reasons)]);
}

test('classification rubric covers each label path with deterministic reasons', (t) => {
  const contentOnly = triageFixture(t, {
    id: 'contentonly',
    files: {
      'assets/contentonly/lang/en_us.json': '{"item.contentonly.ruby":"Ruby"}\n',
      'data/contentonly/recipes/ruby.json': '{"type":"minecraft:crafting_shapeless"}\n',
    },
  });
  const works = classifyMod(contentOnly);
  assert.equal(works.classification, 'Works');
  assert.equal(works.score, 100);
  assert.deepEqual(works.counts, { supported: 3, partial: 0, unsupported: 0, blocking: 0, total: 3 });
  assert.deepEqual(works.reasons, ['All detected features are supported for carry-over or direct scaffolding.']);
  assert.deepEqual(works.blockers, []);
  assert.deepEqual(works.partial, []);
  assert.deepEqual(works.unsupported, []);

  const partialOnly = triageFixture(t, {
    id: 'partialonly',
    files: {
      'src/main/java/dev/example/Init.java': 'package dev.example;\nimport net.fabricmc.api.ModInitializer;\npublic class Init implements ModInitializer {}\n',
    },
  });
  const partly = classifyMod(partialOnly);
  assert.equal(partly.classification, 'Partly');
  assert.equal(partly.score, 67);
  assert.deepEqual(partly.counts, { supported: 1, partial: 2, unsupported: 0, blocking: 0, total: 3 });
  assert.deepEqual(partly.reasons, ['Manual rewrite required for: entrypoint, java-source.']);
  assert.deepEqual(partly.partial, ['entrypoint', 'java-source']);

  const reflection = triageFixture(t, {
    id: 'reflectmod',
    files: {
      'src/main/java/dev/example/Reflect.java': 'package dev.example;\npublic class Reflect { Object o = Class.forName("java.lang.String"); }\n',
    },
  });
  const nonBlocking = classifyMod(reflection);
  assert.equal(nonBlocking.classification, 'Partly');
  assert.equal(nonBlocking.score, 50);
  assert.deepEqual(nonBlocking.counts, { supported: 1, partial: 1, unsupported: 1, blocking: 0, total: 3 });
  assert.deepEqual(nonBlocking.reasons, ['Manual rewrite required for: java-source.', 'No direct mapping for: reflection.']);
  assert.deepEqual(nonBlocking.blockers, []);
  assert.deepEqual(nonBlocking.unsupported, ['reflection']);

  const blocked = triageFixture(t, {
    id: 'blockedmod',
    files: {
      'src/main/java/dev/example/Blocked.java': [
        'package dev.example;',
        'import org.objectweb.asm.ClassReader;',
        'public class Blocked {',
        '  Object unsafe = sun.misc.Unsafe.class;',
        '  static { System.loadLibrary("blocked_native"); }',
        '}',
        '',
      ].join('\n'),
    },
  });
  const doesNotRun = classifyMod(blocked);
  assert.equal(doesNotRun.classification, "Doesn't-run");
  assert.equal(doesNotRun.score, 30);
  assert.deepEqual(doesNotRun.counts, { supported: 1, partial: 1, unsupported: 0, blocking: 3, total: 5 });
  assert.deepEqual(doesNotRun.reasons, [
    'Blocking runtime feature(s): coremod-asm, jni-native, jvm-internals.',
    'Manual rewrite required for: java-source.',
  ]);
  assert.deepEqual(doesNotRun.blockers, ['coremod-asm', 'jni-native', 'jvm-internals']);
  assert.deepEqual(doesNotRun.unsupported, ['coremod-asm', 'jni-native', 'jvm-internals']);

  const missing = triageFixture(t, {
    manifest: false,
    files: { 'Thing.java': 'public class Thing {}\n' },
  });
  const noManifest = classifyMod(missing);
  assert.equal(noManifest.classification, "Doesn't-run");
  assert.equal(noManifest.score, 50);
  assert.deepEqual(noManifest.counts, { supported: 0, partial: 1, unsupported: 0, blocking: 0, total: 1 });
  assert.deepEqual(noManifest.reasons, [
    'No recognized Fabric, Quilt, Forge, NeoForge or Horizon mod manifest was found.',
    'Manual rewrite required for: java-source.',
    'Static triage cannot start a baseline port without a recognized manifest.',
  ]);

  const unsupportedOnly = classifyInspection(
    { metadata: { loader: 'fabric' } },
    { mappings: [{ id: 'reflection', status: 'unsupported', blocking: false }] },
  );
  assert.equal(unsupportedOnly.classification, "Doesn't-run");
  assert.equal(unsupportedOnly.score, 0);
  assert.deepEqual(unsupportedOnly.reasons, ['No direct mapping for: reflection.']);

  for (const [input, result] of [[contentOnly, works], [partialOnly, partly], [reflection, nonBlocking], [blocked, doesNotRun], [missing, noManifest]]) {
    assertDeterministicTriage(result);
    assert.deepEqual(classifyMod(input), result);
  }
});

test('mapJavaToHorizon maps Java, mixin and content features to Horizon targets', () => {
  const inspection = inspectMod(FIXTURE);
  const mapping = mapJavaToHorizon(inspection);
  const ids = mapping.mappings.map((entry) => entry.id);
  for (const expected of [
    'loader-manifest',
    'java-source',
    'entrypoint',
    'registry',
    'fabric-events',
    'commands',
    'networking',
    'config',
    'keybind',
    'render',
    'mixin',
    'content-assets',
    'content-data',
  ]) {
    assert.ok(ids.includes(expected), `missing mapping ${expected}`);
  }
  const mixin = mapping.mappings.find((entry) => entry.id === 'mixin');
  assert.equal(mixin.status, 'partial');
  assert.ok(mixin.evidence.some((line) => line.includes('MixinPlayer')));
  assert.ok(mixin.evidence.some((line) => line.includes('samplecraft.mixins.json')));
  assert.ok(mixin.evidence.some((line) => line.includes('@Inject method=tick at=HEAD')));
  assert.ok(mixin.evidence.some((line) => line.includes('@Redirect method=render at=INVOKE')));
  assert.ok(mixin.evidence.some((line) => line.includes('Hooks first') && line.includes('only if pinned')));
  assert.deepEqual(mapping, mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.equal(mapping.summary.blocking, 0);
  assert.equal(mapping.mod.id, 'samplecraft');
  const descriptors = listApiMappings();
  assert.ok(descriptors.length >= 10);
  assert.ok(descriptors.every((entry) => typeof entry.detect === 'undefined'));
  const byId = new Map(descriptors.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get('fabric-events').hookSemantics, {
    kinds: ['cancellable', 'listener'],
    contracts: ['cancel', 'listen'],
    cancellable: 'mixed',
    priority: 'yes',
    receiveCancelled: 'yes',
    out: [],
    sources: ['HORIZON-HOOKS', 'HORIZON-HOOKS-DIR'],
  });
  assert.equal(byId.get('mixin').hookSemantics.cancellable, 'unknown');
  assert.deepEqual(byId.get('content-data').dataMigration, {
    schema: 'horizon-api-0.2',
    action: 'validate-or-migrate',
    sourceRoot: 'data/<namespace>/<category>/',
    horizonRoot: 'data/<namespace>/horizon/<category>/',
    sources: ['HORIZON-CONTENT', 'HORIZON-NEOFORGE-DATA'],
  });
});

test('scanSource summarizes mixin injector kinds and targets across lines', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'src/MixinA.java', [
    'package demo;',
    '@Mixin(Player.class)',
    'public abstract class MixinA {',
    '  @Inject(',
    '    method = {"tick", "jump"},',
    '    at = @At(value = "INVOKE", target = "Lnet/minecraft/world/entity/player/Player;tick()V")',
    '  )',
    '  private void injected() {}',
    '  @Redirect(method = "render", at = @At("INVOKE"))',
    '  private void redirected() {}',
    '  @Overwrite',
    '  private void overwritten() {}',
    '}',
  ].join('\n'));

  const source = scanSource(dir);
  assert.deepEqual(source.annotations.mixin, [{ target: 'Player', file: 'src/MixinA.java', line: 2 }]);
  assert.deepEqual(source.annotations.injectors.map((i) => [i.kind, i.methods, i.at, i.atTarget]), [
    ['Inject', ['tick', 'jump'], 'INVOKE', 'Lnet/minecraft/world/entity/player/Player;tick()V'],
    ['Redirect', ['render'], 'INVOKE', null],
    ['Overwrite', [], null, null],
  ]);
  assert.deepEqual(source.annotations.injectorSummary, {
    total: 3,
    byKind: { Inject: 1, Overwrite: 1, Redirect: 1 },
    targets: ['jump', 'render', 'tick'],
    at: ['INVOKE'],
  });
  assert.deepEqual(scanSource(dir), source);
});

function refKeys() {
  const refs = fs.readFileSync(path.join(ROOT, 'docs', 'refs.md'), 'utf8');
  return new Set([...refs.matchAll(/^\* \*\*\[([A-Z0-9-]+)\]\*\*/gm)].map((match) => match[1]));
}

test('every API mapping has id, category, target, status and a defined source key', () => {
  const keys = refKeys();
  const descriptors = listApiMappings();
  const seen = new Set();
  for (const entry of descriptors) {
    for (const field of ['id', 'category', 'horizon', 'status']) {
      assert.equal(typeof entry[field], 'string', `${entry.id} ${field} is not a string`);
      assert.ok(entry[field].length > 0, `${entry.id} has an empty ${field}`);
    }
    assert.ok(!seen.has(entry.id), `duplicate API mapping id ${entry.id}`);
    seen.add(entry.id);
    assert.ok(Array.isArray(entry.sources) && entry.sources.length > 0, `${entry.id} has no source keys`);
    for (const key of entry.sources) assert.ok(keys.has(key), `${entry.id} cites undefined ref key [${key}]`);
    assert.equal(typeof entry.requirement, 'string');
    assert.equal(typeof entry.verification, 'string');
  }
});

test('hook mapping data is pinned, well formed and cites defined source keys', () => {
  const keys = refKeys();
  const source = hookMappingSource();
  assert.match(source.commit, /^[0-9a-f]{40}$/);
  assert.ok(source.repository.includes('/'));
  for (const field of ['hooksPath', 'neoforgeCounterpartsPath', 'neoforgeDataPath']) {
    assert.ok(source[field].length > 0, `missing ${field}`);
  }
  assert.ok(source.refs.length > 0);
  for (const key of source.refs) assert.ok(keys.has(key), `hook source cites undefined ref key [${key}]`);

  const summary = source.summary;
  assert.ok(summary.sourceFiles >= summary.filesWithHookDeclarations);
  assert.ok(summary.filesWithHookDeclarations >= 1);
  assert.ok(summary.hookDeclarations >= summary.withNeoForgeCounterpart);
  assert.equal(summary.withNeoForgeCounterpart + summary.withoutNeoForgeCounterpart, summary.hookDeclarations);
  assert.equal(summary.missingNeoForgeAttribute + summary.explicitNoneCounterpart, summary.withoutNeoForgeCounterpart);

  const groups = listHookMappings();
  assert.equal(groups.length, summary.groupedFamilies);
  const ids = new Set();
  const hooks = new Set();
  for (const group of groups) {
    assert.ok(!ids.has(group.id), `duplicate hook group id ${group.id}`);
    ids.add(group.id);
    assert.match(group.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(group.family.length > 0);
    assert.ok(group.neoforge.length > 0, `${group.id} has no NeoForge counterpart`);
    for (const counterpart of group.neoforge) assert.ok(!/^none\b/.test(counterpart), `${group.id} stores a none counterpart`);
    assert.ok(group.hooks.length >= summary.minHooksPerGroup, `${group.id} has too few hooks`);
    for (const hook of group.hooks) {
      assert.match(hook, /^[a-z][a-z0-9_]*$/, `${group.id} has a malformed hook ${hook}`);
      hooks.add(hook);
    }
    assert.ok(group.sources.length > 0, `${group.id} has no source keys`);
    for (const key of group.sources) assert.ok(keys.has(key), `${group.id} cites undefined ref key [${key}]`);
  }
  assert.equal(hooks.size, summary.groupedHooks);
});

test('the report cites the pinned hook source and the counterparts doc', () => {
  const report = reportMod(FIXTURE);
  assert.ok(report.includes('## Horizon Hook Reference'));
  assert.ok(report.includes(hookMappingSource().commit));
  assert.ok(report.includes('NeoForge counterparts: docs/design/mod-api/neoforge-extensions.md'));
});

test('per-loader heuristics map Quilt, Forge and NeoForge signals honestly', () => {
  const quiltInspection = inspectMod(path.join(LOADERS, 'quilt-mod'));
  const quilt = mapJavaToHorizon(quiltInspection);
  const quiltIds = quilt.mappings.map((entry) => entry.id);
  assert.ok(quiltIds.includes('loader-manifest'));
  assert.ok(quiltIds.includes('entrypoint'));
  assert.ok(quiltIds.includes('access-widener'));
  const quiltEntry = quilt.mappings.find((entry) => entry.id === 'entrypoint');
  assert.equal(quiltEntry.status, 'partial');
  assert.ok(quiltEntry.evidence.some((line) => line.includes('entrypoints.main=org.example.quiltsample.QuiltSample')));
  const quiltAccess = quilt.mappings.find((entry) => entry.id === 'access-widener');
  assert.ok(quiltAccess.evidence.some((line) => line.includes('quiltsample.accesswidener')));

  const forgeInspection = inspectMod(path.join(LOADERS, 'forge-mod'));
  const forge = mapJavaToHorizon(forgeInspection);
  const forgeIds = forge.mappings.map((entry) => entry.id);
  assert.ok(forgeIds.includes('entrypoint'));
  assert.ok(forgeIds.includes('neoforge-events'));
  assert.ok(!forgeIds.includes('coremod-asm'));
  assert.deepEqual(classifyInspection(forgeInspection, forge).blockers, []);

  const neoInspection = inspectMod(path.join(LOADERS, 'neoforge-mod'));
  const neo = mapJavaToHorizon(neoInspection);
  const neoIds = neo.mappings.map((entry) => entry.id);
  assert.ok(neoIds.includes('entrypoint'));
  assert.ok(neoIds.includes('neoforge-events'));
  assert.ok(neoIds.includes('access-widener'));
  assert.ok(!neoIds.includes('coremod-asm'));
  const neoAccess = neo.mappings.find((entry) => entry.id === 'access-widener');
  assert.ok(neoAccess.evidence.some((line) => line.includes('META-INF/accesstransformer.cfg')));
  assert.equal(classifyInspection(neoInspection, neo).classification, 'Partly');

  const coremodInspection = inspectMod(path.join(LOADERS, 'forge-coremod-mod'));
  const coremod = classifyInspection(coremodInspection, mapJavaToHorizon(coremodInspection));
  assert.equal(coremod.classification, "Doesn't-run");
  assert.deepEqual(coremod.blockers, ['coremod-asm']);
  const coremodMapping = mapJavaToHorizon(coremodInspection).mappings.find((entry) => entry.id === 'coremod-asm');
  assert.equal(coremodMapping.status, 'unsupported');
  assert.equal(coremodMapping.blocking, true);
  assert.ok(coremodMapping.evidence.some((line) => line.includes('FMLCorePlugin')));
});

test('every loader fixture classifies into its expected mapping categories', () => {
  const expected = {
    'quilt-mod': { classification: 'Partly', ids: ['access-widener', 'entrypoint', 'java-source', 'loader-manifest'] },
    'forge-mod': { classification: 'Partly', ids: ['entrypoint', 'java-source', 'loader-manifest', 'neoforge-events'] },
    'neoforge-mod': { classification: 'Partly', ids: ['access-widener', 'entrypoint', 'java-source', 'loader-manifest', 'neoforge-events'] },
    'horizon-mod': { classification: 'Works', ids: ['horizon-native'] },
  };
  for (const [dir, want] of Object.entries(expected)) {
    const inspection = inspectMod(path.join(LOADERS, dir));
    const mapping = mapJavaToHorizon(inspection);
    const result = classifyInspection(inspection, mapping);
    assert.equal(result.classification, want.classification, dir);
    assert.deepEqual(result.blockers, [], dir);
    assert.deepEqual(mapping.mappings.map((entry) => entry.id).sort(), want.ids, dir);
  }
});

test('extractMod writes deterministic resources, digests and report', (t) => {
  const outA = path.join(tempDir(t), 'a');
  const outB = path.join(tempDir(t), 'b');
  const first = extractMod(FIXTURE, outA);
  const second = extractMod(FIXTURE, outB);
  assert.deepEqual(first.files, second.files);
  assert.deepEqual(first.digests, second.digests);
  assert.equal(first.report, second.report);
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'assets', 'samplecraft', 'lang', 'en_us.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'data', 'samplecraft', 'recipes', 'ruby_block.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'fabric.mod.json')));
  assert.ok(fs.existsSync(path.join(outA, 'resources', 'samplecraft.mixins.json')));
  const report = fs.readFileSync(path.join(outA, 'extraction-report.txt'), 'utf8');
  assert.equal(report, first.report);
  assert.match(report, /^sha256 [0-9a-f]{64}  assets\/samplecraft\/lang\/en_us\.json$/m);
  assert.ok(!report.includes(outA));
  assert.ok(!report.includes(ROOT));
  assert.throws(() => extractMod(FIXTURE, outA), /already exists/);
  const forced = extractMod(FIXTURE, outA, { force: true });
  assert.equal(forced.report, first.report);

  const jarOut = path.join(tempDir(t), 'jar');
  const jarExtract = extractMod(JAR, jarOut);
  assert.ok(jarExtract.files.includes('assets/samplecraft/lang/en_us.json'));
  assert.ok(jarExtract.files.includes('fabric.mod.json'));
});

test('extractMod reads a source-tree resource root, preserves binary bytes and stays deterministic', (t) => {
  const dir = tempDir(t);
  const mod = path.join(dir, 'mod');
  writeFile(mod, 'src/main/resources/fabric.mod.json', makeFabricManifest('binarymod'));
  writeFile(mod, 'src/main/resources/assets/binarymod/lang/en_us.json', '{"a":"b"}\n');
  writeFile(mod, 'src/main/resources/data/binarymod/recipe/shaped.json', '{"type":"minecraft:crafting_shaped"}\n');
  const binary = Buffer.from([0x00, 0xff, 0x10, 0x7f, 0x80, 0x0a, 0x0d, 0x1b]);
  const binRel = 'assets/binarymod/textures/block/raw.bin';
  const binPath = path.join(mod, 'src/main/resources', binRel);
  fs.mkdirSync(path.dirname(binPath), { recursive: true });
  fs.writeFileSync(binPath, binary);

  const outA = path.join(dir, 'out-a');
  const outB = path.join(dir, 'out-b');
  const first = extractMod(mod, outA);
  const second = extractMod(mod, outB);
  assert.equal(first.report, second.report);
  assert.deepEqual(first.files, second.files);
  assert.deepEqual(fs.readFileSync(path.join(outA, 'resources', binRel)), binary);
  assert.equal(first.digests[binRel], crypto.createHash('sha256').update(binary).digest('hex'));
  assert.ok(first.files.includes('fabric.mod.json'));
  assert.ok(first.files.includes('assets/binarymod/lang/en_us.json'));
  assert.ok(first.files.includes('data/binarymod/recipe/shaped.json'));
  for (const leak of [outA, outB, dir]) assert.ok(!first.report.includes(leak), `report leaked ${leak}`);
});

test('extractMod refuses overlapping paths and replaces existing output only with force', (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, 'out');
  const first = extractMod(FIXTURE, out);
  const sentinel = path.join(out, 'sentinel.txt');
  fs.writeFileSync(sentinel, 'keep');
  assert.throws(() => extractMod(FIXTURE, out), /already exists/);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'keep');
  const forced = extractMod(FIXTURE, out, { force: true });
  assert.equal(forced.report, first.report);
  assert.equal(fs.existsSync(sentinel), false);

  assert.throws(() => extractMod(FIXTURE, path.join(FIXTURE, 'generated')), /inside the input/);
  assert.equal(fs.existsSync(path.join(FIXTURE, 'generated')), false);

  const outer = path.join(dir, 'outer');
  const inner = path.join(outer, 'mods', 'inner');
  writeFile(inner, 'fabric.mod.json', makeFabricManifest('innermod'));
  fs.writeFileSync(path.join(outer, 'sentinel.txt'), 'keep');
  assert.throws(() => extractMod(inner, outer), /contains the input/);
  assert.equal(fs.readFileSync(path.join(outer, 'sentinel.txt'), 'utf8'), 'keep');

  assert.throws(() => extractMod(FIXTURE, path.parse(dir).root), /filesystem root/);
});

test('extractMod rejects non-portable paths and case collisions without leaving output', (t) => {
  const dir = tempDir(t);
  const bad = path.join(dir, 'bad');
  writeFile(bad, 'src/main/resources/fabric.mod.json', makeFabricManifest('badmod'));
  if (process.platform !== 'win32') {
    writeFile(bad, 'src/main/resources/assets/badmod/bad:name.txt', 'x');
    assert.throws(() => extractMod(bad, path.join(dir, 'bad-out')), /not portable/);
    assert.equal(fs.existsSync(path.join(dir, 'bad-out')), false);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['bad']);
  }

  const collide = path.join(dir, 'collide');
  writeFile(collide, 'src/main/resources/fabric.mod.json', makeFabricManifest('collidemod'));
  writeFile(collide, 'src/main/resources/assets/collidemod/Foo.txt', 'upper');
  writeFile(collide, 'src/main/resources/assets/collidemod/foo.txt', 'lower');
  const names = fs.readdirSync(path.join(collide, 'src/main/resources/assets/collidemod'));
  if (names.length === 2) {
    assert.throws(() => extractMod(collide, path.join(dir, 'collide-out')), /collide on case-insensitive/);
    assert.equal(fs.existsSync(path.join(dir, 'collide-out')), false);
  }
});

test('extractMod enforces extraction limits for directory sources and cleans staging', (t) => {
  const dir = tempDir(t);
  const mod = path.join(dir, 'mod');
  writeFile(mod, 'fabric.mod.json', makeFabricManifest('limitedmod'));
  writeFile(mod, 'assets/limitedmod/a.bin', Buffer.alloc(64));
  writeFile(mod, 'assets/limitedmod/b.bin', Buffer.alloc(64));
  const cases = [
    [{ maxEntries: 1 }, /more than 1 files/],
    [{ maxEntryBytes: 32 }, /per-file limit/],
    [{ maxTotalBytes: 100 }, /total limit/],
  ];
  for (const [index, [limits, pattern]] of cases.entries()) {
    const out = path.join(dir, `out-${index}`);
    assert.throws(() => extractMod(mod, out, { limits }), pattern);
    assert.equal(fs.existsSync(out), false);
  }
  assert.throws(() => buildSourceInventory(FIXTURE, { limits: { maxEntries: 2 } }), /more than 2 files/);
  assert.deepEqual(fs.readdirSync(dir), ['mod']);
});

test('extractMod refuses mixin config paths outside the resource root', (t) => {
  const dir = tempDir(t);
  const mod = path.join(dir, 'mod');
  const manifest = JSON.parse(makeFabricManifest('escapemod'));
  manifest.mixins = ['../outside.mixins.json'];
  writeFile(mod, 'src/main/resources/fabric.mod.json', JSON.stringify(manifest, null, 2));
  writeFile(mod, 'src/main/outside.mixins.json', JSON.stringify({ required: true, package: 'x', mixins: [] }));
  assert.throws(() => extractMod(mod, path.join(dir, 'out')), /Mixin config path .* is not safe/);
  assert.equal(fs.existsSync(path.join(dir, 'out')), false);
});

test('extractMod writes an opt-in source/class inventory without copying code', (t) => {
  const dir = tempDir(t);
  const plainOut = path.join(dir, 'plain');
  const plain = extractMod(FIXTURE, plainOut);
  assert.equal(plain.inventory, undefined);
  assert.equal(fs.existsSync(path.join(plainOut, 'inventory-report.txt')), false);

  const out = path.join(dir, 'inventory');
  const result = extractMod(FIXTURE, out, { inventory: true });
  const inv = result.inventory;
  assert.ok(inv);
  assert.equal(inv.total, 6);
  assert.deepEqual(inv.counts, { java: 6, kotlin: 0, class: 0 });
  const sourcePath = 'src/main/java/dev/example/samplecraft/SampleCraft.java';
  const entry = inv.files.find((file) => file.path === sourcePath);
  const sourceBytes = fs.readFileSync(path.join(FIXTURE, sourcePath));
  assert.ok(entry);
  assert.equal(entry.bytes, sourceBytes.length);
  assert.equal(entry.sha256, crypto.createHash('sha256').update(sourceBytes).digest('hex'));
  assert.deepEqual(inv.files.map((file) => file.path), [...inv.files.map((file) => file.path)].sort());
  const report = fs.readFileSync(path.join(out, 'inventory-report.txt'), 'utf8');
  assert.equal(report, inv.report);
  assert.match(report, /^sha256 [0-9a-f]{64}  \d+  src\/main\/java\/dev\/example\/samplecraft\/SampleCraft\.java$/m);
  assert.ok(!report.includes('package dev.example'));
  assert.ok(!report.includes('public class'));
  assert.ok(!report.includes(dir));
  assert.ok(!report.includes(os.tmpdir()));

  const jarOut = path.join(dir, 'jar');
  const jarInventory = extractMod(JAR, jarOut, { inventory: true }).inventory;
  assert.equal(jarInventory.counts.class, 1);
  assert.ok(jarInventory.files.every((file) => !path.isAbsolute(file.path)));
});

test('portablePathProblem rejects names that fail on common filesystems', () => {
  assert.equal(portablePathProblem('assets/ok/en_us.json'), null);
  for (const bad of ['', '/abs', 'C:/abs', 'a/../b', 'a\\b', 'a/bad:name', 'a/con.txt', 'a/trailing.', 'a/trailing ']) {
    assert.ok(portablePathProblem(bad), `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('resolveDataHome follows the data directory rules of each platform', () => {
  assert.equal(resolveDataHome({ XDG_DATA_HOME: '/xdg/data' }, '/home/u', 'linux'), '/xdg/data');
  assert.equal(resolveDataHome({ XDG_DATA_HOME: 'relative' }, '/home/u', 'linux'), '/home/u/.local/share');
  assert.equal(resolveDataHome({}, '/home/u', 'linux'), '/home/u/.local/share');
  assert.equal(
    resolveDataHome({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u', 'win32'),
    'C:\\Users\\u\\AppData\\Local',
  );
  assert.equal(resolveDataHome({ LOCALAPPDATA: 'relative' }, 'C:\\Users\\u', 'win32'), 'C:\\Users\\u\\AppData\\Local');
  assert.equal(resolveDataHome({}, '/Users/u', 'darwin'), '/Users/u/Library/Application Support');
  assert.equal(resolveDataHome({ XDG_DATA_HOME: '/xdg/data' }, '/home/u', 'freebsd'), '/xdg/data');
  assert.equal(resolveDataHome({ XDG_DATA_HOME: 'relative' }, '/home/u', 'openbsd'), '/home/u/.local/share');
  assert.equal(resolveDataHome({}, '/home/u', 'netbsd'), '/home/u/.local/share');
});

test('probeHorizonEnv follows the XDG data home on Linux', { skip: process.platform !== 'linux' }, (t) => {
  const dir = tempDir(t);
  const probe = probeHorizonEnv({ env: { HOME: dir, PATH: '', XDG_DATA_HOME: path.join(dir, 'xdg-data') }, runVersions: false });
  assert.equal(probe.paths.horizonHome.path, path.join(dir, 'xdg-data', 'horizon'));
  const fallback = probeHorizonEnv({ env: { HOME: dir, PATH: '', XDG_DATA_HOME: 'relative' }, runVersions: false });
  assert.equal(fallback.paths.horizonHome.path, path.join(dir, '.local', 'share', 'horizon'));
});

test('probeHorizonEnv honors --game, HORIZON_HOME, HORIZON_GAME_DIR and HORIZON_SDK_BASE', (t) => {
  const dir = tempDir(t);
  const home = path.join(dir, 'home');
  const game = path.join(dir, 'custom-game');
  fs.mkdirSync(path.join(game, 'horizon-mods'), { recursive: true });
  fs.writeFileSync(path.join(game, 'options.txt'), '');
  fs.writeFileSync(path.join(game, 'horizon-mods.txt'), '');
  const baseEnv = { PATH: '', HOME: home };
  const ignoredHome = path.join(dir, 'ignored-home');
  const ignoredGame = path.join(dir, 'ignored-game');

  const byOption = probeHorizonEnv({
    env: { ...baseEnv, HORIZON_HOME: ignoredHome, HORIZON_GAME_DIR: ignoredGame },
    gameDir: game,
    runVersions: false,
  });
  assert.equal(byOption.paths.gameDir.path, game);
  assert.equal(byOption.paths.gameDir.source, 'option');
  assert.equal(byOption.paths.gameDir.exists, true);
  assert.equal(byOption.paths.gameDir.hasOptionsTxt, true);
  assert.equal(byOption.paths.horizonHome.path, ignoredHome);
  assert.equal(byOption.paths.contentModsDir.path, path.join(game, 'horizon-mods'));
  assert.equal(byOption.paths.enabledModsFile.path, path.join(game, 'horizon-mods.txt'));
  assert.equal(byOption.paths.enabledModsFile.exists, true);

  const byHome = probeHorizonEnv({ env: { ...baseEnv, HORIZON_HOME: game }, runVersions: false });
  assert.equal(byHome.paths.horizonHome.path, game);
  assert.equal(byHome.paths.horizonHome.source, 'HORIZON_HOME');
  assert.equal(byHome.paths.gameDir.path, game);
  assert.equal(byHome.paths.gameDir.source, 'HORIZON_HOME');

  const byGameEnv = probeHorizonEnv({
    env: { ...baseEnv, HORIZON_HOME: path.join(dir, 'horizon-home'), HORIZON_GAME_DIR: game },
    runVersions: false,
  });
  assert.equal(byGameEnv.paths.horizonHome.path, path.join(dir, 'horizon-home'));
  assert.equal(byGameEnv.paths.gameDir.path, game);
  assert.equal(byGameEnv.paths.gameDir.source, 'HORIZON_GAME_DIR');

  const sdk = path.join(dir, 'sdk-mirror');
  const withSdk = probeHorizonEnv({ env: { ...baseEnv, HORIZON_SDK_BASE: sdk }, runVersions: false });
  assert.deepEqual(withSdk.paths.sdkBase, { configured: true, path: sdk });
  const withoutSdk = probeHorizonEnv({ env: baseEnv, runVersions: false });
  assert.deepEqual(withoutSdk.paths.sdkBase, { configured: false, path: null });
});

test('probeHorizonEnv reports missing directories as not ready', (t) => {
  const home = path.join(tempDir(t), 'missing-home');
  const game = path.join(home, 'missing-game');
  const probe = probeHorizonEnv({ env: { PATH: '', HOME: home, HORIZON_GAME_DIR: game }, runVersions: false });
  for (const key of ['horizonHome', 'gameDir', 'contentModsDir', 'nativeModsDir']) {
    assert.equal(probe.paths[key].exists, false, `${key} should be missing`);
    assert.equal(probe.paths[key].entryCount, 0, `${key} should have no entries`);
  }
  assert.equal(probe.paths.gameDir.hasOptionsTxt, false);
  assert.equal(probe.paths.enabledModsFile.exists, false);
  assert.deepEqual(probe.readiness.inspect, { ready: true, missing: [] });
  assert.deepEqual(probe.readiness.build, { ready: false, missing: ['cargo', 'rustc', 'cargo-horizon-mod'] });
  assert.deepEqual(probe.readiness.launch, { ready: false, missing: ['horizon-launcher', 'Horizon game directory'] });
  assert.deepEqual(probe.summary, {
    inspectReady: true,
    buildReady: false,
    launchReady: false,
    installedContentMods: 0,
    installedNativeMods: 0,
  });
});

test('createParityPlan and compareParity prove parity only with complete evidence', () => {
  const inspection = inspectMod(FIXTURE);
  const mapping = mapJavaToHorizon(inspection);
  const plan = createParityPlan(inspection, mapping);
  const again = createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.equal(planToJson(plan), planToJson(again));
  assert.equal(plan.schemaVersion, 1);
  assert.equal(plan.kind, 'horizon-port-parity-plan');
  assert.equal(plan.mod.id, 'samplecraft');
  assert.ok(plan.rows.length >= 10);
  assert.equal(plan.rows[0].id, 'PAR-001');
  assert.equal(plan.summary.total, plan.rows.length);
  assert.ok(plan.rows.some((row) => row.category === 'assets'));
  assert.ok(plan.rows.some((row) => row.category === 'data'));
  assert.ok(plan.rows.some((row) => row.mappingId === 'mixin'));
  assert.ok(parityPlanToText(plan).includes('| PAR-001 |'));

  const allPass = plan.rows.map((row) => `PASS ${row.id} | scenario evidence for ${row.id}`).join('\n');
  const achieved = compareParity(plan, allPass);
  assert.equal(achieved.achieved, true);
  assert.equal(achieved.result, 'PARITY ACHIEVED');
  assert.equal(achieved.summary.pass, plan.rows.length);
  assert.equal(achieved.summary.missing, 0);
  assert.ok(compareParityToText(achieved).includes('PARITY ACHIEVED'));

  const missingOne = plan.rows.slice(1).map((row) => `PASS ${row.id} | ok`).join('\n');
  const missing = compareParity(plan, missingOne);
  assert.equal(missing.achieved, false);
  assert.equal(missing.summary.missing, 1);

  const failed = compareParity(plan, [
    `FAIL ${plan.rows[0].id} | regression observed`,
    `BLOCKED ${plan.rows[1].id} | waiting on build`,
  ].join('\n'));
  assert.equal(failed.achieved, false);
  assert.equal(failed.summary.fail, 1);
  assert.equal(failed.summary.blocked, 1);

  const emptyNote = compareParity(plan, `PASS ${plan.rows[0].id} | `);
  assert.equal(emptyNote.rows[0].status, 'invalid');
  assert.equal(emptyNote.achieved, false);

  const malformed = compareParity(plan, `${allPass}\nthis is not evidence`);
  assert.equal(malformed.achieved, false);
  assert.equal(malformed.parseErrors.length, 1);

  const duplicate = compareParity(plan, `${allPass}\nPASS ${plan.rows[0].id} | duplicate`);
  assert.equal(duplicate.achieved, false);
  assert.ok(duplicate.parseErrors.some((line) => line.includes('duplicate')));

  const extra = compareParity(plan, `${allPass}\nPASS PAR-999 | unplanned`);
  assert.equal(extra.achieved, false);
  assert.deepEqual(extra.unplanned, ['PAR-999']);

  const objectEvidence = Object.fromEntries(plan.rows.map((row) => [row.id, { status: 'pass', evidence: 'object evidence' }]));
  assert.equal(compareParity(plan, objectEvidence).achieved, true);

  const parsed = parseEvidenceText('# comment\nPASS PAR-001 | good\nFAIL PAR-002 | bad\n');
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.get('PAR-001').status, 'pass');
  assert.equal(parsed.entries.get('PAR-002').status, 'fail');

  const emptyPlan = compareParity({ rows: [] }, '');
  assert.equal(emptyPlan.achieved, false);
});

test('parity plans add data migration, hook semantics and mechanics rows deterministically', () => {
  const inspection = inspectMod(FIXTURE);
  const mapping = mapJavaToHorizon(inspection);
  const plan = createParityPlan(inspection, mapping);
  assert.equal(planToJson(plan), planToJson(createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)))));

  const ids = plan.rows.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ids.map((_, index) => `PAR-${String(index + 1).padStart(3, '0')}`));
  assert.equal(plan.rows[0].category, 'metadata');
  assert.ok(plan.rows.some((row) => row.category === 'assets'));
  assert.ok(plan.rows.some((row) => row.category === 'data'));
  assert.ok(plan.rows.some((row) => row.mappingId === 'mixin'));
  assert.ok(plan.rows.some((row) => row.mappingId === 'fabric-events'));
  assert.ok(!plan.rows.some((row) => row.category === 'mechanics'), 'mechanics rows need an explicit input');

  // New row groups are appended, so every earlier row keeps its id and order.
  const newCategories = new Set(['data-migration', 'hook-semantics', 'mechanics', 'licence-gate']);
  const firstNew = plan.rows.findIndex((row) => newCategories.has(row.category));
  assert.ok(firstNew > 0);
  assert.ok(plan.rows.slice(firstNew).every((row) => newCategories.has(row.category)));

  const dataCategories = Object.keys(inspection.content.data.byCategory).sort();
  const migrationRows = plan.rows.filter((row) => row.category === 'data-migration');
  assert.deepEqual(migrationRows.map((row) => row.dataMigration.category), dataCategories);
  for (const row of migrationRows) {
    assert.equal(row.dataMigration.schema, 'horizon-api-0.2');
    assert.equal(row.dataMigration.action, 'validate-or-migrate');
    assert.ok(row.dataMigration.fileCount > 0);
    assert.deepEqual(row.dataMigration.namespaces, inspection.content.data.namespaces);
    assert.equal(row.dataMigration.sourceRoot, `data/<namespace>/${row.dataMigration.category}/`);
    assert.equal(row.dataMigration.horizonRoot, `data/<namespace>/horizon/${row.dataMigration.category}/`);
    assert.ok(row.dataMigration.sources.includes('HORIZON-CONTENT'));
    assert.ok(row.originalEvidence.length > 0);
    assert.ok(row.requirement.includes(String(row.dataMigration.fileCount)));
    assert.ok(row.verification.includes(row.dataMigration.category));
  }

  const hookRows = plan.rows.filter((row) => row.category === 'hook-semantics');
  const hookIds = hookRows.map((row) => row.sourceMappingId);
  for (const id of ['entrypoint', 'fabric-events', 'mixin']) assert.ok(hookIds.includes(id), `missing hook row for ${id}`);
  assert.deepEqual(hookIds, [...hookIds].sort());
  for (const row of hookRows) {
    assert.ok(row.hookSemantics.kinds.length > 0);
    assert.ok(row.hookSemantics.contracts.length > 0);
    for (const flag of ['cancellable', 'priority', 'receiveCancelled']) {
      assert.ok(['yes', 'no', 'mixed', 'unknown'].includes(row.hookSemantics[flag]), `bad ${flag}`);
    }
    assert.ok(Array.isArray(row.hookSemantics.out));
    assert.ok(row.hookSemantics.sources.length > 0);
    assert.ok(row.originalEvidence.length > 0);
    assert.ok(row.verification.length > 0);
  }
  const eventHook = hookRows.find((row) => row.sourceMappingId === 'fabric-events');
  assert.deepEqual(eventHook.hookSemantics.contracts, ['cancel', 'listen']);
  assert.equal(eventHook.hookSemantics.cancellable, 'mixed');
  assert.equal(eventHook.hookSemantics.priority, 'yes');
  assert.equal(hookRows.find((row) => row.sourceMappingId === 'mixin').hookSemantics.cancellable, 'unknown');

  const mechanics = [
    { name: 'hud_margin', group: 'render', value: 8, unit: 'px', source: 'SampleCraftClient.java:20' },
    { name: 'ruby_drop_chance', group: 'loot', value: 0.25, unit: 'fraction', source: 'data/samplecraft/loot_tables/blocks/ruby_ore.json' },
    { name: 'hud_margin', group: 'render', value: 8, unit: 'px', source: 'SampleCraftClient.java:20' },
  ];
  const withMechanics = createParityPlan(inspection, mapping, { mechanics });
  assert.equal(planToJson(withMechanics), planToJson(createParityPlan(inspection, mapping, { mechanics: [...mechanics].reverse() })));
  const mechanicsRows = withMechanics.rows.filter((row) => row.category === 'mechanics');
  assert.deepEqual(mechanicsRows.map((row) => [row.mechanics.group, row.mechanics.name]), [['loot', 'ruby_drop_chance'], ['render', 'hud_margin']]);
  for (const row of mechanicsRows) {
    assert.deepEqual(Object.keys(row.mechanics), ['name', 'group', 'value', 'unit', 'source']);
    assert.ok(row.originalEvidence.includes(row.mechanics.source));
    assert.ok(row.verification.includes(String(row.mechanics.value)));
    assert.ok(row.verification.includes(row.mechanics.unit));
    assert.equal(row.mappingStatus, 'supported');
  }
  assert.deepEqual(withMechanics.rows.slice(0, plan.rows.length), plan.rows);
  assert.ok(buildReport(FIXTURE, { mechanics }).plan.rows.some((row) => row.category === 'mechanics'));

  for (const bad of [{}, [{ name: 'x' }], [{ name: 'x', group: 'g', value: Number.NaN, unit: 'u', source: 's' }], [null]]) {
    assert.throws(() => createParityPlan(inspection, mapping, { mechanics: bad }), /mechanics/);
  }
});

test('evidence v2 carries authority, artifact digests and plan digests alongside v1 lines', () => {
  const inspection = inspectMod(FIXTURE);
  const plan = createParityPlan(inspection, mapJavaToHorizon(inspection));
  plan.planDigest = planDigest(plan);
  const sha = 'a'.repeat(64);
  const v2 = plan.rows
    .map((row, index) => `PASS ${row.id} authority=${index === 0 ? 'shipped-artifact' : 'controlled-replay'} artifact=target/horizon-mod/samplecraft.hmod sha256=${sha} plan=${plan.planDigest} | v2 evidence for ${row.id}`)
    .join('\n');
  const result = compareParity(plan, v2);
  assert.equal(result.achieved, true);
  assert.equal(result.rows[0].authority, 'shipped-artifact');
  assert.equal(result.rows[0].artifact, 'target/horizon-mod/samplecraft.hmod');
  assert.equal(result.rows[0].sha256, sha);
  assert.equal(result.rows[0].planDigest, plan.planDigest);
  const text = compareParityToText(result);
  assert.equal(text, compareParityToText(compareParity(plan, v2)));
  assert.ok(text.includes(`[authority=shipped-artifact artifact=target/horizon-mod/samplecraft.hmod sha256=${sha} plan=${plan.planDigest}]`));

  // v1 lines keep their exact note, including `=` and a second `|`.
  const v1 = parseEvidenceText('PASS PAR-001 | note authority=external | second part');
  assert.equal(v1.errors.length, 0);
  assert.equal(v1.entries.get('PAR-001').status, 'pass');
  assert.equal(v1.entries.get('PAR-001').evidence, 'note authority=external | second part');
  assert.equal(v1.entries.get('PAR-001').authority, null);
  // A plan carrying a digest still accepts plain v1 evidence.
  const v1Result = compareParity(plan, plan.rows.map((row) => `PASS ${row.id} | v1 evidence`).join('\n'));
  assert.equal(v1Result.achieved, true);

  // Object evidence accepts the same v2 fields.
  const objects = Object.fromEntries(plan.rows.map((row) => [row.id, {
    status: 'pass',
    evidence: 'object v2',
    authority: 'live-observation',
    artifact: 'logs/run.txt',
    sha256: sha,
    planDigest: plan.planDigest,
  }]));
  const objectResult = compareParity(plan, objects);
  assert.equal(objectResult.achieved, true);
  assert.equal(objectResult.rows[0].authority, 'live-observation');
});

test('evidence v2 fails closed on unknown authority, missing authority, bad digests and stale plans', () => {
  const inspection = inspectMod(FIXTURE);
  const plan = createParityPlan(inspection, mapJavaToHorizon(inspection));
  const id = plan.rows[0].id;

  const unknown = compareParity(plan, `PASS ${id} authority=guesswork | note`);
  assert.equal(unknown.achieved, false);
  assert.ok(unknown.parseErrors.some((error) => error.includes('unknown authority')));

  const missing = compareParity(plan, `PASS ${id} artifact=target/sample.hmod | note`);
  assert.equal(missing.achieved, false);
  assert.ok(missing.parseErrors.some((error) => error.includes('authority is required')));

  const badDigest = compareParity(plan, `PASS ${id} authority=controlled-replay sha256=not-a-digest | note`);
  assert.equal(badDigest.achieved, false);
  assert.ok(badDigest.parseErrors.some((error) => error.includes('sha256 must be 64 hexadecimal')));

  const unknownField = compareParity(plan, `PASS ${id} confidence=high | note`);
  assert.equal(unknownField.achieved, false);
  assert.ok(unknownField.parseErrors.some((error) => error.includes('unknown evidence field')));

  plan.planDigest = planDigest(plan);
  const stale = compareParity(plan, `PASS ${id} plan=sha256:previous | note`);
  assert.equal(stale.achieved, false);
  assert.ok(stale.parseErrors.some((error) => error.includes('does not match plan')));
});

test('plan rows can require a minimum evidence authority', () => {
  const inspection = inspectMod(FIXTURE);
  const plan = createParityPlan(inspection, mapJavaToHorizon(inspection));
  plan.rows[0].requiredAuthority = 'controlled-replay';
  plan.planDigest = planDigest(plan);
  const allPass = (first) => [first, ...plan.rows.slice(1).map((row) => `PASS ${row.id} | ok`)].join('\n');

  const weak = compareParity(plan, allPass(`PASS ${plan.rows[0].id} authority=external | upstream docs`));
  assert.equal(weak.rows[0].status, 'invalid');
  assert.equal(weak.achieved, false);
  assert.ok(weak.parseErrors.some((error) => error.includes('weaker than required')));

  const missing = compareParity(plan, allPass(`PASS ${plan.rows[0].id} | v1 evidence`));
  assert.equal(missing.rows[0].status, 'invalid');
  assert.ok(missing.parseErrors.some((error) => error.includes('no authority')));

  const strong = compareParity(plan, allPass(`PASS ${plan.rows[0].id} authority=shipped-artifact | package digest`));
  assert.equal(strong.rows[0].status, 'pass');
  assert.equal(strong.achieved, true);

  plan.rows[0].requiredAuthority = 'vibes';
  plan.planDigest = planDigest(plan);
  const unknown = compareParity(plan, allPass(`PASS ${plan.rows[0].id} authority=shipped-artifact | package digest`));
  assert.equal(unknown.achieved, false);
  assert.ok(unknown.parseErrors.some((error) => error.includes('unknown requiredAuthority')));
});

test('parity plan digest is stable, content-bound and stale plans never claim parity', () => {
  const plan = createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.match(plan.planDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(planDigest(plan), plan.planDigest);
  assert.deepEqual(validateParityPlan(plan), []);
  assert.ok(planToJson(plan).includes('"planDigest": "sha256:'));
  assert.ok(parityPlanToText(plan).includes(`- Plan digest: ${plan.planDigest}`));

  const equivalent = createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.equal(planDigest(equivalent), plan.planDigest);
  const reordered = Object.fromEntries(Object.entries(plan).reverse());
  assert.equal(planDigest(reordered), plan.planDigest);
  assert.equal(planDigest({ ...plan, planDigest: `sha256:${'0'.repeat(64)}` }), plan.planDigest);

  const changedRows = plan.rows.map((row) => ({ ...row }));
  changedRows[0].requirement = `${changedRows[0].requirement} changed`;
  const changedPlan = { ...plan, rows: changedRows };
  assert.notEqual(planDigest(changedPlan), plan.planDigest);
  assert.notEqual(planDigest({ ...plan, mod: { ...plan.mod, version: '9.9.9' } }), plan.planDigest);
  assert.notEqual(planDigest({ ...plan, rows: [...plan.rows].reverse() }), plan.planDigest);

  const allPass = plan.rows.map((row) => `PASS ${row.id} | evidence for ${row.id}`).join('\n');
  const stale = compareParity(changedPlan, allPass);
  assert.equal(stale.achieved, false);
  assert.equal(stale.result, 'NOT ACHIEVED');
  assert.equal(stale.planDigest, planDigest(changedPlan));
  assert.ok(stale.planErrors.some((error) => error.includes('stale or modified plan')));
  assert.ok(compareParityToText(stale).includes('Plan digest:'));
  assert.ok(compareParityToText(stale).includes('Plan validation errors:'));

  const duplicatePlan = {
    ...plan,
    rows: [plan.rows[0], plan.rows[0]],
    summary: { total: 2, byMappingStatus: { supported: 0, partial: 0, unsupported: 0 } },
  };
  duplicatePlan.summary.byMappingStatus[plan.rows[0].mappingStatus] = 2;
  delete duplicatePlan.planDigest;
  assert.ok(validateParityPlan(duplicatePlan).some((error) => error.includes('duplicates')));
  assert.equal(compareParity(duplicatePlan, `PASS ${plan.rows[0].id} | ok`).achieved, false);

  const badSummary = validateParityPlan({
    ...plan,
    summary: { total: plan.rows.length + 1, byMappingStatus: { supported: 0, partial: 0, unsupported: 0 } },
  });
  assert.ok(badSummary.includes('summary.total must equal rows.length'));
  assert.ok(badSummary.some((error) => error.startsWith('summary.byMappingStatus.supported must be')));

  const badRow = validateParityPlan({ ...plan, rows: [{ ...plan.rows[0], mappingStatus: 'unknown' }], summary: { total: 1, byMappingStatus: { supported: 0, partial: 0, unsupported: 0 } } });
  assert.ok(badRow.some((error) => error.includes('mappingStatus must be one of')));

  assert.deepEqual(validateParityPlan(null), ['plan must be an object']);
  assert.throws(() => compareParity({ rows: 'not-an-array' }, ''), /Invalid parity plan/);
  assert.equal(compareParity({ rows: [] }, '').achieved, false);
});

test('buildReport, renderReport and reportMod are deterministic text without timestamps', () => {
  const parts = buildReport(FIXTURE);
  const report = renderReport(parts);
  assert.equal(report, reportMod(FIXTURE));
  assert.ok(report.startsWith('# Horizon Port Report: SampleCraft (samplecraft) 1.2.3'));
  assert.ok(report.includes('## Classification'));
  assert.ok(report.includes('## API Mapping'));
  assert.ok(report.includes('## Parity Plan'));
  assert.ok(report.includes('- Licence tier: permissive (Permissive open source)'));
  assert.ok(report.includes('- Allowed evidence: source, jar-metadata, resource-files, runtime-oracle, public-docs, logs, scenario-outputs'));
  assert.match(report, /- Publication gate: publish with attribution.*ported_from/);
  assert.ok(report.includes('- Clean-room: not required for this licence tier'));
  assert.ok(report.includes('- Ported from: missing from horizon-mod.toml (required fields: id, version, license, url)'));
  assert.ok(!report.includes(ROOT));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(report));
  const classification = classifyInspection(parts.inspection, parts.mapping);
  assert.equal(classification.classification, 'Partly');
});

test('searchRegistry searches API map, local mod roots and registry index', (t) => {
  const api = searchRegistry('registry');
  assert.ok(api.results.some((item) => item.kind === 'api' && item.id === 'registry'));
  assert.equal(api.summary.api, api.results.filter((item) => item.kind === 'api').length);

  const local = searchRegistry('samplecraft', { roots: [FIXTURE] });
  const mod = local.results.find((item) => item.kind === 'mod');
  assert.equal(mod.id, 'samplecraft');
  assert.equal(mod.source, 'local src/main/resources/fabric.mod.json');
  assert.match(searchRegistryToText(local), /\[mod\] samplecraft/);

  const indexPath = path.join(tempDir(t), 'index.json');
  fs.writeFileSync(indexPath, JSON.stringify({
    schema: 1,
    projects: [{
      id: 'samplelib',
      kind: 'native-mod',
      license: 'MIT',
      source: 'https://example.invalid/samplelib',
      versions: [{ api: '0.2', side: 'server', game: '26.3', capabilities: ['registries'] }],
    }],
  }));
  const indexed = searchRegistry('samplelib', { index: indexPath });
  assert.ok(indexed.results.some((item) => item.kind === 'registry-project' && item.id === 'samplelib'));
  assert.equal(indexed.summary.registryProject, 1);
});

test('searchRegistry validates registry index schema 1, revoked entries and malformed projects', () => {
  const result = searchRegistry('', { index: REGISTRY });
  assert.equal(result.index.schema, 1);
  assert.equal(result.index.error, null);
  assert.equal(result.index.projects, 4);
  assert.equal(result.index.versions, 7);
  assert.equal(result.index.revoked, 2);
  assert.equal(result.index.skippedProjects, 1);
  assert.equal(result.index.skippedVersions, 1);
  assert.equal(result.index.skippedRevoked, 0);
  assert.equal(result.summary.registryProject, 3);
  assert.equal(result.summary.registryRevoked, 1);
  assert.equal(result.summary.registrySkipped, 2);

  const project = (id) => result.results.find((item) => item.kind === 'registry-project' && item.id === id);
  assert.equal(project('samplelib').latest.version, '0.2.0');
  assert.equal(project('samplelib').latest.game, '26.3');
  assert.match(project('samplelib').summary, /versions=2 latest=0\.2\.0 latestGame=26\.3/);
  assert.equal(project('revoked_sample').revoked, true);
  assert.equal(project('revoked_sample').revokedReason, 'Synthetic revocation for tests.');
  assert.equal(project('partial_revoke').revoked, false);
  assert.equal(project('partial_revoke').revokedVersions, 1);
  assert.equal(project('partial_revoke').revokedReason, 'Synthetic bad build.');
  assert.equal(project('Bad Id'), undefined);

  assert.ok(searchRegistry('registries', { index: REGISTRY }).results.some((item) => item.id === 'samplelib'));
  assert.ok(searchRegistry('Sample UI', { index: REGISTRY }).results.some((item) => item.id === 'sampleui'));
  assert.ok(searchRegistry('fixture-tag', { index: REGISTRY }).results.some((item) => item.id === 'samplelib'));
  assert.ok(searchRegistry('26.2', { index: REGISTRY }).results.some((item) => item.id === 'samplelib'));

  const text = searchRegistryToText(result);
  assert.equal(text, searchRegistryToText(searchRegistry('', { index: REGISTRY })));
  assert.match(text, /registryProject=3 registryRevoked=1 registrySkipped=2/);
  assert.ok(!text.includes(os.tmpdir()));
});

test('searchRegistry refuses newer registry schemas and skips duplicate or unreadable indexes', (t) => {
  const dir = tempDir(t);
  const project = (id) => ({
    id,
    license: 'MIT',
    source: `https://example.invalid/${id}`,
    versions: [{ version: '1.0.0', game: '26.3' }],
  });

  const schemaTwo = path.join(dir, 'schema-2.json');
  fs.writeFileSync(schemaTwo, JSON.stringify({ schema: 2, projects: [project('future')] }));
  const future = searchRegistry('future', { index: schemaTwo });
  assert.equal(future.index.schema, null);
  assert.match(future.index.error, /unsupported registry index schema 2: update Horizon/);
  assert.equal(future.summary.registryProject, 0);
  assert.ok(!future.results.some((item) => item.kind === 'registry-project'));

  const duplicates = path.join(dir, 'duplicates.json');
  fs.writeFileSync(duplicates, JSON.stringify({ schema: 1, projects: [project('dup'), project('dup')] }));
  const dup = searchRegistry('dup', { index: duplicates });
  assert.equal(dup.index.projects, 0);
  assert.equal(dup.index.skippedProjects, 2);
  assert.equal(dup.summary.registryProject, 0);

  const badRevoked = path.join(dir, 'bad-revoked.json');
  fs.writeFileSync(badRevoked, JSON.stringify({ schema: 1, projects: [project('kept')], revoked: ['nope'] }));
  const revoked = searchRegistry('kept', { index: badRevoked });
  assert.equal(revoked.index.skippedRevoked, 1);
  assert.equal(revoked.summary.registrySkipped, 1);
  assert.equal(revoked.summary.registryProject, 1);

  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{ not json');
  const unreadable = searchRegistry('anything', { index: broken });
  assert.match(unreadable.index.error, /broken\.json is missing or not valid JSON/);
  assert.equal(unreadable.summary.registrySkipped, 0);
});

test('searchRegistry dedupes local roots and labels hmod and jar archives', (t) => {
  const dir = tempDir(t);
  const jar = path.join(dir, 'samplecraft.jar');
  const hmod = path.join(dir, 'samplecraft.hmod');
  fs.copyFileSync(JAR, jar);
  fs.copyFileSync(JAR, hmod);

  const result = searchRegistry('samplecraft', { roots: [FIXTURE, FIXTURE, jar, hmod] });
  const mods = result.results.filter((item) => item.kind === 'mod');
  assert.equal(mods.length, 1);
  assert.equal(mods[0].id, 'samplecraft');
  assert.equal(result.local.roots, 4);
  assert.equal(result.local.mods, 1);
  assert.equal(result.local.duplicates, 3);
  assert.equal(result.local.truncated, false);
  assert.match(searchRegistryToText(result), /Local: 3 duplicate root or manifest entries skipped/);

  const jarOnly = searchRegistry('samplecraft', { roots: [jar] });
  assert.equal(jarOnly.results.find((item) => item.kind === 'mod').source, 'local jar archive samplecraft.jar');
  const hmodOnly = searchRegistry('samplecraft', { roots: [hmod] });
  assert.equal(hmodOnly.results.find((item) => item.kind === 'mod').source, 'local hmod archive samplecraft.hmod');

  const horizon = searchRegistry('horizon', { roots: [path.join(LOADERS, 'horizon-mod')] });
  const horizonMod = horizon.results.find((item) => item.kind === 'mod');
  assert.equal(horizonMod.source, 'local horizon-mod.toml');
});

test('searchRegistry dedupes one manifest with LF and CRLF line endings', (t) => {
  const dir = tempDir(t);
  const manifest = '{\n  "schemaVersion": 1,\n  "id": "line_endings",\n  "version": "1.0.0",\n  "name": "Line Endings",\n  "license": "MIT"\n}\n';
  const lf = path.join(dir, 'lf');
  const crlf = path.join(dir, 'crlf');
  fs.mkdirSync(lf);
  fs.mkdirSync(crlf);
  fs.writeFileSync(path.join(lf, 'fabric.mod.json'), manifest);
  fs.writeFileSync(path.join(crlf, 'fabric.mod.json'), manifest.replace(/\n/g, '\r\n'));

  const result = searchRegistry('line_endings', { roots: [lf, crlf] });
  assert.equal(result.results.filter((item) => item.kind === 'mod').length, 1);
  assert.equal(result.local.duplicates, 1);
});

test('searchRegistry limits local discovery and reports truncation', (t) => {
  const root = tempDir(t);
  for (const id of ['alpha_mod', 'beta_mod', 'gamma_mod']) {
    writeFile(root, path.join(id, 'fabric.mod.json'), JSON.stringify({
      id, name: id, version: '1.0.0', license: 'MIT',
    }));
  }
  const limited = searchRegistry('_mod', { roots: [root], limit: 2 });
  assert.equal(limited.results.filter((item) => item.kind === 'mod').length, 2);
  assert.equal(limited.local.limit, 2);
  assert.equal(limited.local.truncated, true);
  assert.match(searchRegistryToText(limited), /Local: truncated at 2 mods/);

  const all = searchRegistry('_mod', { roots: [root] });
  assert.equal(all.results.filter((item) => item.kind === 'mod').length, 3);
  assert.equal(all.local.truncated, false);
  assert.throws(() => searchRegistry('x', { roots: [root], limit: 0 }), /positive integer/);
});

test('searchRegistry launcher search is opt-in, parses JSON and reports failures', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock launcher scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const marker = path.join(dir, 'called-marker');
  const env = { ...process.env, PATH: dir };
  writeMockLauncher(dir, `
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.join(' ') !== 'mods search samplelib --json') {
  process.stderr.write('unexpected args: ' + args.join(' '));
  process.exit(9);
}
fs.writeFileSync(${JSON.stringify(marker)}, 'called');
process.stdout.write(JSON.stringify({ mods: [
  { id: 'samplelib', name: 'Sample Lib', version: '1.0.0', source: 'horizon', kind: 'native-mod' },
  { id: 'samplelib', name: 'Sample Lib', version: '1.0.0', source: 'horizon' },
  { version: '9.9.9' },
] }));
`);

  const offline = searchRegistry('samplelib', { env });
  assert.equal(fs.existsSync(marker), false);
  assert.equal(offline.launcher, null);

  const online = searchRegistry('samplelib', { launcher: true, env });
  assert.equal(fs.existsSync(marker), true);
  assert.equal(online.launcher.queried, true);
  assert.equal(online.launcher.error, null);
  assert.equal(online.launcher.entries, 3);
  assert.equal(online.launcher.results, 1);
  assert.equal(online.launcher.skipped, 2);
  assert.equal(online.summary.launcherMod, 1);
  const entry = online.results.find((item) => item.kind === 'launcher-mod');
  assert.equal(entry.id, 'samplelib');
  assert.equal(entry.source, 'horizon');
  assert.equal(entry.launcherSource, 'horizon');
  const onlineText = searchRegistryToText(online);
  assert.match(onlineText, /Launcher: 1 from horizon-launcher mods search samplelib --json/);
  assert.ok(!onlineText.includes(dir));

  writeMockLauncher(dir, 'process.exit(3);');
  const failed = searchRegistry('samplelib', { launcher: true, env });
  assert.match(failed.launcher.error, /exited with code 3/);
  assert.match(searchRegistryToText(failed), /Launcher: horizon-launcher mods search exited with code 3/);

  writeMockLauncher(dir, 'setTimeout(() => {}, 5000);');
  const timedOut = searchRegistry('samplelib', { launcher: true, env, launcherTimeout: 100 });
  assert.match(timedOut.launcher.error, /timed out after 100 ms/);

  writeMockLauncher(dir, "process.stdout.write('not json');");
  const invalid = searchRegistry('samplelib', { launcher: true, env });
  assert.match(invalid.launcher.error, /invalid JSON/);

  writeMockLauncher(dir, 'process.stdout.write(JSON.stringify({ unexpected: true }));');
  const shape = searchRegistry('samplelib', { launcher: true, env });
  assert.match(shape.launcher.error, /unrecognized JSON shape/);

  const missing = searchRegistry('samplelib', {
    launcher: true,
    env: { ...process.env, PATH: path.join(dir, 'missing') },
  });
  assert.match(missing.launcher.error, /not found on PATH/);
  assert.match(searchRegistryToText(missing), /Launcher: horizon-launcher not found on PATH/);
});

test('searchRegistryOnline is opt-in and parses Modrinth and CurseForge JSON', async () => {
  const calls = [];
  const transport = async (url, options) => {
    calls.push({ url, headers: options.headers, timeout: options.timeout });
    if (url.startsWith('https://api.modrinth.com/v2/search')) {
      return {
        status: 200,
        body: JSON.stringify({
          hits: [
            {
              project_id: 'AANobbMI',
              slug: 'sodium',
              title: 'Sodium',
              description: 'Rendering',
              author: 'jellysquid3',
              project_type: 'mod',
              downloads: 100,
              categories: ['fabric'],
              versions: ['1.21.1'],
              license: 'LGPL-3.0-only',
            },
            { project_id: 'AANobbMI', slug: 'sodium', title: 'Sodium duplicate' },
            { title: 'no id' },
          ],
        }),
      };
    }
    if (url.startsWith('https://api.curseforge.com/v1/mods/search')) {
      return {
        status: 200,
        body: JSON.stringify({
          data: [
            {
              id: 238222,
              slug: 'jei',
              name: 'Just Enough Items',
              summary: 'Items',
              downloadCount: 500,
              classId: 6,
              authors: [{ name: 'mezz' }],
              categories: [{ name: 'API and Library' }],
              links: { websiteUrl: 'https://www.curseforge.com/minecraft/mc-mods/jei' },
              licenseType: 'MIT',
            },
            { id: 238222, slug: 'jei', name: 'duplicate' },
            { name: 'no id' },
          ],
        }),
      };
    }
    throw new Error(`unexpected url ${url}`);
  };

  const offline = await searchRegistryOnline('sodium');
  assert.equal(calls.length, 0);
  assert.equal(offline.online, null);

  const options = {
    sources: ['modrinth', 'curseforge'],
    curseforgeApiKey: 'test-key',
    onlineTransport: transport,
    onlineLimit: 5,
  };
  const online = await searchRegistryOnline('sodium', options);
  assert.equal(calls.length, 2);
  const modrinthCall = calls.find((call) => call.url.includes('modrinth'));
  assert.match(modrinthCall.url, /query=sodium/);
  assert.match(modrinthCall.url, /limit=5/);
  assert.equal(modrinthCall.headers['x-api-key'], undefined);
  const curseforgeCall = calls.find((call) => call.url.includes('curseforge'));
  assert.equal(curseforgeCall.headers['x-api-key'], 'test-key');
  assert.match(curseforgeCall.url, /gameId=432/);
  assert.match(curseforgeCall.url, /pageSize=5/);
  assert.equal(curseforgeCall.timeout, 10000);

  assert.equal(online.online.sources.length, 2);
  assert.equal(online.online.sources[0].source, 'modrinth');
  assert.equal(online.online.sources[0].queried, true);
  assert.equal(online.online.sources[0].entries, 3);
  assert.equal(online.online.sources[0].skipped, 2);
  assert.equal(online.online.sources[0].results, 1);
  assert.equal(online.online.sources[1].source, 'curseforge');
  assert.equal(online.online.sources[1].skipped, 2);
  assert.equal(online.online.sources[1].results, 1);
  assert.equal(online.summary.onlineMod, 2);

  const modrinth = online.results.find((item) => item.platform === 'modrinth');
  assert.equal(modrinth.id, 'AANobbMI');
  assert.equal(modrinth.source, 'modrinth');
  assert.equal(modrinth.url, 'https://modrinth.com/mod/sodium');
  const curseforge = online.results.find((item) => item.platform === 'curseforge');
  assert.equal(curseforge.id, '238222');
  assert.equal(curseforge.source, 'curseforge');
  assert.equal(curseforge.url, 'https://www.curseforge.com/minecraft/mc-mods/jei');
  assert.equal(curseforge.author, 'mezz');
  assert.equal(curseforge.license, 'MIT');

  const text = searchRegistryToText(online);
  assert.match(text, /Online modrinth: 1 result\(s\)/);
  assert.match(text, /Online curseforge: 1 result\(s\)/);
  assert.ok(!text.includes('test-key'));
  assert.equal(text, searchRegistryToText(await searchRegistryOnline('sodium', options)));
});

test('searchRegistryOnline reports failures without retrying or leaking keys', async () => {
  let calls = 0;
  const respond = (response) => async () => {
    calls += 1;
    return response;
  };

  const limited = await searchRegistryOnline('x', {
    sources: ['modrinth'],
    onlineTransport: respond({ status: 429, retryAfter: '60', body: '' }),
  });
  assert.equal(calls, 1);
  assert.match(limited.online.sources[0].error, /rate limited by modrinth \(retry after 60\)/);
  assert.match(searchRegistryToText(limited), /Online modrinth: rate limited/);

  const failed = await searchRegistryOnline('x', {
    sources: ['modrinth'],
    onlineTransport: respond({ status: 503, body: '' }),
  });
  assert.equal(failed.online.sources[0].error, 'modrinth returned HTTP 503');

  const badJson = await searchRegistryOnline('x', {
    sources: ['modrinth'],
    onlineTransport: respond({ status: 200, body: 'not json' }),
  });
  assert.match(badJson.online.sources[0].error, /invalid JSON/);

  const badShape = await searchRegistryOnline('x', {
    sources: ['modrinth'],
    onlineTransport: respond({ status: 200, body: '{"unexpected":true}' }),
  });
  assert.match(badShape.online.sources[0].error, /unrecognized JSON shape/);

  const timedOut = await searchRegistryOnline('x', {
    sources: ['modrinth'],
    onlineTransport: respond({ error: 'request timed out after 100 ms' }),
    onlineTimeout: 100,
  });
  assert.match(timedOut.online.sources[0].error, /timed out after 100 ms/);

  calls = 0;
  const noKey = await searchRegistryOnline('x', {
    sources: ['curseforge'],
    curseforgeApiKey: null,
    onlineTransport: respond({ status: 200, body: '{"data":[]}' }),
  });
  assert.equal(calls, 0);
  assert.equal(noKey.online.sources[0].error, 'CURSEFORGE_API_KEY is not set');

  await assert.rejects(() => searchRegistryOnline('x', { sources: ['unknown'] }), /unknown online source/);
  await assert.rejects(() => searchRegistryOnline('x', { sources: ['modrinth'], onlineLimit: 26 }), /online limit/);
});

test('probeHorizonEnv reports missing tools cleanly and probes fake toolchains', (t) => {
  const emptyHome = path.join(tempDir(t), 'missing-home');
  const empty = probeHorizonEnv({ env: { PATH: '', HOME: emptyHome }, runVersions: false });
  assert.equal(empty.kind, 'horizon-port-env-probe');
  assert.ok(empty.tools.every((tool) => tool.found === false));
  assert.equal(empty.cargoHorizonMod.available, false);
  assert.equal(empty.horizon.launcher.queried, false);
  assert.equal(empty.horizon.rust.queried, false);
  assert.equal(empty.readiness.inspect.ready, true);
  assert.deepEqual(empty.readiness.inspect.missing, []);
  assert.equal(empty.readiness.build.ready, false);
  assert.equal(empty.readiness.launch.ready, false);
  const emptyText = probeHorizonEnvToText(empty);
  assert.ok(emptyText.includes('horizon-launcher: missing'));
  assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(emptyText));

  if (process.platform === 'win32') return;
  const bin = path.join(tempDir(t), 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const script = (name, body) => {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, 0o755);
  };
  script('cargo', 'if [ "$1" = "--version" ]; then echo "cargo 1.99.0"; exit 0; fi\nif [ "$1" = "horizon-mod" ]; then echo "cargo-horizon-mod 0.2.0"; exit 0; fi\nexit 1');
  script('rustc', 'echo "rustc 1.99.0"');
  script('horizon-launcher', 'case "$1" in\n  --version) echo "horizon-launcher 0.9.0" ;;\n  versions) echo \'{"installed":["nightly-test-2","nightly-test-1"],"selected":"nightly-test-2"}\' ;;\n  rust) echo \'{"pinned":"1.99.1","host":"x86_64-unknown-linux-gnu","installed":"/fake/rust","version":"rustc 1.99.1"}\' ;;\n  *) exit 1 ;;\nesac');
  script('java', 'echo "openjdk 21" >&2');
  const home = path.join(tempDir(t), 'home');
  const game = path.join(resolveDataHome({ HOME: home }, home), 'horizon');
  fs.mkdirSync(path.join(game, 'horizon-mods'), { recursive: true });
  fs.writeFileSync(path.join(game, 'options.txt'), '');
  fs.writeFileSync(path.join(game, 'horizon-mods', 'sample.hmod'), 'fixture');
  const env = { PATH: bin, HOME: home };
  const probe = probeHorizonEnv({ env });
  assert.equal(probe.readiness.inspect.ready, true);
  assert.equal(probe.readiness.build.ready, true);
  assert.equal(probe.readiness.launch.ready, true);
  assert.equal(probe.cargoHorizonMod.available, true);
  assert.match(probe.cargoHorizonMod.firstLine, /cargo-horizon-mod/);
  assert.deepEqual(probe.horizon.launcher.installedVersions, ['nightly-test-1', 'nightly-test-2']);
  assert.equal(probe.horizon.launcher.selectedVersion, 'nightly-test-2');
  assert.equal(probe.horizon.rust.available, true);
  assert.equal(probe.horizon.rust.pinned, '1.99.1');
  assert.match(probe.horizon.rust.version, /rustc 1\.99/);
  assert.equal(probe.paths.gameDir.hasOptionsTxt, true);
  assert.equal(probe.paths.contentModsDir.entryCount, 1);
  assert.match(probe.tools.find((tool) => tool.name === 'java').version, /openjdk 21/);
  const probeText = probeHorizonEnvToText(probe);
  assert.ok(probeText.includes('build: ready'));
  assert.ok(probeText.includes('installed versions: nightly-test-1, nightly-test-2'));
  assert.ok(probeText.includes('portable Rust: pinned=1.99.1'));
});

test('probeHorizonEnv parses launcher instances and mod lists with redacted paths', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock launcher scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const home = path.join(dir, 'home');
  const game = path.join(resolveDataHome({ HOME: home }, home), 'horizon');
  fs.mkdirSync(game, { recursive: true });
  const gameJson = JSON.stringify(game);
  writeMockLauncher(path.join(dir, 'bin'), `
const args = process.argv.slice(2);
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === '--version') process.stdout.write('horizon-launcher 0.9.0\\n');
else if (args[0] === 'versions') out({ installed: ['nightly-2', 'nightly-1'], selected: 'nightly-2' });
else if (args[0] === 'rust') out({ pinned: '1.99.1', host: 'x86_64-unknown-linux-gnu', version: 'rustc 1.99.1' });
else if (args[0] === 'instance' && args[1] === 'list') out({ selected: ${gameJson}, instances: [
  { name: 'testing', home: '/tmp/testing' },
  { name: 'default', home: ${gameJson}, selected: true },
] });
else if (args[0] === 'mods' && args[1] === 'list') out({ mods: [
  { id: 'zeta', title: 'Zeta', version: '2.0.0', number: '2.0.0', enabled: false, source: 'local', path: ${gameJson} + '/horizon-mods/zeta.hmod' },
  { id: 'alpha', title: 'Alpha', version: '1.0.0', number: '1.0.0', enabled: true, source: 'local', path: ${gameJson} + '/horizon-mods/alpha.hmod' },
  { id: 'beta', title: 'Beta', version: '3.0.0', source: 'registry', path: '/opt/mods/beta.hmod' },
] });
else process.exit(1);
`);
  const env = { PATH: path.join(dir, 'bin'), HOME: home };
  const probe = probeHorizonEnv({ env });
  assert.deepEqual(probe.horizon.launcher.installedVersions, ['nightly-1', 'nightly-2']);
  assert.equal(probe.horizon.launcher.instances.count, 2);
  assert.deepEqual(probe.horizon.launcher.instances.labels, ['default', 'testing']);
  assert.equal(probe.horizon.launcher.instances.selected, 'default');
  assert.equal(probe.horizon.launcher.mods.count, 3);
  assert.equal(probe.horizon.launcher.mods.enabled, 1);
  assert.equal(probe.horizon.launcher.mods.disabled, 1);
  assert.equal(probe.horizon.launcher.mods.unknownEnabled, 1);
  assert.deepEqual(probe.horizon.launcher.mods.sources, [
    { source: 'local', count: 2 },
    { source: 'registry', count: 1 },
  ]);
  assert.deepEqual(probe.horizon.launcher.mods.items.map((item) => item.id), ['alpha', 'beta', 'zeta']);
  assert.equal(probe.horizon.launcher.mods.items[0].title, 'Alpha');
  assert.equal(probe.horizon.launcher.mods.items[0].number, '1.0.0');
  assert.equal(probe.horizon.launcher.mods.items[0].file, '<game>/horizon-mods/alpha.hmod');
  assert.equal(probe.horizon.launcher.mods.items[1].file, 'beta.hmod');
  const launcherJson = JSON.stringify(probe.horizon.launcher);
  assert.ok(!launcherJson.includes(home), 'launcher report leaks the home path');
  assert.ok(!launcherJson.includes(dir), 'launcher report leaks the temp path');
  const probeText = probeHorizonEnvToText(probe);
  assert.ok(probeText.includes('instances: 2; selected=default [default, testing]'));
  assert.ok(probeText.includes('mods: total=3 enabled=1 disabled=1 unknown=1 sources=local:2, registry:1'));
  assert.deepEqual(probeHorizonEnv({ env }).horizon.launcher, probe.horizon.launcher);

  const skipped = probeHorizonEnv({ env, runVersions: false });
  assert.equal(skipped.horizon.launcher.queried, false);
  assert.equal(skipped.horizon.launcher.installedVersions, null);
  assert.equal(skipped.horizon.launcher.instances.queried, false);
  assert.equal(skipped.horizon.launcher.mods.queried, false);
});

test('probeHorizonEnv reports launcher JSON failures and never queries an absent launcher', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock launcher scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const home = path.join(dir, 'home');
  writeMockLauncher(path.join(dir, 'bin'), `
const args = process.argv.slice(2);
if (args[0] === '--version') process.stdout.write('horizon-launcher 0.9.0\\n');
else if (args[0] === 'versions') process.stdout.write('{broken');
else if (args[0] === 'instance') process.stdout.write('not json');
else if (args[0] === 'mods') process.stdout.write(JSON.stringify({ unexpected: true }));
else if (args[0] === 'rust') process.stdout.write(JSON.stringify({ version: 'rustc 1.99.1' }));
else process.exit(1);
`);
  const probe = probeHorizonEnv({ env: { PATH: path.join(dir, 'bin'), HOME: home } });
  assert.match(probe.horizon.launcher.error, /invalid JSON/);
  assert.match(probe.horizon.launcher.instances.error, /invalid JSON/);
  assert.equal(probe.horizon.launcher.mods.error, 'unexpected mod list JSON');
  const text = probeHorizonEnvToText(probe);
  assert.match(text, /installed versions: unavailable \(returned invalid JSON\)/);
  assert.match(text, /instances: unavailable \(returned invalid JSON\)/);
  assert.match(text, /mods: unavailable \(unexpected mod list JSON\)/);

  const absent = probeHorizonEnv({ env: { PATH: '', HOME: home } });
  assert.equal(absent.horizon.launcher.queried, false);
  assert.equal(absent.horizon.launcher.instances.queried, false);
  assert.equal(absent.horizon.launcher.mods.queried, false);
});

test('probeHorizonEnv reports launcher probe timeouts', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock launcher scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const home = path.join(dir, 'home');
  writeMockLauncher(path.join(dir, 'bin'), `
const args = process.argv.slice(2);
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === '--version') process.stdout.write('horizon-launcher 0.9.0\\n');
else if (args[0] === 'versions') out({ installed: ['v1'], selected: 'v1' });
else if (args[0] === 'instance') out({ instances: [] });
else if (args[0] === 'mods') setTimeout(() => {}, 10000);
else if (args[0] === 'rust') out({ version: 'rustc 1.99.1' });
else process.exit(1);
`);
  const probe = probeHorizonEnv({ env: { PATH: path.join(dir, 'bin'), HOME: home }, timeout: 1000 });
  assert.match(probe.horizon.launcher.mods.error, /timed out after 1000 ms/);
  assert.deepEqual(probe.horizon.launcher.installedVersions, ['v1']);
  assert.equal(probe.horizon.launcher.instances.count, 0);
});

test('probeHorizonEnv keeps the documented schema 1 contract', (t) => {
  const home = tempDir(t);
  const env = { PATH: '', HOME: home };
  const probe = probeHorizonEnv({ env, runVersions: false });
  assert.equal(probe.schemaVersion, ENV_PROBE_SCHEMA_VERSION);
  assert.equal(probe.schemaVersion, 1);
  assert.equal(probe.kind, 'horizon-port-env-probe');
  assert.deepEqual(Object.keys(probe).sort(), [
    'cargoHorizonMod', 'datapackTools', 'decompile', 'fallbackReadiness', 'horizon', 'kind', 'parsers', 'paths', 'platform', 'readiness', 'schemaVersion', 'shaderTools', 'summary', 'tools',
  ]);
  assert.deepEqual(Object.keys(probe.fallbackReadiness).sort(), [
    'archive', 'ast', 'build', 'datapack', 'decompile', 'inspect', 'launch', 'remap', 'resourcepack', 'search', 'shader',
  ]);
  for (const entry of Object.values(probe.fallbackReadiness)) {
    assert.deepEqual(Object.keys(entry).sort(), ['activeBackend', 'mode', 'optionalTools']);
    assert.ok(['native', 'partial', 'external', 'blocked'].includes(entry.mode));
    assert.ok(Array.isArray(entry.optionalTools));
  }
  assert.equal(probe.fallbackReadiness.archive.mode, 'native');
  assert.equal(probe.fallbackReadiness.inspect.mode, 'native');
  assert.equal(probe.fallbackReadiness.search.mode, 'native');
  assert.equal(probe.fallbackReadiness.decompile.mode, 'partial');
  assert.equal(probe.fallbackReadiness.remap.mode, 'partial');
  assert.equal(probe.fallbackReadiness.ast.mode, 'partial');
  assert.equal(probe.fallbackReadiness.shader.mode, 'partial');
  assert.equal(probe.fallbackReadiness.datapack.mode, 'partial');
  assert.equal(probe.fallbackReadiness.resourcepack.mode, 'partial');
  assert.equal(probe.fallbackReadiness.build.mode, 'blocked');
  assert.equal(probe.fallbackReadiness.launch.mode, 'blocked');
  assert.deepEqual(Object.keys(probe.datapackTools).sort(), ['horizonPortPackCli']);
  assert.deepEqual(Object.keys(probe.datapackTools.horizonPortPackCli).sort(), ['available', 'configured', 'label', 'version']);
  assert.deepEqual(Object.keys(probe.shaderTools).sort(), [
    'glslangValidator', 'horizonShader', 'naga', 'spirvCross',
  ]);
  for (const entry of Object.values(probe.shaderTools)) {
    assert.deepEqual(Object.keys(entry).sort(), ['available', 'configured', 'label', 'version']);
  }
  assert.deepEqual(Object.keys(probe.parsers).sort(), ['javac', 'treeSitter']);
  assert.deepEqual(Object.keys(probe.parsers.javac).sort(), ['available', 'major', 'version']);
  assert.deepEqual(Object.keys(probe.parsers.treeSitter).sort(), [
    'available', 'configured', 'grammarDirConfigured', 'grammarDirExists', 'grammarDirLabel', 'label', 'version',
  ]);
  assert.deepEqual(Object.keys(probe.decompile).sort(), [
    'availableBackends', 'jars', 'javaMajor', 'javaRaw', 'javapAvailable', 'mappingsPath', 'remapperReady', 'vineflowerJavaOk',
  ]);
  assert.deepEqual(Object.keys(probe.decompile.jars).sort(), [
    'cfr', 'decompiler', 'remapper', 'specialSource', 'vineflower',
  ]);
  for (const entry of Object.values(probe.decompile.jars)) {
    assert.deepEqual(Object.keys(entry).sort(), ['backend', 'configured', 'exists', 'label']);
  }
  assert.deepEqual(Object.keys(probe.platform).sort(), ['arch', 'node', 'os']);
  assert.ok(probe.tools.length > 0);
  for (const tool of probe.tools) {
    assert.deepEqual(Object.keys(tool).sort(), ['found', 'name', 'path', 'purpose', 'version']);
  }
  assert.deepEqual(Object.keys(probe.cargoHorizonMod).sort(), ['available', 'detail', 'firstLine']);
  assert.deepEqual(Object.keys(probe.horizon).sort(), ['launcher', 'rust']);
  assert.deepEqual(Object.keys(probe.horizon.launcher).sort(), [
    'error', 'installedVersions', 'instances', 'mods', 'queried', 'selectedVersion',
  ]);
  assert.deepEqual(Object.keys(probe.horizon.launcher.instances).sort(), ['count', 'error', 'labels', 'queried', 'selected']);
  assert.deepEqual(Object.keys(probe.horizon.launcher.mods).sort(), [
    'count', 'disabled', 'enabled', 'error', 'items', 'queried', 'sources', 'unknownEnabled',
  ]);
  assert.deepEqual(Object.keys(probe.horizon.rust).sort(), [
    'available', 'error', 'host', 'installPath', 'pinned', 'queried', 'version',
  ]);
  assert.deepEqual(Object.keys(probe.paths).sort(), [
    'contentModsDir', 'enabledModsFile', 'gameDir', 'horizonHome', 'nativeModsDir', 'sdkBase',
  ]);
  assert.deepEqual(Object.keys(probe.paths.horizonHome).sort(), ['entryCount', 'exists', 'path', 'source']);
  assert.deepEqual(Object.keys(probe.paths.gameDir).sort(), ['entryCount', 'exists', 'hasOptionsTxt', 'path', 'source']);
  assert.deepEqual(Object.keys(probe.paths.contentModsDir).sort(), ['entryCount', 'exists', 'path']);
  assert.deepEqual(Object.keys(probe.paths.nativeModsDir).sort(), ['entryCount', 'exists', 'path']);
  assert.deepEqual(Object.keys(probe.paths.enabledModsFile).sort(), ['exists', 'path']);
  assert.deepEqual(Object.keys(probe.paths.sdkBase).sort(), ['configured', 'path']);
  assert.deepEqual(Object.keys(probe.readiness).sort(), ['build', 'inspect', 'launch']);
  for (const key of ['inspect', 'build', 'launch']) {
    assert.deepEqual(Object.keys(probe.readiness[key]).sort(), ['missing', 'ready']);
  }
  assert.deepEqual(Object.keys(probe.summary).sort(), [
    'buildReady', 'inspectReady', 'installedContentMods', 'installedNativeMods', 'launchReady',
  ]);
  assert.equal(JSON.stringify(probe), JSON.stringify(probeHorizonEnv({ env, runVersions: false })));
  assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(JSON.stringify(probe)));
});

test('parseJavaVersion handles legacy, modern, and unparseable formats', () => {
  assert.equal(VINEFLOWER_MIN_JAVA_MAJOR, 17);
  assert.deepEqual(parseJavaVersion('java version "1.8.0_402"'), { raw: 'java version "1.8.0_402"', major: 8 });
  assert.deepEqual(parseJavaVersion('openjdk version "11.0.24" 2024-07-16'), { raw: 'openjdk version "11.0.24" 2024-07-16', major: 11 });
  assert.deepEqual(parseJavaVersion('openjdk version "17.0.12" 2024-07-16 LTS'), { raw: 'openjdk version "17.0.12" 2024-07-16 LTS', major: 17 });
  assert.deepEqual(parseJavaVersion('openjdk version "21.0.13.0.3" 2026-10-24'), { raw: 'openjdk version "21.0.13.0.3" 2026-10-24', major: 21 });
  assert.deepEqual(parseJavaVersion('openjdk version "25" 2025-09-16'), { raw: 'openjdk version "25" 2025-09-16', major: 25 });
  assert.deepEqual(parseJavaVersion('openjdk version "25-ea" 2025-06-01'), { raw: 'openjdk version "25-ea" 2025-06-01', major: 25 });
  assert.deepEqual(parseJavaVersion('openjdk 21'), { raw: 'openjdk 21', major: 21 });
  assert.deepEqual(parseJavaVersion(''), { raw: null, major: null });
  assert.deepEqual(parseJavaVersion(null), { raw: null, major: null });
  assert.deepEqual(parseJavaVersion('unknown runtime'), { raw: 'unknown runtime', major: null });
});

test('probeHorizonEnv reports Java major version, javap fallback, and redacted decompiler/remapper JARs', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java/javap scripts use a POSIX shell shebang');
    return;
  }
  const dir = tempDir(t);
  const home = path.join(dir, 'home');
  const toolsDir = path.join(home, 'tools');
  const bin21 = path.join(dir, 'bin21');
  const bin11 = path.join(dir, 'bin11');
  fs.mkdirSync(toolsDir, { recursive: true });
  fs.mkdirSync(bin21, { recursive: true });
  fs.mkdirSync(bin11, { recursive: true });

  const writeScript = (binDir, name, body) => {
    const file = path.join(binDir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, 0o755);
  };
  writeScript(bin21, 'java', 'echo \'openjdk version "21.0.13.0.3" 2026-10-24\' >&2');
  writeScript(bin21, 'javap', 'echo "21.0.13.0.3"');
  writeScript(bin11, 'java', 'echo \'openjdk version "11.0.24" 2024-07-16\' >&2');

  const vineflowerJar = path.join(toolsDir, 'vineflower-1.12.0.jar');
  const cfrJar = path.join(toolsDir, 'cfr-0.152.jar');
  const remapperJar = path.join(toolsDir, 'tiny-remapper-0.10.4.jar');
  const missingJar = path.join(dir, 'external', 'AutoRenamingTool-2.0.0.jar');
  fs.writeFileSync(vineflowerJar, 'placeholder');
  fs.writeFileSync(cfrJar, 'placeholder');
  fs.writeFileSync(remapperJar, 'placeholder');

  // Case 1: Java 21 + javap + existing Vineflower/CFR/tiny-remapper JARs
  const env21 = {
    PATH: bin21,
    HOME: home,
    HORIZON_VINEFLOWER_JAR: vineflowerJar,
    HORIZON_CFR_JAR: cfrJar,
    HORIZON_REMAPPER_JAR: remapperJar,
  };
  const probe21 = probeHorizonEnv({ env: env21 });
  assert.equal(probe21.decompile.javaMajor, 21);
  assert.equal(probe21.decompile.vineflowerJavaOk, true);
  assert.equal(probe21.decompile.javapAvailable, true);
  assert.deepEqual(probe21.decompile.availableBackends, ['vineflower', 'cfr', 'javap']);
  assert.equal(probe21.decompile.remapperReady, true);
  assert.equal(probe21.decompile.jars.vineflower.configured, true);
  assert.equal(probe21.decompile.jars.vineflower.exists, true);
  assert.equal(probe21.decompile.jars.vineflower.backend, 'vineflower');
  assert.equal(probe21.decompile.jars.vineflower.label, '<home>/tools/vineflower-1.12.0.jar');
  assert.equal(probe21.decompile.jars.remapper.backend, 'tiny-remapper');
  assert.equal(probe21.decompile.jars.decompiler.configured, false);
  const decompileJson = JSON.stringify(probe21.decompile);
  assert.ok(!decompileJson.includes(home), 'decompile block leaks home path');
  assert.ok(!decompileJson.includes(dir), 'decompile block leaks temp dir path');
  assert.equal(JSON.stringify(probe21.decompile), JSON.stringify(probeHorizonEnv({ env: env21 }).decompile));
  const text21 = probeHorizonEnvToText(probe21);
  assert.ok(text21.includes('java major: 21 (Vineflower 17+: ok)'));
  assert.ok(text21.includes('javap fallback: available'));
  assert.ok(text21.includes('vineflower JAR: found (<home>/tools/vineflower-1.12.0.jar; backend=vineflower)'));
  assert.ok(text21.includes('remapper: ready'));

  // Case 2: Java 11 (too old for Vineflower), no javap, CFR still allowed, missing ART remapper
  const env11 = {
    PATH: bin11,
    HOME: home,
    HORIZON_DECOMPILER_JAR: vineflowerJar,
    HORIZON_CFR_JAR: cfrJar,
    HORIZON_REMAPPER_JAR: missingJar,
  };
  const probe11 = probeHorizonEnv({ env: env11 });
  assert.equal(probe11.decompile.javaMajor, 11);
  assert.equal(probe11.decompile.vineflowerJavaOk, false);
  assert.equal(probe11.decompile.javapAvailable, false);
  assert.equal(probe11.decompile.jars.decompiler.backend, 'vineflower');
  assert.equal(probe11.decompile.jars.remapper.backend, 'auto-renaming-tool');
  assert.equal(probe11.decompile.jars.remapper.exists, false);
  assert.equal(probe11.decompile.jars.remapper.label, 'AutoRenamingTool-2.0.0.jar');
  assert.equal(probe11.decompile.remapperReady, false);
  assert.deepEqual(probe11.decompile.availableBackends, ['cfr']);
  const text11 = probeHorizonEnvToText(probe11);
  assert.ok(text11.includes('java major: 11 (Vineflower 17+: too old)'));
  assert.ok(text11.includes('javap fallback: unavailable'));

  // Case 3: Missing Java and javap
  const missing = probeHorizonEnv({ env: { PATH: '', HOME: home, HORIZON_VINEFLOWER_JAR: vineflowerJar } });
  assert.equal(missing.decompile.javaMajor, null);
  assert.equal(missing.decompile.vineflowerJavaOk, false);
  assert.equal(missing.decompile.javapAvailable, false);
  assert.deepEqual(missing.decompile.availableBackends, []);
  assert.equal(missing.decompile.remapperReady, false);
});

test('result documents carry stable kind and schemaVersion identifiers', (t) => {
  const inspection = inspectMod(FIXTURE);
  assert.equal(inspection.kind, INSPECTION_KIND);
  assert.equal(inspection.schemaVersion, RESULT_SCHEMA_VERSION);

  const classification = classifyInspection(inspection);
  assert.equal(classification.kind, CLASSIFICATION_KIND);
  assert.equal(classification.schemaVersion, RESULT_SCHEMA_VERSION);

  const plan = createParityPlan(inspection);
  const evidence = plan.rows.map((row) => `PASS ${row.id} | core contract test`).join('\n');
  const comparison = compareParity(plan, evidence);
  assert.equal(comparison.kind, PARITY_COMPARISON_KIND);
  assert.equal(comparison.schemaVersion, RESULT_SCHEMA_VERSION);
  assert.equal(comparison.achieved, true);

  const search = searchRegistry('registry');
  assert.equal(search.kind, SEARCH_KIND);
  assert.equal(search.schemaVersion, RESULT_SCHEMA_VERSION);

  const out = path.join(tempDir(t), 'extracted');
  const extraction = extractMod(FIXTURE, out);
  assert.equal(extraction.kind, EXTRACTION_KIND);
  assert.equal(extraction.schemaVersion, RESULT_SCHEMA_VERSION);
  assert.ok(extraction.files.length > 0);
});

function writeMockCargo(dir, body) {
  const file = path.join(dir, 'cargo');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  return file;
}

test('build evidence constants stay frozen and documented', () => {
  assert.ok(Object.isFrozen(BUILD_ACTIONS));
  assert.deepEqual(BUILD_ACTIONS, ['build', 'check', 'hooks', 'fits', 'sdk-diff', 'use-jar']);
  assert.ok(Object.isFrozen(BUILD_STATUSES));
  assert.deepEqual(BUILD_STATUSES, ['passed', 'failed', 'blocked', 'timeout']);
  assert.ok(Object.isFrozen(BUILD_OUTPUT_LIMITS));
  assert.deepEqual(BUILD_OUTPUT_LIMITS, { maxLines: 200, maxBytes: 64 * 1024, probeTimeout: 10000 });
  assert.ok(Object.isFrozen(LAUNCHER_ACTIONS));
  assert.deepEqual(LAUNCHER_ACTIONS, ['versions', 'instance-list', 'mods-list', 'mods-check']);
  assert.equal(LAUNCHER_EVIDENCE_KIND, 'horizon-port-launcher-evidence');
});

test('runHorizonModCommand reports a missing cargo horizon-mod as blocked', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockCargo(bin, "const args = process.argv.slice(2);\nif (args[0] === 'horizon-mod') { console.error('error: no such command: horizon-mod'); process.exit(1); }\nprocess.exit(1);");
  const env = { PATH: bin, HOME: home };

  const blocked = runHorizonModCommand({ action: 'build', env, cwd: dir });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.exitCode, null);
  assert.match(blocked.blockedReason, /cargo horizon-mod unavailable \(exit status 1\)/);
  assert.equal(blocked.alternative, null);
  assert.match(blocked.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(blocked.output.text, '');
  const text = buildEvidenceToText(blocked);
  assert.match(text, /Status: blocked/);
  assert.match(text, /Digest: sha256:/);

  const launcher = path.join(bin, 'horizon-launcher');
  fs.writeFileSync(launcher, `#!${process.execPath}\nprocess.exit(0);\n`, { mode: 0o755 });
  const withLauncher = runHorizonModCommand({ action: 'build', env, cwd: dir });
  assert.match(withLauncher.alternative, /native-build route/);

  const noCargo = runHorizonModCommand({ action: 'build', env: { PATH: '', HOME: home }, cwd: dir });
  assert.equal(noCargo.status, 'blocked');
  assert.equal(noCargo.blockedReason, 'cargo not found on PATH');
});

test('runHorizonModCommand captures normalized deterministic success output', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockCargo(bin, [
    "const args = process.argv.slice(2);",
    "if (args[0] === 'horizon-mod' && args[1] === '--help') { console.log('usage: cargo horizon-mod'); }",
    "else if (args[0] === 'horizon-mod' && args[1] === 'build') {",
    "  console.log(`   Compiling port at ${process.cwd()}`);",
    "  console.log('2026-01-02T03:04:05Z warning: volatile timestamp');",
    "  console.log('    Finished dev profile in 1.25s');",
    "} else process.exit(1);",
  ].join('\n'));
  const env = { PATH: bin, HOME: home };
  fs.mkdirSync(path.join(dir, 'one'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'two'), { recursive: true });
  const first = runHorizonModCommand({ action: 'build', env, cwd: path.join(dir, 'one') });
  const second = runHorizonModCommand({ action: 'build', env, cwd: path.join(dir, 'two') });
  assert.equal(first.status, 'passed');
  assert.equal(first.exitCode, 0);
  assert.equal(first.command, 'cargo horizon-mod build');
  assert.match(first.output.text, /Compiling port at <workspace>/);
  assert.match(first.output.text, /<timestamp> warning/);
  assert.match(first.output.text, /Finished dev profile in <duration>/);
  assert.ok(!first.output.text.includes(dir), 'no temp root leaks into the output');
  assert.equal(first.digest, second.digest);
  assert.equal(first.output.text, second.output.text);
});

test('runHorizonModCommand records failures and timeouts without a pass', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockCargo(bin, [
    "const args = process.argv.slice(2);",
    "if (args[0] === 'horizon-mod' && args[1] === '--help') process.exit(0);",
    "if (args[0] === 'horizon-mod' && args[1] === 'build') { console.error('error: linker exploded'); process.exit(3); }",
    "if (args[0] === 'horizon-mod' && args[1] === 'check') { setTimeout(() => {}, 5000); }",
    "else process.exit(1);",
  ].join('\n'));
  const env = { PATH: bin, HOME: home };

  const failed = runHorizonModCommand({ action: 'build', env, cwd: dir });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 3);
  assert.match(failed.output.text, /error: linker exploded/);
  assert.equal(failed.timedOut, false);

  const timedOut = runHorizonModCommand({ action: 'check', modPath: path.join(dir, 'sample.hmod'), env, cwd: dir, timeout: 150 });
  assert.equal(timedOut.status, 'timeout');
  assert.equal(timedOut.timedOut, true);
  assert.equal(timedOut.command, 'cargo horizon-mod check sample.hmod --json');
  assert.notEqual(timedOut.status, 'passed');
});

test('runHorizonModCommand builds the check command and bounds output', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockCargo(bin, [
    "const args = process.argv.slice(2);",
    "if (args[0] === 'horizon-mod' && args[1] === '--help') process.exit(0);",
    "if (args[0] === 'horizon-mod' && args[1] === 'check') {",
    "  console.log(args.slice(1).join(' '));",
    "  for (let i = 0; i < 300; i += 1) console.log(`line ${i}`);",
    "} else process.exit(1);",
  ].join('\n'));
  const env = { PATH: bin, HOME: home };
  assert.throws(() => runHorizonModCommand({ action: 'check', env, cwd: dir }), /check requires a \.hmod path/);
  assert.throws(() => runHorizonModCommand({ action: 'publish', env, cwd: dir }), /unsupported build action/);

  const result = runHorizonModCommand({
    action: 'check',
    modPath: path.join(dir, 'out', 'sample.hmod'),
    kind: 'native',
    env,
    cwd: dir,
    maxLines: 10,
  });
  assert.equal(result.status, 'passed');
  assert.equal(result.command, 'cargo horizon-mod check out/sample.hmod --kind native --json');
  assert.match(result.output.text, /^check <workspace>\/out\/sample\.hmod --kind native --json/);
  assert.equal(result.output.lines, 301);
  assert.equal(result.output.omitted, 292);
  assert.equal(result.output.truncated, true);
  assert.match(result.output.text, /\.\.\. 292 line\(s\) omitted \.\.\./);
  assert.match(result.output.text, /line 299$/);
});

test('runHorizonModCommand supports hooks, fits, sdk-diff and use-jar deterministically', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockCargo(bin, [
    "const fs = require('node:fs');",
    "const args = process.argv.slice(2);",
    "if (args.includes('--trust-native-code')) { console.error('unexpected native trust flag'); process.exit(9); }",
    "if (args[0] === 'horizon-mod' && args[1] === '--help') process.exit(0);",
    "if (args[0] !== 'horizon-mod') process.exit(1);",
    "const cwdReal = fs.realpathSync(process.cwd());",
    "console.log(args.slice(1).join(' '));",
    "console.log(`cwd=${cwdReal}`);",
    "process.exit(0);",
  ].join('\n'));
  const env = { PATH: bin, HOME: home };
  const cwdA = path.join(dir, 'workspace-a');
  const cwdB = path.join(dir, 'workspace-b');
  fs.mkdirSync(cwdA, { recursive: true });
  fs.mkdirSync(cwdB, { recursive: true });

  assert.throws(() => runHorizonModCommand({ action: 'hooks', env, cwd: cwdA }), /hooks requires a query/);
  assert.throws(() => runHorizonModCommand({ action: 'sdk-diff', fromBuild: 'a', env, cwd: cwdA }), /sdk-diff requires fromBuild and toBuild/);
  assert.throws(() => runHorizonModCommand({ action: 'use-jar', env, cwd: cwdA }), /use-jar requires a jar path/);

  const cases = [
    {
      options: { action: 'hooks', query: 'PlayerTick', all: true },
      command: 'cargo horizon-mod hooks PlayerTick --all',
      expectOutput: /hooks PlayerTick --all/,
    },
    {
      options: { action: 'fits', modPath: 'sample.hmod', builds: ['nightly-1', 'nightly-2'] },
      command: 'cargo horizon-mod fits sample.hmod --build nightly-1 --build nightly-2',
      expectOutput: /fits <workspace>\/sample\.hmod --build nightly-1 --build nightly-2/,
    },
    {
      options: { action: 'sdk-diff', fromBuild: 'build-a', toBuild: 'build-b' },
      command: 'cargo horizon-mod sdk diff build-a build-b',
      expectOutput: /sdk diff build-a build-b/,
    },
    {
      options: { action: 'use-jar', jarPath: 'mods/sample.jar', take: ['assets/sample', 'data/sample'] },
      command: 'cargo horizon-mod use-jar mods/sample.jar --take assets/sample --take data/sample',
      expectOutput: /use-jar <workspace>\/mods\/sample\.jar --take assets\/sample --take data\/sample/,
    },
  ];

  for (const testCase of cases) {
    const first = runHorizonModCommand({ ...testCase.options, env, cwd: cwdA });
    const second = runHorizonModCommand({ ...testCase.options, env, cwd: cwdB });
    assert.equal(first.status, 'passed');
    assert.equal(first.exitCode, 0);
    assert.equal(first.command, testCase.command);
    assert.match(first.output.text, testCase.expectOutput);
    assert.ok(first.output.text.includes('cwd=<workspace>'), 'realpath cwd must be redacted');
    assert.ok(!first.output.text.includes(dir), 'temp dir must not leak');
    assert.ok(!first.output.text.includes('/private/var'), 'macOS realpath must not leak');
    assert.ok(!first.command.includes('--trust-native-code'));
    assert.equal(first.digest, second.digest, `${testCase.options.action} digest must be stable across cwds`);
  }

  const noCargo = runHorizonModCommand({ action: 'hooks', query: 'PlayerTick', env: { PATH: '', HOME: home }, cwd: cwdA });
  assert.equal(noCargo.status, 'blocked');
  assert.match(noCargo.blockedReason, /cargo not found/);
});

test('runHorizonLauncherCommand wraps read-only commands fail-closed', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock launcher scripts use a Node shebang');
    return;
  }
  const dir = tempDir(t);
  const bin = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  writeMockLauncher(bin, [
    "const args = process.argv.slice(2);",
    "if (args.includes('--trust-native-code')) { console.error('unexpected native trust flag'); process.exit(9); }",
    "if (args[0] === 'fail' || (args[0] === 'mods' && args[1] === 'check' && process.env.MOCK_FAIL === '1')) { console.error('check failed'); process.exit(2); }",
    "if (args[0] === 'mods' && args[1] === 'check' && process.env.MOCK_SLOW === '1') { setTimeout(() => {}, 5000); return; }",
    "console.log(JSON.stringify({ args, cwd: process.cwd() }));",
    "process.exit(0);",
  ].join('\n'));
  const env = { PATH: bin, HOME: home };
  const cwdA = path.join(dir, 'a');
  const cwdB = path.join(dir, 'b');
  fs.mkdirSync(cwdA, { recursive: true });
  fs.mkdirSync(cwdB, { recursive: true });

  assert.throws(() => runHorizonLauncherCommand({ action: 'native-build', env, cwd: cwdA }), /unsupported launcher action/);

  const first = runHorizonLauncherCommand({ action: 'versions', installed: true, env, cwd: cwdA });
  const second = runHorizonLauncherCommand({ action: 'versions', installed: true, env, cwd: cwdB });
  assert.equal(first.kind, LAUNCHER_EVIDENCE_KIND);
  assert.equal(first.status, 'passed');
  assert.equal(first.exitCode, 0);
  assert.equal(first.command, 'horizon-launcher versions --installed --json');
  assert.ok(!first.output.text.includes(dir));
  assert.equal(first.digest, second.digest);
  assert.match(buildEvidenceToText(first), /^# Horizon launcher evidence: versions/);

  const failed = runHorizonLauncherCommand({ action: 'mods-check', env: { ...env, MOCK_FAIL: '1' }, cwd: cwdA });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 2);

  const timedOut = runHorizonLauncherCommand({ action: 'mods-check', env: { ...env, MOCK_SLOW: '1' }, cwd: cwdA, timeout: 150 });
  assert.equal(timedOut.status, 'timeout');
  assert.equal(timedOut.timedOut, true);

  const absent = runHorizonLauncherCommand({ action: 'mods-list', env: { PATH: '', HOME: home }, cwd: cwdA });
  assert.equal(absent.status, 'blocked');
  assert.match(absent.blockedReason, /not found/);

  const missingPath = runHorizonLauncherCommand({ action: 'mods-list', launcherPath: path.join(dir, 'nope'), env, cwd: cwdA });
  assert.equal(missingPath.status, 'blocked');
  assert.match(missingPath.blockedReason, /not found/);
});

const NATIVE_HMOD_MANIFEST = [
  'id = "sample_port"',
  'name = "Sample Port"',
  'version = "1.0.0"',
  'api = "0.2"',
  'side = "both"',
  '',
  '[native]',
  'game = "26.3"',
  `horizon = "${'a'.repeat(40)}"`,
  `mixins = "${'b'.repeat(40)}"`,
].join('\n');

function fakePng(width, height, extraBytes = 0) {
  const buffer = Buffer.alloc(24 + extraBytes);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

test('validateHmodLayout accepts content, native, wasm and archive packages', (t) => {
  const contentRoot = tempDir(t, 'hzk-hmod-');
  writeFile(contentRoot, 'horizon-mod.toml', 'id = "sample_port"\nname = "Sample Port"\nversion = "1.0.0"\n');
  writeFile(contentRoot, 'assets/sample_port/lang/en_us.json', '{}');
  writeFile(contentRoot, 'data/sample_port/horizon/recipes/ruby.json', '{}');
  const content = validateHmodLayout(contentRoot);
  assert.equal(content.kind, HMOD_LAYOUT_KIND);
  assert.equal(content.schemaVersion, HMOD_LAYOUT_SCHEMA_VERSION);
  assert.equal(content.sourceType, 'directory');
  assert.equal(content.valid, true);
  assert.deepEqual(content.errors, []);
  assert.deepEqual(content.markers, { content: true, native: false, wasm: false });
  assert.deepEqual(content.namespaces.assets, ['sample_port']);
  assert.deepEqual(content.namespaces.data, ['sample_port']);
  assert.equal(content.manifest.id, 'sample_port');
  assert.equal(content.counts.assets, 1);
  assert.equal(content.counts.data, 1);
  assert.equal(content.install.directory, 'horizon-mods');
  assert.equal(content.install.enableFile, 'horizon-mods.txt');
  assert.equal(content.install.enableLine, 'mod.sample_port:true');
  assert.equal(content.install.trustNativeCode, false);
  assert.equal(content.install.warning, null);

  const nativeRoot = tempDir(t, 'hzk-hmod-');
  writeFile(nativeRoot, 'horizon-mod.toml', NATIVE_HMOD_MANIFEST);
  writeFile(nativeRoot, 'Cargo.toml', '[package]\nname = "sample_port"\n');
  writeFile(nativeRoot, 'src/lib.rs', '// port\n');
  const native = validateHmodLayout(nativeRoot);
  assert.equal(native.valid, true);
  assert.deepEqual(native.markers, { content: false, native: true, wasm: false });
  assert.equal(native.install.directory, 'horizon-native-mods');
  assert.equal(native.install.trustNativeCode, true);
  assert.match(native.install.warning, /unsandboxed/);

  const wasmRoot = tempDir(t, 'hzk-hmod-');
  const wasmDigest = crypto.createHash('sha512').update('wasm').digest('hex');
  writeFile(wasmRoot, 'horizon-mod.toml', `id = "sample_wasm"\nname = "Wasm"\nversion = "1"\n[wasm]\nsha512 = "${wasmDigest}"\ntoolchain = "x"\n`);
  writeFile(wasmRoot, 'mod.wasm', 'wasm');
  const wasm = validateHmodLayout(wasmRoot);
  assert.equal(wasm.valid, true);
  assert.deepEqual(wasm.markers, { content: false, native: false, wasm: true });
  assert.equal(wasm.install.directory, 'horizon-mods');

  const archive = path.join(tempDir(t, 'hzk-hmod-'), 'sample.hmod');
  makeZip(archive, [
    { name: 'horizon-mod.toml', data: 'id = "sample_zip"\n' },
    { name: 'assets/sample_zip/lang/en_us.json', data: '{}' },
  ]);
  const archived = validateHmodLayout(archive);
  assert.equal(archived.sourceType, 'archive');
  assert.equal(archived.valid, true);
  assert.deepEqual(archived.namespaces.assets, ['sample_zip']);
});

test('validateHmodLayout rejects bad packages', (t) => {
  const codes = (result) => result.errors.map((issue) => issue.code);
  const emptyRoot = () => tempDir(t, 'hzk-hmod-');

  const missing = emptyRoot();
  assert.deepEqual(codes(validateHmodLayout(missing)), ['HMOD_MANIFEST_MISSING']);

  const badId = emptyRoot();
  writeFile(badId, 'horizon-mod.toml', 'id = "Bad-Id"\n');
  assert.ok(codes(validateHmodLayout(badId)).includes('HMOD_ID_INVALID'));

  const missingId = emptyRoot();
  writeFile(missingId, 'horizon-mod.toml', 'name = "No Id"\n');
  assert.ok(codes(validateHmodLayout(missingId)).includes('HMOD_ID_MISSING'));

  const wrongNamespace = emptyRoot();
  writeFile(wrongNamespace, 'horizon-mod.toml', 'id = "sample_port"\n');
  writeFile(wrongNamespace, 'assets/other/lang/en_us.json', '{}');
  assert.ok(codes(validateHmodLayout(wrongNamespace)).includes('HMOD_NAMESPACE_MISMATCH'));

  const declared = emptyRoot();
  writeFile(declared, 'horizon-mod.toml', 'id = "sample_port"\nnamespaces = ["other"]\n');
  writeFile(declared, 'assets/other/lang/en_us.json', '{}');
  assert.equal(validateHmodLayout(declared).valid, true);
  assert.deepEqual(validateHmodLayout(declared).namespaces.declared, ['other']);

  const badNative = emptyRoot();
  writeFile(badNative, 'horizon-mod.toml', 'id = "sample_port"\n[native]\nhorizon = "abc"\nmixins = "def"\n[native.state]\nkey = "x"\n');
  writeFile(badNative, 'Cargo.toml', '');
  writeFile(badNative, 'src/lib.rs', '');
  const badNativeCodes = codes(validateHmodLayout(badNative));
  assert.ok(badNativeCodes.includes('HMOD_NATIVE_PIN_INVALID'));
  assert.ok(badNativeCodes.includes('HMOD_NATIVE_STATE_REFUSED'));

  const badNativeArrayState = emptyRoot();
  writeFile(badNativeArrayState, 'horizon-mod.toml', `${NATIVE_HMOD_MANIFEST}\n[[native.state]]\nkey = "x"\n`);
  writeFile(badNativeArrayState, 'Cargo.toml', '');
  writeFile(badNativeArrayState, 'src/lib.rs', '');
  assert.ok(codes(validateHmodLayout(badNativeArrayState)).includes('HMOD_NATIVE_STATE_REFUSED'));

  const missingPins = emptyRoot();
  writeFile(missingPins, 'horizon-mod.toml', 'id = "sample_port"\n[native]\ngame = "26.3"\n');
  writeFile(missingPins, 'Cargo.toml', '');
  writeFile(missingPins, 'src/lib.rs', '');
  const missingPinCodes = codes(validateHmodLayout(missingPins));
  assert.equal(missingPinCodes.filter((code) => code === 'HMOD_NATIVE_PIN_MISSING').length, 2);

  const conflict = emptyRoot();
  writeFile(conflict, 'horizon-mod.toml', `${NATIVE_HMOD_MANIFEST}\n[wasm]\nsha512 = "00"\n`);
  writeFile(conflict, 'Cargo.toml', '');
  writeFile(conflict, 'src/lib.rs', '');
  writeFile(conflict, 'mod.wasm', 'wasm');
  assert.ok(codes(validateHmodLayout(conflict)).includes('HMOD_MARKER_CONFLICT'));

  const wasmNoBinary = emptyRoot();
  writeFile(wasmNoBinary, 'horizon-mod.toml', 'id = "sample_wasm"\n[wasm]\nsha512 = "00"\n');
  assert.ok(codes(validateHmodLayout(wasmNoBinary)).includes('HMOD_WASM_BINARY_MISSING'));

  const binaryNoTable = emptyRoot();
  writeFile(binaryNoTable, 'horizon-mod.toml', 'id = "sample_wasm"\n');
  writeFile(binaryNoTable, 'mod.wasm', 'wasm');
  assert.ok(codes(validateHmodLayout(binaryNoTable)).includes('HMOD_WASM_TABLE_MISSING'));

  const badIcon = emptyRoot();
  writeFile(badIcon, 'horizon-mod.toml', 'id = "sample_port"\n');
  fs.writeFileSync(path.join(badIcon, 'icon.png'), fakePng(64, 32));
  assert.ok(codes(validateHmodLayout(badIcon)).includes('HMOD_ICON_INVALID'));

  const hugeIcon = emptyRoot();
  writeFile(hugeIcon, 'horizon-mod.toml', 'id = "sample_port"\n');
  fs.writeFileSync(path.join(hugeIcon, 'icon.png'), fakePng(32, 32, 256 * 1024));
  assert.ok(codes(validateHmodLayout(hugeIcon)).includes('HMOD_ICON_INVALID'));

  if (process.platform !== 'win32') {
    const symlinked = emptyRoot();
    writeFile(symlinked, 'horizon-mod.toml', 'id = "sample_port"\n');
    fs.symlinkSync('horizon-mod.toml', path.join(symlinked, 'link.toml'));
    assert.ok(codes(validateHmodLayout(symlinked)).includes('HMOD_SYMLINK'));

    const backslash = emptyRoot();
    writeFile(backslash, 'horizon-mod.toml', 'id = "sample_port"\n');
    writeFile(backslash, 'assets/sample_port/lang\\en_us.json', '{}');
    assert.ok(codes(validateHmodLayout(backslash)).includes('HMOD_PATH_SEPARATOR'));

    const archive = path.join(emptyRoot(), 'evil.hmod');
    makeZip(archive, [{ name: '../evil.txt', data: 'x' }]);
    assert.throws(() => validateHmodLayout(archive), /escapes the extraction directory/);
  }
});

test('hmodInstallTarget names the install directory, enable line and trust flag', () => {
  assert.deepEqual(hmodInstallTarget({ id: 'sample_port' }), {
    directory: 'horizon-mods',
    enableFile: 'horizon-mods.txt',
    enableLine: 'mod.sample_port:true',
    trustNativeCode: false,
    warning: null,
  });
  const native = hmodInstallTarget({ id: 'sample_port', native: true });
  assert.equal(native.directory, 'horizon-native-mods');
  assert.equal(native.trustNativeCode, true);
  assert.match(native.warning, /unsandboxed/);
  assert.throws(() => hmodInstallTarget({ id: 'Bad-Id' }), /invalid Horizon mod id/);
  assert.throws(() => hmodInstallTarget(), /invalid Horizon mod id/);
});

// A valid 61 byte wasm module: one type, one env.log function import, one
// defined function, one memory (min 1, max 2), run and memory exports and a
// trivial code section. Synthetic, not a real mod.
const WASM_FIXTURE_HEX = '0061736d01000000010401600000020b0103656e76036c6f670000030201000504010101020710020372756e0001066d656d6f727902000a040102000b';

test('readWasmSections inventories a wasm module without running it', (t) => {
  const bytes = Buffer.from(WASM_FIXTURE_HEX, 'hex');
  assert.ok(new WebAssembly.Module(bytes), 'the fixture is a valid module');
  const inventory = readWasmSections(bytes);
  assert.equal(inventory.kind, 'horizon-port-wasm-inventory');
  assert.equal(inventory.byteLength, 61);
  assert.deepEqual(inventory.sections.map((section) => section.name), ['type', 'import', 'function', 'memory', 'export', 'code']);
  assert.equal(WASM_SECTION_NAMES[10], 'code');
  assert.deepEqual(inventory.imports, [{ module: 'env', field: 'log', kind: 'function', typeIndex: 0 }]);
  assert.deepEqual(inventory.exports, [
    { field: 'run', kind: 'function', index: 1 },
    { field: 'memory', kind: 'memory', index: 0 },
  ]);
  assert.deepEqual(inventory.memories, [{ source: 'defined', index: 0, min: 1, max: 2, shared: false, memory64: false }]);
  assert.equal(inventory.summary.hasStart, false);
  assert.deepEqual(inventory.summary.importModules, ['env']);
  assert.deepEqual(inventory.summary.customSections, []);

  assert.throws(() => readWasmSections(Buffer.from('not wasm')), /Not a wasm module/);
  assert.throws(() => readWasmSections(bytes.subarray(0, bytes.length - 3)), /Malformed wasm module: section 10 is truncated/);

  const file = path.join(tempDir(t), 'sample.wasm');
  fs.writeFileSync(file, bytes);
  assert.deepEqual(readWasmSections(file), inventory);
});

// Build a minimal valid JVM .class file buffer with the given constant-pool
// class names, UTF-8 annotation descriptors, and method refs. No bytecode
// bodies are emitted. Synthetic, not a real mod.
function buildSyntheticClassfile({
  major = 65,
  minor = 0,
  classes = [],
  utf8 = [],
  methodRefs = [],
} = {}) {
  const pool = [null];
  const pushUtf8 = (str) => {
    const buf = Buffer.from(str, 'utf8');
    const header = Buffer.alloc(3);
    header.writeUInt8(1, 0);
    header.writeUInt16BE(buf.length, 1);
    pool.push(Buffer.concat([header, buf]));
    return pool.length - 1;
  };
  const pushClass = (internalName) => {
    const nameIndex = pushUtf8(internalName);
    const entry = Buffer.alloc(3);
    entry.writeUInt8(7, 0);
    entry.writeUInt16BE(nameIndex, 1);
    pool.push(entry);
    return pool.length - 1;
  };
  const pushNameAndType = (name, descriptor) => {
    const nameIndex = pushUtf8(name);
    const descIndex = pushUtf8(descriptor);
    const entry = Buffer.alloc(5);
    entry.writeUInt8(12, 0);
    entry.writeUInt16BE(nameIndex, 1);
    entry.writeUInt16BE(descIndex, 3);
    pool.push(entry);
    return pool.length - 1;
  };
  const pushMethodRef = (owner, name, descriptor) => {
    const classIndex = pushClass(owner);
    const ntIndex = pushNameAndType(name, descriptor);
    const entry = Buffer.alloc(5);
    entry.writeUInt8(10, 0);
    entry.writeUInt16BE(classIndex, 1);
    entry.writeUInt16BE(ntIndex, 3);
    pool.push(entry);
    return pool.length - 1;
  };

  for (const name of classes) pushClass(name);
  for (const text of utf8) pushUtf8(text);
  for (const ref of methodRefs) pushMethodRef(ref.owner, ref.name, ref.descriptor);

  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(minor, 4);
  header.writeUInt16BE(major, 6);
  header.writeUInt16BE(pool.length, 8);
  return Buffer.concat([header, ...pool.slice(1)]);
}

function writeZipFromBuffers(zipPath, entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const crc = crc32(body);

    const local = Buffer.alloc(30);
    local.writeUInt32BE(0x504b0304, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32BE(0x504b0102, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32BE(0x504b0506, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(zipPath, Buffer.concat([...localParts, centralDir, eocd]));
}

test('inspectMod and mapJavaToHorizon extract JVM constant-pool signals from JARs', (t) => {
  const dir = tempDir(t);
  const jarPath = path.join(dir, 'bytecode-signals.jar');
  const classBytes = buildSyntheticClassfile({
    classes: [
      'net/fabricmc/fabric/api/client/event/lifecycle/v1/ClientTickEvents',
      'net/neoforged/bus/api/SubscribeEvent',
      'net/minecraft/client/gui/GuiGraphics',
      'net/fabricmc/fabric/api/networking/v1/ServerPlayNetworking',
      'me/shedaniel/clothconfig2/api/ConfigBuilder',
      'org/objectweb/asm/ClassVisitor',
    ],
    utf8: [
      'Lorg/spongepowered/asm/mixin/Mixin;',
      'Lorg/spongepowered/asm/mixin/injection/Inject;',
    ],
    methodRefs: [
      { owner: 'java/lang/System', name: 'loadLibrary', descriptor: '(Ljava/lang/String;)V' },
    ],
  });

  writeZipFromBuffers(jarPath, [
    { name: 'fabric.mod.json', data: makeFabricManifest('bytecode_sample', 'Bytecode Sample') },
    { name: 'com/example/SignalHolder.class', data: classBytes },
  ]);

  const first = inspectMod(jarPath);
  const second = inspectMod(jarPath);
  assert.deepEqual(first, second, 'inspectMod must be deterministic');
  assert.equal(JSON.stringify(first.classes.bytecode).includes(dir), false, 'no temp directory path may leak into bytecode inspection output');
  assert.equal(first.source.javaFiles, 0);
  assert.equal(first.classes.bytecode.scanned, 1);
  assert.deepEqual(first.classes.bytecode.errors, []);

  const mapped = mapJavaToHorizon(first);
  assert.equal(JSON.stringify(mapped).includes(dir), false, 'no temp directory path may leak into mapped output');
  const ids = mapped.mappings.map((m) => m.id);
  for (const expected of [
    'fabric-events',
    'neoforge-events',
    'render',
    'networking',
    'config',
    'mixin',
    'coremod-asm',
    'jni-native',
  ]) {
    assert.ok(ids.includes(expected), `expected mapping ${expected} in ${ids.join(', ')}`);
    const entry = mapped.mappings.find((m) => m.id === expected);
    assert.ok(entry.evidence.length > 0, `expected evidence for ${expected}`);
    assert.ok(
      entry.evidence.every((line) => line.includes('[bytecode]')),
      `expected every evidence line for ${expected} to be tagged [bytecode], got: ${JSON.stringify(entry.evidence)}`,
    );
  }
});

test('inspectMod fails closed on malformed, truncated, wrong-magic, and invalid-tag classfiles', (t) => {
  const dir = tempDir(t);
  const jarPath = path.join(dir, 'bad-classes.jar');

  const wrongMagic = Buffer.from([0xde, 0xad, 0xbe, 0xef, 0, 0, 0, 65, 0, 1]);
  const truncated = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65]);
  const badTag = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65, 0, 2, 99]);

  writeZipFromBuffers(jarPath, [
    { name: 'fabric.mod.json', data: makeFabricManifest('bad_classes', 'Bad Classes') },
    { name: 'com/example/WrongMagic.class', data: wrongMagic },
    { name: 'com/example/Truncated.class', data: truncated },
    { name: 'com/example/BadTag.class', data: badTag },
  ]);

  const inspection = inspectMod(jarPath);
  assert.equal(inspection.classes.bytecode.scanned, 0);
  assert.equal(inspection.classes.bytecode.errors.length, 3);
  assert.equal(JSON.stringify(inspection.classes.bytecode).includes(dir), false, 'no temp directory path may leak on classfile errors');
  assert.deepEqual(
    inspection.classes.bytecode.errors.map((e) => e.file),
    [
      'com/example/BadTag.class',
      'com/example/Truncated.class',
      'com/example/WrongMagic.class',
    ],
  );
  assert.match(inspection.classes.bytecode.errors[0].reason, /invalid constant pool tag/i);
  assert.match(inspection.classes.bytecode.errors[1].reason, /truncated/i);
  assert.match(inspection.classes.bytecode.errors[2].reason, /magic/i);
});

test('collect-hooks.mjs emits deterministic full hook catalog with Fabric and Paper metadata', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const dir = tempDir(t, 'hzk-hooks-fixture-');
  const hooksDir = path.join(dir, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(path.join(hooksDir, 'single_events.rs'), [
    '#[hook(',
    '    side = "server",',
    '    contract = "cancel",',
    '    out = "cancel",',
    '    neoforge = "SingleNeoForgeEvent",',
    '    paper = "SinglePaperEvent",',
    '    cancellable = true',
    ')]',
    'fn single_cancel_hook(&self) {}',
    '',
    '#[hook(',
    '    side = "server",',
    '    contract = "listen",',
    '    neoforge = "none (no NeoForge equivalent)",',
    '    fabric = ["FabricEvents.START", "FabricEvents.END"]',
    ')]',
    'fn fabric_only_hook(&self) {}',
    '',
    '#[hook(',
    '    side = "client",',
    '    contract = "listen",',
    '    fabric = "none (mixin only)",',
    '    paper = "none (no Paper event)"',
    ')]',
    'fn none_only_hook(&self) {}',
    '',
  ].join('\n'), 'utf8');

  const collector = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'collect-hooks.mjs');
  const first = execFileSync(process.execPath, [collector, '--hooks-dir', hooksDir], { encoding: 'utf8' });
  const second = execFileSync(process.execPath, [collector, '--hooks-dir', hooksDir], { encoding: 'utf8' });
  assert.equal(first, second, 'collect-hooks.mjs output must be byte-identical across runs');

  const outFile = path.join(dir, 'generated-hooks.mjs');
  execFileSync(process.execPath, [collector, '--hooks-dir', hooksDir, '--out', outFile], { encoding: 'utf8' });
  const generated = await import(`file://${outFile}`);
  assert.equal(generated.HOOK_SUMMARY.hookDeclarations, 3);
  assert.equal(generated.HOOK_SUMMARY.indexedHooks, 3);
  assert.equal(generated.HOOK_SUMMARY.withNeoForgeCounterpart, 1);
  assert.equal(generated.HOOK_SUMMARY.withFabricCounterpart, 1);
  assert.equal(generated.HOOK_SUMMARY.withPaperCounterpart, 1);
  assert.equal(generated.HOOK_SUMMARY.missingNeoForgeAttribute, 1);
  assert.equal(generated.HOOK_SUMMARY.explicitNoneCounterpart, 1);
  assert.equal(generated.HOOK_GROUPS.length, 0);
  assert.deepEqual(generated.HOOK_CATALOG, [
    {
      name: 'fabric_only_hook',
      side: 'server',
      contract: 'listen',
      cancellable: false,
      out: null,
      neoforge: [],
      fabric: ['FabricEvents.END', 'FabricEvents.START'],
      paper: [],
    },
    {
      name: 'none_only_hook',
      side: 'client',
      contract: 'listen',
      cancellable: false,
      out: null,
      neoforge: [],
      fabric: [],
      paper: [],
    },
    {
      name: 'single_cancel_hook',
      side: 'server',
      contract: 'cancel',
      cancellable: true,
      out: 'cancel',
      neoforge: ['SingleNeoForgeEvent'],
      fabric: [],
      paper: ['SinglePaperEvent'],
    },
  ]);
});

test('full hook catalog indexes all 898 declarations with exact counterpart metadata', () => {
  const summary = hookMappingSource().summary;
  const catalog = listHookCatalog();
  assert.equal(catalog.length, summary.hookDeclarations);
  assert.equal(summary.indexedHooks, summary.hookDeclarations);
  assert.equal(catalog.filter((hook) => hook.fabric.length > 0).length, summary.withFabricCounterpart);
  assert.equal(catalog.filter((hook) => hook.paper.length > 0).length, summary.withPaperCounterpart);
  assert.ok(catalog.length > summary.groupedHooks);

  for (const hook of catalog) {
    assert.match(hook.name, /^[a-z][a-z0-9_]*$/);
    assert.ok(['client', 'server', 'both'].includes(hook.side), `unexpected side for ${hook.name}: ${hook.side}`);
    assert.ok(['listen', 'cancel', 'collect', 'replace'].includes(hook.contract), `unexpected contract for ${hook.name}: ${hook.contract}`);
    assert.equal(typeof hook.cancellable, 'boolean');
    assert.ok(hook.out === null || typeof hook.out === 'string');
    assert.ok(Array.isArray(hook.neoforge));
    assert.ok(Array.isArray(hook.fabric));
    assert.ok(Array.isArray(hook.paper));
    for (const value of [...hook.neoforge, ...hook.fabric, ...hook.paper]) {
      assert.ok(!/^none\b/i.test(value), `${hook.name} must not store a none counterpart: ${value}`);
    }
  }

  const singleNeoForge = searchRegistry('AnimalTameEvent');
  const animalTame = singleNeoForge.results.find((item) => item.kind === 'hook' && item.id === 'animal_tame');
  assert.ok(animalTame, 'searchRegistry must find single-hook NeoForge counterpart AnimalTameEvent');
  assert.equal(animalTame.hook.side, 'server');
  assert.equal(animalTame.hook.contract, 'cancel');
  assert.equal(animalTame.hook.cancellable, true);
  assert.equal(animalTame.hook.out, 'cancel');
  assert.deepEqual(animalTame.hook.neoforge, ['AnimalTameEvent']);
  assert.deepEqual(animalTame.hook.paper, ['EntityTameEvent']);

  const fabricSearch = searchRegistry('ClientTickEvents.END_CLIENT_TICK');
  const clientTickPost = fabricSearch.results.find((item) => item.kind === 'hook' && item.id === 'client_tick_post');
  assert.ok(clientTickPost, 'searchRegistry must find Fabric counterpart ClientTickEvents.END_CLIENT_TICK');
  assert.equal(clientTickPost.hook.side, 'client');
  assert.equal(clientTickPost.hook.contract, 'listen');
  assert.deepEqual(clientTickPost.hook.fabric, ['ClientTickEvents.END_CLIENT_TICK']);

  const unknownSearch = searchRegistry('NonExistentTotallyFakeEvent');
  assert.equal(unknownSearch.results.filter((item) => item.kind === 'hook').length, 0);
  assert.deepEqual(matchHooksByCounterpart('NonExistentTotallyFakeEvent'), []);
});

test('mapJavaToHorizon resolves exact NeoForge and Fabric event counterparts from the full catalog', () => {
  const inspection = {
    metadata: { id: 'event_mod', name: 'Event Mod', version: '1.0.0', loader: 'neoforge', license: 'MIT' },
    source: {
      events: [
        { kind: 'neoforge-event', file: 'Handler.java', line: 12, match: '@SubscribeEvent AnimalTameEvent' },
        { kind: 'fabric-event', file: 'Client.java', line: 8, match: 'ClientTickEvents.END_CLIENT_TICK.register' },
      ],
      imports: [],
      signals: [],
    },
    classes: { total: 0, byPackage: {}, origins: [] },
    content: { assets: { total: 0, byCategory: {}, namespaces: [] }, data: { total: 0, byCategory: {}, namespaces: [] }, files: [] },
  };
  const mapping = mapJavaToHorizon(inspection);
  const neoforge = mapping.mappings.find((entry) => entry.id === 'neoforge-events');
  const fabric = mapping.mappings.find((entry) => entry.id === 'fabric-events');
  assert.ok(neoforge?.hookMatches?.some((hook) => hook.name === 'animal_tame' && hook.contract === 'cancel'));
  assert.ok(fabric?.hookMatches?.some((hook) => hook.name === 'client_tick_post' && hook.contract === 'listen'));
});

test('inspectMod separates mod-owned classes from nested and shaded library classes', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  assert.ok(Object.isFrozen(LIBRARY_PACKAGE_PREFIXES));
  assert.equal(isLibraryPackage('me.shedaniel.clothconfig'), true);
  assert.equal(isLibraryPackage('com.google'), true);
  assert.equal(isLibraryPackage('com.google.gson'), true);
  assert.equal(isLibraryPackage('com.googleish.mymod'), false);
  assert.equal(isLibraryPackage('com.example.mymod'), false);
  assert.equal(isLibraryPackage('(root)'), false);

  const libEntries = [
    { name: 'fabric.mod.json', data: makeFabricManifest('cloth-config', 'Cloth Config') },
  ];
  for (let i = 0; i < 20; i += 1) {
    libEntries.push({ name: `me/shedaniel/clothconfig/Lib${i}.class`, data: `lib-${i}` });
  }
  const nestedLibJar = makeZip(path.join(dir, 'cloth-config.jar'), libEntries);

  const modJar = makeZip(path.join(dir, 'mymod.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('mymod', 'My Mod') },
    { name: 'com/example/mymod/Alpha.class', data: 'a' },
    { name: 'com/example/mymod/Beta.class', data: 'b' },
    { name: 'com/example/mymod/Gamma.class', data: 'c' },
    { name: 'META-INF/jars/cloth-config.jar', data: fs.readFileSync(nestedLibJar) },
  ]);

  const first = inspectMod(modJar);
  const second = inspectMod(modJar);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(first.classes.total, 23);
  assert.equal(first.classes.modOwned, 3);
  assert.equal(first.classes.nestedOrLibrary, 20);
  assert.equal(first.classes.modOwned + first.classes.nestedOrLibrary, first.classes.total);

  const shadedJar = makeZip(path.join(dir, 'shaded.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('shadedmod', 'Shaded Mod') },
    { name: 'com/example/shaded/Main.class', data: 'm' },
    { name: 'com/google/gson/Gson.class', data: 'g' },
    { name: 'org/apache/commons/Strings.class', data: 's' },
    { name: 'com/googleish/own/Own.class', data: 'o' },
  ]);
  const shaded = inspectMod(shadedJar);
  assert.equal(shaded.classes.total, 4);
  assert.equal(shaded.classes.modOwned, 2);
  assert.equal(shaded.classes.nestedOrLibrary, 2);
});

test('triageModpack classifies local mod directories, deduplicates shared IDs and reports deterministic output', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);
  const modsDir = path.join(dir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  const sharedLibJar = makeZip(path.join(dir, 'sharedlib-nested.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('sharedlib', 'Shared Lib') },
    { name: 'me/shedaniel/shared/Api.class', data: 'api' },
  ]);

  // Works: content-only Fabric mod with no code/mixins/blockers.
  makeZip(path.join(modsDir, 'works.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('worksmod', 'Works Mod') },
    { name: 'assets/worksmod/lang/en_us.json', data: '{}' },
  ]);

  // Partly: Fabric mod with a mixin config and nested library JAR.
  makeZip(path.join(modsDir, 'partly.jar'), [
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({
        schemaVersion: 1,
        id: 'partlymod',
        version: '1.0.0',
        name: 'Partly Mod',
        license: 'MIT',
        mixins: ['partlymod.mixins.json'],
      }),
    },
    { name: 'partlymod.mixins.json', data: JSON.stringify({ package: 'com.example.partly.mixin', mixins: ['SomeMixin'] }) },
    { name: 'assets/partlymod/lang/en_us.json', data: '{}' },
    { name: 'com/example/partly/Main.class', data: 'main' },
    { name: 'META-INF/jars/sharedlib.jar', data: fs.readFileSync(sharedLibJar) },
  ]);

  // Doesn't-run: Forge coremod signature.
  makeZip(path.join(modsDir, 'blocked.jar'), [
    { name: 'META-INF/mods.toml', data: '[[mods]]\nmodId = "blockedmod"\nversion = "1.0.0"\ndisplayName = "Blocked Mod"\n' },
    { name: 'META-INF/coremods.json', data: '{}' },
    { name: 'com/example/blocked/Core.class', data: 'core' },
  ]);

  // Duplicate shared library ID present as two standalone JARs.
  makeZip(path.join(modsDir, 'sharedlib-a.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('sharedlib', 'Shared Lib') },
    { name: 'assets/sharedlib/lang/en_us.json', data: '{}' },
    { name: 'me/shedaniel/shared/Api.class', data: 'api' },
  ]);
  makeZip(path.join(modsDir, 'sharedlib-b.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('sharedlib', 'Shared Lib') },
    { name: 'assets/sharedlib/lang/en_us.json', data: '{}' },
    { name: 'me/shedaniel/shared/Api.class', data: 'api' },
  ]);

  const first = triageModpack(modsDir);
  const second = triageModpack(modsDir);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(first.schemaVersion, MODPACK_TRIAGE_SCHEMA_VERSION);
  assert.equal(first.kind, MODPACK_TRIAGE_KIND);
  assert.equal(first.format, 'directory');
  assert.equal(first.source, 'mods');
  assert.deepEqual(first.summary, {
    total: 4,
    inspected: 4,
    uninspected: 0,
    deduplicated: 1,
    byClassification: {
      Works: 1,
      Partly: 2,
      "Doesn't-run": 1,
      uninspected: 0,
    },
  });
  assert.deepEqual(first.deduplicated, [
    { id: 'sharedlib', keptPath: 'sharedlib-a.jar', duplicatePaths: ['sharedlib-b.jar'] },
  ]);
  assert.deepEqual(first.nestedLibraryIds, ['sharedlib']);
  assert.deepEqual(first.entries.map((entry) => entry.classification), ['Works', 'Partly', 'Partly', "Doesn't-run"]);

  const partlyEntry = first.entries.find((entry) => entry.id === 'partlymod');
  assert.deepEqual(partlyEntry.classes, { total: 2, modOwned: 1, nestedOrLibrary: 1 });

  const md1 = modpackTriageToMarkdown(first);
  const md2 = modpackTriageToMarkdown(second);
  assert.equal(md1, md2);
  assert.match(md1, /# Modpack triage/);
  assert.match(md1, /\| ID \| Classification \| Score \| Mod classes \| Nested\/lib classes \| Status \| Path \|/);
  assert.ok(!JSON.stringify(first).includes(os.tmpdir()));
  assert.ok(!md1.includes(os.tmpdir()));
});

test('triageModpack handles .mrpack and CurseForge manifests offline with remote-only entries uninspected', (t) => {
  const dir = tempDir(t);
  const scratch = useScratchTmp(t);

  const localOverrideJar = makeZip(path.join(dir, 'localmod.jar'), [
    { name: 'fabric.mod.json', data: makeFabricManifest('localmod', 'Local Mod') },
    { name: 'assets/localmod/lang/en_us.json', data: '{}' },
  ]);

  const mrpackPath = makeZip(path.join(dir, 'sample.mrpack'), [
    {
      name: 'modrinth.index.json',
      data: JSON.stringify({
        formatVersion: 1,
        game: 'minecraft',
        versionId: '1.0.0',
        name: 'Synthetic Pack',
        files: [
          { path: 'mods/remote-one.jar', downloads: ['https://example.invalid/remote-one.jar'] },
          { path: 'mods/remote-two.jar', downloads: ['https://example.invalid/remote-two.jar'] },
          { path: 'mods/localmod.jar', downloads: ['https://example.invalid/localmod.jar'] },
        ],
      }),
    },
    { name: 'overrides/mods/localmod.jar', data: fs.readFileSync(localOverrideJar) },
  ]);

  const mrpackResult = triageModpack(mrpackPath);
  const mrpackRepeat = triageModpack(mrpackPath);
  assert.equal(JSON.stringify(mrpackResult), JSON.stringify(mrpackRepeat));
  assert.deepEqual(fs.readdirSync(scratch), []);
  assert.equal(mrpackResult.format, 'mrpack');
  assert.equal(mrpackResult.name, 'Synthetic Pack');
  assert.equal(mrpackResult.version, '1.0.0');
  assert.deepEqual(mrpackResult.summary, {
    total: 3,
    inspected: 1,
    uninspected: 2,
    deduplicated: 0,
    byClassification: {
      Works: 1,
      Partly: 0,
      "Doesn't-run": 0,
      uninspected: 2,
    },
  });
  const remoteEntries = mrpackResult.entries.filter((entry) => entry.status === 'remote-only');
  assert.equal(remoteEntries.length, 2);
  for (const entry of remoteEntries) {
    assert.equal(entry.classification, 'uninspected');
    assert.equal(entry.score, null);
    assert.match(entry.reason, /offline/i);
  }
  assert.ok(!JSON.stringify(mrpackResult).includes(os.tmpdir()));

  const cfDir = path.join(dir, 'cf');
  fs.mkdirSync(cfDir, { recursive: true });
  const cfManifest = path.join(cfDir, 'manifest.json');
  fs.writeFileSync(cfManifest, JSON.stringify({
    manifestType: 'minecraftModpack',
    manifestVersion: 1,
    name: 'Synthetic CF Pack',
    version: '2.0.0',
    minecraft: { version: '1.21.1', modLoaders: [] },
    overrides: 'overrides',
    files: [
      { projectID: 12345, fileID: 67890, required: true },
    ],
  }), 'utf8');

  const cfResult = triageModpack(cfManifest);
  assert.equal(cfResult.format, 'curseforge');
  assert.equal(cfResult.summary.uninspected, 1);
  assert.equal(cfResult.summary.byClassification.uninspected, 1);
  assert.equal(cfResult.entries[0].id, 'curseforge-12345-67890');
  assert.equal(cfResult.entries[0].classification, 'uninspected');
  assert.equal(cfResult.entries[0].status, 'remote-only');
  assert.ok(!JSON.stringify(cfResult).includes(os.tmpdir()));
});

test('scaffoldPort generates validated content, native and wasm scaffolds deterministically', (t) => {
  const dir = tempDir(t, 'hzk-scaffold-');
  const expectedKeys = ['id', 'name', 'version', 'license', 'api', 'side', 'namespaces', 'ported_from'];
  assert.deepEqual(SCAFFOLD_KINDS, ['content', 'native', 'wasm']);

  // 1. content scaffold from synthetic sample-mod
  const contentOut = path.join(dir, 'content-port');
  const content = scaffoldPort(FIXTURE, contentOut, { kind: 'content' });
  assert.equal(content.schemaVersion, SCAFFOLD_SCHEMA_VERSION);
  assert.equal(content.kind, SCAFFOLD_KIND);
  assert.equal(content.target, 'content');
  assert.equal(content.outDir, contentOut);
  assert.equal(content.layout.valid, true);
  assert.equal(validateHmodLayout(contentOut).valid, true);
  assert.deepEqual(content.layout.markers, { content: true, native: false, wasm: false });
  assert.ok(!fs.existsSync(path.join(contentOut, 'Cargo.toml')));
  assert.ok(!fs.existsSync(path.join(contentOut, 'src', 'lib.rs')));
  assert.ok(fs.existsSync(path.join(contentOut, 'assets', 'samplecraft', 'lang', 'en_us.json')));
  assert.ok(fs.existsSync(path.join(contentOut, 'data', 'samplecraft', 'recipes', 'ruby_block.json')));

  const contentToml = parseTomlLite(fs.readFileSync(path.join(contentOut, 'horizon-mod.toml'), 'utf8'));
  assert.deepEqual(Object.keys(contentToml.top).sort(), [...expectedKeys].sort());
  assert.deepEqual(Object.keys(contentToml.tables), []);
  assert.equal(contentToml.top.id, 'samplecraft');
  assert.equal(contentToml.top.name, 'SampleCraft');
  assert.equal(contentToml.top.version, '1.2.3');
  assert.equal(contentToml.top.license, 'MIT');
  assert.equal(contentToml.top.api, '0.2');
  assert.equal(contentToml.top.side, 'both');
  assert.deepEqual(contentToml.top.namespaces, ['samplecraft']);
  assert.equal(contentToml.top.ported_from.id, 'samplecraft');
  assert.equal(contentToml.top.ported_from.version, '1.2.3');
  assert.equal(contentToml.top.ported_from.license, 'MIT');

  // 2. native scaffold without pins stays valid (no fabricated commits)
  const nativeOut = path.join(dir, 'native-port');
  const native = scaffoldPort(FIXTURE, nativeOut, { kind: 'native' });
  assert.equal(native.target, 'native');
  assert.equal(native.nativePinsEmitted, false);
  assert.equal(validateHmodLayout(nativeOut).valid, true);
  assert.ok(fs.existsSync(path.join(nativeOut, 'Cargo.toml')));
  assert.ok(fs.existsSync(path.join(nativeOut, 'src', 'lib.rs')));
  const nativeCargo = fs.readFileSync(path.join(nativeOut, 'Cargo.toml'), 'utf8');
  assert.ok(nativeCargo.includes('.horizon/sdk/api/crates/horizon-mod-api'));
  const nativeLib = fs.readFileSync(path.join(nativeOut, 'src', 'lib.rs'), 'utf8');
  assert.ok(nativeLib.includes('#[mod_api::horizon_mod]'));
  const plan = createParityPlan(inspectMod(FIXTURE), mapJavaToHorizon(inspectMod(FIXTURE)));
  assert.equal(native.planDigest, plan.planDigest);
  for (const row of plan.rows) {
    assert.ok(nativeLib.includes(`TODO(${row.id})`), `src/lib.rs must reference ${row.id}`);
  }
  assert.ok(!nativeLib.includes(dir), 'generated src/lib.rs must not leak temp paths');

  // 3. native scaffold with explicit 40-hex commit pins emits [native]
  const horizonPin = 'a'.repeat(40);
  const mixinsPin = 'b'.repeat(40);
  const pinnedOut = path.join(dir, 'native-pinned');
  const pinned = scaffoldPort(FIXTURE, pinnedOut, {
    kind: 'native',
    horizonCommit: horizonPin.toUpperCase(),
    mixinsCommit: mixinsPin,
  });
  assert.equal(pinned.nativePinsEmitted, true);
  assert.equal(pinned.layout.valid, true);
  assert.deepEqual(pinned.layout.errors, []);
  assert.deepEqual(pinned.layout.warnings, []);
  assert.deepEqual(pinned.layout.markers, { content: false, native: true, wasm: false });
  const pinnedToml = parseTomlLite(fs.readFileSync(path.join(pinnedOut, 'horizon-mod.toml'), 'utf8'));
  assert.equal(pinnedToml.tables.native.game, '26.3');
  assert.equal(pinnedToml.tables.native.horizon, horizonPin);
  assert.equal(pinnedToml.tables.native.mixins, mixinsPin);

  // 4. wasm scaffold emits Cargo.toml with cdylib + src/lib.rs and no [wasm] table without mod.wasm
  const wasmOut = path.join(dir, 'wasm-port');
  const wasm = scaffoldPort(FIXTURE, wasmOut, { kind: 'wasm' });
  assert.equal(wasm.target, 'wasm');
  assert.equal(validateHmodLayout(wasmOut).valid, true);
  const wasmCargo = fs.readFileSync(path.join(wasmOut, 'Cargo.toml'), 'utf8');
  assert.ok(wasmCargo.includes('.horizon/sdk/api/crates/horizon-mod-api'));
  assert.ok(wasmCargo.includes('crate-type = ["cdylib"]'));
  assert.ok(fs.readFileSync(path.join(wasmOut, 'src', 'lib.rs'), 'utf8').includes('#[mod_api::horizon_mod]'));
  const wasmToml = parseTomlLite(fs.readFileSync(path.join(wasmOut, 'horizon-mod.toml'), 'utf8'));
  assert.equal(wasmToml.tables.wasm, undefined);

  // 5. determinism: two consecutive runs to different dirs produce identical relative files and digests
  const runA = scaffoldPort(FIXTURE, path.join(dir, 'det-a'), { kind: 'native' });
  const runB = scaffoldPort(FIXTURE, path.join(dir, 'det-b'), { kind: 'native' });
  assert.deepEqual(runA.files, runB.files);
  assert.deepEqual(runA.digests, runB.digests);
  assert.equal(runA.planDigest, runB.planDigest);
  assert.deepEqual(runA.todoAnchors, runB.todoAnchors);
  assert.equal(scaffoldToText(runA), scaffoldToText(runB));
  assert.ok(!scaffoldToText(runA).includes(dir), 'text summary must not leak temp paths');

  // 6. jar archive input works identically to directory input for manifest/assets/data
  const jarOut = path.join(dir, 'from-jar');
  const jarResult = scaffoldPort(JAR, jarOut, { kind: 'content' });
  assert.equal(jarResult.layout.valid, true);
  assert.equal(jarResult.mod.id, 'samplecraft');
  assert.deepEqual(jarResult.files, content.files);
  assert.deepEqual(jarResult.digests, content.digests);

  // 7. NeoForge event mod embeds matched Horizon hook candidates in src/lib.rs
  const hookMod = path.join(dir, 'hook-mod');
  writeFile(hookMod, 'META-INF/neoforge.mods.toml', 'modLoader = "javafml"\nloaderVersion = "[4,)"\nlicense = "MIT"\n[[mods]]\nmodId = "hook-sample"\nversion = "0.1.0"\ndisplayName = "Hook Sample"\n');
  writeFile(hookMod, 'src/main/java/dev/example/HookMod.java', 'import net.neoforged.neoforge.event.entity.living.AnimalTameEvent;\npublic class HookMod { void on(AnimalTameEvent e) {} }\n');
  const hookOut = path.join(dir, 'hook-port');
  const hookScaffold = scaffoldPort(hookMod, hookOut, { kind: 'native' });
  assert.equal(hookScaffold.mod.id, 'hook_sample');
  assert.equal(hookScaffold.mod.originalId, 'hook-sample');
  const hookLib = fs.readFileSync(path.join(hookOut, 'src', 'lib.rs'), 'utf8');
  assert.ok(hookLib.includes('animal_tame'), 'matched Horizon hook name should appear in src/lib.rs');
  assert.ok(hookScaffold.todoAnchors.some((entry) => entry.hooks.includes('animal_tame')));
  const hookToml = parseTomlLite(fs.readFileSync(path.join(hookOut, 'horizon-mod.toml'), 'utf8'));
  assert.equal(hookToml.top.id, 'hook_sample');
  assert.equal(hookToml.top.ported_from.id, 'hook-sample');
});

test('scaffoldPort fails closed on invalid options, existing output, overlaps and missing manifests', (t) => {
  const dir = tempDir(t, 'hzk-scaffold-fail-');
  const existing = path.join(dir, 'existing');
  fs.mkdirSync(existing, { recursive: true });
  writeFile(existing, 'keep.txt', 'original');

  // Existing output without force leaves it untouched
  assert.throws(() => scaffoldPort(FIXTURE, existing, { kind: 'content' }), /already exists/);
  assert.equal(fs.readFileSync(path.join(existing, 'keep.txt'), 'utf8'), 'original');

  // Force replaces existing output cleanly
  const replaced = scaffoldPort(FIXTURE, existing, { kind: 'content', force: true });
  assert.equal(replaced.layout.valid, true);
  assert.ok(!fs.existsSync(path.join(existing, 'keep.txt')));

  // Overlapping input/outDir paths are rejected
  const inputCopy = path.join(dir, 'input-copy');
  writeFile(inputCopy, 'fabric.mod.json', JSON.stringify({ id: 'overlap', version: '1.0.0', license: 'MIT' }));
  assert.throws(() => scaffoldPort(inputCopy, inputCopy, { kind: 'content' }), /contains the input|inside the input/);
  assert.throws(() => scaffoldPort(inputCopy, path.join(inputCopy, 'sub'), { kind: 'content' }), /inside the input/);
  assert.throws(() => scaffoldPort(inputCopy, dir, { kind: 'content', force: true }), /contains the input/);

  // Invalid kind and invalid/partial commit pins fail closed with no output or staging dir
  const stagingParent = path.join(dir, 'clean-parent');
  fs.mkdirSync(stagingParent, { recursive: true });
  assert.throws(() => scaffoldPort(FIXTURE, path.join(stagingParent, 'bad-kind'), { kind: 'jvm' }), /kind/i);
  assert.throws(() => scaffoldPort(FIXTURE, path.join(stagingParent, 'one-pin'), { kind: 'native', horizonCommit: 'a'.repeat(40) }), /both/i);
  assert.throws(() => scaffoldPort(FIXTURE, path.join(stagingParent, 'bad-pin'), { kind: 'native', horizonCommit: 'not-hex', mixinsCommit: 'b'.repeat(40) }), /40/);
  assert.throws(() => scaffoldPort(FIXTURE, path.join(stagingParent, 'content-pin'), { kind: 'content', horizonCommit: 'a'.repeat(40), mixinsCommit: 'b'.repeat(40) }), /native/i);
  assert.deepEqual(fs.readdirSync(stagingParent), [], 'failed scaffold must leave no output or staging dir');

  // Missing manifest fails closed with no output or staging dir
  const noManifest = path.join(dir, 'no-manifest');
  writeFile(noManifest, 'assets/demo/lang/en_us.json', '{}');
  assert.throws(() => scaffoldPort(noManifest, path.join(stagingParent, 'missing-manifest'), { kind: 'content' }), /manifest|mod id/i);
  assert.deepEqual(fs.readdirSync(stagingParent), [], 'missing-manifest failure must leave no output or staging dir');

  // Non-portable asset path fails closed with no output or staging dir
  const badAsset = path.join(dir, 'bad-asset');
  writeFile(badAsset, 'fabric.mod.json', JSON.stringify({ id: 'badasset', version: '1.0.0', license: 'MIT' }));
  writeFile(badAsset, 'assets/badasset/lang/nul.json', '{}');
  assert.throws(() => scaffoldPort(badAsset, path.join(stagingParent, 'bad-asset-out'), { kind: 'content' }), /not portable/);
  assert.deepEqual(fs.readdirSync(stagingParent), [], 'non-portable asset failure must leave no output or staging dir');
});

test('migrateData migrates documented 1.21 and NeoForge layouts deterministically and reports unmapped schemas', (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, 'mod-input');
  const outA = path.join(dir, 'out-a');
  const outB = path.join(dir, 'out-b');

  const files = {
    'fabric.mod.json': JSON.stringify({ id: 'sample', version: '1.0.0', license: 'MIT' }),
    'data/sample/recipes/shaped.json': JSON.stringify({ type: 'minecraft:crafting_shaped', result: { id: 'sample:gem' } }),
    'data/sample/recipe/smelt.json': JSON.stringify({ type: 'smelting', result: { id: 'sample:ingot' } }),
    'data/sample/loot_tables/blocks/gem_block.json': JSON.stringify({ type: 'minecraft:block', pools: [] }),
    'data/sample/loot_table/chests/cache.json': JSON.stringify({ type: 'minecraft:chest', pools: [] }),
    'data/sample/tags/items/gems.json': JSON.stringify({ values: ['sample:gem'] }),
    'data/sample/tags/block/mineable.json': JSON.stringify({
      values: ['sample:gem_block'],
      remove: ['#c:ores/gold'],
      'neoforge:conditions': [{ type: 'neoforge:mod_loaded', modid: 'sample' }],
    }),
    'data/c/tags/items/gems/glint.json': JSON.stringify({ values: ['minecraft:diamond'] }),
    'data/sample/advancements/root.json': JSON.stringify({ criteria: {} }),
    'data/sample/worldgen/configured_feature/ore.json': JSON.stringify({ type: 'minecraft:ore', config: {} }),
    'data/sample/worldgen/configured_carver/cave.json': JSON.stringify({ type: 'minecraft:cave', config: {} }),
    'data/sample/horizon/block/gem_block.json': JSON.stringify({ template: 'minecraft:iron_block' }),
    'data/sample/neoforge/biome_modifier/add_ore.json': JSON.stringify({
      type: 'neoforge:add_features',
      biomes: {
        type: 'neoforge:and',
        values: ['#minecraft:is_overworld', { type: 'horizon:climate', temperature: { min: 0.8 } }],
      },
      features: 'sample:ore',
      step: 'underground_ores',
    }),
    'data/neoforge/data_maps/entity_type/acceptable_villager_distances.json': JSON.stringify({
      values: { 'sample:wraith': { acceptable_villager_distance: 8 } },
    }),
    // Unsupported / unmapped entries
    'data/sample/recipes/kiln_custom.json': JSON.stringify({ type: 'sample:kiln_firing', ingredient: { item: 'sample:clay' } }),
    'data/sample/neoforge/loot_modifiers/bonus.json': JSON.stringify({ type: 'sample:bonus_drop', conditions: [] }),
    'data/sample/neoforge/structure_modifier/add_piece.json': JSON.stringify({ type: 'sample:add_piece' }),
    'data/sample/neoforge/biome_modifier/custom_mod.json': JSON.stringify({ type: 'sample:custom_modifier' }),
    'data/sample/neoforge/biome_modifier/custom_set.json': JSON.stringify({
      type: 'neoforge:add_features',
      biomes: { type: 'sample:custom_holder_set' },
      features: 'sample:ore',
      step: 'underground_ores',
    }),
    'data/sample/recipe/bad_condition.json': JSON.stringify({
      type: 'minecraft:crafting_shapeless',
      'neoforge:conditions': [{ type: 'neoforge:not', value: { type: 'sample:unknown_cond' } }],
    }),
    'data/minecraft/recipes/override.json': JSON.stringify({ type: 'minecraft:crafting_shapeless' }),
    'data/sample/worldgen/structure/tower.nbt': 'SYNTHETIC-NBT',
    'data/neoforge/data_maps/entity_type/custom_map.json': JSON.stringify({ values: {} }),
    'data/sample/horizon/unknown_kind/foo.json': JSON.stringify({}),
  };

  for (const [rel, body] of Object.entries(files)) writeFile(input, rel, body);
  const snapshotBefore = {};
  for (const rel of Object.keys(files).sort()) {
    snapshotBefore[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(input, rel))).digest('hex');
  }

  const resA = migrateData(input, outA);
  const resB = migrateData(input, outB);

  assert.equal(resA.schemaVersion, DATA_MIGRATION_SCHEMA_VERSION);
  assert.equal(resA.kind, DATA_MIGRATION_KIND);
  assert.ok(Object.isFrozen(DATA_MIGRATION_RULES));
  assert.equal(resA.summary.total, resA.summary.migrated + resA.summary.carried + resA.summary.unmapped);
  assert.equal(resA.summary.migrated, 7);
  assert.equal(resA.summary.carried, 6);
  assert.equal(resA.summary.unmapped, 10);

  const migratedMap = new Map(resA.migrated.map((entry) => [entry.from, entry]));
  assert.equal(migratedMap.get('data/sample/recipes/shaped.json').to, 'data/sample/recipe/shaped.json');
  assert.equal(migratedMap.get('data/sample/loot_tables/blocks/gem_block.json').to, 'data/sample/loot_table/blocks/gem_block.json');
  assert.equal(migratedMap.get('data/sample/tags/items/gems.json').to, 'data/sample/tags/item/gems.json');
  assert.equal(migratedMap.get('data/c/tags/items/gems/glint.json').to, 'data/c/tags/item/gems/glint.json');
  assert.equal(migratedMap.get('data/sample/advancements/root.json').to, 'data/sample/advancement/root.json');
  assert.equal(migratedMap.get('data/sample/worldgen/configured_feature/ore.json').to, 'data/sample/worldgen/feature/ore.json');
  assert.equal(migratedMap.get('data/sample/worldgen/configured_carver/cave.json').to, 'data/sample/worldgen/carver/cave.json');

  for (const entry of resA.migrated) {
    const dest = path.join(outA, entry.to);
    assert.ok(fs.existsSync(dest), `missing migrated file ${entry.to}`);
    const bytes = fs.readFileSync(dest);
    JSON.parse(bytes.toString('utf8'));
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(actualSha, entry.newSha256);
    assert.equal(entry.oldSha256, snapshotBefore[entry.from]);
  }

  const unmappedByPath = new Map(resA.unmapped.map((entry) => [entry.path, entry]));
  assert.equal(unmappedByPath.get('data/sample/recipes/kiln_custom.json').code, 'unsupported-recipe-serializer');
  assert.equal(unmappedByPath.get('data/sample/neoforge/loot_modifiers/bonus.json').code, 'unsupported-global-loot-modifier');
  assert.equal(unmappedByPath.get('data/sample/neoforge/structure_modifier/add_piece.json').code, 'unsupported-structure-modifier');
  assert.equal(unmappedByPath.get('data/sample/neoforge/biome_modifier/custom_mod.json').code, 'unsupported-biome-modifier-type');
  assert.equal(unmappedByPath.get('data/sample/neoforge/biome_modifier/custom_set.json').code, 'unsupported-holder-set-type');
  assert.equal(unmappedByPath.get('data/sample/recipe/bad_condition.json').code, 'unsupported-load-condition');
  assert.equal(unmappedByPath.get('data/minecraft/recipes/override.json').code, 'namespace-fence');
  assert.equal(unmappedByPath.get('data/sample/worldgen/structure/tower.nbt').code, 'non-json-data-file');
  assert.equal(unmappedByPath.get('data/neoforge/data_maps/entity_type/custom_map.json').code, 'unverified-data-map');
  assert.equal(unmappedByPath.get('data/sample/horizon/unknown_kind/foo.json').code, 'unknown-horizon-category');

  // Unmapped files must not be copied into the output data tree.
  assert.ok(!fs.existsSync(path.join(outA, 'data/sample/recipes/kiln_custom.json')));
  assert.ok(!fs.existsSync(path.join(outA, 'data/sample/recipe/kiln_custom.json')));
  assert.ok(!fs.existsSync(path.join(outA, 'data/sample/neoforge/loot_modifiers/bonus.json')));

  // Input directory must be completely unmodified.
  for (const [rel, expectedSha] of Object.entries(snapshotBefore)) {
    const actualSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(input, rel))).digest('hex');
    assert.equal(actualSha, expectedSha, `source file modified: ${rel}`);
  }

  // Determinism and absence of temp paths in written reports.
  const reportJsonA = fs.readFileSync(resA.reportJsonPath, 'utf8');
  const reportJsonB = fs.readFileSync(resB.reportJsonPath, 'utf8');
  const reportTxtA = fs.readFileSync(resA.reportPath, 'utf8');
  const reportTxtB = fs.readFileSync(resB.reportPath, 'utf8');
  assert.equal(reportJsonA, reportJsonB);
  assert.equal(reportTxtA, reportTxtB);
  assert.equal(reportTxtA, dataMigrationToText(JSON.parse(reportJsonA)));
  assert.ok(!reportJsonA.includes(dir), 'migration-report.json must not leak temp paths');
  assert.ok(!reportTxtA.includes(dir), 'migration-report.txt must not leak temp paths');
});

test('migrateData fails closed on malformed JSON, collisions, non-portable paths and unsafe outputs', (t) => {
  const dir = tempDir(t);
  const stagingParent = path.join(dir, 'parent');
  fs.mkdirSync(stagingParent, { recursive: true });

  // Malformed JSON fails cleanly without leaving output or staging dir.
  const badJson = path.join(dir, 'bad-json');
  writeFile(badJson, 'data/sample/recipes/broken.json', '{not json');
  assert.throws(() => migrateData(badJson, path.join(stagingParent, 'bad-json-out')), /Malformed JSON/);
  assert.deepEqual(fs.readdirSync(stagingParent), []);

  // Target path collision (plural + singular both mapping to data/sample/recipe/dup.json).
  const dupTarget = path.join(dir, 'dup-target');
  writeFile(dupTarget, 'data/sample/recipes/dup.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  writeFile(dupTarget, 'data/sample/recipe/dup.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  assert.throws(() => migrateData(dupTarget, path.join(stagingParent, 'dup-out')), /collision/i);
  assert.deepEqual(fs.readdirSync(stagingParent), []);

  // Case collision across plural and singular directories (portable across macOS/Linux/Windows).
  const caseCollide = path.join(dir, 'case-collision');
  writeFile(caseCollide, 'data/sample/recipes/CaseItem.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  writeFile(caseCollide, 'data/sample/recipe/caseitem.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  assert.throws(() => migrateData(caseCollide, path.join(stagingParent, 'case-out')), /case-insensitive/i);
  assert.deepEqual(fs.readdirSync(stagingParent), []);

  // Non-portable path (Windows reserved name).
  const badPath = path.join(dir, 'bad-path');
  writeFile(badPath, 'data/sample/recipe/nul.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  assert.throws(() => migrateData(badPath, path.join(stagingParent, 'bad-path-out')), /not portable/);
  assert.deepEqual(fs.readdirSync(stagingParent), []);

  // Output path guards and force flag.
  const ok = path.join(dir, 'ok');
  writeFile(ok, 'data/sample/recipes/a.json', JSON.stringify({ type: 'minecraft:crafting_shapeless' }));
  assert.throws(() => migrateData(ok, ''), /requires an output directory/);
  assert.throws(() => migrateData(ok, path.join(ok, 'inside')), /inside the input/);
  assert.throws(() => migrateData(ok, dir, { force: true }), /contains the input/);

  const existing = path.join(stagingParent, 'existing');
  writeFile(existing, 'keep.txt', 'keep');
  assert.throws(() => migrateData(ok, existing), /already exists/);
  assert.equal(fs.readFileSync(path.join(existing, 'keep.txt'), 'utf8'), 'keep');
  migrateData(ok, existing, { force: true });
  assert.ok(!fs.existsSync(path.join(existing, 'keep.txt')));
  assert.ok(fs.existsSync(path.join(existing, 'data/sample/recipe/a.json')));
});

test('evaluateTranspileGate enforces default-on for open source and fail-closed opt-in for restrictive/unknown licences', () => {
  for (const [raw, expectedTier] of [['MIT', 'permissive'], ['LGPL-3.0-or-later', 'copyleft']]) {
    const info = classifyLicense(raw);
    assert.equal(info.tier, expectedTier);

    const def = evaluateTranspileGate(info);
    assert.equal(def.kind, TRANSPILE_GATE_KIND);
    assert.equal(def.schemaVersion, TRANSPILE_SCHEMA_VERSION);
    assert.equal(def.defaultEnabled, true);
    assert.equal(def.optInRequired, false);
    assert.equal(def.allowed, true);
    assert.equal(def.redistributable, true);
    assert.equal(def.requiresUsagePrompt, false);
    assert.equal(def.requiresDisclaimer, false);
    assert.match(def.aidSummary, /conversion aid/i);
    assert.match(def.disclaimer, /responsibility/i);
    assert.ok(def.obligations.some((line) => /ported_from/.test(line)));
    if (expectedTier === 'copyleft') {
      assert.ok(def.obligations.some((line) => /copyleft/i.test(line)));
    }

    const explicitPublic = evaluateTranspileGate(info, { usage: 'public', acceptResponsibility: true });
    assert.equal(explicitPublic.allowed, true);
    assert.equal(explicitPublic.redistributable, true);

    const optedOut = evaluateTranspileGate(info, { optOut: true });
    assert.equal(optedOut.allowed, false);
    assert.equal(optedOut.optedOut, true);
    assert.equal(optedOut.mode, 'scaffold-only');
  }

  for (const [raw, expectedTier] of [
    ['All Rights Reserved', 'all-rights-reserved'],
    ['CC-BY-ND-4.0', 'no-derivatives'],
    ['CC-BY-NC-4.0', 'non-commercial'],
    ['', 'unknown'],
  ]) {
    const info = classifyLicense(raw);
    assert.equal(info.tier, expectedTier);
    assert.ok(RESTRICTIVE_LICENSE_TIERS.includes(expectedTier));

    const noUsage = evaluateTranspileGate(info);
    assert.equal(noUsage.defaultEnabled, false);
    assert.equal(noUsage.optInRequired, true);
    assert.equal(noUsage.allowed, false);
    assert.equal(noUsage.requiresUsagePrompt, true);
    assert.equal(noUsage.redistributable, false);
    assert.match(noUsage.usagePrompt, /personal/i);
    assert.match(noUsage.usagePrompt, /public/i);
    assert.match(noUsage.aidSummary, /conversion aid/i);

    const pubBlocked = evaluateTranspileGate(info, { usage: 'public' });
    assert.equal(pubBlocked.allowed, false);
    assert.equal(pubBlocked.redistributable, false);
    assert.match(pubBlocked.reason, /written permission/i);

    const pubPermittedNoAck = evaluateTranspileGate(info, { usage: 'public', writtenPermission: 'email 2026-12-19' });
    assert.equal(pubPermittedNoAck.allowed, false);
    assert.equal(pubPermittedNoAck.requiresDisclaimer, true);

    const pubPermitted = evaluateTranspileGate(info, {
      usage: 'public',
      writtenPermission: 'email 2026-12-19',
      acceptResponsibility: true,
    });
    assert.equal(pubPermitted.allowed, true);
    assert.equal(pubPermitted.redistributable, true);

    const personalNoAck = evaluateTranspileGate(info, { usage: 'personal' });
    assert.equal(personalNoAck.allowed, false);
    assert.equal(personalNoAck.requiresDisclaimer, true);
    assert.equal(personalNoAck.redistributable, false);

    const personalOk = evaluateTranspileGate(info, { usage: 'personal', acceptResponsibility: true });
    assert.equal(personalOk.allowed, true);
    assert.equal(personalOk.redistributable, false);
    assert.equal(personalOk.privateOnlyMarker, 'PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE');
    assert.ok(personalOk.disclaimer.includes(PRIVATE_ONLY_DISCLAIMER));
    assert.ok(personalOk.disclaimer.includes(RESPONSIBILITY_DISCLAIMER));
  }

  assert.throws(() => evaluateTranspileGate('MIT', { usage: 'commercial' }), /Invalid transpile usage/);
  assert.deepEqual(TRANSPILE_USAGES, ['personal', 'public']);
  assert.deepEqual(TRANSPILE_TARGETS, ['auto', 'content', 'native', 'wasm']);
});

test('parseModSourceFile mechanically extracts Java and Kotlin AST structures and pure methods', () => {
  const javaSrc = `
    package dev.example.math;
    public enum Mode { FAST, ACCURATE }
    public record Vec2(int x, int y) {}
    public final class Calc {
      public static final String MOD_ID = "mathmod";
      public static final int MAX_LEVEL = 10;
      public static int clampBonus(int raw, int cap) {
        int scaled = raw * 2;
        if (scaled > cap) return cap;
        return Math.max(0, scaled);
      }
      public static int tierScore(int tier) {
        return switch (tier) {
          case 1 -> 10;
          case 2, 3 -> 25;
          default -> 0;
        };
      }
    }
  `;
  const parsedJava = parseModSourceFile(javaSrc, 'src/main/java/dev/example/math/Calc.java');
  assert.equal(parsedJava.enums.length, 1);
  assert.deepEqual(parsedJava.enums[0].variants.map((v) => v.rustName), ['Fast', 'Accurate']);
  assert.equal(parsedJava.records.length, 1);
  assert.deepEqual(parsedJava.records[0].fields.map((f) => `${f.rustName}:${f.rustType}`), ['x:i32', 'y:i32']);
  assert.equal(parsedJava.constants.length, 2);
  assert.equal(parsedJava.methods.length, 2);
  assert.ok(parsedJava.methods.every((m) => m.transpiled), 'both pure Java methods must transpile atomically');
  assert.match(parsedJava.methods[0].rustBody, /let mut scaled: i32 = raw \* 2;/);
  assert.match(parsedJava.methods[0].rustBody, /\(0\)\.max\(scaled\)/);
  assert.match(parsedJava.methods[1].rustBody, /match tier/);

  const ktSrc = `
    package dev.example.kt
    enum class Tier { LOW, HIGH }
    data class Settings(val enabled: Boolean = true, val radius: Int = 8)
    object Defaults {
      const val MOD_ID: String = "ktmod"
      fun doubleRadius(r: Int): Int = r * 2
    }
  `;
  const parsedKt = parseModSourceFile(ktSrc, 'src/main/kotlin/dev/example/kt/Settings.kt');
  assert.equal(parsedKt.enums.length, 1);
  assert.equal(parsedKt.records.length, 1);
  assert.equal(parsedKt.constants.length, 1);
  assert.equal(parsedKt.methods.length, 1);
  assert.equal(parsedKt.methods[0].transpiled, true);
  assert.equal(parsedKt.methods[0].rustBody, 'r * 2');
});

test('probeHorizonEnv reports optional tree-sitter and javac availability with redacted paths', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock parser scripts use a POSIX shell shebang');
    return;
  }
  const dir = tempDir(t);
  const binDir = path.join(dir, 'bin');
  const home = path.join(dir, 'home');
  const grammarDir = path.join(home, 'grammars');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(grammarDir, { recursive: true });
  const writeExe = (name, body) => {
    const file = path.join(binDir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  };
  writeExe('javac', 'echo "javac 21.0.5"');
  const tsBin = writeExe('tree-sitter', 'echo "tree-sitter 0.24.0"');

  const env = {
    PATH: binDir,
    HOME: home,
    HORIZON_TREE_SITTER_GRAMMAR_DIR: grammarDir,
  };
  const probe = probeHorizonEnv({ env });
  assert.equal(probe.parsers.javac.available, true);
  assert.equal(probe.parsers.javac.major, 21);
  assert.equal(probe.parsers.treeSitter.available, true);
  assert.equal(probe.parsers.treeSitter.version, 'tree-sitter 0.24.0');
  assert.equal(probe.parsers.treeSitter.grammarDirConfigured, true);
  assert.equal(probe.parsers.treeSitter.grammarDirExists, true);
  assert.equal(probe.parsers.treeSitter.grammarDirLabel, '<home>/grammars');
  assert.ok(!probe.parsers.treeSitter.label.includes(dir), 'binary label must be redacted');
  assert.match(probeHorizonEnvToText(probe), /Parsers:/);
  assert.match(probeHorizonEnvToText(probe), /tree-sitter: available/);
  assert.match(probeHorizonEnvToText(probe), /javac: available \(major=21\)/);

  const explicit = probeHorizonEnv({ env: { PATH: '', HOME: home }, treeSitterBin: tsBin });
  assert.equal(explicit.parsers.treeSitter.available, true);
  assert.equal(explicit.parsers.treeSitter.configured, true);
});

test('parseModSourceFile emits normalized AST IR for nested generics, inner classes, annotations, lambdas, and Kotlin objects', () => {
  assert.equal(AST_IR_SCHEMA_VERSION, 1);
  assert.deepEqual(PARSER_BACKENDS, ['builtin', 'tree-sitter', 'auto']);
  assert.ok(TREE_SITTER_LIMITS.timeoutMs > 0);

  const generic = parseGenericType('Map<String, List<BlockPos>>');
  assert.equal(generic.name, 'Map');
  assert.equal(generic.args.length, 2);
  assert.equal(generic.args[0].name, 'String');
  assert.equal(generic.args[1].name, 'List');
  assert.equal(generic.args[1].args[0].name, 'BlockPos');

  const javaSrc = `
    package dev.example.ir;
    import static java.lang.Math.max;
    import java.util.List;
    import java.util.Map;

    @SuppressWarnings("unchecked")
    public sealed class Outer extends BaseNode implements Runnable {
      public static final int LIMIT = 4;

      @Deprecated
      public static final class Inner {
        public Map<String, List<Integer>> index(Object input) {
          if (input instanceof String s) {
            List<String> items = List.of(s);
            items.forEach(item -> {});
          }
          return Map.of();
        }
      }

      public static int grade(int score) {
        return switch (score) {
          case 1 -> 10;
          default -> 0;
        };
      }
    }
  `;
  const tokens = tokenizeModSource(javaSrc);
  assert.ok(tokens.length > 20);
  const parsedJava = parseModSourceFile(javaSrc, 'src/main/java/dev/example/ir/Outer.java');
  assert.equal(parsedJava.irVersion, 1);
  assert.equal(parsedJava.parserBackendRequested, 'builtin');
  assert.equal(parsedJava.parserBackendUsed, 'builtin');
  assert.equal(parsedJava.parserFallbackReason, null);
  assert.deepEqual(parsedJava.staticImports, ['java.lang.Math.max']);
  assert.equal(parsedJava.hasSwitchExpressions, true);
  assert.equal(parsedJava.hasPatternInstanceof, true);
  assert.ok(parsedJava.lambdas >= 3);
  assert.ok(parsedJava.tokenCount === tokens.length);

  const outerType = parsedJava.types.find((t) => t.name === 'Outer');
  const innerType = parsedJava.types.find((t) => t.name === 'Inner');
  assert.ok(outerType, 'Outer class must be extracted');
  assert.equal(outerType.parentType, null);
  assert.deepEqual(outerType.extends, ['BaseNode']);
  assert.deepEqual(outerType.implements, ['Runnable']);
  assert.deepEqual(outerType.annotations, ['SuppressWarnings']);
  assert.ok(innerType, 'Inner nested class must be extracted');
  assert.equal(innerType.parentType, 'Outer');
  assert.deepEqual(innerType.annotations, ['Deprecated']);
  assert.ok(parsedJava.methods.some((m) => m.originalName === 'index' && m.rawReturnType === 'Map<String, List<Integer>>'));

  const ktSrc = `
    package dev.example.ktir
    data class Entry(val id: String, val tags: List<String> = emptyList())
    class Holder {
      companion object {
        const val VERSION: Int = 2
      }
      object Nested {
        fun twice(n: Int): Int = n * 2
      }
    }
  `;
  const parsedKt = parseModSourceFile(ktSrc, 'src/main/kotlin/dev/example/ktir/Holder.kt');
  assert.equal(parsedKt.irVersion, 1);
  assert.ok(parsedKt.types.some((t) => t.kind === 'data class' && t.name === 'Entry'));
  assert.ok(parsedKt.types.some((t) => t.kind === 'companion object' && t.parentType === 'Holder'));
  assert.ok(parsedKt.types.some((t) => t.kind === 'object' && t.name === 'Nested' && t.parentType === 'Holder'));
});

test('runTreeSitterAdapter and parseModSourceFile support mock tree-sitter backend and fall back cleanly', (t) => {
  const sample = 'package dev.example; public class Sample { public static int one() { return 1; } }';

  // Absent binary falls back cleanly to builtin
  const missing = runTreeSitterAdapter(sample, 'Sample.java', { env: { PATH: '' }, treeSitterBin: null });
  assert.equal(missing.ok, false);
  assert.equal(missing.backend, 'builtin');
  assert.match(missing.reason, /not found/i);

  const autoFallback = parseModSourceFile(sample, 'Sample.java', {
    parserBackend: 'auto',
    env: { PATH: '' },
    treeSitterBin: null,
  });
  assert.equal(autoFallback.parserBackendRequested, 'auto');
  assert.equal(autoFallback.parserBackendUsed, 'builtin');
  assert.ok(autoFallback.parserFallbackReason);

  // Injected runner succeeds and records tree-sitter backend
  const withRunner = parseModSourceFile(sample, 'Sample.java', {
    parserBackend: 'tree-sitter',
    treeSitterRunner: () => ({ ok: true, cst: '(program (class_declaration))' }),
  });
  assert.equal(withRunner.parserBackendRequested, 'tree-sitter');
  assert.equal(withRunner.parserBackendUsed, 'tree-sitter');
  assert.equal(withRunner.parserFallbackReason, null);
  assert.equal(withRunner.treeSitterCst, '(program (class_declaration))');

  // Injected runner throwing falls back to builtin
  const throwingRunner = parseModSourceFile(sample, 'Sample.java', {
    parserBackend: 'tree-sitter',
    treeSitterRunner: () => { throw new Error('boom'); },
  });
  assert.equal(throwingRunner.parserBackendUsed, 'builtin');
  assert.match(throwingRunner.parserFallbackReason, /boom/);

  assert.throws(() => parseModSourceFile(sample, 'Sample.java', { parserBackend: 'invalid' }), /Invalid parser backend/);

  // Real mock POSIX script for tree-sitter CLI (success + timeout)
  if (process.platform !== 'win32') {
    const dir = tempDir(t);
    const okScript = path.join(dir, 'ts-ok');
    fs.writeFileSync(okScript, '#!/bin/sh\necho "(program)"\n', { mode: 0o755 });
    const okRes = runTreeSitterAdapter(sample, 'Sample.java', { treeSitterBin: okScript, env: { PATH: '' } });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.backend, 'tree-sitter');
    assert.match(okRes.cst, /\(program\)/);

    const slowScript = path.join(dir, 'ts-slow');
    fs.writeFileSync(slowScript, '#!/bin/sh\n/bin/sleep 2\n', { mode: 0o755 });
    const slowRes = runTreeSitterAdapter(sample, 'Sample.java', {
      treeSitterBin: slowScript,
      env: { PATH: '' },
      timeoutMs: 100,
    });
    assert.equal(slowRes.ok, false);
    assert.equal(slowRes.backend, 'builtin');
    assert.match(slowRes.reason, /timed out/i);
  }
});

test('buildSymbolTable resolves cross-file imports, constants, helpers, enums, and Horizon part subclasses deterministically', () => {
  const constantsSrc = `
    package dev.example.core;
    public final class ModConstants {
      public static final int MAX_RANGE = 16;
      public static final String MOD_ID = "multifile";
    }
  `;
  const mathSrc = `
    package dev.example.util;
    public final class MathHelper {
      public static int clampValue(int x, int max) {
        return Math.min(x, max);
      }
    }
  `;
  const blockSrc = `
    package dev.example.blocks;
    import dev.example.core.ModConstants;
    import dev.example.util.*;
    import static dev.example.core.ModConstants.MAX_RANGE;
    import net.minecraft.world.level.block.Block;
    import com.unknown.ExternalLibrary;

    public class RubyBlock extends Block {
      public static final int DEFAULT_RANGE = 8;
    }
  `;
  const parsedA = parseModSourceFile(constantsSrc, 'src/main/java/dev/example/core/ModConstants.java');
  const parsedB = parseModSourceFile(mathSrc, 'src/main/java/dev/example/util/MathHelper.java');
  const parsedC = parseModSourceFile(blockSrc, 'src/main/java/dev/example/blocks/RubyBlock.java');

  const table1 = buildSymbolTable([parsedC, parsedA, parsedB]);
  const table2 = buildSymbolTable([parsedA, parsedB, parsedC]);
  assert.equal(table1.schemaVersion, SYMBOL_TABLE_SCHEMA_VERSION);
  assert.equal(JSON.stringify(table1), JSON.stringify(table2), 'symbol table must be independent of input order');

  assert.equal(KNOWN_EXTERNAL_TYPES.Block.horizonPart, 'BlockPart');
  const blockFile = parsedC.file;

  // Explicit import resolution
  const modConst = resolveSymbol(table1, blockFile, 'ModConstants');
  assert.equal(modConst.resolved, true);
  assert.equal(modConst.resolution, 'local');
  assert.equal(modConst.fqn, 'dev.example.core.ModConstants');

  // Qualified member lookup -> crate::generated::constants::MAX_RANGE
  const maxRangeQual = resolveSymbol(table1, blockFile, 'ModConstants.MAX_RANGE');
  assert.equal(maxRangeQual.resolved, true);
  assert.equal(maxRangeQual.rustPath, 'crate::generated::constants::MAX_RANGE');

  // Static import lookup
  const maxRangeStatic = resolveSymbol(table1, blockFile, 'MAX_RANGE');
  assert.equal(maxRangeStatic.resolved, true);
  assert.equal(maxRangeStatic.rustPath, 'crate::generated::constants::MAX_RANGE');

  // Wildcard import helper lookup -> crate::generated::helpers::clamp_value
  const helper = resolveSymbol(table1, blockFile, 'MathHelper.clampValue');
  assert.equal(helper.resolved, true);
  assert.equal(helper.rustPath, 'crate::generated::helpers::clamp_value');

  // Known external Minecraft base type
  const blockRes = resolveSymbol(table1, blockFile, 'Block');
  assert.equal(blockRes.resolved, true);
  assert.equal(blockRes.resolution, 'external-known');
  assert.equal(blockRes.horizonPart, 'BlockPart');

  // Unknown external type fails closed as external-unresolved
  const unknownRes = resolveSymbol(table1, blockFile, 'ExternalLibrary');
  assert.equal(unknownRes.resolved, false);
  assert.equal(unknownRes.resolution, 'external-unresolved');

  // Horizon part candidate detection via inheritance
  assert.equal(table1.horizonPartCandidates.length, 1);
  assert.equal(table1.horizonPartCandidates[0].fqn, 'dev.example.blocks.RubyBlock');
  assert.deepEqual(table1.horizonPartCandidates[0].horizonParts, ['BlockPart']);
});

test('classifyInheritance handles cyclic inheritance safely without infinite recursion', () => {
  const srcA = 'package dev.cycle; public class Alpha extends Beta {}';
  const srcB = 'package dev.cycle; public class Beta extends Alpha {}';
  const table = buildSymbolTable([
    parseModSourceFile(srcA, 'Alpha.java'),
    parseModSourceFile(srcB, 'Beta.java'),
  ]);
  const info = classifyInheritance('dev.cycle.Alpha', table);
  assert.equal(info.cyclic, true);
  assert.ok(info.chain.includes('dev.cycle.Beta'));
});

test('rust-codegen translates control flow, switch/match, Option, collections, streams, math/vec, and POJOs deterministically', (t) => {
  // Math / Mth / Vec3 / BlockPos
  assert.equal(translateExpression('Mth.clamp(val, 0, 10)', { knownIdentifiers: new Set(['val']) }).rust, '(val).clamp(0, 10)');
  assert.equal(translateExpression('Mth.lerp(d, a, b)', { knownIdentifiers: new Set(['d', 'a', 'b']) }).rust, '((a) + (d) * ((b) - (a)))');
  assert.equal(translateExpression('Math.sin(angle)', { knownIdentifiers: new Set(['angle']) }).rust, '(angle).sin()');
  assert.equal(translateExpression('pos.offset(1, 2, 3)', { knownIdentifiers: new Set(['pos']) }).rust, '(pos.0 + 1, pos.1 + 2, pos.2 + 3)');
  assert.equal(translateExpression('vec.scale(2.0)', { knownIdentifiers: new Set(['vec']) }).rust, '(vec.0 * 2.0, vec.1 * 2.0, vec.2 * 2.0)');
  assert.equal(translateExpression('vec.lengthSqr()', { knownIdentifiers: new Set(['vec']) }).rust, '(vec.0 * vec.0 + vec.1 * vec.1 + vec.2 * vec.2)');

  // Optional idioms
  assert.equal(translateExpression('Optional.empty()').rust, 'None');
  assert.equal(translateExpression('Optional.of(x)', { knownIdentifiers: new Set(['x']) }).rust, 'Some(x)');
  assert.equal(translateExpression('opt.map(v -> v + 1).orElse(0)', { knownIdentifiers: new Set(['opt']) }).rust, 'opt.map(|v| v + 1).unwrap_or(0)');

  // Collections & streams
  assert.equal(translateExpression('items.size()', { knownIdentifiers: new Set(['items']) }).rust, '(items.len() as i32)');
  assert.equal(translateExpression('items.add(x)', { knownIdentifiers: new Set(['items', 'x']) }).rust, 'items.push(x)');
  assert.equal(translateExpression('map.put(k, v)', { knownIdentifiers: new Set(['map', 'k', 'v']) }).rust, 'map.insert(k, v)');
  assert.equal(translateExpression('map.getOrDefault(k, 0)', { knownIdentifiers: new Set(['map', 'k']) }).rust, 'map.get(&k).cloned().unwrap_or(0)');
  assert.equal(
    translateExpression('xs.stream().filter(x -> x > 0).map(x -> x * 2).toList()', { knownIdentifiers: new Set(['xs']) }).rust,
    'xs.iter().filter(|x| x > 0).map(|x| x * 2).collect::<Vec<_>>()',
  );

  // Control flow: if/else if/else, counting for, enhanced for, while
  const loopBody = translateMethodBody(`
    int total = 0;
    for (int i = 0; i < limit; i++) {
      if (i > 5) {
        total += i;
      } else if (i == 5) {
        total += 10;
      } else {
        total += 1;
      }
    }
    return total;
  `, {
    params: [{ originalName: 'limit' }],
    returnType: 'i32',
  });
  assert.equal(loopBody.supported, true);
  assert.ok(loopBody.statementCount >= 5);
  assert.match(loopBody.rustBody, /for i in 0\.\.limit \{/);
  assert.match(loopBody.rustBody, /\} else if i == 5 \{/);
  assert.match(loopBody.rustBody, /\} else \{/);

  const forEachBody = translateMethodBody(`
    int sum = 0;
    for (int n : values) {
      sum += n;
    }
    return sum;
  `, {
    params: [{ originalName: 'values' }],
    returnType: 'i32',
  });
  assert.equal(forEachBody.supported, true);
  assert.match(forEachBody.rustBody, /for n in &values \{/);

  const whileBody = translateMethodBody(`
    int count = 0;
    while (count < max) {
      count++;
    }
    return count;
  `, {
    params: [{ originalName: 'max' }],
    returnType: 'i32',
  });
  assert.equal(whileBody.supported, true);
  assert.match(whileBody.rustBody, /while count < max \{/);
  assert.match(whileBody.rustBody, /count \+= 1;/);

  // Classic switch statement -> match
  const switchBody = translateMethodBody(`
    switch (tier) {
      case 1: return 10; break;
      case 2: return 20; break;
      default: return 0;
    }
  `, {
    params: [{ originalName: 'tier' }],
    returnType: 'i32',
  });
  assert.equal(switchBody.supported, true);
  assert.match(switchBody.rustBody, /match tier \{/);
  assert.match(switchBody.rustBody, /_ => 0,/);

  // POJO struct + impl block
  const pojoRs = renderPojoImplRs({
    name: 'CounterState',
    fields: [
      { originalName: 'value', rustName: 'value', rustType: 'i32' },
      { originalName: 'cap', rustName: 'cap', rustType: 'i32' },
    ],
    methods: [
      {
        originalName: 'doubleCap',
        rustName: 'double_cap',
        isStatic: true,
        params: [{ rustName: 'c', rustType: 'i32' }],
        returnType: 'i32',
        transpiled: true,
        rustBody: 'c * 2',
      },
    ],
  });
  assert.match(pojoRs, /pub struct CounterState \{/);
  assert.match(pojoRs, /pub fn new\(value: i32, cap: i32\) -> Self/);
  assert.match(pojoRs, /pub fn double_cap\(c: i32\) -> i32/);
  assert.ok(!/std::(thread|fs|net)/.test(pojoRs), 'generated code must remain Wasm/Native safe');
  assert.ok(estimateStatementsTokenSavings(loopBody.statementCount) > 0);

  // Negative / fail-closed tests
  const reflection = translateMethodBody('Class.forName("com.example.Secret"); return 0;', { params: [], returnType: 'i32' });
  assert.equal(reflection.supported, false);
  const tryCatch = translateMethodBody('try { return 1; } catch (Exception e) { return 0; }', { params: [], returnType: 'i32' });
  assert.equal(tryCatch.supported, false);
  const threaded = translateMethodBody('new Thread(() -> {}); return 0;', { params: [], returnType: 'i32' });
  assert.equal(threaded.supported, false);
});

test('transpileMod achieves full automatic conversion on content and pure-logic wasm mods and proves token savings across loaders', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hzk-transpile-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // 1. Content-only mod -> automatic content conversion with 1.21 data migration
  const contentMod = path.join(tmp, 'content-src');
  fs.mkdirSync(path.join(contentMod, 'assets/purecontent/lang'), { recursive: true });
  fs.mkdirSync(path.join(contentMod, 'data/purecontent/recipes'), { recursive: true });
  fs.writeFileSync(path.join(contentMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'purecontent',
    version: '1.0.0',
    name: 'Pure Content',
    license: 'MIT',
  }));
  fs.writeFileSync(path.join(contentMod, 'assets/purecontent/lang/en_us.json'), '{"item.purecontent.gem":"Gem"}\n');
  fs.writeFileSync(path.join(contentMod, 'data/purecontent/recipes/gem.json'), '{"type":"minecraft:crafting_shapeless"}\n');

  const contentOut = path.join(tmp, 'content-out');
  const contentRes = transpileMod(contentMod, contentOut);
  assert.equal(contentRes.kind, TRANSPILE_KIND);
  assert.equal(contentRes.status, 'converted');
  assert.equal(contentRes.conversionStatus, 'automatic');
  assert.equal(contentRes.target, 'content');
  assert.equal(contentRes.metrics.automationCoveragePct, 100);
  assert.equal(contentRes.metrics.unresolvedItems, 0);
  assert.ok(contentRes.metrics.estimatedTokensSaved > 0);
  assert.equal(contentRes.layout.valid, true);
  assert.ok(contentRes.files.includes('data/purecontent/recipe/gem.json'));

  // 2. Pure-logic Java + Kotlin mod -> automatic wasm conversion (0 unresolved items)
  const wasmSrc = path.join(tmp, 'wasm-src');
  fs.mkdirSync(path.join(wasmSrc, 'src/main/java/dev/example/purewasm'), { recursive: true });
  fs.mkdirSync(path.join(wasmSrc, 'src/main/kotlin/dev/example/purewasm'), { recursive: true });
  fs.mkdirSync(path.join(wasmSrc, 'src/main/resources'), { recursive: true });
  fs.writeFileSync(path.join(wasmSrc, 'src/main/resources/fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'purewasm',
    version: '2.0.0',
    name: 'Pure Wasm Logic',
    license: 'Apache-2.0',
  }));
  fs.writeFileSync(path.join(wasmSrc, 'src/main/java/dev/example/purewasm/PureMath.java'), `
    package dev.example.purewasm;
    public enum Grade { COMMON, RARE }
    public record Stat(int base, int bonus) {}
    public final class PureMath {
      public static final int MAX_STACK = 64;
      public static int total(int base, int bonus) {
        return Math.min(MAX_STACK, base + bonus);
      }
    }
  `);
  fs.writeFileSync(path.join(wasmSrc, 'src/main/kotlin/dev/example/purewasm/PureConfig.kt'), `
    package dev.example.purewasm
    data class PureSettings(val active: Boolean = true, val limit: Int = 16)
    object PureConsts {
      const val LABEL: String = "purewasm"
      fun doubled(x: Int): Int = x * 2
    }
  `);

  const wasmOut = path.join(tmp, 'wasm-out');
  const wasmRes = transpileMod(wasmSrc, wasmOut);
  assert.equal(wasmRes.status, 'converted');
  assert.equal(wasmRes.conversionStatus, 'automatic');
  assert.equal(wasmRes.target, 'wasm');
  assert.equal(wasmRes.metrics.automationCoveragePct, 100);
  assert.equal(wasmRes.metrics.unresolvedItems, 0);
  assert.equal(wasmRes.metrics.estimatedTokenReductionPct, 100);
  assert.equal(wasmRes.layout.valid, true);
  assert.match(fs.readFileSync(path.join(wasmOut, 'Cargo.toml'), 'utf8'), /crate-type = \["cdylib"\]/);
  assert.match(fs.readFileSync(path.join(wasmOut, 'src/generated/helpers.rs'), 'utf8'), /pub fn total\(base: i32, bonus: i32\) -> i32/);
  assert.match(fs.readFileSync(path.join(wasmOut, 'src/generated/helpers.rs'), 'utf8'), /pub fn doubled\(x: i32\) -> i32/);

  // 3. Full Fabric fixture -> deterministic AST-assisted conversion with verified token savings vs no transpilation
  const sampleOut1 = path.join(tmp, 'sample-out-1');
  const sampleOut2 = path.join(tmp, 'sample-out-2');
  const scaffoldBaselineOut = path.join(tmp, 'sample-scaffold-baseline');
  const baselineScaffold = scaffoldPort(FIXTURE, scaffoldBaselineOut);
  const r1 = transpileMod(FIXTURE, sampleOut1);
  const r2 = transpileMod(FIXTURE, sampleOut2);
  assert.equal(r1.status, 'converted');
  assert.equal(r1.conversionStatus, 'partial');
  assert.equal(r1.target, 'native');
  assert.equal(r1.layout.valid, true);
  assert.equal(r1.metrics.baselineMode, 'without-transpilation');
  assert.ok(r1.files.length > baselineScaffold.files.length, 'transpile must produce more converted artifacts than scaffold-only baseline');
  assert.ok(r1.metrics.baselineWithoutTranspile.estimatedTotalTokens > r1.metrics.withTranspile.estimatedTotalTokens);
  assert.equal(
    r1.metrics.savingsVsNoTranspile.tokensSaved,
    r1.metrics.baselineWithoutTranspile.estimatedTotalTokens - r1.metrics.withTranspile.estimatedTotalTokens,
  );
  assert.equal(wasmRes.metrics.withTranspile.estimatedTotalTokens, 0, 'automatic conversion needs 0 LLM tokens vs baseline without transpilation');
  assert.equal(contentRes.metrics.withTranspile.estimatedTotalTokens, 0, 'automatic content conversion needs 0 LLM tokens vs baseline without transpilation');
  assert.ok(r1.metrics.automationCoveragePct >= 70, `expected >=70% coverage, got ${r1.metrics.automationCoveragePct}%`);
  assert.ok(r1.metrics.estimatedTokensSaved >= 1000, `expected >=1000 tokens saved vs no transpilation, got ${r1.metrics.estimatedTokensSaved}`);
  assert.ok(r1.converted.matchedHooks.length >= 3);
  assert.deepEqual(r1.digests, r2.digests, 'repeated transpile runs must produce byte-identical files');
  const textReport = transpileToText(r1);
  assert.match(textReport, /Automation coverage:/);
  assert.match(textReport, /Estimated tokens vs\. no transpilation:/);
  assert.ok(!textReport.includes(sampleOut1), 'text report must not leak temporary output paths');

  // 4. Multi-loader coverage: Forge, NeoForge, Quilt, and bytecode JAR
  const loadersRoot = path.join(path.dirname(FIXTURE), 'loaders');
  const jarFixture = path.join(path.dirname(FIXTURE), 'samplecraft-1.2.3.jar');
  for (const [label, inputPath] of [
    ['forge', path.join(loadersRoot, 'forge-mod')],
    ['neoforge', path.join(loadersRoot, 'neoforge-mod')],
    ['quilt', path.join(loadersRoot, 'quilt-mod')],
    ['jar', jarFixture],
  ]) {
    const out = path.join(tmp, `loader-${label}`);
    const res = transpileMod(inputPath, out);
    assert.equal(res.status, 'converted', `${label} must convert by default on permissive licence`);
    assert.equal(res.layout.valid, true, `${label} output must pass hmod layout validation`);
    assert.ok(res.metrics.estimatedTokensSaved > 0, `${label} must report positive token savings`);
  }

  // 5. Restrictive licence mod -> fail-closed by default, private-only marker on personal opt-in
  const arrMod = path.join(tmp, 'arr-src');
  fs.mkdirSync(arrMod, { recursive: true });
  fs.writeFileSync(path.join(arrMod, 'fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'closedmod',
    version: '1.0.0',
    name: 'Closed Mod',
    license: 'All Rights Reserved',
  }));
  const arrOut = path.join(tmp, 'arr-out');
  const arrBlocked = transpileMod(arrMod, arrOut);
  assert.equal(arrBlocked.status, 'blocked');
  assert.equal(arrBlocked.gate.requiresUsagePrompt, true);
  assert.equal(fs.existsSync(arrOut), false, 'blocked gate must not create output directory');

  const arrPersonal = transpileMod(arrMod, arrOut, { usage: 'personal', acceptResponsibility: true });
  assert.equal(arrPersonal.status, 'converted');
  assert.equal(arrPersonal.gate.redistributable, false);
  assert.match(fs.readFileSync(path.join(arrOut, 'horizon-mod.toml'), 'utf8'), /PRIVATE-USE-ONLY \/ DO NOT REDISTRIBUTE/);
  assert.match(fs.readFileSync(path.join(arrOut, 'PORTING.md'), 'utf8'), /PRIVATE-USE-ONLY \/ DO NOT REDISTRIBUTE/);

  // 6. Opt-out on permissive mod -> does not transpile or write files
  const optOutDir = path.join(tmp, 'opt-out-dir');
  const optedOut = transpileMod(FIXTURE, optOutDir, { optOut: true });
  assert.equal(optedOut.status, 'opted-out');
  assert.equal(optedOut.gate.optedOut, true);
  assert.equal(fs.existsSync(optOutDir), false);
});

test('evaluateDecompileGate enforces personal-vs-public gate across all 6 licence tiers', () => {
  assert.equal(DECOMPILE_GATE_KIND, 'horizon-port-decompile-gate');

  // Open-source permissive & copyleft: allowed when requested, redistributable with obligations
  for (const [license, expectedTier] of [
    ['MIT', 'permissive'],
    ['GPL-3.0-only', 'copyleft'],
  ]) {
    const allowed = evaluateDecompileGate(license);
    assert.equal(allowed.kind, DECOMPILE_GATE_KIND);
    assert.equal(allowed.tier, expectedTier);
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.redistributable, true);
    assert.equal(allowed.requiresUsagePrompt, false);
    assert.equal(allowed.requiresDisclaimer, false);
    assert.equal(allowed.privateOnlyMarker, null);
    assert.equal(allowed.provenanceTag, '[decompiled-source]');
    assert.match(allowed.aidSummary, /decompilation/i);
    assert.ok(allowed.obligations.length > 0);
    if (expectedTier === 'copyleft') {
      assert.ok(allowed.obligations.some((item) => /copyleft/i.test(item)));
    }
    const optedOut = evaluateDecompileGate(license, { optOut: true });
    assert.equal(optedOut.allowed, false);
    assert.equal(optedOut.optedOut, true);
    assert.equal(optedOut.kind, DECOMPILE_GATE_KIND);
  }

  // Restrictive & unknown tiers: fail-closed unless personal+acceptResponsibility or public+writtenPermission+acceptResponsibility
  for (const [license, expectedTier] of [
    ['All Rights Reserved', 'all-rights-reserved'],
    ['CC-BY-ND-4.0', 'no-derivatives'],
    ['CC-BY-NC-4.0', 'non-commercial'],
    ['', 'unknown'],
  ]) {
    const missingUsage = evaluateDecompileGate(license);
    assert.equal(missingUsage.kind, DECOMPILE_GATE_KIND);
    assert.equal(missingUsage.tier, expectedTier);
    assert.equal(missingUsage.allowed, false);
    assert.equal(missingUsage.redistributable, false);
    assert.equal(missingUsage.requiresUsagePrompt, true);
    assert.equal(missingUsage.provenanceTag, '[decompiled-source]');
    assert.match(missingUsage.disclaimer, /decompilation/i);

    const personalNoAck = evaluateDecompileGate(license, { usage: 'personal' });
    assert.equal(personalNoAck.allowed, false);
    assert.equal(personalNoAck.requiresDisclaimer, true);
    assert.equal(personalNoAck.redistributable, false);

    const personalOk = evaluateDecompileGate(license, {
      usage: 'personal',
      acceptResponsibility: true,
    });
    assert.equal(personalOk.allowed, true);
    assert.equal(personalOk.redistributable, false);
    assert.equal(personalOk.privateOnlyMarker, 'PRIVATE-USE-ONLY / DO NOT REDISTRIBUTE');
    assert.match(personalOk.disclaimer, /PRIVATE-USE-ONLY/);
    assert.match(personalOk.disclaimer, /decompilation/i);

    const publicNoPerm = evaluateDecompileGate(license, {
      usage: 'public',
      acceptResponsibility: true,
    });
    assert.equal(publicNoPerm.allowed, false);
    assert.equal(publicNoPerm.redistributable, false);

    const publicPermNoAck = evaluateDecompileGate(license, {
      usage: 'public',
      writtenPermission: 'email-ref-2026-12-19',
    });
    assert.equal(publicPermNoAck.allowed, false);
    assert.equal(publicPermNoAck.requiresDisclaimer, true);

    const publicPermOk = evaluateDecompileGate(license, {
      usage: 'public',
      writtenPermission: 'email-ref-2026-12-19',
      acceptResponsibility: true,
    });
    assert.equal(publicPermOk.allowed, true);
    assert.equal(publicPermOk.redistributable, true);
    assert.equal(publicPermOk.writtenPermission, 'email-ref-2026-12-19');
    assert.equal(publicPermOk.privateOnlyMarker, null);
    assert.equal(publicPermOk.provenanceTag, '[decompiled-source]');
  }
});

function makeSyntheticClassBytes(majorVersion = 65, tag = 'SYNTH') {
  const magic = Buffer.alloc(8);
  magic.writeUInt32BE(0xcafebabe, 0);
  magic.writeUInt16BE(0, 4);
  magic.writeUInt16BE(majorVersion, 6);
  return Buffer.concat([magic, Buffer.from(tag, 'utf8')]);
}

function makeDecompileFixtureJar(file, {
  id = 'decomptest',
  license = 'MIT',
  extraClasses = [],
  includeLibraryClass = true,
  majorVersion = 65,
} = {}) {
  const entries = [
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({
        schemaVersion: 1,
        id,
        version: '1.0.0',
        name: 'Decomp Test',
        license,
      }),
    },
    {
      name: 'com/example/decomptest/Main.class',
      data: makeSyntheticClassBytes(majorVersion, 'MAIN'),
    },
    {
      name: 'com/example/decomptest/Helper.class',
      data: makeSyntheticClassBytes(majorVersion, 'HELPER'),
    },
  ];
  if (includeLibraryClass) {
    entries.push({
      name: 'org/slf4j/Logger.class',
      data: makeSyntheticClassBytes(majorVersion, 'SLF4J'),
    });
    entries.push({
      name: 'com/google/gson/Gson.class',
      data: makeSyntheticClassBytes(majorVersion, 'GSON'),
    });
  }
  for (const cls of extraClasses) entries.push(cls);
  makeZip(file, entries);
  return file;
}

function listDecompileTempDirs() {
  try {
    return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('horizon-decompile-')).sort();
  } catch {
    return [];
  }
}

function writeNodeExecutable(dir, name, jsSource) {
  const scriptsDir = path.join(path.dirname(dir), '.mock-scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const scriptFile = path.join(scriptsDir, `${path.basename(dir)}-${name}.mjs`);
  fs.writeFileSync(scriptFile, `${jsSource}\n`, 'utf8');
  const file = path.join(dir, name);
  const shQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  fs.writeFileSync(file, `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(scriptFile)} "$@"\n`, 'utf8');
  fs.chmodSync(file, 0o755);
  return file;
}

test('decompile exports keep documented values and immutability', () => {
  assert.equal(DECOMPILE_SCHEMA_VERSION, 1);
  assert.equal(DECOMPILE_KIND, 'horizon-port-decompile');
  assert.ok(Object.isFrozen(DECOMPILE_BACKENDS));
  assert.deepEqual(DECOMPILE_BACKENDS, ['auto', 'vineflower', 'cfr', 'javap']);
  assert.ok(Object.isFrozen(DECOMPILE_LIMITS));
  assert.ok(DECOMPILE_LIMITS.timeoutMs > 0);
  assert.ok(DECOMPILE_LIMITS.maxHeapMb > 0);
  assert.ok(DECOMPILE_LIMITS.javapBatchSize > 0);
});

test('decompileMod enforces fail-closed licence gate without invoking external tools', (t) => {
  const dir = tempDir(t);
  const jar = makeDecompileFixtureJar(path.join(dir, 'arr.jar'), {
    id: 'arrmod',
    license: 'All Rights Reserved',
  });
  const mitJar = makeDecompileFixtureJar(path.join(dir, 'mit.jar'), {
    id: 'mitmod',
    license: 'MIT',
  });
  const marker = path.join(dir, 'java-was-invoked');
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const fakeJava = path.join(binDir, 'java');
  const fakeJavap = path.join(binDir, 'javap');
  if (process.platform !== 'win32') {
    writeNodeExecutable(binDir, 'java', `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran');`);
    writeNodeExecutable(binDir, 'javap', `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'ran');`);
  }
  const env = { ...process.env, PATH: binDir };

  const outBlocked = path.join(dir, 'out-blocked');
  const missingUsage = decompileMod(jar, outBlocked, { env, javaPath: fakeJava, javapPath: fakeJavap });
  assert.equal(missingUsage.kind, DECOMPILE_KIND);
  assert.equal(missingUsage.status, 'blocked');
  assert.equal(missingUsage.gate.requiresUsagePrompt, true);
  assert.equal(missingUsage.backend, null);
  assert.equal(fs.existsSync(outBlocked), false);
  assert.equal(fs.existsSync(marker), false);
  assert.match(decompileToText(missingUsage), /\[blocked\]/);

  const personalNoAck = decompileMod(jar, outBlocked, {
    env,
    javaPath: fakeJava,
    javapPath: fakeJavap,
    usage: 'personal',
  });
  assert.equal(personalNoAck.status, 'blocked');
  assert.equal(personalNoAck.gate.requiresDisclaimer, true);
  assert.equal(fs.existsSync(marker), false);

  const publicNoPerm = decompileMod(jar, outBlocked, {
    env,
    javaPath: fakeJava,
    javapPath: fakeJavap,
    usage: 'public',
    acceptResponsibility: true,
  });
  assert.equal(publicNoPerm.status, 'blocked');
  assert.equal(fs.existsSync(marker), false);

  const optedOut = decompileMod(mitJar, path.join(dir, 'out-opt-out'), {
    env,
    javaPath: fakeJava,
    javapPath: fakeJavap,
    optOut: true,
  });
  assert.equal(optedOut.status, 'opted-out');
  assert.equal(optedOut.gate.optedOut, true);
  assert.equal(fs.existsSync(marker), false);

  // Invalid backend throws explicitly
  assert.throws(() => decompileMod(mitJar, path.join(dir, 'out-bad-backend'), { backend: 'jadx' }), /Invalid decompile backend/i);

  // Missing / unsafe output directory checks
  assert.throws(() => decompileMod(mitJar, '', {}), /output directory/i);
  assert.throws(() => decompileMod(mitJar, dir, {}), /contains the input/i);
  const existing = path.join(dir, 'existing');
  fs.mkdirSync(existing, { recursive: true });
  assert.throws(() => decompileMod(mitJar, existing, {}), /already exists/i);
});

test('decompileMod runs vineflower, cfr, javap, and auto selection with library filtering and determinism', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java/javap scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const jar = makeDecompileFixtureJar(path.join(dir, 'mod.jar'), {
    id: 'decomptest',
    license: 'MIT',
    includeLibraryClass: true,
  });
  const binDir = path.join(dir, 'bin');
  const bin11 = path.join(dir, 'bin11');
  const toolsDir = path.join(dir, 'tools');
  const logFile = path.join(dir, 'invocations.jsonl');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(bin11, { recursive: true });
  fs.mkdirSync(toolsDir, { recursive: true });

  const vineflowerJar = path.join(toolsDir, 'vineflower-1.12.0.jar');
  const cfrJar = path.join(toolsDir, 'cfr-0.152.jar');
  fs.writeFileSync(vineflowerJar, 'vf-placeholder');
  fs.writeFileSync(cfrJar, 'cfr-placeholder');

  const mockJavaCode = (javaVer) => `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '-version') {
  console.error('openjdk version "${javaVer}" 2026-10-24');
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ tool: 'java', args }) + '\\n');
const jarIdx = args.indexOf('-jar');
const jarPath = jarIdx >= 0 ? args[jarIdx + 1] : '';
if (jarPath.includes('vineflower')) {
  const srcDir = args[args.length - 2];
  const outDir = args[args.length - 1];
  const walk = (base) => {
    for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
      const full = path.join(base, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.class')) {
        const rel = path.relative(srcDir, full).replace(/\\.class$/, '.java');
        const dest = path.join(outDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, '// Decompiled on 2026-12-19T12:34:56Z from ' + srcDir + '\\npublic class ' + path.basename(rel, '.java') + ' {}\\n');
      }
    }
  };
  walk(srcDir);
  process.exit(0);
}
if (jarPath.includes('cfr')) {
  const inputPath = args[jarIdx + 2];
  const outIdx = args.indexOf('--outputdir');
  const outDir = outIdx >= 0 ? args[outIdx + 1] : '';
  const data = fs.readFileSync(inputPath);
  const text = data.toString('latin1');
  for (const name of ['com/example/decomptest/Main.class', 'com/example/decomptest/Helper.class', 'org/slf4j/Logger.class', 'com/google/gson/Gson.class']) {
    if (text.includes(name)) {
      const dest = path.join(outDir, name.replace(/\\.class$/, '.java'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, '// Decompiled with CFR 0.152.\\npublic class ' + path.basename(name, '.class') + ' {}\\n');
    }
  }
  process.exit(0);
}
console.error('unknown jar');
process.exit(2);
`;
  const mockJavapCode = `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '-version') {
  console.log('21.0.13.0.3');
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ tool: 'javap', args }) + '\\n');
const classFiles = args.filter((a) => !a.startsWith('-'));
for (const file of classFiles) {
  const pkgClass = file.replace(/\\\\/g, '/').replace(/^.*\\/(com|org)\\//, '$1/').replace(/\\.class$/, '').replace(/\\//g, '.');
  console.log('Classfile ' + file);
  console.log('  Last modified Dec 19, 2026; size 12 bytes');
  console.log('Compiled from "' + path.basename(file, '.class') + '.java"');
  console.log('public class ' + pkgClass + ' {');
  console.log('  public ' + pkgClass + '();');
  console.log('    descriptor: ()V');
  console.log('}');
}
`;
  writeNodeExecutable(binDir, 'java', mockJavaCode('21.0.13.0.3'));
  writeNodeExecutable(binDir, 'javap', mockJavapCode);
  writeNodeExecutable(bin11, 'java', mockJavaCode('11.0.24'));

  const envBoth = {
    ...process.env,
    PATH: binDir,
    HORIZON_VINEFLOWER_JAR: vineflowerJar,
    HORIZON_CFR_JAR: cfrJar,
  };
  const readLog = () => (fs.existsSync(logFile)
    ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : []);

  // 1. Auto mode prefers Vineflower when Java >= 17, filters out library packages
  const vfOut1 = path.join(dir, 'vf-out-1');
  const vfOut2 = path.join(dir, 'vf-out-2');
  const vfRes1 = decompileMod(jar, vfOut1, { env: envBoth, maxHeapMb: 512 });
  const vfRes2 = decompileMod(jar, vfOut2, { env: envBoth, maxHeapMb: 512 });
  assert.equal(vfRes1.status, 'decompiled');
  assert.equal(vfRes1.backend, 'vineflower');
  assert.equal(vfRes1.javaMajor, 21);
  assert.equal(vfRes1.classes.total, 4);
  assert.equal(vfRes1.classes.selected, 2);
  assert.equal(vfRes1.classes.skippedLibraries, 2);
  assert.deepEqual(vfRes1.files, [
    'com/example/decomptest/Helper.java',
    'com/example/decomptest/Main.java',
  ]);
  const vfCall = readLog().find((entry) => entry.tool === 'java');
  assert.ok(vfCall.args.includes('-Xmx512m'));
  assert.ok(vfCall.args.includes('--threads=1'));
  // Stripped timestamps and temp paths
  const mainJava = fs.readFileSync(path.join(vfOut1, 'com/example/decomptest/Main.java'), 'utf8');
  assert.doesNotMatch(mainJava, /2026-12-19T12:34:56Z/);
  assert.doesNotMatch(mainJava, /horizon-decompile-/);
  assert.match(mainJava, /<timestamp>/);
  // Byte-identical report & emitted files across distinct output dirs
  const report1 = fs.readFileSync(path.join(vfOut1, 'decompile-report.json'), 'utf8');
  const report2 = fs.readFileSync(path.join(vfOut2, 'decompile-report.json'), 'utf8');
  assert.equal(report1, report2);
  assert.doesNotMatch(report1, new RegExp(vfOut1.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(report1, /horizon-decompile-/);
  assert.match(decompileToText(vfRes1), /Backend: vineflower/);

  // 2. includeLibraries: true passes all 4 classes
  const vfAllOut = path.join(dir, 'vf-all');
  const vfAll = decompileMod(jar, vfAllOut, { env: envBoth, backend: 'vineflower', includeLibraries: true });
  assert.equal(vfAll.classes.selected, 4);
  assert.equal(vfAll.classes.skippedLibraries, 0);
  assert.equal(vfAll.files.length, 4);

  // 3. Auto mode falls back to CFR when Java < 17
  const envOldJava = { ...envBoth, PATH: bin11 };
  const cfrOut = path.join(dir, 'cfr-out');
  const cfrRes = decompileMod(jar, cfrOut, { env: envOldJava });
  assert.equal(cfrRes.status, 'decompiled');
  assert.equal(cfrRes.backend, 'cfr');
  assert.equal(cfrRes.javaMajor, 11);
  assert.deepEqual(cfrRes.files, [
    'com/example/decomptest/Helper.java',
    'com/example/decomptest/Main.java',
  ]);
  const cfrCall = [...readLog()].reverse().find((entry) => entry.tool === 'java' && entry.args.includes('--outputdir'));
  assert.ok(cfrCall.args.includes('--silent'));
  assert.ok(cfrCall.args.includes('true'));

  // 4. Auto mode falls back to javap when no decompiler JAR is configured
  const envJavapOnly = { ...process.env, PATH: binDir };
  const javapOut = path.join(dir, 'javap-out');
  const javapRes = decompileMod(jar, javapOut, { env: envJavapOnly, javapBatchSize: 1, javapCode: true });
  assert.equal(javapRes.status, 'decompiled');
  assert.equal(javapRes.backend, 'javap');
  assert.deepEqual(javapRes.files, [
    'com/example/decomptest/Helper.javap.txt',
    'com/example/decomptest/Main.javap.txt',
  ]);
  const javapCalls = readLog().filter((entry) => entry.tool === 'javap');
  assert.equal(javapCalls.length, 2);
  assert.ok(javapCalls[0].args.includes('-p'));
  assert.ok(javapCalls[0].args.includes('-s'));
  assert.ok(javapCalls[0].args.includes('-c'));
  const mainJavap = fs.readFileSync(path.join(javapOut, 'com/example/decomptest/Main.javap.txt'), 'utf8');
  assert.doesNotMatch(mainJavap, /Dec 19, 2026/);
  assert.doesNotMatch(mainJavap, /horizon-decompile-/);

  // 5. Blocked when no decompiler JAR and no javap exist
  const emptyBin = path.join(dir, 'empty-bin');
  fs.mkdirSync(emptyBin, { recursive: true });
  const noBackend = decompileMod(jar, path.join(dir, 'no-backend'), { env: { ...process.env, PATH: emptyBin } });
  assert.equal(noBackend.status, 'blocked');
  assert.ok(noBackend.errors.length > 0);
});

test('decompileMod stamps PRIVATE-USE-ONLY markers on personal-use restrictive JARs', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock javap script uses a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const jar = makeDecompileFixtureJar(path.join(dir, 'arr.jar'), {
    id: 'privatemod',
    license: 'All Rights Reserved',
  });
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  writeNodeExecutable(binDir, 'javap', `
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '-version') { console.log('21.0.13.0.3'); process.exit(0); }
console.log('public class PrivateClass {}');
`);
  const outDir = path.join(dir, 'private-out');
  const res = decompileMod(jar, outDir, {
    env: { ...process.env, PATH: binDir },
    usage: 'personal',
    acceptResponsibility: true,
    javapBatchSize: 1,
  });
  assert.equal(res.status, 'decompiled');
  assert.equal(res.privateUseOnly, true);
  assert.equal(res.gate.redistributable, false);
  assert.ok(res.files.includes('PRIVATE-USE-ONLY.txt'));
  const notice = fs.readFileSync(path.join(outDir, 'PRIVATE-USE-ONLY.txt'), 'utf8');
  assert.match(notice, /PRIVATE-USE-ONLY \/ DO NOT REDISTRIBUTE/);
  const emitted = fs.readFileSync(path.join(outDir, 'com/example/decomptest/Main.javap.txt'), 'utf8');
  assert.match(emitted, /^\/\/ PRIVATE-USE-ONLY \/ DO NOT REDISTRIBUTE/);
  assert.match(emitted, /\[decompiled-source\]/);
});

test('decompileMod handles timeout, non-zero exit, Java 25 hints, symlinks, unsafe paths, and cleans up temp dirs', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const jar = makeDecompileFixtureJar(path.join(dir, 'j25.jar'), {
    id: 'j25mod',
    license: 'MIT',
    majorVersion: 69,
  });
  const toolsDir = path.join(dir, 'tools');
  fs.mkdirSync(toolsDir, { recursive: true });
  const vfJar = path.join(toolsDir, 'vineflower-1.12.0.jar');
  fs.writeFileSync(vfJar, 'vf');

  const beforeTemps = listDecompileTempDirs();

  // 1. Non-zero exit with Java 25 UnsupportedClassVersionError preserves existing outDir and emits hint
  const failBin = path.join(dir, 'fail-bin');
  fs.mkdirSync(failBin, { recursive: true });
  writeNodeExecutable(failBin, 'java', `
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.13"'); process.exit(0); }
console.error('java.lang.UnsupportedClassVersionError: unsupported class file major version 69 at ' + args[args.length - 2]);
process.exit(1);
`);
  const existingOut = path.join(dir, 'existing-out');
  fs.mkdirSync(existingOut, { recursive: true });
  fs.writeFileSync(path.join(existingOut, 'keep.txt'), 'keep');
  const failed = decompileMod(jar, existingOut, {
    env: { ...process.env, PATH: failBin, HORIZON_VINEFLOWER_JAR: vfJar },
    force: true,
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.exitCode, 1);
  assert.equal(failed.maxClassMajorVersion, 69);
  assert.ok(failed.hints.some((h) => /69|Java 25/i.test(h)));
  assert.ok(failed.errors.every((e) => !e.includes('horizon-decompile-')));
  assert.equal(fs.readFileSync(path.join(existingOut, 'keep.txt'), 'utf8'), 'keep');

  // 2. Timeout leaves no outDir and no temp dir
  const timeoutBin = path.join(dir, 'timeout-bin');
  fs.mkdirSync(timeoutBin, { recursive: true });
  writeNodeExecutable(timeoutBin, 'java', `
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.13"'); process.exit(0); }
setTimeout(() => {}, 10000);
`);
  const timeoutOut = path.join(dir, 'timeout-out');
  const timedOut = decompileMod(jar, timeoutOut, {
    env: { ...process.env, PATH: timeoutBin, HORIZON_VINEFLOWER_JAR: vfJar },
    timeoutMs: 150,
  });
  assert.equal(timedOut.status, 'timeout');
  assert.equal(fs.existsSync(timeoutOut), false);

  // 3. Symlink emitted by decompiler is rejected
  const symBin = path.join(dir, 'sym-bin');
  fs.mkdirSync(symBin, { recursive: true });
  writeNodeExecutable(symBin, 'java', `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.13"'); process.exit(0); }
const outDir = args[args.length - 1];
fs.symlinkSync('/etc/hosts', path.join(outDir, 'escape.java'));
`);
  const symOut = path.join(dir, 'sym-out');
  assert.throws(() => decompileMod(jar, symOut, {
    env: { ...process.env, PATH: symBin, HORIZON_VINEFLOWER_JAR: vfJar },
  }), /symlink/i);
  assert.equal(fs.existsSync(symOut), false);

  // 4. Non-portable filename (Windows reserved name) emitted by decompiler is rejected
  const badPathBin = path.join(dir, 'badpath-bin');
  fs.mkdirSync(badPathBin, { recursive: true });
  writeNodeExecutable(badPathBin, 'java', `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.13"'); process.exit(0); }
const outDir = args[args.length - 1];
fs.writeFileSync(path.join(outDir, 'CON.java'), 'class CON {}');
`);
  const badPathOut = path.join(dir, 'badpath-out');
  assert.throws(() => decompileMod(jar, badPathOut, {
    env: { ...process.env, PATH: badPathBin, HORIZON_VINEFLOWER_JAR: vfJar },
  }), /not portable|reserved/i);
  assert.equal(fs.existsSync(badPathOut), false);

  // No leaked temp dirs
  const afterTemps = listDecompileTempDirs();
  assert.deepEqual(afterTemps, beforeTemps);
});

test('decompileMod handles JAR with only shaded library classes without invoking java', (t) => {
  const dir = tempDir(t);
  const jar = path.join(dir, 'libs-only.jar');
  makeZip(jar, [
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({ schemaVersion: 1, id: 'libsonly', version: '1.0.0', name: 'Libs Only', license: 'MIT' }),
    },
    {
      name: 'org/slf4j/Logger.class',
      data: makeSyntheticClassBytes(65, 'SLF4J'),
    },
  ]);
  const outDir = path.join(dir, 'libs-only-out');
  const res = decompileMod(jar, outDir, { env: { ...process.env, PATH: path.join(dir, 'nonexistent') } });
  assert.equal(res.status, 'decompiled');
  assert.equal(res.classes.total, 1);
  assert.equal(res.classes.selected, 0);
  assert.equal(res.classes.skippedLibraries, 1);
  assert.deepEqual(res.files, []);
  assert.ok(fs.existsSync(path.join(outDir, 'decompile-report.json')));
});

test('decompileMod splits multi-class javap batch output without SourceFile headers', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock javap script uses a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const jar = makeDecompileFixtureJar(path.join(dir, 'stripped.jar'), {
    id: 'strippedmod',
    license: 'MIT',
    includeLibraryClass: false,
  });
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  writeNodeExecutable(binDir, 'javap', `
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '-version') { console.log('21.0.13.0.3'); process.exit(0); }
console.log('public class com.example.decomptest.Helper {\\n  public Helper();\\n}');
console.log('public class com.example.decomptest.Main {\\n  public Main();\\n}');
`);
  const outDir = path.join(dir, 'stripped-out');
  const res = decompileMod(jar, outDir, {
    env: { ...process.env, PATH: binDir },
    backend: 'javap',
    javapBatchSize: 10,
  });
  assert.equal(res.status, 'decompiled');
  assert.deepEqual(res.files, [
    'com/example/decomptest/Helper.javap.txt',
    'com/example/decomptest/Main.javap.txt',
  ]);
  assert.match(fs.readFileSync(path.join(outDir, 'com/example/decomptest/Helper.javap.txt'), 'utf8'), /class com\.example\.decomptest\.Helper/);
  assert.match(fs.readFileSync(path.join(outDir, 'com/example/decomptest/Main.javap.txt'), 'utf8'), /class com\.example\.decomptest\.Main/);
});

// ---------------------------------------------------------------------------
// Pre-decompile bytecode remapping (#177)
// ---------------------------------------------------------------------------

function makeObfuscatedClassBytes(majorVersion, utf8Strings) {
  const parts = [];
  const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(v); return b; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
  parts.push(u32(0xcafebabe), u16(0), u16(majorVersion));
  parts.push(u16(utf8Strings.length + 1));
  for (const s of utf8Strings) {
    const raw = Buffer.from(s, 'utf8');
    parts.push(Buffer.from([1]), u16(raw.length), raw);
  }
  // Minimal trailing classfile header after constant pool
  parts.push(u16(0x0021), u16(1), u16(0), u16(0), u16(0), u16(0), u16(0));
  return Buffer.concat(parts);
}

function makeRemapTestJar(file, { id = 'remaptest', license = 'MIT', minecraft = '1.21.4', classStrings = ['com/example/remap/Main'], majorVersion = 65 } = {}) {
  const manifest = JSON.stringify({
    schemaVersion: 1,
    id,
    version: '1.0.0',
    name: 'Remap Test',
    license,
    depends: { minecraft },
  }, null, 2);
  makeZip(file, [
    { name: 'fabric.mod.json', data: Buffer.from(manifest, 'utf8') },
    { name: 'com/example/remap/Main.class', data: makeObfuscatedClassBytes(majorVersion, classStrings) },
  ]);
  return file;
}

function listRemapTempDirs() {
  try {
    return fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('horizon-remap-')).sort();
  } catch {
    return [];
  }
}

test('remap exports keep documented values and immutability', () => {
  assert.equal(REMAP_SCHEMA_VERSION, 1);
  assert.equal(REMAP_KIND, 'horizon-port-remap');
  assert.ok(Object.isFrozen(REMAP_BACKENDS));
  assert.deepEqual(REMAP_BACKENDS, ['auto', 'tiny-remapper', 'art', 'specialsource']);
  assert.ok(Object.isFrozen(REMAP_LIMITS));
  assert.ok(REMAP_LIMITS.timeoutMs > 0);
  assert.ok(REMAP_LIMITS.maxHeapMb > 0);
});

test('detectObfuscationNamespace identifies intermediary, srg, unobfuscated, and unknown', () => {
  const inter = detectObfuscationNamespace({
    symbols: ['net/minecraft/class_310', 'net/minecraft/class_310.method_1551'],
    metadata: { depends: { minecraft: '1.21.4' } },
  });
  assert.equal(inter.namespace, 'intermediary');
  assert.equal(inter.unobfuscatedVersion, false);

  const srg = detectObfuscationNamespace({
    symbols: ['net/minecraft/src/C_3391_', 'net/minecraft/src/C_3391_.m_91087_'],
    metadata: { depends: { minecraft: '1.21.1' } },
  });
  assert.equal(srg.namespace, 'srg');

  const unobfSym = detectObfuscationNamespace({
    symbols: ['net/minecraft/client/Minecraft'],
    metadata: { depends: { minecraft: '1.21.11' } },
  });
  assert.equal(unobfSym.namespace, 'unobfuscated');

  const unobfVer = detectObfuscationNamespace({
    symbols: [],
    metadata: { depends: { minecraft: '~26.2' } },
  });
  assert.equal(unobfVer.namespace, 'unobfuscated');
  assert.equal(unobfVer.unobfuscatedVersion, true);

  const unknown = detectObfuscationNamespace({
    symbols: [],
    metadata: { depends: { minecraft: '1.21.4' } },
  });
  assert.equal(unknown.namespace, 'unknown');
});

test('remapModJar skips unobfuscated 26.1+ JARs without invoking remapper', (t) => {
  const dir = tempDir(t);
  const jar = makeRemapTestJar(path.join(dir, 'unobf.jar'), { minecraft: '~26.2' });
  const res = remapModJar(jar, path.join(dir, 'out.jar'), {
    env: { ...process.env, PATH: path.join(dir, 'nonexistent') },
  });
  assert.equal(res.status, 'skipped');
  assert.equal(res.skipped, true);
  assert.equal(res.reason, 'unobfuscated');
  assert.equal(res.namespace, 'unobfuscated');
  assert.equal(res.outJar, null);
  assert.equal(res.warnings.length, 0);
});

test('remapModJar runs mock tiny-remapper and AutoRenamingTool and warns when mappings are absent', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java script uses a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const interJar = makeRemapTestJar(path.join(dir, 'inter.jar'), {
    minecraft: '1.21.4',
    classStrings: ['net/minecraft/class_310', 'method_1551'],
  });
  const srgJar = makeRemapTestJar(path.join(dir, 'srg.jar'), {
    minecraft: '1.21.1',
    classStrings: ['net/minecraft/src/C_3391_', 'm_91087_'],
  });
  // Verify inspectMod constant-pool scan detects obfuscation counts.
  const interInspection = inspectMod(interJar);
  assert.ok(interInspection.classes.bytecode.obfuscation);
  const noMap = remapModJar(interJar, path.join(dir, 'nomap.jar'), {
    inspection: { ...interInspection, symbols: ['net/minecraft/class_310'] },
  });
  assert.equal(noMap.status, 'skipped');
  assert.equal(noMap.skipped, true);
  assert.equal(noMap.reason, 'missing-mappings');
  assert.ok(noMap.warnings.some((w) => /mappings/i.test(w)));

  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const argsLog = path.join(dir, 'args.jsonl');
  const fakeJava = writeNodeExecutable(binDir, 'java', `
import fs from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.5"'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n');
if (args.includes('--input')) {
  const outIdx = args.indexOf('--output');
  const inIdx = args.indexOf('--input');
  if (args[inIdx + 1].includes('fail')) process.exit(2);
  fs.copyFileSync(args[inIdx + 1], args[outIdx + 1]);
  process.exit(0);
}
const jarIdx = args.indexOf('-jar');
const inJar = args[jarIdx + 2];
const outJar = args[jarIdx + 3];
fs.copyFileSync(inJar, outJar);
`);

  const tinyJar = path.join(dir, 'tiny-remapper-0.10.4.jar');
  const artJar = path.join(dir, 'AutoRenamingTool-2.0.3.jar');
  const mapFile = path.join(dir, 'mappings.tiny');
  const cpJar = path.join(dir, 'mc-cp.jar');
  fs.writeFileSync(tinyJar, 'stub');
  fs.writeFileSync(artJar, 'stub');
  fs.writeFileSync(mapFile, 'tiny\t2\t0\tintermediary\tnamed\n');
  fs.writeFileSync(cpJar, 'cp');

  const beforeTemps = listRemapTempDirs();

  // Intermediary + tiny-remapper without classpath -> warning emitted
  const interOut = path.join(dir, 'inter-remapped.jar');
  const interRes = remapModJar(interJar, interOut, {
    javaPath: fakeJava,
    remapperJar: tinyJar,
    mappings: mapFile,
    inspection: { ...interInspection, symbols: ['net/minecraft/class_310'] },
  });
  assert.equal(interRes.status, 'remapped');
  assert.equal(interRes.backend, 'tiny-remapper');
  assert.equal(interRes.classpathProvided, false);
  assert.ok(interRes.warnings.some((w) => /classpath/i.test(w)));
  assert.match(interRes.inputSha256, /^[0-9a-f]{64}$/);
  assert.match(interRes.outputSha256, /^[0-9a-f]{64}$/);
  assert.match(interRes.mappingsSha256, /^[0-9a-f]{64}$/);
  assert.ok(fs.existsSync(interOut));

  // SRG + ART with classpath
  const srgOut = path.join(dir, 'srg-remapped.jar');
  const srgInspection = inspectMod(srgJar);
  const srgRes = remapModJar(srgJar, srgOut, {
    javaPath: fakeJava,
    remapperJar: artJar,
    mappings: mapFile,
    classpath: [cpJar],
    inspection: { ...srgInspection, symbols: ['net/minecraft/src/C_3391_'] },
  });
  assert.equal(srgRes.status, 'remapped');
  assert.equal(srgRes.backend, 'art');
  assert.equal(srgRes.classpathProvided, true);

  const recordedArgs = fs.readFileSync(argsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(recordedArgs.length, 2);
  assert.ok(recordedArgs[0].includes('intermediary') && recordedArgs[0].includes('named'));
  assert.ok(recordedArgs[1].includes('--ann-fix') && recordedArgs[1].includes('--ids-fix=ALL') && recordedArgs[1].includes('--lib'));

  // Failure cleans up temp directory
  const failJar = makeRemapTestJar(path.join(dir, 'fail-srg.jar'), { minecraft: '1.21.1' });
  const failRes = remapModJar(failJar, path.join(dir, 'fail-out.jar'), {
    javaPath: fakeJava,
    remapperJar: artJar,
    mappings: mapFile,
    backend: 'art',
  });
  assert.equal(failRes.status, 'failed');
  assert.equal(failRes.outJar, null);
  assert.deepEqual(listRemapTempDirs(), beforeTemps);
});

test('decompileMod skips remapping for unobfuscated 26.1+ JARs and records remapping summary', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java script uses a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const jar = makeRemapTestJar(path.join(dir, 'unobf-decomp.jar'), { minecraft: '~26.2' });
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  writeNodeExecutable(binDir, 'javap', `
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '-version') { console.log('21.0.5'); process.exit(0); }
console.log('public class com.example.remap.Main {}');
`);
  const outDir = path.join(dir, 'unobf-out');
  const res = decompileMod(jar, outDir, {
    env: { ...process.env, PATH: binDir },
    backend: 'javap',
  });
  assert.equal(res.status, 'decompiled');
  assert.equal(res.remapping.skipped, true);
  assert.equal(res.remapping.reason, 'unobfuscated');
  assert.equal(res.remapping.namespace, 'unobfuscated');
});

// ---------------------------------------------------------------------------
// Decompile -> transpile integration and Java/Kotlin AST hardening (#178)
// ---------------------------------------------------------------------------

test('parseModSourceFile skips synthetic methods, strips Kotlin Intrinsics, and parses array-wrapped Mixin annotations', () => {
  const decompiled = `
package com.example.decomp;

@Mixin({PlayerEntity.class})
public class PlayerTickMixin {
  public static final int MAX_BOOST = 42;

  @Inject(method = {"tick"}, at = {@At("HEAD")}, cancellable = true)
  private void onTick(CallbackInfo ci) {
  }

  public static int clampBoost(int value) {
    Intrinsics.checkNotNullParameter("value", "value");
    return Math.clamp(value, 0, 42);
  }

  private static int access$000(int x) { return x; }
  private static void lambda$tick$0() {}
  private static int $values() { return 1; }
  private static Object $deserializeLambda$(Object o) { return o; }
  public static int copy$default(int a, int mask, Object marker) { return a; }
}
`;
  const parsed = parseModSourceFile(decompiled, 'com/example/decomp/PlayerTickMixin.java');
  assert.equal(parsed.constants.length, 1);
  assert.equal(parsed.constants[0].originalName, 'MAX_BOOST');
  assert.equal(parsed.constants[0].rustValue, '42');

  assert.equal(parsed.mixins.length, 1);
  assert.equal(parsed.mixins[0].target, 'PlayerEntity');
  assert.equal(parsed.mixins[0].method, 'tick');
  assert.equal(parsed.mixins[0].at, 'HEAD');
  assert.equal(parsed.mixins[0].cancellable, true);

  const names = parsed.methods.map((m) => m.originalName);
  assert.deepEqual(names, ['onTick', 'clampBoost']);
  const clampMethod = parsed.methods.find((m) => m.originalName === 'clampBoost');
  assert.equal(clampMethod.transpiled, true);
  assert.match(clampMethod.rustBody, /\.clamp\(0, 42\)/);
});

test('transpileMod wires decompileMod for bytecode-only JARs and enforces the personal-use gate', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock java script uses a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const mitJar = makeRemapTestJar(path.join(dir, 'mit-bc.jar'), { id: 'mitbc', license: 'MIT', minecraft: '~26.2' });
  const arrJar = makeRemapTestJar(path.join(dir, 'arr-bc.jar'), { id: 'arrbc', license: 'All Rights Reserved', minecraft: '~26.2' });

  // Without --decompile: existing bytecode-only unresolved item points to --decompile.
  const noDecomp = transpileMod(mitJar, path.join(dir, 'out-no-decomp'), { force: true });
  assert.equal(noDecomp.status, 'converted');
  assert.equal(noDecomp.decompilation, null);
  const bcItem = noDecomp.unresolvedItems.find((u) => u.kind === 'bytecode');
  assert.ok(bcItem);
  assert.match(bcItem.reason, /--decompile/);

  // Closed-source JAR without usage prompt fails closed.
  const arrBlocked = transpileMod(arrJar, path.join(dir, 'out-arr-blocked'), { decompile: true, force: true });
  assert.equal(arrBlocked.status, 'blocked');
  assert.equal(arrBlocked.gate.requiresUsagePrompt, true);

  // Mock Vineflower decompiler emitting Java source with constant, pure helper, and array-wrapped Mixin.
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const fakeJava = writeNodeExecutable(binDir, 'java', `
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
if (args[0] === '-version') { console.error('openjdk version "21.0.5"'); process.exit(0); }
const outDir = args[args.length - 1];
const pkgDir = path.join(outDir, 'com/example/remap');
fs.mkdirSync(pkgDir, { recursive: true });
fs.writeFileSync(path.join(pkgDir, 'Main.java'), \`
package com.example.remap;
@Mixin({PlayerEntity.class})
public class Main {
  public static final int SPEED_LIMIT = 10;
  @Inject(method = {"tick"}, at = {@At("HEAD")})
  private void onTick(CallbackInfo ci) {}
  public static int addBonus(int x) { return x + 2; }
}
\`);
`);
  const vfJar = path.join(dir, 'vineflower-1.12.0.jar');
  fs.writeFileSync(vfJar, 'stub');

  const outMit = path.join(dir, 'out-mit-decomp');
  const mitRes = transpileMod(mitJar, outMit, {
    decompile: true,
    decompiler: 'vineflower',
    vineflowerJar: vfJar,
    javaBin: fakeJava,
    force: true,
  });
  assert.equal(mitRes.status, 'converted');
  assert.ok(mitRes.decompilation);
  assert.equal(mitRes.decompilation.status, 'decompiled');
  assert.equal(mitRes.decompilation.backend, 'vineflower');
  assert.equal(mitRes.decompilation.decompiledFileCount, 1);
  assert.equal(mitRes.converted.constants, 1);
  assert.equal(mitRes.converted.transpiledMethods, 1);
  assert.equal(mitRes.unresolvedItems.some((u) => u.kind === 'bytecode'), false);
  const portingMd = fs.readFileSync(path.join(outMit, 'PORTING.md'), 'utf8');
  assert.match(portingMd, /## Decompilation/);
  assert.match(portingMd, /\[decompiled-source\]/);

  // Closed-source personal-use succeeds and stamps PRIVATE-USE-ONLY banner.
  const outArr = path.join(dir, 'out-arr-personal');
  const arrRes = transpileMod(arrJar, outArr, {
    decompile: true,
    decompiler: 'vineflower',
    vineflowerJar: vfJar,
    javaBin: fakeJava,
    usage: 'personal',
    acceptResponsibility: true,
    force: true,
  });
  assert.equal(arrRes.status, 'converted');
  assert.equal(arrRes.decompilation.privateUseOnly, true);
  assert.match(fs.readFileSync(path.join(outArr, 'PORTING.md'), 'utf8'), /PRIVATE-USE-ONLY/);
});

test('extractRegistryEntries and parsePropertiesBuilder lower Fabric and NeoForge registries deterministically', () => {
  const fabricJava = `
package com.example.fabmod;
public class ModRegistry {
  public static final Block GLOW_BRICK = Registry.register(
    BuiltInRegistries.BLOCK,
    Identifier.of("fabmod", "glow_brick"),
    new GlowBrickBlock(BlockBehaviour.Properties.of().strength(2.5f, 6.0f).lightLevel(s -> 12).noOcclusion().offsetType(OffsetType.XZ))
  );
  public static final Item RUBY_PICK = Registry.register(
    Registries.ITEM,
    ResourceLocation.fromNamespaceAndPath("fabmod", "ruby_pick"),
    new Item(new Item.Properties().stacksTo(1).durability(512).fireResistant().rarity(Rarity.RARE))
  );
}
`;
  const fabEntries = extractRegistryEntries(fabricJava, 'src/ModRegistry.java', { modId: 'fabmod' });
  assert.equal(fabEntries.length, 2);
  const block = fabEntries.find((e) => e.id === 'glow_brick');
  assert.equal(block.registry, 'block');
  assert.equal(block.loader, 'fabric');
  assert.equal(block.className, 'GlowBrickBlock');
  assert.deepEqual(block.properties, {
    explosion_resistance: 6,
    hardness: 2.5,
    light_level: 12,
    no_occlusion: true,
  });
  assert.deepEqual(block.unmappedProperties, [{ setter: 'offsetType', raw: 'OffsetType.XZ' }]);

  const item = fabEntries.find((e) => e.id === 'ruby_pick');
  assert.equal(item.registry, 'item');
  assert.deepEqual(item.properties, {
    fire_resistant: true,
    max_damage: 512,
    max_stack_size: 1,
    rarity: 'rare',
  });
  assert.deepEqual(item.unmappedProperties, []);

  const neoJava = `
package com.example.neomod;
public class NeoRegistry {
  public static final DeferredRegister<Block> BLOCKS = DeferredRegister.create(Registries.BLOCK, "neomod");
  public static final DeferredRegister<CreativeModeTab> TABS = DeferredRegister.create(Registries.CREATIVE_MODE_TAB, "neomod");
  public static final DeferredBlock<Block> PEDESTAL = BLOCKS.register("pedestal", () -> new PedestalBlock(BlockBehaviour.Properties.of().strength(3.0f).requiresCorrectToolForDrops()));
  public static final DeferredHolder<CreativeModeTab, CreativeModeTab> MAIN_TAB = TABS.register("main_tab", () -> CreativeModeTab.builder().build());
}
`;
  const neoEntries = extractRegistryEntries(neoJava, 'src/NeoRegistry.java', { modId: 'neomod' });
  assert.equal(neoEntries.length, 2);
  assert.equal(neoEntries.find((e) => e.id === 'pedestal').registry, 'block');
  assert.equal(neoEntries.find((e) => e.id === 'pedestal').properties.requires_tool, true);
  assert.equal(neoEntries.find((e) => e.id === 'main_tab').registry, 'creative_tab');

  const directProps = parsePropertiesBuilder('Item.Properties().stacksTo(16).food(new FoodProperties.Builder().nutrition(4).saturationMod(0.6f).build())');
  assert.deepEqual(directProps.properties, { is_food: true, max_stack_size: 16, nutrition: 4, saturation: 0.6 });
  assert.equal(REGISTRY_LOWERING_SCHEMA_VERSION, 1);
  assert.equal(REGISTRY_FOLDER_MAP.creative_mode_tabs, 'creative_tab');
});

test('transpileMod emits Horizon content JSON, horizon_part stubs, and capabilities for Fabric/NeoForge registries', (t) => {
  const dir = tempDir(t);
  const modDir = path.join(dir, 'reg-mod');
  fs.mkdirSync(path.join(modDir, 'src/main/resources'), { recursive: true });
  fs.mkdirSync(path.join(modDir, 'src/main/java/com/example/regmod'), { recursive: true });

  fs.writeFileSync(path.join(modDir, 'src/main/resources/fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'regmod',
    version: '1.0.0',
    name: 'RegMod',
    license: 'MIT',
    environment: '*',
  }));

  fs.writeFileSync(path.join(modDir, 'src/main/java/com/example/regmod/ModInit.java'), `
package com.example.regmod;
public class ModInit {
  public static final Block PEDESTAL = Registry.register(
    BuiltInRegistries.BLOCK,
    Identifier.of("regmod", "pedestal"),
    new PedestalBlock(BlockBehaviour.Properties.of().strength(4.0f, 8.0f).noOcclusion().offsetType(OffsetType.XYZ))
  );
  public static final Item TOKEN = Registry.register(
    BuiltInRegistries.ITEM,
    Identifier.of("regmod", "token"),
    new Item(new Item.Properties().stacksTo(16).fireResistant())
  );
}
`);

  fs.writeFileSync(path.join(modDir, 'src/main/java/com/example/regmod/PedestalBlock.java'), `
package com.example.regmod;
public class PedestalBlock extends BlockEntity {
  @Override
  public InteractionResult useWithoutItem(BlockState state) { return null; }
  @Override
  public int getAnalogOutputSignal(BlockState state) { return 0; }
}
`);

  const out1 = path.join(dir, 'out-1');
  const out2 = path.join(dir, 'out-2');
  const r1 = transpileMod(modDir, out1, { force: true });
  const r2 = transpileMod(modDir, out2, { force: true });
  assert.equal(r1.status, 'converted');
  assert.equal(r1.layout.valid, true);
  assert.deepEqual(r1.digests, r2.digests);

  const manifest = fs.readFileSync(path.join(out1, 'horizon-mod.toml'), 'utf8');
  assert.match(manifest, /capabilities = \["registries"\]/);

  const blockJson = JSON.parse(fs.readFileSync(path.join(out1, 'data/regmod/horizon/block/pedestal.json'), 'utf8'));
  assert.equal(blockJson.id, 'regmod:pedestal');
  assert.equal(blockJson.kind, 'block');
  assert.deepEqual(blockJson.properties, { explosion_resistance: 8, hardness: 4, no_occlusion: true });

  const itemJson = JSON.parse(fs.readFileSync(path.join(out1, 'data/regmod/horizon/item/token.json'), 'utf8'));
  assert.equal(itemJson.id, 'regmod:token');
  assert.equal(itemJson.kind, 'item');
  assert.deepEqual(itemJson.properties, { fire_resistant: true, max_stack_size: 16 });

  const partRs = fs.readFileSync(path.join(out1, 'src/parts/pedestal_block.rs'), 'utf8');
  assert.match(partRs, /#\[horizon_part\]/);
  assert.match(partRs, /impl BlockPart for PedestalBlockPart/);
  assert.match(partRs, /impl BlockEntityPart for PedestalBlockPart/);
  assert.match(partRs, /use_without_item/);
  assert.match(partRs, /analog_output/);

  const libRs = fs.readFileSync(path.join(out1, 'src/lib.rs'), 'utf8');
  assert.match(libRs, /pub mod parts;/);
  assert.match(libRs, /attach_parts\(\)/);

  assert.ok(r1.unresolvedItems.some((u) => u.kind === 'registry-property' && u.source.includes('offsetType')));
  assert.ok(r1.unresolvedItems.some((u) => u.kind === 'part-override' && u.source.includes('useWithoutItem')));

  const layout = validateHmodLayout(out1);
  assert.equal(layout.valid, true);
});

test('lowerApis lowers configs, networking payloads, Brigadier commands, and keybinds deterministically', () => {
  const cfgJava = `
package com.example.apimod;
public class ModConfig {
  public static final ModConfigSpec.Builder BUILDER = new ModConfigSpec.Builder();
  static {
    BUILDER.push("gameplay");
    BUILDER.comment("Maximum boost multiplier").defineInRange("maxBoost", 4, 1, 16);
    BUILDER.define("enableParticles", true);
    BUILDER.pop();
  }
}
`;
  const clothJava = `
package com.example.apimod;
import me.shedaniel.autoconfig.annotation.ConfigEntry;
public class ClientConfig {
  @ConfigEntry.Category("hud")
  @ConfigEntry.BoundedDiscrete(min = 0, max = 100)
  public int opacity = 80;
}
`;
  const netJava = `
package com.example.apimod;
public class SyncPayload implements CustomPacketPayload {
  public record SyncPayload(int energy, String label) implements CustomPacketPayload {}
  public static final StreamCodec<FriendlyByteBuf, SyncPayload> CODEC = StreamCodec.composite(
    ByteBufCodecs.VAR_INT, SyncPayload::energy,
    ByteBufCodecs.STRING_UTF8, SyncPayload::label,
    SyncPayload::new
  );
  public static void register() {
    PayloadTypeRegistry.playS2C().register(SyncPayload.TYPE, CODEC);
  }
}
`;
  const customNetJava = `
package com.example.apimod;
public record NbtPayload(int count) implements CustomPacketPayload {
  public static final StreamCodec<FriendlyByteBuf, NbtPayload> CODEC = StreamCodec.of(
    (buf, p) -> buf.writeNbt(new CompoundTag()),
    buf -> new NbtPayload(buf.readInt())
  );
}
`;
  const cmdJava = `
package com.example.apimod;
public class ModCommands {
  public static void register(CommandDispatcher<CommandSourceStack> d) {
    d.register(Commands.literal("boost")
      .requires(src -> src.hasPermission(2))
      .then(Commands.argument("amount", IntegerArgumentType.integer(1, 10))
        .then(Commands.argument("custom", CustomArg.create()))));
  }
}
`;
  const keyJava = `
package com.example.apimod;
public class ModKeys {
  public static final KeyMapping OPEN_MENU = KeyBindingHelper.registerKeyBinding(
    new KeyMapping("key.apimod.open_menu", GLFW.GLFW_KEY_R, "category.apimod.main")
  );
}
`;

  const res = lowerApis({
    modId: 'apimod',
    side: 'server',
    parsedFiles: [
      { file: 'ModConfig.java' },
      { file: 'ClientConfig.java' },
      { file: 'SyncPayload.java' },
      { file: 'NbtPayload.java' },
      { file: 'ModCommands.java' },
      { file: 'ModKeys.java' },
    ],
    sourceTextsByFile: {
      'ModConfig.java': cfgJava,
      'ClientConfig.java': clothJava,
      'SyncPayload.java': netJava,
      'NbtPayload.java': customNetJava,
      'ModCommands.java': cmdJava,
      'ModKeys.java': keyJava,
    },
  });

  assert.equal(res.schemaVersion, API_LOWERING_SCHEMA_VERSION);
  assert.ok(res.verifiedHooks.includes('register_configs'));
  assert.ok(res.verifiedHooks.includes('register_commands'));
  assert.ok(res.verifiedHooks.includes('key_mapping_pre'));

  assert.match(res.modules.config, /pub max_boost: i32,/);
  assert.match(res.modules.config, /range: \[1, 16\]/);
  assert.match(res.modules.config, /pub enable_particles: bool,/);
  assert.match(res.modules.config, /pub opacity: i32,/);
  assert.match(res.modules.config, /horizon-mods\/\.horizon-mod-data\/apimod\//);

  assert.match(res.modules.networking, /pub struct SyncPayload/);
  assert.match(res.modules.networking, /pub energy: i32,/);
  assert.match(res.modules.networking, /pub label: String,/);
  assert.match(res.modules.networking, /DIRECTION: &'static str = "s2c"/);
  assert.match(res.modules.networking, /custom StreamCodec\/NBT serializer/);

  assert.match(res.modules.commands, /COMMAND_ROOTS: &\[&str\] = &\["boost"\]/);
  assert.match(res.modules.commands, /permission level: 2/);
  assert.match(res.modules.commands, /pub amount: i32,/);

  assert.match(res.modules.keybinds, /GLFW_KEY_R/);
  assert.match(res.modules.keybinds, /WARNING: mod manifest declares side = "server"/);

  assert.ok(res.unresolvedItems.some((u) => u.kind === 'networking-codec' && u.source.includes('NbtPayload')));
  assert.ok(res.unresolvedItems.some((u) => u.kind === 'command-arg' && u.source.includes('custom')));
  assert.ok(res.unresolvedItems.some((u) => u.kind === 'keybind-side'));
});

test('lowerMixins resolves verified HOOK_CATALOG hooks first, parses MixinExtras, warns on OVERWRITE, and rejects native.state', () => {
  assert.equal(MIXIN_LOWERING_SCHEMA_VERSION, 1);

  // Full 898-hook catalog lookup
  const eventHit = lookupHookInCatalog('ClientTickEvents.END_CLIENT_TICK');
  assert.equal(eventHit.hook.name, 'client_tick_post');
  const nfHit = lookupHookInCatalog('InputEvent.Key');
  assert.ok(nfHit && nfHit.hook.name);

  // [[native.state]] is explicitly refused
  assert.throws(() => validateNativeMixinSection('[[native.state]]\nid = "x"\n'), /\[\[native\.state\]\]/);
  assert.equal(validateNativeMixinSection('[native]\ngame = "26.3"\n'), true);

  const matchedJava = `
package com.example.mix;
@Mixin(Player.class)
public class PlayerTickMixin {
  @Inject(method = "tick", at = @At("HEAD"))
  private void onPlayerTick(CallbackInfo ci) {}
}
`;
  const unmatchedJava = `
package com.example.mix;
@Mixin(LevelRenderer.class)
public class CustomRenderMixin {
  @WrapOperation(
    method = "renderLevel",
    at = @At(value = "INVOKE", target = "Lnet/minecraft/client/Camera;setup()V", ordinal = 1)
  )
  private void wrapSetup(Object instance, Operation<Void> original) {}

  @ModifyExpressionValue(
    method = "renderLevel",
    at = @At(value = "CONSTANT", target = "f=1.0")
  )
  private float boostRange(float original) { return original; }

  @Overwrite(method = "checkPose")
  public void forcePose(CallbackInfo ci) {}
}
`;

  const parsedExtra = parseDetailedMixins(unmatchedJava, 'CustomRenderMixin.java');
  assert.equal(parsedExtra.length, 3);
  const wrap = parsedExtra.find((m) => m.kind === 'WrapOperation');
  assert.equal(wrap.at, 'INVOKE');
  assert.equal(wrap.atOrdinal, 1);
  assert.deepEqual(wrap.bindings, ['instance', 'original']);
  const modExpr = parsedExtra.find((m) => m.kind === 'ModifyExpressionValue');
  assert.equal(modExpr.handler, 'boostRange');

  const lowered = lowerMixins({
    events: [{ file: 'Events.java', event: 'ClientTickEvents.END_CLIENT_TICK' }],
    sourceTextsByFile: {
      'PlayerTickMixin.java': matchedJava,
      'CustomRenderMixin.java': unmatchedJava,
    },
  });

  assert.equal(lowered.matchedEvents.length, 1);
  assert.equal(lowered.matchedEvents[0].hook.name, 'client_tick_post');
  assert.equal(lowered.matchedMixins.length, 1);
  assert.equal(lowered.matchedMixins[0].hook.name, 'entity_tick_post');
  assert.equal(lowered.unmatchedMixins.length, 3);
  assert.ok(lowered.warnings.some((w) => w.kind === 'overwrite-uniqueness' && w.target.includes('LevelRenderer')));

  const tomlBlock = lowered.manifestCandidateLines.join('\n');
  assert.match(tomlBlock, /unsandboxed/i);
  assert.match(tomlBlock, /\[\[native\.mixin\]\]/);
  assert.match(tomlBlock, /kind = "WRAP_OPERATION"/);
  assert.match(tomlBlock, /kind = "MODIFY_EXPRESSION_VALUE"/);
  assert.match(tomlBlock, /kind = "OVERWRITE"/);
  assert.match(tomlBlock, /bindings = \["instance", "original"\]/);
  assert.match(lowered.conversionTableMd, /verified-hook/);
  assert.match(lowered.conversionTableMd, /candidate-only/);
  assert.match(lowered.helpersRs, /#\[mod_api::listener\(priority = 0\)\]/);
  assert.match(lowered.helpersRs, /CANDIDATE ONLY/);
});

test('transpileMod stays wasm-compatible when a Mixin resolves to a verified Horizon Hook', (t) => {
  const dir = tempDir(t);
  const modDir = path.join(dir, 'hook-mixin-mod');
  fs.mkdirSync(path.join(modDir, 'src/main/resources'), { recursive: true });
  fs.mkdirSync(path.join(modDir, 'src/main/java/com/example/hm'), { recursive: true });
  fs.writeFileSync(path.join(modDir, 'src/main/resources/fabric.mod.json'), JSON.stringify({
    schemaVersion: 1,
    id: 'hookmixin',
    version: '1.0.0',
    name: 'HookMixin',
    license: 'MIT',
    environment: '*',
  }));
  fs.writeFileSync(path.join(modDir, 'src/main/java/com/example/hm/TickMixin.java'), `
package com.example.hm;
@Mixin(Player.class)
public class TickMixin {
  @Inject(method = "tick", at = @At("HEAD"))
  private void onTick(CallbackInfo ci) {}
}
`);
  const out = path.join(dir, 'out');
  const res = transpileMod(modDir, out, { force: true });
  assert.equal(res.status, 'converted');
  assert.equal(res.target, 'wasm');
  assert.ok(res.converted.mixinHooks.includes('entity_tick_post'));
  assert.ok(fs.existsSync(path.join(out, 'src/generated/mixins.rs')));
  assert.match(fs.readFileSync(path.join(out, 'PORTING.md'), 'utf8'), /## Mixin and Event Conversion Table/);
});

test('probeHorizonEnv reports optional shaderTools with redacted paths', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock tool scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const binDir = path.join(dir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const writeExe = (name, script) => {
    const file = path.join(binDir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  };
  writeExe('horizon-shader', 'echo "horizon-shader 0.2.0"');
  writeExe('naga', 'echo "naga 24.0.0"');
  const glslangBin = writeExe('glslangValidator', 'echo "Glslang Version: 15.0"');
  const probe = probeHorizonEnv({
    env: { HOME: dir, PATH: binDir },
    glslangValidatorBin: glslangBin,
  });
  assert.equal(probe.shaderTools.horizonShader.available, true);
  assert.equal(probe.shaderTools.horizonShader.version, 'horizon-shader 0.2.0');
  assert.equal(probe.shaderTools.naga.available, true);
  assert.equal(probe.shaderTools.naga.version, 'naga 24.0.0');
  assert.equal(probe.shaderTools.glslangValidator.available, true);
  assert.equal(probe.shaderTools.glslangValidator.configured, true);
  assert.equal(probe.shaderTools.glslangValidator.label, '<home>/bin/glslangValidator');
  assert.equal(probe.shaderTools.spirvCross.available, false);
  const text = probeHorizonEnvToText(probe);
  assert.match(text, /Shader tools:/);
  assert.match(text, /horizonShader: available/);
  assert.match(text, /naga: available/);
  assert.match(text, /spirvCross: unavailable/);
});

test('inspectShaderPack and classifyShaderPack inspect Iris/OptiFine folder and zip packs', (t) => {
  const dir = tempDir(t);
  const pack = path.join(dir, 'iris-pack');
  fs.mkdirSync(path.join(pack, 'shaders', 'world-1'), { recursive: true });
  fs.mkdirSync(path.join(pack, 'shaders', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(pack, 'shaders', 'lang'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'shaderFile_0.placebo'), 'decoy');
  fs.writeFileSync(path.join(pack, 'README.md'), 'Demo pack\nLicense: MIT\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'lib', 'common.glsl'), 'float helper() { return 1.0; }\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'gbuffers_terrain.vsh'), '#include "/lib/common.glsl"\n#define WAVING_LEAVES\nvoid main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'gbuffers_terrain.fsh'), 'void main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'setup.csh'), 'void main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'world-1', 'gbuffers_skybasic.fsh'), 'void main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'dimension.properties'), 'dimension.world-1 = -1\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'shaders.properties'), [
    '#ifdef WAVING_LEAVES',
    'profile.LOW = !WAVING_LEAVES',
    'screen.ATMOSPHERE = WAVING_LEAVES',
    'sliders = SHADOW_DIST',
    'texture.gbuffers.noisetex = textures/noise.png',
    '#endif',
  ].join('\n'));
  fs.writeFileSync(path.join(pack, 'shaders', 'block.properties'), 'block.1 = minecraft:oak_leaves\nblock.2 = minecraft:water\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'item.properties'), 'item.1 = minecraft:torch\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'entity.properties'), 'entity.1 = minecraft:creeper\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'lang', 'en_us.lang'), 'option.WAVING_LEAVES=Waving Leaves\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'dh_terrain.vsh'), 'void main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'voxy.json'), '{}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'colorwheel.properties'), 'enabled=true\n');

  const ins = inspectShaderPack(pack);
  assert.equal(ins.schemaVersion, SHADER_INSPECTION_SCHEMA_VERSION);
  assert.equal(ins.kind, SHADER_INSPECTION_KIND);
  assert.equal(ins.format, 'iris-optifine');
  assert.equal(ins.license.tier, 'permissive');
  assert.equal(ins.license.source, 'README.md');
  assert.deepEqual(ins.decoyFiles, ['shaderFile_0.placebo']);
  assert.deepEqual(ins.dimensions.worlds, ['world-1']);
  assert.equal(ins.dimensions.hasDimensionProperties, true);
  assert.equal(ins.stages.vsh, 2);
  assert.equal(ins.stages.fsh, 2);
  assert.equal(ins.stages.csh, 1);
  assert.equal(ins.includes.edgeCount, 1);
  assert.equal(ins.includes.maxDepth, 1);
  assert.equal(ins.includes.missingIncludes.length, 0);
  assert.deepEqual(ins.options.profiles, ['LOW']);
  assert.deepEqual(ins.options.screens, ['ATMOSPHERE']);
  assert.deepEqual(ins.options.sliders, ['SHADOW_DIST']);
  assert.equal(ins.options.hasConditionals, true);
  assert.deepEqual(ins.options.langFiles, ['lang/en_us.lang']);
  assert.deepEqual(ins.properties, { block: 2, item: 1, entity: 1 });
  assert.deepEqual(ins.customTextures, ['texture.gbuffers.noisetex']);
  assert.ok(ins.tierEFeatures.includes('compute-shaders'));
  assert.ok(ins.tierEFeatures.includes('compute-setup'));
  assert.ok(ins.tierEFeatures.includes('dimension-properties'));
  assert.deepEqual(ins.outOfScopeIntegrations, ['colorwheel', 'distant-horizons', 'voxy']);

  const cls = classifyShaderPack(ins);
  assert.equal(cls.kind, SHADER_CLASSIFICATION_KIND);
  assert.equal(cls.label, 'Partly');
  assert.ok(cls.score > 0 && cls.score < 100);

  // Zip round-trip matches folder inspection (ignoring input basename)
  const zipPath = path.join(dir, 'iris-pack.zip');
  makeZip(zipPath, [
    { name: 'shaderFile_0.placebo', data: 'decoy' },
    { name: 'shaders/gbuffers_terrain.vsh', data: '#include "common.glsl"\nvoid main() {}\n' },
    { name: 'shaders/common.glsl', data: 'float x = 1.0;\n' },
  ]);
  const zipIns = inspectShaderPack(zipPath);
  assert.equal(zipIns.format, 'iris-optifine');
  assert.equal(zipIns.license.tier, 'unknown');
  assert.equal(zipIns.includes.edgeCount, 1);
  assert.deepEqual(zipIns.decoyFiles, ['shaderFile_0.placebo']);
});

test('inspectShaderPack detects #include cycles and depth overflows', (t) => {
  const dir = tempDir(t);
  const pack = path.join(dir, 'cycle-pack');
  fs.mkdirSync(path.join(pack, 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'shaders', 'a.vsh'), '#include "b.glsl"\nvoid main() {}\n');
  fs.writeFileSync(path.join(pack, 'shaders', 'b.glsl'), '#include "a.vsh"\n');
  const ins = inspectShaderPack(pack);
  assert.ok(ins.includes.cycles.length > 0);
  const cls = classifyShaderPack(ins);
  assert.equal(cls.label, "Doesn't-run");

  const deepPack = path.join(dir, 'deep-pack');
  fs.mkdirSync(path.join(deepPack, 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(deepPack, 'shaders', 'entry.vsh'), '#include "d0.glsl"\nvoid main() {}\n');
  for (let i = 0; i < SHADER_INCLUDE_MAX_DEPTH + 1; i += 1) {
    const body = i < SHADER_INCLUDE_MAX_DEPTH ? `#include "d${i + 1}.glsl"\n` : 'float end = 1.0;\n';
    fs.writeFileSync(path.join(deepPack, 'shaders', `d${i}.glsl`), body);
  }
  const deepIns = inspectShaderPack(deepPack);
  assert.equal(deepIns.includes.exceedsMaxDepth, true);
  assert.ok(deepIns.includes.maxDepth > SHADER_INCLUDE_MAX_DEPTH);
});

test('inspectShaderPack and classifyShaderPack handle Horizon .hshader and unknown packs', (t) => {
  const dir = tempDir(t);
  const hshader = path.join(dir, 'sample.hshader');
  const toml = [
    'schema = 1',
    'id = "sample_sky"',
    'name = "Sample Sky"',
    'version = "1.0.0"',
    'api = "0.2"',
    'license = "MIT"',
    '',
    '[sky]',
    'file = "sky.wgsl"',
    '',
    '[[options]]',
    'name = "tint_strength"',
    '',
    '[[materials]]',
    'id = 1',
  ].join('\n');
  makeZip(hshader, [
    { name: 'horizon-shaders.toml', data: toml },
    { name: 'sky.wgsl', data: 'fn sky(input: SkyInput) -> vec3<f32> { return input.sky_color; }\n' },
  ]);
  const ins = inspectShaderPack(hshader);
  assert.equal(ins.format, 'horizon-hshader');
  assert.equal(ins.id, 'sample_sky');
  assert.equal(ins.api, '0.2');
  assert.equal(ins.license.tier, 'permissive');
  assert.deepEqual(ins.stages.manifestStages, ['sky']);
  assert.deepEqual(ins.programs, ['sky.wgsl']);
  assert.deepEqual(ins.options.names, ['tint_strength']);
  assert.equal(ins.properties.block, 1);

  const cls = classifyShaderPack(ins);
  assert.equal(cls.label, 'Works');
  assert.equal(cls.score, 100);

  const unknownDir = path.join(dir, 'empty');
  fs.mkdirSync(unknownDir, { recursive: true });
  const unkIns = inspectShaderPack(unknownDir);
  assert.equal(unkIns.format, 'unknown');
  assert.equal(classifyShaderPack(unkIns).label, "Doesn't-run");
});

test('validateHshaderLayout validates API 0.2 rules, limits, and WGSL static lint', (t) => {
  const dir = tempDir(t);
  const validDir = path.join(dir, 'valid');
  fs.mkdirSync(validDir, { recursive: true });
  fs.writeFileSync(path.join(validDir, 'horizon-shaders.toml'), [
    'schema = 1',
    'id = "valid_sky"',
    'version = "1.0.0"',
    'api = "0.2"',
    '',
    '[sky]',
    'file = "sky.wgsl"',
    '',
    '[[materials]]',
    'id = 1',
  ].join('\n'));
  fs.writeFileSync(path.join(validDir, 'sky.wgsl'), 'fn sky(input: SkyInput) -> vec3<f32> { return input.sky_color; }\n');

  const ok = validateHshaderLayout(validDir);
  assert.equal(ok.schemaVersion, HSHADER_LAYOUT_SCHEMA_VERSION);
  assert.equal(ok.kind, HSHADER_LAYOUT_KIND);
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);
  assert.equal(HSHADER_LIMITS.maxPostPasses, 40);
  assert.equal(HSHADER_LIMITS.maxOptions, 128);
  assert.match(hshaderLayoutToText(ok), /VALID/);

  // Retired API 0.1 + missing stages + [vertex] without [material] + [frame] bt2020 without linear + WGSL violations
  const badDir = path.join(dir, 'bad');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'horizon-shaders.toml'), [
    'schema = 1',
    'id = "Bad-Id"',
    'api = "0.1"',
    '',
    '[vertex]',
    'file = "vert.wgsl"',
    '',
    '[frame]',
    'primaries = "bt2020"',
    'blend = "srgb"',
    '',
    '[[post]]',
    'file = "post.wgsl"',
    'output = "hdr"',
    '',
    '[[materials]]',
    'id = 0',
  ].join('\n'));
  fs.writeFileSync(path.join(badDir, 'vert.wgsl'), '@group(0) @binding(0) var<uniform> u: f32;\n@vertex fn vs() -> vec4<f32> { let horizon_x = PostInput(0.0); return vec4<f32>(horizon_x); }\n');
  fs.writeFileSync(path.join(badDir, 'post.wgsl'), 'fn post(p: PostInput) -> vec3<f32> { return p.color; }\n');

  const bad = validateHshaderLayout(badDir);
  assert.equal(bad.valid, false);
  const codes = new Set(bad.errors.map((e) => e.code));
  assert.ok(codes.has('invalid_id'));
  assert.ok(codes.has('retired_api_version'));
  assert.ok(codes.has('vertex_requires_material'));
  assert.ok(codes.has('bt2020_requires_linear_blend'));
  assert.ok(codes.has('post_last_output_forbidden'));
  assert.ok(codes.has('invalid_material_id'));
  assert.ok(codes.has('wgsl_forbidden_group'));
  assert.ok(codes.has('wgsl_forbidden_binding'));
  assert.ok(codes.has('wgsl_forbidden_entrypoint'));
  assert.ok(codes.has('wgsl_reserved_prefix'));
  assert.ok(codes.has('wgsl_engine_struct_ctor'));
  assert.ok(bad.warnings.some((w) => w.code === 'bt2020_not_served'));

  // Missing stages and cap overflow
  const capDir = path.join(dir, 'cap');
  fs.mkdirSync(capDir, { recursive: true });
  const manyOptions = Array.from({ length: HSHADER_LIMITS.maxOptions + 1 }, (_, i) => `[[options]]\nname = "opt_${i}"`).join('\n');
  fs.writeFileSync(path.join(capDir, 'horizon-shaders.toml'), `schema = 1\nid = "cap_test"\napi = "0.2"\n${manyOptions}\n`);
  const capRes = validateHshaderLayout(capDir);
  assert.equal(capRes.valid, false);
  assert.ok(capRes.errors.some((e) => e.code === 'missing_stages'));
  assert.ok(capRes.errors.some((e) => e.code === 'cap_exceeded_options'));
});

test('runHorizonShaderCommand handles passed, failed, and blocked mock horizon-shader', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock horizon-shader scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const target = path.join(dir, 'pack');
  fs.mkdirSync(target, { recursive: true });

  // Blocked when missing
  const blocked = runHorizonShaderCommand('check', target, { env: { PATH: '' } });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.parsed, null);

  // Mock pass
  const passBin = path.join(dir, 'horizon-shader-pass');
  fs.writeFileSync(passBin, `#!/bin/sh\necho '{"ok":true,"id":"demo","version":"1.0.0","api":"0.2","sha256":"abc123","stages":["sky"],"problems":[]}'\n`, { mode: 0o755 });
  const passed = runHorizonShaderCommand('check', target, { horizonShaderBin: passBin });
  assert.equal(passed.status, 'passed');
  assert.equal(passed.parsed?.ok, true);
  assert.equal(passed.parsed?.id, 'demo');
  assert.equal(passed.parsed?.sha256, 'abc123');

  // Mock fail
  const failBin = path.join(dir, 'horizon-shader-fail');
  fs.writeFileSync(failBin, `#!/bin/sh\necho '{"ok":false,"id":"demo","version":"1.0.0","api":"0.2","sha256":null,"stages":[],"problems":[{"message":"syntax error"}]}'\nexit 1\n`, { mode: 0o755 });
  const failed = runHorizonShaderCommand('check', target, { horizonShaderBin: failBin });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.parsed?.ok, false);
  assert.equal(failed.parsed?.problems.length, 1);

  assert.throws(() => runHorizonShaderCommand('bogus', target), /Unsupported horizon-shader action/);
});

test('expandShaderIncludes resolves root vs relative paths, catches cycles, traversal, and depth limits', () => {
  const files = {
    'lib/root.glsl': 'float r() { return 1.0; }',
    'sub/helper.glsl': '#include "/lib/root.glsl"\nfloat h() { return r(); }',
    'cycle_a.glsl': '#include "cycle_b.glsl"',
    'cycle_b.glsl': '#include "cycle_a.glsl"',
  };
  const readFile = (rel) => files[rel] ?? null;

  const ok = expandShaderIncludes('#include "helper.glsl"\nfloat m() { return h(); }', 'sub/main.fsh', '/unused', { readFile });
  assert.equal(ok.errors.length, 0);
  assert.deepEqual(ok.included, ['lib/root.glsl', 'sub/helper.glsl']);
  assert.match(ok.text, /float r\(\)/);

  const cycle = expandShaderIncludes('#include "cycle_a.glsl"', 'main.fsh', '/unused', { readFile });
  assert.ok(cycle.errors.some((e) => e.code === 'include_cycle'));

  const traversal = expandShaderIncludes('#include "../secret.glsl"', 'main.fsh', '/unused', { readFile });
  assert.ok(traversal.errors.some((e) => e.code === 'include_traversal'));

  const chainFiles = {};
  for (let i = 0; i <= 11; i += 1) chainFiles[`d${i}.glsl`] = i < 11 ? `#include "d${i + 1}.glsl"` : 'float z = 0.0;';
  const deep = expandShaderIncludes('#include "d0.glsl"', 'main.fsh', '/unused', { readFile: (rel) => chainFiles[rel] ?? null });
  assert.ok(deep.errors.some((e) => e.code === 'include_max_depth'));
});

test('evaluatePreprocessorConditionals, options, lang merging, and convertShaderPropertiesToManifest work deterministically', () => {
  assert.equal(sanitizeWgslOptionId('horizon_badOption'), 'pack_bad_option');
  assert.equal(sanitizeWgslOptionId('shadowDistance'), 'shadow_distance');

  const evaluated = evaluatePreprocessorConditionals([
    '#ifdef FOO',
    'keep=1',
    '#else',
    'drop=1',
    '#endif',
    '#if defined(BAR) && FOO == 1',
    'also=2',
    '#endif',
  ].join('\n'), { FOO: 1, BAR: true });
  assert.equal(evaluated, 'keep=1\nalso=2');

  const lang = parseLangFile('option.SHADOW_QUALITY=Shadow Quality\noption.SHADOW_QUALITY.comment=Controls shadows\nscreen.LIGHTING=Lighting\nprofile.HIGH=High\n');
  const opts = extractShaderOptions([
    '#define WAVING_LEAVES\n#define SHADOW_QUALITY 1 // [0 1 2]\nconst float FOG_SCALE = 1.5;\n',
  ], { lang, sliders: ['FOG_SCALE'] });
  assert.equal(opts.length, 3);
  const sq = opts.find((o) => o.originalName === 'SHADOW_QUALITY');
  assert.equal(sq.type, 'choice');
  assert.equal(sq.label, 'Shadow Quality');
  assert.equal(sq.description, 'Controls shadows');
  assert.deepEqual(sq.choices, ['0', '1', '2']);

  const mats = parseBlockProperties('block.1 = minecraft:oak_leaves #minecraft:leaves\nblock.2 = minecraft:water\n');
  assert.equal(mats.length, 2);
  assert.deepEqual(mats[0].tags, ['#minecraft:leaves']);

  const conv = convertShaderPropertiesToManifest({
    id: 'MyPack',
    name: 'My Pack',
    version: '1.0.0',
    license: 'MIT',
    langText: 'option.SHADOW_QUALITY=Shadow Quality\nscreen.LIGHTING=Lighting\nprofile.HIGH=High\n',
    shadersProperties: [
      '#ifdef USE_SUN',
      'sunPathRotation = -30.0',
      '#endif',
      'shadowDistance = 128.0',
      'shadowMapResolution = 2048',
      'sliders = FOG_SCALE',
      'screen.LIGHTING = SHADOW_QUALITY FOG_SCALE',
      'profile.HIGH = SHADOW_QUALITY=2',
      'texture.gbuffers.noisetex = textures/noise.png',
    ].join('\n'),
    blockProperties: 'block.1 = minecraft:oak_leaves #minecraft:leaves\n',
    shaderSources: ['#define SHADOW_QUALITY 1 // [0 1 2]\nconst float FOG_SCALE = 1.5;\n'],
    stages: { sky: 'sky.wgsl', material: 'material.wgsl' },
  }, { defines: { USE_SUN: true } });

  assert.match(conv.manifestToml, /schema = 1/);
  assert.match(conv.manifestToml, /api = "0.2"/);
  assert.match(conv.manifestToml, /sun_path_rotation = -30/);
  assert.match(conv.manifestToml, /resolution = 2048/);
  assert.match(conv.manifestToml, /distance = 128/);
  assert.ok(!conv.manifestToml.includes('[profiles]'), 'profiles must not be emitted as unknown TOML table');
  assert.equal(conv.profiles.length, 1);
  assert.equal(conv.tags.length, 1);
  assert.equal(conv.warnings.length, 0);

  // Cap overflow warning
  const manyBlocks = Array.from({ length: HSHADER_LIMITS.maxMaterials + 2 }, (_, i) => `block.${i + 1} = minecraft:stone`).join('\n');
  const overflow = convertShaderPropertiesToManifest({ id: 'overflow', blockProperties: manyBlocks });
  assert.ok(overflow.warnings.some((w) => w.includes('material count')));
  assert.equal(overflow.materials.length, HSHADER_LIMITS.maxMaterials);
});

test('translateGlslToHorizonWgsl maps verified API 0.2 uniforms and emits valid WGSL stages', () => {
  assert.equal(IRIS_UNIFORM_TO_HORIZON.worldTime, 'frame.day_time');
  assert.equal(IRIS_UNIFORM_TO_HORIZON.sunPosition, 'frame.sun_direction');
  assert.equal(mapIrisProgramToStage('gbuffers_skybasic'), 'sky');
  assert.equal(mapIrisProgramToStage('gbuffers_terrain'), 'material');
  assert.equal(mapIrisProgramToStage('composite1'), 'post');
  assert.equal(mapIrisProgramToStage('final'), 'tonemap');

  const res = translateGlslToHorizonWgsl([
    '#version 330 compatibility',
    'uniform float worldTime;',
    'uniform vec3 sunPosition;',
    'uniform sampler2D colortex1;',
    'uniform float customFoo;',
    'void main() {',
    '  float x = mod(worldTime, 1.0);',
    '  vec3 c = pow(sunPosition, vec3(2.2));',
    '}',
  ].join('\n'), { stage: 'sky' }, {
    options: [{ id: 'fog_scale', type: 'float', default: 1.5 }],
    privateOnlyBanner: true,
  });

  assert.match(res.wgsl, /PRIVATE-USE-ONLY/);
  assert.match(res.wgsl, /override fog_scale: f32 = 1\.5;/);
  assert.match(res.wgsl, /fn hz_mod\(/);
  assert.match(res.wgsl, /fn sky\(input: SkyInput\) -> vec3<f32>/);
  assert.ok(!/@group|@binding|@vertex|@fragment|@compute/.test(res.wgsl));
  assert.deepEqual(res.mappedUniforms, ['sunPosition', 'worldTime']);
  assert.deepEqual(res.unmappedUniforms, ['colortex1', 'customFoo']);
  assert.deepEqual(res.unmappedBuffers, ['colortex1']);
  assert.ok(res.notes.some((n) => /linear/i.test(n)));
});

test('convertShaderPack converts synthetic Iris pack to valid .hshader and enforces licence gate', (t) => {
  const dir = tempDir(t);
  const irisDir = path.join(dir, 'iris-mit');
  fs.mkdirSync(path.join(irisDir, 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(irisDir, 'README.md'), 'License: MIT\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'gbuffers_skybasic.fsh'), 'uniform float worldTime;\nvoid main() { float t = worldTime; }\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'gbuffers_terrain.fsh'), 'uniform sampler2D colortex1;\nvoid main() {}\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'composite.fsh'), 'void main() {}\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'final.fsh'), 'void main() {}\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'shaders.properties'), 'profile.HIGH = SHADOW=2\n');
  fs.writeFileSync(path.join(irisDir, 'shaders', 'block.properties'), 'block.1 = minecraft:oak_leaves\n');

  const nagaPass = path.join(dir, 'naga-pass');
  fs.writeFileSync(nagaPass, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const nagaFail = path.join(dir, 'naga-fail');
  fs.writeFileSync(nagaFail, '#!/bin/sh\necho "parse error" >&2\nexit 1\n', { mode: 0o755 });

  const outDir = path.join(dir, 'out-mit');
  const conv = convertShaderPack(irisDir, outDir, {
    id: 'demo_iris',
    ...(process.platform === 'win32' ? {} : { nagaBin: nagaPass }),
  });
  assert.equal(conv.status, 'converted');
  assert.equal(conv.conversionStatus, 'partial'); // colortex1 unmapped buffer
  assert.equal(conv.layout.valid, true);
  assert.ok(conv.mappedUniforms.includes('worldTime'));
  assert.ok(conv.unmappedBuffers.includes('colortex1'));
  if (process.platform !== 'win32') {
    assert.ok(conv.backendResults.length > 0 && conv.backendResults.every((r) => r.status === 'passed'));
  }
  const portingMd = fs.readFileSync(path.join(outDir, 'SHADER_PORTING.md'), 'utf8');
  assert.match(portingMd, /Linear-light caveat/);
  assert.match(portingMd, /colortex1/);
  assert.match(portingMd, /`HIGH`/);

  assert.equal(runOptionalNagaBackend(path.join(outDir, 'shaders/sky.wgsl'), { env: { PATH: '' } }).status, 'blocked');
  if (process.platform !== 'win32') {
    assert.equal(runOptionalNagaBackend(path.join(outDir, 'shaders/sky.wgsl'), { nagaBin: nagaFail }).status, 'failed');
  }

  // Restrictive licence pack fails closed for public usage
  const arrDir = path.join(dir, 'iris-arr');
  fs.mkdirSync(path.join(arrDir, 'shaders'), { recursive: true });
  fs.writeFileSync(path.join(arrDir, 'LICENSE'), 'All Rights Reserved\n');
  fs.writeFileSync(path.join(arrDir, 'shaders', 'gbuffers_skybasic.fsh'), 'void main() {}\n');
  const blocked = convertShaderPack(arrDir, path.join(dir, 'out-arr-public'), { usage: 'public' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.gate.allowed, false);

  const personal = convertShaderPack(arrDir, path.join(dir, 'out-arr-personal'), { usage: 'personal', acceptResponsibility: true });
  assert.equal(personal.status, 'converted');
  assert.equal(personal.privateOnly, true);
  assert.match(fs.readFileSync(path.join(dir, 'out-arr-personal', 'SHADER_PORTING.md'), 'utf8'), /PRIVATE-USE-ONLY/);
});

test('resource pack compatibility catalog matches verified 51-row counts (#207)', () => {
  assert.equal(HORIZON_RESOURCEPACK_COMPATIBILITY.length, 51);
  const works = HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'works').length;
  const partly = HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'partly').length;
  const no = HORIZON_RESOURCEPACK_COMPATIBILITY.filter((r) => r.verdict === 'no').length;
  assert.equal(works, 43);
  assert.equal(partly, 7);
  assert.equal(no, 1);
  const ids = new Set(HORIZON_RESOURCEPACK_COMPATIBILITY.map((r) => r.id));
  assert.equal(ids.size, 51);
});

test('inspectResourcePack and classifyResourcePack handle vanilla 1.21/26.3, Polytone, OptiFine, shaders and bad mcmeta (#207)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-207-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeFile = (root, rel, content) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  // Vanilla 1.21 pack with legacy overrides and armor layer textures
  const legacyDir = path.join(dir, 'legacy-1-21');
  writeFile(legacyDir, 'pack.mcmeta', JSON.stringify({
    pack: { pack_format: 34, description: 'Synthetic 1.21 pack' },
  }));
  writeFile(legacyDir, 'assets/minecraft/models/item/bow.json', JSON.stringify({
    parent: 'minecraft:item/generated',
    overrides: [{ predicate: { pulling: 1 }, model: 'minecraft:item/bow_pulling_0' }],
  }));
  writeFile(legacyDir, 'assets/minecraft/textures/models/armor/ruby_layer_1.png', 'png');
  writeFile(legacyDir, 'assets/minecraft/textures/models/armor/ruby_layer_2.png', 'png');

  const legacyIns = inspectResourcePack(legacyDir);
  assert.equal(legacyIns.schemaVersion, RESOURCEPACK_SCHEMA_VERSION);
  assert.equal(legacyIns.kind, RESOURCEPACK_INSPECTION_KIND);
  assert.equal(legacyIns.mcmeta.valid, true);
  assert.equal(legacyIns.mcmeta.packFormat, 34);
  assert.deepEqual(legacyIns.legacySignals.itemModelOverrides, ['assets/minecraft/models/item/bow.json']);
  assert.deepEqual(legacyIns.legacySignals.legacyArmorTextures, [
    'assets/minecraft/textures/models/armor/ruby_layer_1.png',
    'assets/minecraft/textures/models/armor/ruby_layer_2.png',
  ]);
  const legacyCls = classifyResourcePack(legacyIns);
  assert.equal(legacyCls.kind, RESOURCEPACK_CLASSIFICATION_KIND);
  assert.equal(legacyCls.verdict, 'Works');
  assert.equal(legacyCls.score, 100);

  // Vanilla 26.3 pack with overlays, filter, language, Polytone, OptiFine and shaders
  const richDir = path.join(dir, 'rich-26-3');
  writeFile(richDir, 'pack.mcmeta', JSON.stringify({
    pack: { min_format: 55, max_format: 75, description: 'Synthetic 26.3 pack' },
    overlays: { entries: [{ directory: 'ov_26', formats: [60, 75] }] },
    filter: { block: [{ namespace: 'minecraft', path: 'textures/block/old_.*' }] },
    language: { en_us: { name: 'English' } },
    polytone_condition: { mod_loaded: 'polytone' },
  }));
  writeFile(richDir, 'assets/minecraft/items/sword.json', JSON.stringify({ model: { type: 'minecraft:model', model: 'minecraft:item/sword' } }));
  writeFile(richDir, 'assets/minecraft/equipment/ruby.json', JSON.stringify({ layers: {} }));
  writeFile(richDir, 'assets/minecraft/polytone/colors.json', '{}');
  writeFile(richDir, 'assets/minecraft/polytone/fluid_modifiers/water.json', '{}');
  writeFile(richDir, 'assets/minecraft/optifine/cem/zombie.jem', '{}');
  writeFile(richDir, 'assets/minecraft/optifine/cit/sword.properties', 'type=item\n');
  writeFile(richDir, 'assets/minecraft/optifine/ctm/stone/stone.properties', 'method=ctm\n');
  writeFile(richDir, 'assets/minecraft/textures/block/glow_e.png', 'png');
  writeFile(richDir, 'assets/minecraft/textures/entity/villager.png.mcmeta', JSON.stringify({ villager: { hat: 'partial' } }));
  writeFile(richDir, 'assets/minecraft/textures/gui/button.png.mcmeta', JSON.stringify({ gui: { scaling: { type: 'tile', width: 8, height: 8 } } }));
  writeFile(richDir, 'assets/minecraft/shaders/core/text.fsh', '#version 150\nvoid main() {}\n');
  writeFile(richDir, 'assets/minecraft/shaders/core/rendertype_glint.fsh', '#version 150\nvoid main() {}\n');
  writeFile(richDir, 'assets/minecraft/shaders/post/blur.fsh', '#version 150\nvoid main() {}\n');

  const richIns1 = inspectResourcePack(richDir);
  const richIns2 = inspectResourcePack(richDir);
  assert.deepEqual(richIns1, richIns2);
  assert.equal(richIns1.mcmeta.overlays.length, 1);
  assert.equal(richIns1.mcmeta.filterBlocks.length, 1);
  assert.deepEqual(richIns1.mcmeta.languages, ['en_us']);
  assert.ok(richIns1.detectedFeatures.includes('polytone-colors'));
  assert.ok(richIns1.detectedFeatures.includes('polytone-fluid-modifiers'));
  assert.ok(richIns1.detectedFeatures.includes('polytone-post-and-condition'));
  assert.ok(richIns1.detectedFeatures.includes('optifine-cem'));
  assert.ok(richIns1.detectedFeatures.includes('optifine-cit'));
  assert.ok(richIns1.detectedFeatures.includes('optifine-ctm'));
  assert.ok(richIns1.detectedFeatures.includes('optifine-emissive'));
  assert.ok(richIns1.detectedFeatures.includes('textures-villager-hat'));
  assert.ok(richIns1.detectedFeatures.includes('textures-gui-scaling'));
  assert.deepEqual(richIns1.shaders.coreTargets, ['core/rendertype_glint', 'core/text']);
  assert.deepEqual(richIns1.shaders.unsupportedCoreTargets, ['core/rendertype_glint']);

  const richCls = classifyResourcePack(richIns1);
  assert.equal(richCls.verdict, 'Partly');
  assert.equal(richCls.counts.no, 1);
  assert.ok(richCls.counts.partly >= 6);
  assert.ok(richCls.gaps.some((g) => g.includes('textures-villager-hat')));
  assert.ok(richCls.gaps.some((g) => g.includes('core/rendertype_glint')));

  // Missing pack.mcmeta
  const missingDir = path.join(dir, 'missing');
  fs.mkdirSync(missingDir, { recursive: true });
  const missingIns = inspectResourcePack(missingDir);
  assert.equal(missingIns.mcmeta.present, false);
  assert.equal(classifyResourcePack(missingIns).verdict, "Doesn't-run");

  // Malformed pack.mcmeta
  const badDir = path.join(dir, 'bad-json');
  writeFile(badDir, 'pack.mcmeta', '{ not valid json');
  const badIns = inspectResourcePack(badDir);
  assert.equal(badIns.mcmeta.present, true);
  assert.equal(badIns.mcmeta.valid, false);
  assert.match(badIns.mcmeta.error, /Malformed pack\.mcmeta JSON/);
  assert.equal(classifyResourcePack(badIns).verdict, "Doesn't-run");
});

function makeSyntheticPng(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 6;
  return buf;
}

function makeSyntheticOgg(channels, sampleRate, totalSamples, serial = 1) {
  // Page 1: Vorbis identification header (30 bytes)
  const id = Buffer.alloc(30);
  id[0] = 0x01;
  id.write('vorbis', 1, 'ascii');
  id.writeUInt32LE(0, 7);
  id[11] = channels;
  id.writeUInt32LE(sampleRate, 12);
  const page1 = Buffer.alloc(27 + 1 + id.length);
  page1.write('OggS', 0, 'ascii');
  page1[5] = 0x02; // BOS
  page1.writeBigInt64LE(0n, 6);
  page1.writeUInt32LE(serial, 14);
  page1[26] = 1;
  page1[27] = id.length;
  id.copy(page1, 28);

  // Page 2: EOS page with granule position
  const page2 = Buffer.alloc(27 + 1 + 4);
  page2.write('OggS', 0, 'ascii');
  page2[5] = 0x04; // EOS
  page2.writeBigInt64LE(BigInt(totalSamples), 6);
  page2.writeUInt32LE(serial, 14);
  page2[26] = 1;
  page2[27] = 4;
  return Buffer.concat([page1, page2]);
}

test('validateResourcePackBudgets enforces paths, PNG/Ogg limits, 96 emissives, mcmeta and overlays (#208)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-208-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeFile = (root, rel, content) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  // Path safety helpers
  assert.deepEqual(checkResourcePackPath('assets/minecraft/textures/block/stone.png'), []);
  assert.ok(checkResourcePackPath('assets/minecraft/CON.png').some((m) => m.includes('Windows reserved')));
  assert.ok(checkResourcePackPath('assets/minecraft/bad./file.png').some((m) => m.includes('trailing dot')));

  // PNG and Ogg readers
  const pngOk = readPngDimensions(makeSyntheticPng(1024, 512));
  assert.equal(pngOk.ok, true);
  assert.equal(pngOk.width, 1024);
  assert.equal(pngOk.height, 512);
  assert.equal(readPngDimensions(Buffer.from('nope')).ok, false);

  const oggShort = makeSyntheticOgg(1, 44100, 44100 * 10);
  const oggInfo = readOggVorbisInfo(oggShort);
  assert.equal(oggInfo.ok, true);
  assert.equal(oggInfo.durationSeconds, 10);
  assert.equal(readOggVorbisInfo(Buffer.from('nope')).ok, false);

  // Under-limit valid pack
  const cleanDir = path.join(dir, 'clean');
  writeFile(cleanDir, 'pack.mcmeta', JSON.stringify({ pack: { pack_format: 55, description: 'Clean pack' } }));
  writeFile(cleanDir, 'pack.png', makeSyntheticPng(64, 64));
  writeFile(cleanDir, 'assets/minecraft/textures/entity/equipment/humanoid/ruby.png', makeSyntheticPng(64, 32));
  writeFile(cleanDir, 'assets/minecraft/sounds/click.ogg', oggShort);
  const cleanRes = validateResourcePackBudgets(cleanDir);
  assert.equal(cleanRes.kind, RESOURCEPACK_BUDGET_KIND);
  assert.equal(cleanRes.status, 'passed');
  assert.equal(cleanRes.valid, true);
  assert.equal(cleanRes.errors.length, 0);
  assert.equal(cleanRes.warnings.length, 0);

  // Over-limit pack: >90s non-stream sound (with stream hint), >1024x512 armor PNG, 97 emissive textures,
  // corrupt PNG, overlay overlap, villager.hat warning, Windows reserved name
  const badDir = path.join(dir, 'bad');
  writeFile(badDir, 'pack.mcmeta', JSON.stringify({
    pack: { pack_format: 55, description: 'Over-limit pack' },
    overlays: { entries: [
      { directory: 'ov_a', formats: [50, 60] },
      { directory: 'ov_b', formats: [55, 70] },
    ] },
  }));
  writeFile(badDir, 'assets/minecraft/sounds.json', JSON.stringify({
    'custom.music': { sounds: [{ name: 'minecraft:music/long' }] },
  }));
  writeFile(badDir, 'assets/minecraft/sounds/music/long.ogg', makeSyntheticOgg(1, 44100, 44100 * 120));
  writeFile(badDir, 'assets/minecraft/textures/models/armor/giant_layer_1.png', makeSyntheticPng(2048, 1024));
  writeFile(badDir, 'assets/minecraft/optifine/cem/bad.png', Buffer.from('not-a-png'));
  writeFile(badDir, 'assets/minecraft/optifine/emissive.properties', 'suffix.emissive=_glow\n');
  for (let i = 0; i < RESOURCEPACK_LIMITS.emissiveBlockMaxCount + 1; i += 1) {
    writeFile(badDir, `assets/minecraft/textures/block/b${i}_glow.png`, 'x');
  }
  writeFile(badDir, 'assets/minecraft/textures/entity/villager.png.mcmeta', JSON.stringify({ villager: { hat: 'full' } }));
  writeFile(badDir, 'assets/minecraft/AUX.txt', 'reserved');

  const badRes1 = validateResourcePackBudgets(badDir);
  const badRes2 = validateResourcePackBudgets(badDir);
  assert.deepEqual(badRes1, badRes2);
  assert.equal(badRes1.status, 'failed');
  assert.equal(badRes1.valid, false);
  assert.ok(badRes1.errors.some((e) => e.code === 'corrupt-png'));
  assert.ok(badRes1.errors.some((e) => e.code === 'unsafe-path'));
  assert.ok(badRes1.warnings.some((w) => w.code === 'sound-effect-budget-exceeded'));
  assert.ok(badRes1.hints.some((h) => h.code === 'suggest-stream-true'));
  assert.ok(badRes1.warnings.some((w) => w.code === 'armor-cem-texture-oversized'));
  assert.ok(badRes1.warnings.some((w) => w.code === 'emissive-cap-exceeded'));
  assert.ok(badRes1.warnings.some((w) => w.code === 'unsupported-villager-hat'));
  assert.ok(badRes1.warnings.some((w) => w.code === 'overlay-format-overlap'));

  // Optional ffprobe duration confirmation hook
  if (process.platform !== 'win32') {
    const binDir = path.join(dir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const ffprobe = path.join(binDir, 'ffprobe');
    fs.writeFileSync(ffprobe, '#!/bin/sh\necho 95.5\n');
    fs.chmodSync(ffprobe, 0o755);
    const probed = validateResourcePackBudgets(cleanDir, {
      useFfprobe: true,
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` },
    });
    assert.equal(probed.checkedSounds[0].durationSource, 'ffprobe');
    assert.equal(probed.checkedSounds[0].durationSeconds, 95.5);
    assert.ok(probed.warnings.some((w) => w.code === 'sound-effect-budget-exceeded'));
  }
});

test('migrateResourcePack deterministically migrates overrides, armor, auto-stream and gates ARR packs (#210)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-210-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeFile = (root, rel, content) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  const srcDir = path.join(dir, 'pack-1-21');
  writeFile(srcDir, 'LICENSE', 'MIT License\n');
  writeFile(srcDir, 'pack.mcmeta', JSON.stringify({ pack: { pack_format: 34, description: 'Legacy 1.21' } }));
  writeFile(srcDir, 'assets/minecraft/models/item/bow.json', JSON.stringify({
    parent: 'minecraft:item/generated',
    overrides: [
      { predicate: { pulling: 1 }, model: 'minecraft:item/bow_pulling_0' },
      { predicate: { custom_model_data: 5 }, model: 'minecraft:item/bow_alt' },
      { predicate: { pulling: 1, pull: 0.9 }, model: 'minecraft:item/bow_pulling_2' },
    ],
  }));
  writeFile(srcDir, 'assets/minecraft/textures/models/armor/ruby_layer_1.png', makeSyntheticPng(64, 32));
  writeFile(srcDir, 'assets/minecraft/textures/models/armor/ruby_layer_2.png', makeSyntheticPng(64, 32));
  writeFile(srcDir, 'assets/minecraft/optifine/cit/ruby_layer_1.png', makeSyntheticPng(64, 32));
  writeFile(srcDir, 'assets/minecraft/optifine/ctm/stone/stone.properties', 'method=ctm\nname=custom\n');
  writeFile(srcDir, 'assets/minecraft/optifine/cem/chest.jem', '{}');
  writeFile(srcDir, 'assets/minecraft/polytone/fluid_modifiers/water.json', '{}');
  writeFile(srcDir, 'assets/minecraft/sounds.json', JSON.stringify({
    'music.theme': { sounds: ['minecraft:music/theme'] },
  }));
  writeFile(srcDir, 'assets/minecraft/sounds/music/theme.ogg', makeSyntheticOgg(1, 44100, 44100 * 120));

  const outA = path.join(dir, 'out-a');
  const outB = path.join(dir, 'out-b');
  const resA = migrateResourcePack(srcDir, outA, { autoStreamSounds: true, targetFormat: 75 });
  const resB = migrateResourcePack(srcDir, outB, { autoStreamSounds: true, targetFormat: 75 });
  assert.equal(resA.schemaVersion, RESOURCEPACK_MIGRATION_SCHEMA_VERSION);
  assert.equal(resA.kind, RESOURCEPACK_MIGRATION_KIND);
  assert.equal(resA.status, 'partial');
  assert.deepEqual(resA, resB);

  const mcmeta = JSON.parse(fs.readFileSync(path.join(outA, 'pack.mcmeta'), 'utf8'));
  assert.equal(mcmeta.pack.pack_format, 75);
  assert.equal(mcmeta.pack.min_format, 75);
  assert.equal(mcmeta.pack.max_format, 75);

  const bowDef = JSON.parse(fs.readFileSync(path.join(outA, 'assets/minecraft/items/bow.json'), 'utf8'));
  assert.equal(bowDef.model.type, 'minecraft:condition');
  assert.equal(bowDef.model.on_false.type, 'minecraft:range_dispatch');
  const bowModel = JSON.parse(fs.readFileSync(path.join(outA, 'assets/minecraft/models/item/bow.json'), 'utf8'));
  assert.equal('overrides' in bowModel, false);

  assert.ok(fs.existsSync(path.join(outA, 'assets/minecraft/textures/entity/equipment/humanoid/ruby.png')));
  assert.ok(fs.existsSync(path.join(outA, 'assets/minecraft/textures/entity/equipment/humanoid_leggings/ruby.png')));
  assert.ok(fs.existsSync(path.join(outA, 'assets/minecraft/equipment/ruby.json')));
  // CIT armor layer kept intact
  assert.ok(fs.existsSync(path.join(outA, 'assets/minecraft/optifine/cit/ruby_layer_1.png')));

  const soundsJson = JSON.parse(fs.readFileSync(path.join(outA, 'assets/minecraft/sounds.json'), 'utf8'));
  assert.equal(soundsJson['music.theme'].sounds[0].stream, true);
  assert.equal(resA.summary.streamedSoundsUpdated, 1);

  assert.ok(resA.diagnostics.some((d) => d.message.includes('name=')));
  assert.ok(resA.diagnostics.some((d) => d.message.includes('chest/sign/bed')));
  assert.ok(resA.diagnostics.some((d) => d.message.includes('fluid_modifiers')));
  assert.match(resourcepackMigrationToText(resA), /Resource Pack Migration Report/);

  // Restrictive licence pack fails closed without personal acceptance
  const arrDir = path.join(dir, 'arr');
  writeFile(arrDir, 'LICENSE', 'All Rights Reserved\n');
  writeFile(arrDir, 'pack.mcmeta', JSON.stringify({ pack: { pack_format: 34 } }));
  const blocked = migrateResourcePack(arrDir, path.join(dir, 'arr-pub'), { usage: 'public' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.gate.allowed, false);
  const personal = migrateResourcePack(arrDir, path.join(dir, 'arr-priv'), { usage: 'personal', acceptResponsibility: true });
  assert.equal(personal.status, 'migrated');
  assert.equal(personal.privateOnly, true);
  assert.match(fs.readFileSync(path.join(dir, 'arr-priv', 'RESOURCEPACK_PORTING.md'), 'utf8'), /PRIVATE-USE-ONLY/);
});

test('auditResourcePackShaders checks core targets, moj_import, polytone modifiers, lints and mock naga (#211)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-211-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const writeFile = (root, rel, content) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  const packDir = path.join(dir, 'shaders-pack');
  writeFile(packDir, 'pack.mcmeta', JSON.stringify({ pack: { pack_format: 75 } }));
  writeFile(packDir, 'assets/minecraft/shaders/include/custom_fog.glsl', 'vec4 fog() { return vec4(1.0); }\n');
  writeFile(packDir, 'assets/minecraft/shaders/core/text.fsh', [
    '#version 150',
    '#include <polytone_globals.glsl>',
    '#moj_import <custom_fog.glsl>',
    'out vec4 fragColor;',
    'void main() { fragColor = fog(); }',
  ].join('\n'));
  writeFile(packDir, 'assets/minecraft/shaders/core/sky.vsh', '#version 120\nattribute vec3 Position;\nvoid main() {}\n');
  writeFile(packDir, 'assets/minecraft/shaders/core/rendertype_glint.fsh', [
    '#version 150',
    '#moj_import <missing_helper.glsl>',
    'void main() { gl_FragColor = texture(Sampler0, vec2(0.0)); }',
  ].join('\n'));
  writeFile(packDir, 'assets/minecraft/shaders/post/blur.fsh', '#version 150\nvoid main() {}\n');
  writeFile(packDir, 'assets/minecraft/post_effect/blur.json', '{}');
  writeFile(packDir, 'assets/minecraft/polytone/shader_modifiers/core/text.json', '{}');

  const res1 = auditResourcePackShaders(packDir);
  const res2 = auditResourcePackShaders(packDir);
  assert.deepEqual(res1, res2);
  assert.equal(res1.schemaVersion, RESOURCEPACK_SHADER_AUDIT_SCHEMA_VERSION);
  assert.equal(res1.kind, RESOURCEPACK_SHADER_AUDIT_KIND);
  assert.equal(res1.summary.coreTargetCount, 3);
  assert.equal(res1.summary.unsupportedCoreTargetCount, 1);
  assert.equal(res1.summary.includeCount, 1);
  assert.equal(res1.summary.postFileCount, 1);
  assert.equal(res1.summary.postEffectCount, 1);
  assert.equal(res1.summary.polytoneShaderModifierCount, 1);
  assert.equal(res1.summary.unresolvedImportCount, 1);

  const skyTarget = res1.coreTargets.find((c) => c.target === 'core/sky');
  assert.equal(skyTarget.supported, true);
  assert.ok(skyTarget.caveats.some((c) => c.includes('blend = "linear"')));
  const textTarget = res1.coreTargets.find((c) => c.target === 'core/text');
  assert.ok(textTarget.caveats.some((c) => c.includes('OIT')));

  assert.ok(res1.lints.some((l) => l.code === 'unsupported-core-target'));
  assert.ok(res1.lints.some((l) => l.code === 'unresolved-moj-import'));
  assert.ok(res1.lints.some((l) => l.code === 'legacy-glsl-version'));
  assert.ok(res1.lints.some((l) => l.code === 'legacy-storage-qualifier'));
  assert.ok(res1.lints.some((l) => l.code === 'legacy-frag-color'));
  assert.ok(res1.lints.some((l) => l.code === 'undeclared-sampler'));

  // Mock naga blocked / passed / failed
  const blocked = auditResourcePackShaders(packDir, { validateWith: 'naga', env: { PATH: '' } });
  assert.ok(blocked.externalChecks.every((c) => c.status === 'blocked'));

  if (process.platform !== 'win32') {
    const binDir = path.join(dir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const nagaOk = path.join(binDir, 'naga-ok');
    fs.writeFileSync(nagaOk, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(nagaOk, 0o755);
    const nagaFail = path.join(binDir, 'naga-fail');
    fs.writeFileSync(nagaFail, '#!/bin/sh\necho "syntax error" >&2\nexit 1\n');
    fs.chmodSync(nagaFail, 0o755);

    const passed = auditResourcePackShaders(packDir, { validateWith: 'naga', nagaBin: nagaOk });
    assert.ok(passed.externalChecks.every((c) => c.status === 'passed'));
    const failed = auditResourcePackShaders(packDir, { validateWith: 'naga', nagaBin: nagaFail });
    assert.equal(failed.status, 'failed');
    assert.ok(failed.externalChecks.every((c) => c.status === 'failed'));
  }
});

test('triageModpack detects and summarizes bundled resourcepacks/ deterministically (#213)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-modpack-213-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rpDir = path.join(dir, 'overrides', 'resourcepacks', 'sample-pack');
  fs.mkdirSync(path.join(rpDir, 'assets', 'minecraft', 'items'), { recursive: true });
  fs.writeFileSync(path.join(rpDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 75, description: 'Bundled pack' } }));
  fs.writeFileSync(path.join(rpDir, 'assets', 'minecraft', 'items', 'sword.json'), '{}');

  const first = triageModpack(dir);
  const second = triageModpack(dir);
  assert.deepEqual(first, second);
  assert.equal(first.resourcepacks.length, 1);
  assert.equal(first.resourcepacks[0].path, 'overrides/resourcepacks/sample-pack');
  assert.equal(first.resourcepacks[0].status, 'inspected');
  assert.equal(first.resourcepacks[0].packFormat, 75);
  assert.equal(first.resourcepacks[0].verdict, 'Works');
});

test('inspectDataPack and classifyDataPack handle 26.2, 26.3, zip, world_preset, plural dirs, and licences (#216)', (t) => {
  const dir = tempDir(t);

  // Standalone 26.3-ready data pack
  const readyDir = path.join(dir, 'ready-pack');
  fs.mkdirSync(path.join(readyDir, 'data', 'sample', 'recipe'), { recursive: true });
  fs.writeFileSync(path.join(readyDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: DATAPACK_TARGET_PACK_FORMAT, description: 'Ready' } }));
  fs.writeFileSync(path.join(readyDir, 'LICENSE'), 'MIT License\nPermission is hereby granted, free of charge');
  fs.writeFileSync(path.join(readyDir, 'data', 'sample', 'recipe', 'test.json'), '{}');

  const readyInfo1 = inspectDataPack(readyDir);
  const readyInfo2 = inspectDataPack(readyDir);
  assert.deepEqual(readyInfo1, readyInfo2);
  assert.equal(readyInfo1.schemaVersion, DATAPACK_SCHEMA_VERSION);
  assert.equal(readyInfo1.kind, DATAPACK_INSPECTION_KIND);
  assert.equal(readyInfo1.isStandaloneDataPack, true);
  assert.equal(readyInfo1.schemaEra, '26.3');
  assert.equal(readyInfo1.needsWorldgenUpgrade, false);
  assert.equal(readyInfo1.license.tier, 'permissive');
  const readyClass = classifyDataPack(readyInfo1);
  assert.equal(readyClass.kind, DATAPACK_CLASSIFICATION_KIND);
  assert.equal(readyClass.label, 'Works');

  // Standalone 26.2 data pack with worldgen, world_preset, plural dirs, mcfunction, and no license
  const legacyDir = path.join(dir, 'legacy-pack');
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'noise'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'configured_feature'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'world_preset'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'recipes'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'functions'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, 'data', 'demo', 'tags', 'blocks'), { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 61, description: 'Legacy' } }));
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'noise', 'n.json'), JSON.stringify({ firstOctave: -6, amplitudes: [1, 1] }));
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'configured_feature', 'f.json'), JSON.stringify({ type: 'minecraft:simple_block', config: {} }));
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'worldgen', 'world_preset', 'p.json'), JSON.stringify({ dimensions: {} }));
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'recipes', 'r.json'), '{}');
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'functions', 'tick.mcfunction'), 'say hi\n');
  fs.writeFileSync(path.join(legacyDir, 'data', 'demo', 'tags', 'blocks', 'b.json'), '{"values":[]}');

  const legacyInfo = inspectDataPack(legacyDir);
  assert.equal(legacyInfo.schemaEra, '26.2-or-earlier');
  assert.equal(legacyInfo.needsWorldgenUpgrade, true);
  assert.equal(legacyInfo.license.tier, 'unknown');
  assert.deepEqual(legacyInfo.worldPresets, ['data/demo/worldgen/world_preset/p.json']);
  assert.ok(legacyInfo.worldgenRenamesNeeded.includes('configured_feature -> feature'));
  assert.ok(legacyInfo.pluralRenamesNeeded.includes('recipes -> recipe'));
  assert.ok(legacyInfo.pluralRenamesNeeded.includes('functions -> function'));
  assert.ok(legacyInfo.pluralRenamesNeeded.includes('tags/blocks -> tags/block'));
  assert.deepEqual(legacyInfo.mcfunctions, ['data/demo/functions/tick.mcfunction']);
  const legacyClass = classifyDataPack(legacyInfo);
  assert.equal(legacyClass.label, 'Partly');

  // Zip archive inspection
  const zipPath = path.join(dir, 'sample-dp.zip');
  makeZip(zipPath, [
    { name: 'pack.mcmeta', data: Buffer.from(JSON.stringify({ pack: { pack_format: 121, description: 'Zip DP' } })) },
    { name: 'LICENSE', data: Buffer.from('All Rights Reserved') },
    { name: 'data/zpack/recipe/item.json', data: Buffer.from('{}') },
  ]);
  const zipInfo = inspectDataPack(zipPath);
  assert.equal(zipInfo.source.type, 'zip');
  assert.equal(zipInfo.license.tier, 'all-rights-reserved');
  assert.deepEqual(zipInfo.namespaces, ['zpack']);

  // Missing pack.mcmeta -> Doesn't-run
  const emptyDir = path.join(dir, 'empty-pack');
  fs.mkdirSync(emptyDir);
  const emptyInfo = inspectDataPack(emptyDir);
  assert.equal(classifyDataPack(emptyInfo).label, "Doesn't-run");
});

test('probeHorizonEnv and runHorizonDatapackUpgrade handle horizon-port-pack-cli blocked, passed, and failed (#216)', (t) => {
  const dir = tempDir(t);
  const inputDir = path.join(dir, 'in-dp');
  const outDir = path.join(dir, 'out-dp');
  fs.mkdirSync(inputDir);

  // Blocked when missing
  const blocked = runHorizonDatapackUpgrade(inputDir, outDir, { env: { PATH: '' } });
  assert.equal(blocked.kind, DATAPACK_CLI_KIND);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.binary, null);

  if (process.platform !== 'win32') {
    const binDir = path.join(dir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const okBin = path.join(binDir, 'horizon-port-pack-cli');
    fs.writeFileSync(okBin, '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "horizon-port-pack-cli 0.1.0"; exit 0; fi\necho "upgraded $2 to $4"\nexit 0\n');
    fs.chmodSync(okBin, 0o755);

    const probe = probeHorizonEnv({ env: { PATH: binDir, HOME: dir } });
    assert.equal(probe.datapackTools.horizonPortPackCli.available, true);
    assert.equal(probe.datapackTools.horizonPortPackCli.version, 'horizon-port-pack-cli 0.1.0');

    const passed = runHorizonDatapackUpgrade(inputDir, outDir, { binary: okBin });
    assert.equal(passed.status, 'passed');
    assert.equal(passed.exitCode, 0);
    assert.ok(!passed.stdout.includes(inputDir));
    assert.ok(passed.stdout.includes('<input>'));
    assert.ok(passed.stdout.includes('<out>'));

    const failBin = path.join(binDir, 'horizon-port-pack-cli-fail');
    fs.writeFileSync(failBin, '#!/bin/sh\necho "bad input" >&2\nexit 2\n');
    fs.chmodSync(failBin, 0o755);
    const failed = runHorizonDatapackUpgrade(inputDir, outDir, { binary: failBin });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.exitCode, 2);
  }
});

test('upgradeNoiseJson converts NormalNoise parity math and flags >32 octaves and negative amplitudes (#217)', () => {
  const res = upgradeNoiseJson({ firstOctave: -6, amplitudes: [1.0, 0.5, 0.25] });
  assert.equal(res.status, 'rewritten');
  assert.equal(res.value.base_octave, -6);
  assert.equal(res.value.octave_count, 3);
  const expectedDev = 0.1 * (1 + 1 / 3);
  const valueFactor = (1 / 6) / expectedDev;
  assert.ok(Math.abs(res.value.base_amplitude - valueFactor * 1.0) < 1e-12);
  assert.deepEqual(res.value.amplitude_modifiers, [1.0, 0.5, 0.25]);
  // Invariant: base_amplitude * modifier[i] == valueFactor * amplitudes[i]
  for (let i = 0; i < 3; i += 1) {
    assert.ok(Math.abs(res.value.base_amplitude * res.value.amplitude_modifiers[i] - valueFactor * [1.0, 0.5, 0.25][i]) < 1e-12);
  }

  const tooMany = upgradeNoiseJson({ firstOctave: -4, amplitudes: new Array(33).fill(1) });
  assert.equal(tooMany.status, 'notFaithful');
  assert.ok(tooMany.notFaithful.some((m) => m.includes('32-octave')));

  const neg = upgradeNoiseJson({ firstOctave: -4, amplitudes: [1, -0.5] });
  assert.equal(neg.status, 'notFaithful');
  assert.ok(neg.notFaithful.some((m) => m.includes('negative amplitude')));

  const already = upgradeNoiseJson(res.value);
  assert.equal(already.status, 'leftAsIs');
});

test('upgradeDensityFunctionJson handles all 26.2 -> 26.3 density rewrites and notFaithful cases (#217)', () => {
  assert.equal(upgradeDensityFunctionJson({ type: 'minecraft:constant', argument: 0.5 }).value, 0.5);
  assert.equal(upgradeDensityFunctionJson({ type: 'minecraft:end_islands' }).value.type, 'minecraft:end_outer_islands');

  const inv = upgradeDensityFunctionJson({ type: 'minecraft:invert', argument: { type: 'minecraft:constant', argument: 2 } });
  assert.deepEqual(inv.value, { type: 'minecraft:reciprocal', input: 2 });

  const add = upgradeDensityFunctionJson({
    type: 'minecraft:add',
    argument1: { type: 'minecraft:constant', argument: 1 },
    argument2: { type: 'minecraft:constant', argument: 2 },
  });
  assert.deepEqual(add.value, { type: 'minecraft:add', left: 1, right: 2 });

  const badGrad = upgradeDensityFunctionJson({
    type: 'minecraft:y_clamped_gradient',
    from_y: 64,
    to_y: 64,
    from_value: 0,
    to_value: 1,
  });
  assert.equal(badGrad.status, 'notFaithful');
  assert.equal(badGrad.value.type, 'minecraft:gradient');
  assert.equal(badGrad.value.axis, 'y');

  const shifted = upgradeDensityFunctionJson({
    type: 'minecraft:shifted_noise',
    noise: 'minecraft:temperature',
    xz_scale: 0.25,
    y_scale: 0,
    shift_x: { type: 'minecraft:shift_a', argument: 'minecraft:offset' },
    shift_y: 0,
    shift_z: { type: 'minecraft:shift_b', argument: 'minecraft:offset' },
  });
  assert.equal(shifted.value.type, 'minecraft:noise');
  assert.equal(shifted.value.shift_x.input, 'minecraft:offset');

  const flatY = upgradeDensityFunctionJson({
    type: 'minecraft:flat_cache',
    argument: { type: 'minecraft:y_clamped_gradient', from_y: 0, to_y: 128, from_value: 0, to_value: 1 },
  });
  assert.equal(flatY.value.type, 'minecraft:cache');
  assert.equal(flatY.value.input.type, 'minecraft:slice');
  assert.equal(flatY.value.input.at, 0);

  const c2dY = upgradeDensityFunctionJson({
    type: 'minecraft:cache_2d',
    argument: { type: 'minecraft:noise', noise: 'minecraft:n', xz_scale: 1, y_scale: 1 },
  });
  assert.equal(c2dY.status, 'notFaithful');
  assert.equal(c2dY.value.type, 'minecraft:cache');

  const interp = upgradeDensityFunctionJson({
    type: 'minecraft:interpolated',
    argument: { type: 'minecraft:constant', argument: 1 },
  }, { cellSizeXz: 8, cellSizeY: 16 });
  assert.deepEqual(interp.value, { type: 'minecraft:interpolated', cell_size_xz: 8, cell_size_y: 16, input: 1 });

  const custom = upgradeDensityFunctionJson({ type: 'mymod:custom_df', foo: 1 });
  assert.equal(custom.status, 'leftAsIs');
  assert.ok(custom.leftAsIs.some((m) => m.includes('mymod:custom_df')));
});

test('upgradeNoiseSettingsJson and upgradeDataPack upgrade router, aquifers, ore veins, and enforce licence gate (#217)', (t) => {
  const dir = tempDir(t);
  const res = upgradeNoiseSettingsJson({
    noise: { min_y: -64, height: 384, size_horizontal: 2, size_vertical: 4 },
    aquifers_enabled: true,
    ore_veins_enabled: true,
    noise_router: {
      final_density: { type: 'minecraft:interpolated', argument: { type: 'minecraft:constant', argument: 1 } },
      barrier: { type: 'minecraft:constant', argument: 0.1 },
      fluid_level_floodedness: { type: 'minecraft:constant', argument: 0.2 },
      fluid_level_spread: { type: 'minecraft:constant', argument: 0.3 },
      lava: { type: 'minecraft:constant', argument: 0.4 },
      preliminary_surface_level: { type: 'minecraft:constant', argument: 64 },
      vein_toggle: { type: 'minecraft:constant', argument: 0.5 },
      vein_ridged: { type: 'minecraft:constant', argument: 0.6 },
      vein_gap: { type: 'minecraft:constant', argument: 0.7 },
    },
    surface_rule: { type: 'minecraft:block', result_state: { Name: 'minecraft:stone' } },
    spawn_target: [{ temperature: [0, 1], depth: 0, offset: 0 }],
  });
  assert.equal(res.status, 'rewritten');
  assert.equal('size_horizontal' in res.value.noise, false);
  assert.equal('size_vertical' in res.value.noise, false);
  assert.equal(res.value.noise_router.final_density.type, 'minecraft:add');
  assert.equal(res.value.noise_router.final_density.right.type, 'minecraft:beardifier');
  assert.equal(res.value.noise_router.final_density.left.cell_size_xz, 8);
  assert.equal(res.value.noise_router.final_density.left.cell_size_y, 16);
  assert.equal(res.value.aquifers.enabled, true);
  assert.equal(res.value.aquifers.exclusion.conditions[0].value, -0.225);
  assert.equal(res.value.aquifers.exclusion.conditions[1].value, 0.9);
  assert.equal(res.value.noise_router.chunk_surface_level.cell_size_xz, 16);
  assert.equal(res.value.noise_router.chunk_surface_level.cell_size_y, 1);
  assert.equal(res.value.material_rule.type, 'minecraft:sequence');
  assert.equal(res.value.material_rule.sequence[0].vein, 'minecraft:copper');
  assert.equal(res.value.material_rule.sequence[1].vein, 'minecraft:iron');
  assert.equal('depth' in res.value.spawn_target[0], false);
  assert.equal('offset' in res.value.spawn_target[0], false);

  // Full upgradeDataPack determinism + ARR licence gate
  const dpIn = path.join(dir, 'dp-in');
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'noise'), { recursive: true });
  fs.writeFileSync(path.join(dpIn, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 61, description: 'Test' } }));
  fs.writeFileSync(path.join(dpIn, 'LICENSE'), 'MIT License');
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'noise', 'n.json'), JSON.stringify({ firstOctave: -5, amplitudes: [1, 0.5] }));

  const out1 = path.join(dir, 'out1');
  const out2 = path.join(dir, 'out2');
  const r1 = upgradeDataPack(dpIn, out1);
  const r2 = upgradeDataPack(dpIn, out2);
  assert.equal(r1.kind, DATAPACK_UPGRADE_KIND);
  assert.equal(r1.status, 'upgraded');
  assert.deepEqual(r1, r2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out1, 'pack.mcmeta'), 'utf8')).pack.pack_format, 121);
  assert.equal(upgradePackMcmetaJson({ pack: { pack_format: 121 } }).status, 'leftAsIs');

  const arrIn = path.join(dir, 'arr-in');
  fs.mkdirSync(path.join(arrIn, 'data', 'ex', 'recipe'), { recursive: true });
  fs.writeFileSync(path.join(arrIn, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 61 } }));
  fs.writeFileSync(path.join(arrIn, 'LICENSE'), 'All Rights Reserved');
  fs.writeFileSync(path.join(arrIn, 'data', 'ex', 'recipe', 'r.json'), '{}');
  const blocked = upgradeDataPack(arrIn, path.join(dir, 'arr-out'));
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.gate.allowed, false);
});

test('worldgen feature, carver, placed_feature, biome, structure, dimension_type, and block-state upgraders (#218)', (t) => {
  // Block states
  assert.deepEqual(
    upgradeBlockStateJson({ Name: 'minecraft:stone', Properties: { snowy: 'false' } }).value,
    { id: 'minecraft:stone', properties: { snowy: 'false' } },
  );
  assert.equal(upgradeBlockStateJson({ Name: 'minecraft:dirt' }).value, 'minecraft:dirt');

  // Carver: nether_cave -> cave + defaults + custom field warning
  const cave = upgradeCarverJson({
    type: 'minecraft:nether_cave',
    config: { lava_level: { above_bottom: 10 }, replaceable: '#minecraft:stone' },
  });
  assert.equal(cave.status, 'notFaithful');
  assert.equal(cave.value.type, 'minecraft:cave');
  assert.equal(cave.value.room_scale, 1.0);
  assert.equal(cave.value.thickness, 1.0);
  assert.ok(!('lava_level' in cave.value));
  assert.ok(!('replaceable' in cave.value));

  const canyon = upgradeCarverJson({ type: 'minecraft:canyon', config: { yScale: 0.5 } });
  assert.equal(canyon.status, 'rewritten');
  assert.equal(canyon.value.shape.y_scale, 0.5);
  assert.ok(!('yScale' in canyon.value));

  // Feature: simple_state_provider + composed feature notFaithful
  const feat = upgradeFeatureJson({
    type: 'minecraft:simple_block',
    config: { to_set: { type: 'minecraft:simple_state_provider', state: { Name: 'minecraft:oak_log', Properties: { axis: 'y' } } } },
  });
  assert.equal(feat.status, 'rewritten');
  assert.deepEqual(feat.value.to_set, { id: 'minecraft:oak_log', properties: { axis: 'y' } });

  const composed = upgradeFeatureJson({ type: 'minecraft:seagrass', config: { probability: 0.3 } });
  assert.equal(composed.status, 'notFaithful');
  assert.ok(composed.notFaithful.some((m) => m.includes('seagrass')));

  // Placed feature: random_offset -> offset
  const placed = upgradePlacedFeatureJson({
    feature: 'minecraft:oak',
    placement: [{ type: 'minecraft:random_offset', xz_spread: 2, y_spread: 1 }],
  });
  assert.equal(placed.status, 'rewritten');
  assert.deepEqual(placed.value.placement[0], { type: 'minecraft:offset', x: 2, y: 1, z: 2 });

  // Biome: empty spawner category preserved, default probability omitted
  const biomeDefault = upgradeBiomeJson({
    spawners: { monster: [], creature: [{ type: 'minecraft:sheep', weight: 12 }] },
    spawn_costs: {},
    creature_spawn_probability: 0.1,
  });
  assert.equal(biomeDefault.status, 'rewritten');
  assert.deepEqual(biomeDefault.value.attributes['minecraft:gameplay/natural_mob_spawns'].spawners.monster, []);
  assert.equal('creature_world_gen_spawn_probability' in biomeDefault.value.attributes, false);
  assert.ok(!('spawners' in biomeDefault.value));

  const biomeCustom = upgradeBiomeJson({ creature_spawn_probability: 0.25 });
  assert.equal(biomeCustom.value.attributes['minecraft:gameplay/creature_world_gen_spawn_probability'], 0.25);

  // Structure: minCount/maxCount -> count
  const structure = upgradeStructureJson({
    spawn_overrides: { monster: { bounding_box: 'piece', spawns: [{ type: 'minecraft:zombie', minCount: 1, maxCount: 3 }] } },
  });
  assert.equal(structure.status, 'rewritten');
  assert.deepEqual(structure.value.spawn_overrides.monster.spawns[0].count, [1, 3]);

  // Dimension type: bed_rule.explodes -> bed_rule.destroy_on_use
  const dimType = upgradeDimensionTypeJson({ bed_rule: { explodes: true } });
  assert.equal(dimType.status, 'rewritten');
  assert.equal(dimType.value.bed_rule.destroy_on_use, true);
  assert.ok(!('explodes' in dimType.value.bed_rule));

  // Full upgradeDataPack integration + DATAPACK_UPGRADE.md + plural renames
  const dir = tempDir(t);
  const dpIn = path.join(dir, 'full-dp');
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'configured_feature'), { recursive: true });
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'configured_carver'), { recursive: true });
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'world_preset'), { recursive: true });
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'recipes'), { recursive: true });
  fs.mkdirSync(path.join(dpIn, 'data', 'ex', 'tags', 'blocks'), { recursive: true });
  fs.writeFileSync(path.join(dpIn, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 61 } }));
  fs.writeFileSync(path.join(dpIn, 'LICENSE'), 'MIT License');
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'configured_feature', 'kelp.json'), JSON.stringify({ type: 'minecraft:kelp', config: {} }));
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'configured_carver', 'c.json'), JSON.stringify({ type: 'minecraft:canyon', config: { yScale: 0.4 } }));
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'worldgen', 'world_preset', 'wp.json'), '{}');
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'recipes', 'r.json'), '{}');
  fs.writeFileSync(path.join(dpIn, 'data', 'ex', 'tags', 'blocks', 'b.json'), '{"values":[]}');

  const outDir = path.join(dir, 'full-out');
  const res = upgradeDataPack(dpIn, outDir);
  assert.equal(res.status, 'upgraded');
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'ex', 'worldgen', 'feature', 'kelp.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'ex', 'worldgen', 'carver', 'c.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'ex', 'recipe', 'r.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'ex', 'tags', 'block', 'b.json')));
  assert.ok(!fs.existsSync(path.join(outDir, 'data', 'ex', 'worldgen', 'world_preset', 'wp.json')));
  assert.equal(res.summary.unsupported, 1);
  assert.equal(res.summary.notFaithful, 1);
  const md = fs.readFileSync(path.join(outDir, 'DATAPACK_UPGRADE.md'), 'utf8');
  assert.equal(md, renderDatapackUpgradeMarkdown(res));
  assert.ok(md.includes('world_preset'));
  assert.ok(md.includes('kelp'));
});

test('parseMcfunction, migrateMcfunction, and auditDataPackFunctions handle continuations, macros, execute chains, and dangling calls (#220)', (t) => {
  const sample = [
    '# Sample function',
    'execute as @a[tag=ready] at @s \\',
    '  run function demo:sub',
    '$tellraw @a {"text":"$(msg)"}',
    '/give @s minecraft:stick{CustomModelData:7,Unbreakable:1b}',
    'give @p minecraft:stone{CustomKey:"keep"}',
    'function #demo:missing_tag',
    'function demo:missing_fn',
    '',
  ].join('\n');

  const parsed1 = parseMcfunction(sample, 'data/demo/functions/tick.mcfunction');
  const parsed2 = parseMcfunction(sample, 'data/demo/functions/tick.mcfunction');
  assert.deepEqual(parsed1, parsed2);
  assert.equal(parsed1.commentCount, 1);
  assert.equal(parsed1.commandCount, 6);
  assert.equal(parsed1.macroCount, 1);
  assert.deepEqual(parsed1.macros[0].variables, ['msg']);
  assert.deepEqual(parsed1.commands[0].executeChain.subcommands, ['as', 'at']);
  assert.equal(parsed1.commands[0].executeChain.runCommand, 'function demo:sub');
  assert.ok(parsed1.selectors.includes('@a[tag=ready]'));
  assert.ok(parsed1.functionRefs.some((r) => r.id === 'demo:sub'));
  assert.ok(parsed1.tagRefs.some((r) => r.id === 'demo:missing_tag'));

  const migrated = migrateMcfunction(sample, 'data/demo/functions/tick.mcfunction');
  assert.equal(migrated.to, 'data/demo/function/tick.mcfunction');
  assert.equal(migrated.status, 'notFaithful');
  assert.ok(migrated.output.includes('give @s minecraft:stick[minecraft:custom_model_data={floats:[7]},minecraft:unbreakable={}]'));
  assert.ok(migrated.output.includes('give @p minecraft:stone{CustomKey:"keep"}'));
  assert.ok(migrated.manualReview.some((m) => m.code === 'dynamic-macro'));
  assert.ok(migrated.manualReview.some((m) => m.code === 'ambiguous-item-nbt'));

  const dir = tempDir(t);
  const inDir = path.join(dir, 'input');
  fs.mkdirSync(path.join(inDir, 'data', 'demo', 'functions'), { recursive: true });
  fs.mkdirSync(path.join(inDir, 'data', 'demo', 'tags', 'functions'), { recursive: true });
  fs.writeFileSync(path.join(inDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 61 } }));
  fs.writeFileSync(path.join(inDir, 'LICENSE'), 'MIT License');
  fs.writeFileSync(path.join(inDir, 'data', 'demo', 'functions', 'tick.mcfunction'), sample);
  fs.writeFileSync(path.join(inDir, 'data', 'demo', 'functions', 'sub.mcfunction'), 'say ok\n');
  fs.writeFileSync(path.join(inDir, 'data', 'demo', 'tags', 'functions', 'load.json'), '{"values":["demo:tick"]}');

  const audit1 = auditDataPackFunctions(inDir);
  const audit2 = auditDataPackFunctions(inDir);
  assert.deepEqual(audit1, audit2);
  assert.equal(audit1.kind, MCFUNCTION_AUDIT_KIND);
  assert.equal(audit1.summary.functionCount, 2);
  assert.equal(audit1.summary.legacyPathCount, 3);
  assert.equal(audit1.summary.danglingCallCount, 2);
  assert.ok(audit1.danglingCalls.some((d) => d.target === 'demo:missing_fn'));
  assert.ok(audit1.danglingCalls.some((d) => d.target === '#demo:missing_tag'));

  const outDir = path.join(dir, 'upgraded');
  const up = upgradeDataPack(inDir, outDir);
  assert.equal(up.status, 'upgraded');
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'demo', 'function', 'tick.mcfunction')));
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'demo', 'function', 'sub.mcfunction')));
  assert.ok(fs.existsSync(path.join(outDir, 'data', 'demo', 'tags', 'function', 'load.json')));
});

test('triageModpack detects and summarizes bundled datapacks/ deterministically (#221)', (t) => {
  const dir = tempDir(t);
  const dpDir = path.join(dir, 'overrides', 'datapacks', 'sample-dp');
  fs.mkdirSync(path.join(dpDir, 'data', 'demo', 'recipe'), { recursive: true });
  fs.writeFileSync(path.join(dpDir, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 121, description: 'Bundled DP' } }));
  fs.writeFileSync(path.join(dpDir, 'data', 'demo', 'recipe', 'r.json'), '{}');

  const first = triageModpack(dir);
  const second = triageModpack(dir);
  assert.deepEqual(first, second);
  assert.equal(first.datapacks.length, 1);
  assert.equal(first.datapacks[0].path, 'overrides/datapacks/sample-dp');
  assert.equal(first.datapacks[0].status, 'inspected');
  assert.equal(first.datapacks[0].packFormat, 121);
  assert.equal(first.datapacks[0].verdict, 'Works');
});

test('detectMinecraftEra classifies synthetic eras across 1.7.10 through 26.3 (#225)', () => {
  assert.equal(MC_ERA_SCHEMA_VERSION, 1);
  assert.deepEqual([...MC_ERAS], ['pre-1.6', '1.6-1.12.2', '1.13-1.16.5', '1.17-1.20.4', '1.20.5-1.20.6', '1.21-26.2', '26.3']);

  const cases = [
    { version: '1.7.10', expectedEra: '1.6-1.12.2', requiresUpgrade: true },
    { version: '1.12.2', expectedEra: '1.6-1.12.2', requiresUpgrade: true },
    { version: '1.16.5', expectedEra: '1.13-1.16.5', requiresUpgrade: true },
    { version: '1.20.4', expectedEra: '1.17-1.20.4', requiresUpgrade: true },
    { version: '1.20.6', expectedEra: '1.20.5-1.20.6', requiresUpgrade: true },
    { version: '1.21.1', expectedEra: '1.21-26.2', requiresUpgrade: false },
    { version: '26.3', expectedEra: '26.3', requiresUpgrade: false },
  ];

  for (const row of cases) {
    const detected = detectMinecraftEra({
      metadata: { dependencies: [{ id: 'minecraft', version: row.version }] },
    });
    assert.equal(detected.era, row.expectedEra, `version ${row.version}`);
    assert.equal(detected.confidence, 'declared');
    assert.equal(detected.requiresUpgrade, row.requiresUpgrade);
  }

  // Bytecode major version fallback when manifest omits minecraft version
  const fromBytecode = detectMinecraftEra({
    metadata: { dependencies: [] },
    classes: { bytecode: { classfileVersion: { min: 51, max: 52 }, packagePrefixes: ['cpw/mods/fml/'] } },
  });
  assert.equal(fromBytecode.era, '1.13-1.16.5');
  assert.equal(fromBytecode.confidence, 'inferred');

  // Snapshot labelled inferred, explicit fromMc overrides
  const snapshot = detectMinecraftEra({
    metadata: { dependencies: [{ id: 'minecraft', version: '24w14a' }] },
  });
  assert.equal(snapshot.confidence, 'inferred');
  const overridden = detectMinecraftEra(
    { metadata: { dependencies: [{ id: 'minecraft', version: '24w14a' }] } },
    { fromMc: '1.20.4' },
  );
  assert.equal(overridden.era, '1.17-1.20.4');
  assert.equal(overridden.confidence, 'explicit');
});

test('resolveTargetVersion honors explicit, latest-shared, and latest-stable-horizon (#225)', () => {
  assert.equal(isStableVersion('26.3'), true);
  assert.equal(isStableVersion('nightly-2026-12-13-7ec3f5b'), false);
  assert.equal(isStableVersion('1.21.4-pre1'), false);
  assert.ok(compareMcVersions('1.12.2', '1.20.4') < 0);
  assert.ok(compareMcVersions('1.21.1', '26.3') < 0);

  const explicit = resolveTargetVersion(['1.12.2'], ['1.21.1', '26.3'], { targetHorizon: '26.3' });
  assert.equal(explicit.reason, 'explicit');
  assert.equal(explicit.target, '26.3');

  const shared = resolveTargetVersion(['1.20.4', '1.21.1', '1.21.4'], ['1.21.1', '26.3', '26.4-nightly']);
  assert.equal(shared.reason, 'latest-shared');
  assert.equal(shared.target, '1.21.1');

  const fallback = resolveTargetVersion(['1.7.10', '1.12.2'], ['1.21.1', '26.3', 'nightly-2026-12-13-7ec3f5b', '26.4-snapshot']);
  assert.equal(fallback.reason, 'latest-stable-horizon');
  assert.equal(fallback.target, '26.3');
  assert.equal(fallback.isStable, true);
});

test('planVersionUpgradeHops emits deterministic ordered hops and advisories (#225)', () => {
  const era112 = detectMinecraftEra({ metadata: { dependencies: [{ id: 'minecraft', version: '1.12.2' }] } });
  const target = resolveTargetVersion(['1.12.2'], ['26.3']);
  const planA = planVersionUpgradeHops(era112, target);
  const planB = planVersionUpgradeHops(era112, target);
  assert.deepEqual(planA, planB);
  assert.deepEqual(planA.hops.map((h) => h.id), [
    'flattening-1.13',
    'worldgen-api-1.17-1.20',
    'data-components-1.20.5',
    'plural-folders-1.21',
    'horizon-target',
  ]);
  assert.ok(planA.advisories.length >= 4);

  const era1204 = detectMinecraftEra({ metadata: { dependencies: [{ id: 'minecraft', version: '1.20.4' }] } });
  const plan1204 = planVersionUpgradeHops(era1204, target);
  assert.deepEqual(plan1204.hops.map((h) => h.id), [
    'data-components-1.20.5',
    'plural-folders-1.21',
    'horizon-target',
  ]);
});

test('inspectMod records bytecode classfileVersion min/max on synthetic jar (#225)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-225-jar-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jarPath = path.join(dir, 'legacy-1.12.2.jar');
  const buildClass = (majorVersion) => {
    const buf = Buffer.alloc(10);
    buf.writeUInt32BE(0xcafebabe, 0);
    buf.writeUInt16BE(0, 4);
    buf.writeUInt16BE(majorVersion, 6);
    buf.writeUInt16BE(1, 8);
    return buf;
  };
  const entries = [
    { name: 'META-INF/mods.toml', data: Buffer.from('[[mods]]\nmodId="legacy"\nversion="1.0.0"\n') },
    { name: 'com/example/Old.class', data: buildClass(52) },
    { name: 'com/example/Older.class', data: buildClass(51) },
  ];
  makeZip(jarPath, entries);

  const inspection = inspectMod(jarPath);
  assert.deepEqual(inspection.classes.bytecode.classfileVersion, { min: 51, max: 52 });
});

test('mappings-parser parses SRG, TSRG, Tiny v1/v2, ProGuard, and MCP CSV deterministically (#226)', () => {
  assert.equal(MAPPINGS_PARSER_SCHEMA_VERSION, 1);

  const srg = parseSrgMappings([
    'CL: net/minecraft/block/Block net/minecraft/world/level/block/Block',
    'FD: net/minecraft/block/Block/field_149758_A net/minecraft/block/Block/lightOpacity',
    'MD: net/minecraft/block/Block/func_149688_o (Lnet/minecraft/state/IBlockState;)Lnet/minecraft/Material; net/minecraft/block/Block/getMaterial (Lnet/minecraft/state/IBlockState;)Lnet/minecraft/Material;',
  ].join('\n'));
  assert.equal(srg.provenance, MAPPING_PROVENANCE_TAGS.srg);
  assert.equal(srg.classes['net/minecraft/block/Block'], 'net/minecraft/world/level/block/Block');
  assert.equal(srg.fields.field_149758_A, 'lightOpacity');
  assert.equal(srg.methods.func_149688_o, 'getMaterial');

  const tsrg = parseTsrgMappings([
    'abc net/minecraft/world/World',
    '\tfield_100 ticks',
    '\tfunc_200 ()V tickWorld',
  ].join('\n'));
  assert.equal(tsrg.provenance, MAPPING_PROVENANCE_TAGS.tsrg);
  assert.equal(tsrg.classes.abc, 'net/minecraft/world/World');
  assert.equal(tsrg.fields.field_100, 'ticks');
  assert.equal(tsrg.methods.func_200, 'tickWorld');

  const tiny2 = parseTinyMappings([
    'tiny\t2\t0\tintermediary\tnamed',
    'c\tnet/minecraft/class_1937\tnet/minecraft/world/World',
    '\tf\tI\tfield_9236\tisClient',
    '\tm\t()V\tmethod_8474\ttick',
  ].join('\n'));
  assert.equal(tiny2.provenance, MAPPING_PROVENANCE_TAGS.tiny);
  assert.equal(tiny2.classes['net/minecraft/class_1937'], 'net/minecraft/world/World');
  assert.equal(tiny2.fields.field_9236, 'isClient');
  assert.equal(tiny2.methods.method_8474, 'tick');

  const pg = parseProguardMappings([
    'net.minecraft.world.World -> xyz:',
    '    int tickCount -> a',
    '    void tick() -> b',
  ].join('\n'));
  assert.equal(pg.provenance, MAPPING_PROVENANCE_TAGS.proguard);
  assert.equal(pg.classes.xyz, 'net/minecraft/world/World');
  assert.equal(pg.fields.a, 'tickCount');
  assert.equal(pg.methods.b, 'tick');

  const mcpMethods = parseMcpCsvMappings('searge,name,side,desc\nfunc_149688_o,getMaterial,2,Returns material', 'methods');
  const mcpFields = parseMcpCsvMappings('searge,name,side,desc\nfield_149758_A,lightOpacity,2,Light opacity', 'fields');
  const merged = mergeSymbolIndexes([mcpMethods, mcpFields]);
  assert.equal(merged.provenance, MAPPING_PROVENANCE_TAGS.mcp);

  const remapped = remapSourceSymbols('return this.func_149688_o(field_149758_A);', merged);
  assert.equal(remapped.sourceText, 'return this.getMaterial(lightOpacity);');
  assert.equal(remapped.replacements, 2);
  assert.equal(remapped.diagnostics.length, 0);

  // Ambiguous collision is reported rather than guessed
  const colliding = mergeSymbolIndexes([
    parseMcpCsvMappings('searge,name,side,desc\nfunc_dup,alpha,2,', 'methods'),
    parseMcpCsvMappings('searge,name,side,desc\nfunc_dup,beta,2,', 'methods'),
  ]);
  assert.equal(colliding.collisions.length, 1);
  const ambigRes = remapSourceSymbols('call(func_dup());', colliding);
  assert.equal(ambigRes.sourceText, 'call(func_dup());');
  assert.equal(ambigRes.diagnostics.length, 1);
  assert.equal(ambigRes.diagnostics[0].kind, 'ambiguous-symbol');
});

test('remapModJar supports SpecialSource backend and probeHorizonEnv detects specialSource (#226)', (t) => {
  assert.ok(REMAP_BACKENDS.includes('specialsource'));
  const dir = tempDir(t, 'mv-226-ss-');
  const jarPath = path.join(dir, 'mod.jar');
  const outPath = path.join(dir, 'mod-remapped.jar');
  const mapPath = path.join(dir, 'joined.srg');
  const ssJar = path.join(dir, 'SpecialSource-1.11.4.jar');
  const mockJava = path.join(dir, 'java');

  makeZip(jarPath, [{ name: 'META-INF/mods.toml', data: Buffer.from('[[mods]]\nmodId="legacy"\nversion="1.0.0"\n') }]);
  fs.writeFileSync(mapPath, 'CL: a b\n');
  fs.writeFileSync(ssJar, 'stub');

  const probe = probeHorizonEnv({
    env: { ...process.env, HORIZON_SPECIALSOURCE_JAR: ssJar, HORIZON_MAPPINGS_PATH: mapPath },
  });
  assert.equal(probe.decompile.jars.specialSource.exists, true);
  assert.equal(probe.decompile.jars.specialSource.backend, 'specialsource');
  assert.equal(probe.decompile.mappingsPath.exists, true);

  if (process.platform === 'win32') {
    t.skip('mock java script uses a POSIX shebang');
    return;
  }

  fs.writeFileSync(mockJava, `#!/bin/sh
OUT=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--out-jar" ]; then OUT="$2"; shift 2; else shift; fi
done
if [ -n "$OUT" ]; then cp "${jarPath}" "$OUT"; fi
exit 0
`);
  fs.chmodSync(mockJava, 0o755);

  const res = remapModJar(jarPath, outPath, {
    backend: 'specialsource',
    specialSourceJar: ssJar,
    mappings: mapPath,
    javaPath: mockJava,
  });
  assert.equal(res.status, 'remapped');
  assert.equal(res.backend, 'specialsource');
  assert.equal(fs.existsSync(outPath), true);
});

test('mc-upgrade-ids flattens pre-1.13 IDs, renames 1.14-1.20.6 IDs, and maps OreDictionary tags (#228)', () => {
  assert.equal(MC_ID_UPGRADE_SCHEMA_VERSION, 1);

  assert.equal(upgradeBlockId(35, 14).id, 'minecraft:red_wool');
  assert.equal(upgradeBlockId('minecraft:wool', 14).id, 'minecraft:red_wool');
  assert.equal(upgradeBlockId(17, 1).id, 'minecraft:spruce_log');
  assert.equal(upgradeBlockId(1, 2).id, 'minecraft:polished_granite');
  assert.equal(upgradeBlockId(52, null).id, 'minecraft:spawner');
  assert.equal(upgradeBlockId('minecraft:grass', null).id, 'minecraft:short_grass');

  assert.equal(upgradeItemId(351, 4).id, 'minecraft:lapis_lazuli');
  assert.equal(upgradeItemId('minecraft:scute', null).id, 'minecraft:turtle_scute');
  assert.equal(upgradeEntityId('minecraft:zombie_pigman').id, 'minecraft:zombified_piglin');
  assert.equal(upgradeBiomeId('minecraft:hell').id, 'minecraft:nether_wastes');

  // Wildcard metadata 32767 warns honestly
  const wildcard = upgradeItemId(35, 32767);
  assert.equal(wildcard.wildcard, true);
  assert.ok(wildcard.warnings.length > 0);

  // Unknown numeric ID fails cleanly without guessing
  const unknown = upgradeItemId(9999, 0);
  assert.equal(unknown.id, null);
  assert.equal(unknown.source, 'unknown-numeric');

  // Custom ID override takes precedence
  const overridden = upgradeItemId(4096, 0, { customIdMap: { '4096:0': 'mymod:custom_ingot' } });
  assert.equal(overridden.id, 'mymod:custom_ingot');
  assert.equal(overridden.source, 'custom-override');

  // OreDictionary -> c:/minecraft: convention tags
  assert.equal(upgradeOreDictToTag('ingotIron').tag, '#c:ingots/iron');
  assert.equal(upgradeOreDictToTag('plankWood').tag, '#minecraft:planks');
  assert.equal(upgradeOreDictToTag('dustRedstone').tag, '#c:dusts/redstone');
  assert.equal(upgradeOreDictToTag('unknownOreFoo').mapped, false);

  // Deterministic sorted map output
  const mapA = upgradeIdentifierMap([
    { kind: 'oredict', id: 'gemDiamond' },
    { kind: 'block', id: 35, meta: 14 },
  ]);
  const mapB = upgradeIdentifierMap([
    { kind: 'block', id: 35, meta: 14 },
    { kind: 'oredict', id: 'gemDiamond' },
  ]);
  assert.deepEqual(mapA, mapB);
});

test('mc-upgrade-data converts NBT to components, .lang to .json, recipes, and loot tables (#229)', (t) => {
  assert.equal(MC_DATA_UPGRADE_SCHEMA_VERSION, 1);

  const conv = convertItemNbtToComponents({
    display: { Name: '{"text":"Ruby Blade"}', Lore: ['{"text":"Sharp"}'] },
    Enchantments: [{ id: 'minecraft:sharpness', lvl: 5 }],
    Damage: 12,
    Unbreakable: 1,
    CustomModelData: 42,
    HideFlags: 3,
    MyModEnergy: 500,
  });
  assert.equal(conv.components['minecraft:custom_name'], '{"text":"Ruby Blade"}');
  assert.deepEqual(conv.components['minecraft:lore'], ['{"text":"Sharp"}']);
  assert.deepEqual(conv.components['minecraft:enchantments'], { levels: { 'minecraft:sharpness': 5 } });
  assert.equal(conv.components['minecraft:damage'], 12);
  assert.equal(conv.components['minecraft:custom_model_data'], 42);
  assert.deepEqual(conv.components['minecraft:custom_data'], { MyModEnergy: 500 });
  assert.deepEqual(conv.preservedCustomKeys, ['MyModEnergy']);
  assert.ok(conv.warnings.some((w) => w.includes('HideFlags')));

  const lang = upgradeLegacyLangFile('# comment\ntile.ruby_ore.name=Ruby Ore\nitem.ruby.name=Ruby\n', 'samplemod');
  assert.deepEqual(lang.entries, {
    'block.samplemod.ruby_ore': 'Ruby Ore',
    'item.samplemod.ruby': 'Ruby',
  });

  const recipe = upgradeLegacyRecipeJson({
    type: 'minecraft:crafting_shaped',
    key: { I: { type: 'forge:ore_dict', ore: 'ingotIron' }, W: { item: 'minecraft:wool', data: 14 } },
    result: { item: 'minecraft:scute', count: 2, nbt: { Damage: 1 } },
  });
  assert.deepEqual(recipe.recipe.key.I, { tag: 'c:ingots/iron' });
  assert.deepEqual(recipe.recipe.key.W, { item: 'minecraft:red_wool' });
  assert.equal(recipe.recipe.result.id, 'minecraft:turtle_scute');
  assert.equal(recipe.recipe.result.item, undefined);
  assert.equal(recipe.recipe.result.components['minecraft:damage'], 1);

  const loot = upgradeLegacyLootTableJson({
    pools: [{
      entries: [{
        type: 'item',
        name: 'minecraft:scute',
        functions: [
          { function: 'minecraft:set_nbt', tag: { CustomModelData: 7 } },
          { function: 'minecraft:set_data', data: 3 },
        ],
      }],
    }],
  });
  assert.equal(loot.lootTable.pools[0].entries[0].name, 'minecraft:turtle_scute');
  assert.equal(loot.lootTable.pools[0].entries[0].functions[0].function, 'minecraft:set_components');
  assert.equal(loot.lootTable.pools[0].entries[0].functions[0].components['minecraft:custom_model_data'], 7);
  assert.ok(loot.warnings.some((w) => w.includes('set_data')));

  const srcDir = tempDir(t, 'mv-229-src-');
  const outA = tempDir(t, 'mv-229-outA-');
  const outB = tempDir(t, 'mv-229-outB-');
  fs.mkdirSync(path.join(srcDir, 'assets', 'samplemod', 'lang'), { recursive: true });
  fs.mkdirSync(path.join(srcDir, 'data', 'samplemod', 'recipes'), { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'assets', 'samplemod', 'lang', 'en_US.lang'), 'item.ruby.name=Ruby\n');
  fs.writeFileSync(path.join(srcDir, 'data', 'samplemod', 'recipes', 'ruby.json'), JSON.stringify({ result: { item: 'minecraft:scute' } }));

  const resA = upgradeModDataTree(srcDir, outA, { force: true });
  const resB = upgradeModDataTree(srcDir, outB, { force: true });
  assert.deepEqual(resA, resB);
  assert.equal(fs.readFileSync(path.join(outA, 'assets/samplemod/lang/en_us.json'), 'utf8'),
    fs.readFileSync(path.join(outB, 'assets/samplemod/lang/en_us.json'), 'utf8'));
  assert.throws(() => upgradeModDataTree(srcDir, srcDir), /overlapping/);
});

test('mc-upgrade-api rewrites legacy 1.7.10-1.20.4 Java APIs and flags OpenGL/int-coord deltas (#230)', (t) => {
  assert.equal(MC_API_UPGRADE_SCHEMA_VERSION, 1);

  const sample1710 = [
    'import cpw.mods.fml.common.event.FMLInitializationEvent;',
    'import net.minecraft.world.World;',
    'import net.minecraft.tileentity.TileEntity;',
    'import net.minecraft.entity.player.EntityPlayer;',
    'public class OldMod {',
    '  public void init(FMLInitializationEvent e) {',
    '    GameRegistry.registerBlock(myBlock, "ruby");',
    '  }',
    '  public void tick(World world, EntityPlayer player, TileEntity te, ItemStack stack) {',
    '    if (stack == null) return;',
    '    world.getTileEntity(1, 2, 3);',
    '    GL11.glBegin(7);',
    '  }',
    '}',
  ].join('\n');

  const res = rewriteLegacyJavaSource(sample1710, { era: '1.6-1.12.2' });
  assert.ok(res.source.includes('import net.minecraft.world.level.Level;'));
  assert.ok(res.source.includes('import net.minecraft.world.level.block.entity.BlockEntity;'));
  assert.ok(res.source.includes('import net.minecraft.world.entity.player.Player;'));
  assert.ok(res.source.includes('public void tick(Level world, Player player, BlockEntity te, ItemStack stack)'));
  assert.ok(res.source.includes('// TODO(mc-upgrade:1.6-1.12.2) [opengl-immediate-mode]'));
  assert.equal(res.blockerCount, 1);
  assert.ok(res.deltas.some((d) => d.id === 'null-itemstack'));
  assert.ok(res.deltas.some((d) => d.id === 'game-registry-call'));
  assert.ok(res.deltas.some((d) => d.id === 'fml-lifecycle'));

  const dir = tempDir(t, 'mv-230-src-');
  fs.writeFileSync(path.join(dir, 'OldMod.java'), sample1710);
  const treeA = upgradeLegacyModSources(dir, { era: '1.6-1.12.2' });
  const treeB = upgradeLegacyModSources(dir, { era: '1.6-1.12.2' });
  assert.deepEqual(treeA, treeB);
  assert.ok(treeA.reportMarkdown.includes('# Historical Upgrade Report'));
  assert.ok(treeA.reportMarkdown.includes('`OldMod.java:12` (opengl-immediate-mode)'));
  assert.ok(!treeA.reportMarkdown.includes(dir));
});

test('mc-upgrade-handoff builds bounded UPGRADE_HANDOFF.json and tracks gap closure (#262)', (t) => {
  assert.equal(MC_UPGRADE_HANDOFF_SCHEMA_VERSION, 1);
  assert.equal(MC_UPGRADE_HANDOFF_KIND, 'horizon-port-mc-upgrade-handoff');

  const upgradeResult = {
    mod: { id: 'oldmod', licenseTier: 'all-rights-reserved' },
    era: { era: '1.6-1.12.2' },
    target: { target: '26.3' },
    dataUpgrade: { convertedFiles: [{ from: 'a.lang', to: 'a.json' }] },
    apiUpgrade: {
      files: [
        { file: 'Clean.java', deltaCount: 0 },
        { file: 'Render.java', deltaCount: 1 },
      ],
      deltas: [
        { file: 'Render.java', line: 10, id: 'opengl-immediate-mode', severity: 'blocker', message: 'GL11' },
      ],
    },
  };

  const handoff = buildHistoricalUpgradeHandoff(upgradeResult);
  assert.equal(handoff.cleanRoomRequired, true);
  assert.equal(handoff.completedFileCount, 2);
  assert.equal(handoff.items.length, 1);
  assert.equal(handoff.items[0].file, 'Render.java');
  assert.ok(handoff.items[0].horizonCandidates.includes('client_render_hooks'));
  assert.equal(handoff.truncatedCount, 0);

  // Byte budget truncation works deterministically
  const tiny = buildHistoricalUpgradeHandoff(upgradeResult, { maxBytes: 10 });
  assert.equal(tiny.items.length, 0);
  assert.equal(tiny.truncatedCount, 1);

  const ws = tempDir(t, 'mv-262-ws-');
  fs.writeFileSync(path.join(ws, 'Render.java'), '// TODO(mc-upgrade:1.6-1.12.2) [opengl-immediate-mode]\nGL11.glBegin(7);\n');
  const openProgress = evaluateHistoricalHandoffProgress(handoff, ws);
  assert.equal(openProgress.complete, false);
  assert.equal(openProgress.openCount, 1);

  fs.writeFileSync(path.join(ws, 'Render.java'), '// Reimplemented via Horizon client render hooks\n');
  const doneProgress = evaluateHistoricalHandoffProgress(handoff, ws);
  assert.equal(doneProgress.complete, true);
  assert.equal(doneProgress.resolvedCount, 1);
});







