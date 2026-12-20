// Barrel for the internal modules under src/core/.
// CLI, MCP, tests and scripts import public symbols from here only, so the
// public API of src/core.mjs is unchanged by the split.

export { RESULT_SCHEMA_VERSION, INSPECTION_KIND, CLASSIFICATION_KIND, EXTRACTION_KIND, PARITY_COMPARISON_KIND, SEARCH_KIND, readText, readJson, exists, comparePaths, walkFiles, toPosix, relative, copyTree } from './core/shared.mjs';
export { ARCHIVE_LIMITS, NESTED_ARCHIVE_MAX_DEPTH, materialize } from './core/archive.mjs';
export { parseTomlLite } from './core/toml.mjs';
export { resourceRoot, readModMetadata, classifyLicense, readMixinConfigs, scanContent, LIBRARY_PACKAGE_PREFIXES, isLibraryPackage, scanClasses, scanSource, inspectMod } from './core/inspect.mjs';
export { listApiMappings, listHookCatalog, listHookMappings, hookMappingSource, matchHooksByCounterpart, mapJavaToHorizon, classifyInspection, classifyMod } from './core/mapping.mjs';
export { portablePathProblem, buildSourceInventory, extractMod } from './core/extract.mjs';
export { planDigest, validateParityPlan, createParityPlan, planToJson, parityPlanToText, EVIDENCE_AUTHORITIES, parseEvidenceText, compareParity, compareParityToText, buildReport, renderReport, reportMod } from './core/parity.mjs';
export { ONLINE_SOURCES, searchRegistryOnline, searchRegistry, searchRegistryToText } from './core/search.mjs';
export { resolveDataHome, ENV_PROBE_SCHEMA_VERSION, VINEFLOWER_MIN_JAVA_MAJOR, parseJavaVersion, probeHorizonEnv, probeHorizonEnvToText } from './core/env.mjs';
export { BUILD_EVIDENCE_SCHEMA_VERSION, BUILD_EVIDENCE_KIND, BUILD_ACTIONS, BUILD_STATUSES, BUILD_OUTPUT_LIMITS, LAUNCHER_EVIDENCE_KIND, LAUNCHER_ACTIONS, runHorizonModCommand, runHorizonLauncherCommand, buildEvidenceToText } from './core/build.mjs';
export { HMOD_LAYOUT_SCHEMA_VERSION, HMOD_LAYOUT_KIND, HMOD_ID_PATTERN, HMOD_ICON_LIMITS, HMOD_LAYOUT_LIMITS, hmodInstallTarget, validateHmodLayout, hmodLayoutToText } from './core/hmod.mjs';
export { WASM_SECTION_NAMES, readWasmSections, wasmInventoryToText } from './core/wasm.mjs';
export { MODPACK_TRIAGE_SCHEMA_VERSION, MODPACK_TRIAGE_KIND, triageModpack, modpackTriageToMarkdown } from './core/modpack.mjs';
export { SCAFFOLD_SCHEMA_VERSION, SCAFFOLD_KIND, SCAFFOLD_KINDS, scaffoldPort, scaffoldToText } from './core/scaffold.mjs';
export { DATA_MIGRATION_SCHEMA_VERSION, DATA_MIGRATION_KIND, DATA_MIGRATION_RULES, migrateData, dataMigrationToText } from './core/data-migration.mjs';
export { AST_IR_SCHEMA_VERSION, PARSER_BACKENDS, TREE_SITTER_LIMITS, tokenizeModSource, parseGenericType, runTreeSitterAdapter, parseModSourceFile, mapTypeToRust, translateSimpleExpression } from './core/java-ast.mjs';
export { SYMBOL_TABLE_SCHEMA_VERSION, KNOWN_EXTERNAL_TYPES, buildSymbolTable, resolveSymbol, classifyInheritance } from './core/symbol-table.mjs';
export { translateExpression, translateMethodBody, renderPojoImplRs, estimateStatementsTokenSavings } from './core/rust-codegen.mjs';
export { REGISTRY_LOWERING_SCHEMA_VERSION, REGISTRY_FOLDER_MAP, PART_BEHAVIOR_METHODS, parsePropertiesBuilder, extractRegistryEntries, extractClassOverrides, renderContentJson, renderPartRs, renderRegistriesWithPartsRs, lowerRegistries } from './core/lower-registries.mjs';
export { API_LOWERING_SCHEMA_VERSION, extractConfigSchemas, renderLoweredConfigRs, extractNetworkingPayloads, renderLoweredNetworkingRs, extractBrigadierCommands, renderLoweredCommandsRs, extractKeyMappings, renderLoweredKeybindsRs, lowerApis } from './core/lower-apis.mjs';
export { MIXIN_LOWERING_SCHEMA_VERSION, MIXIN_KIND_TO_NATIVE_CANDIDATE, lookupHookInCatalog, parseDetailedMixins, resolveHookForDetailedMixin, nativeCandidateKind, validateNativeMixinSection, renderCandidateNativeMixinsToml, renderMixinConversionTableMd, renderMixinHelpersRs, lowerMixins } from './core/lower-mixins.mjs';
export { TRANSPILE_SCHEMA_VERSION, TRANSPILE_KIND, TRANSPILE_GATE_KIND, DECOMPILE_GATE_KIND, DECOMPILE_PROVENANCE_TAG, TRANSPILE_USAGES, TRANSPILE_TARGETS, TRANSPILE_MODES, RESTRICTIVE_LICENSE_TIERS, RESPONSIBILITY_DISCLAIMER, DECOMPILE_RESPONSIBILITY_DISCLAIMER, PRIVATE_ONLY_DISCLAIMER, TRANSPILE_AID_SUMMARY, DECOMPILE_AID_SUMMARY, evaluateTranspileGate, evaluateDecompileGate, transpileMod, transpileToText } from './core/transpile.mjs';
export { DECOMPILE_SCHEMA_VERSION, DECOMPILE_KIND, DECOMPILE_BACKENDS, DECOMPILE_LIMITS, decompileMod, decompileToText } from './core/decompile.mjs';
export { REMAP_SCHEMA_VERSION, REMAP_KIND, REMAP_BACKENDS, REMAP_LIMITS, detectObfuscationNamespace, remapModJar } from './core/remap.mjs';
export { COMPILE_FIX_SCHEMA_VERSION, COMPILE_FIX_KIND, COMPILE_FIX_DEFAULTS, EXCLUDED_AUTOFIX_CODES, HANDOFF_SCHEMA_VERSION, HANDOFF_KIND, applyRustDiagnosticFixes, buildAgentHandoff } from './core/compile-fix.mjs';
export { AUTO_PORT_SCHEMA_VERSION, AUTO_PORT_KIND, AUTO_PORT_MODPACK_KIND, autoPortMod, autoPortModpack, autoPortToText } from './core/auto-port.mjs';
export { SHADER_INSPECTION_SCHEMA_VERSION, SHADER_INSPECTION_KIND, SHADER_CLASSIFICATION_KIND, SHADER_INCLUDE_MAX_DEPTH, inspectShaderPack, classifyShaderPack } from './core/shader-inspect.mjs';
export { HSHADER_LAYOUT_SCHEMA_VERSION, HSHADER_LAYOUT_KIND, HSHADER_ID_PATTERN, HSHADER_COMMAND_KIND, HSHADER_COMMAND_ACTIONS, HSHADER_LIMITS, validateHshaderLayout, hshaderLayoutToText, runHorizonShaderCommand } from './core/hshader.mjs';
export { SHADER_PREPROCESS_SCHEMA_VERSION, sanitizeWgslOptionId, sanitizePackId, expandShaderIncludes, evaluatePreprocessorConditionals, parseLangFile, extractShaderOptions, parseBlockProperties, convertShaderPropertiesToManifest } from './core/shader-preprocess.mjs';
export { SHADER_CONVERT_SCHEMA_VERSION, SHADER_CONVERT_KIND, IRIS_UNIFORM_TO_HORIZON, IRIS_PROGRAM_TO_STAGE, mapIrisProgramToStage, translateGlslToHorizonWgsl, runOptionalNagaBackend, convertShaderPack, createShaderParityPlan } from './core/shader-convert.mjs';
export { RESOURCEPACK_SCHEMA_VERSION, RESOURCEPACK_INSPECTION_KIND, RESOURCEPACK_CLASSIFICATION_KIND, RESOURCEPACK_BUDGET_KIND, RESOURCEPACK_LIMITS, VANILLA_ASSET_CATEGORIES, POLYTONE_FEATURES, SUPPORTED_CORE_SHADERS, HORIZON_RESOURCEPACK_COMPATIBILITY, inspectResourcePack, classifyResourcePack, checkResourcePackPath, readPngDimensions, readOggVorbisInfo, validateResourcePackBudgets } from './core/resourcepack.mjs';
export { RESOURCEPACK_MIGRATION_SCHEMA_VERSION, RESOURCEPACK_MIGRATION_KIND, DEFAULT_TARGET_PACK_FORMAT, migrateResourcePack, resourcepackMigrationToText, createResourcePackParityPlan } from './core/resourcepack-migrate.mjs';
export { RESOURCEPACK_SHADER_AUDIT_SCHEMA_VERSION, RESOURCEPACK_SHADER_AUDIT_KIND, auditResourcePackShaders } from './core/resourcepack-shaders.mjs';
export { DATAPACK_SCHEMA_VERSION, DATAPACK_INSPECTION_KIND, DATAPACK_CLASSIFICATION_KIND, DATAPACK_CLI_KIND, DATAPACK_TARGET_PACK_FORMAT, DATAPACK_WORLDGEN_CATEGORIES, DATAPACK_GAMEPLAY_CATEGORIES, DATAPACK_PLURAL_RENAMES, DATAPACK_TAG_PLURAL_RENAMES, inspectDataPack, classifyDataPack, runHorizonDatapackUpgrade } from './core/datapack.mjs';
export { DATAPACK_UPGRADE_SCHEMA_VERSION, DATAPACK_UPGRADE_KIND, MAX_NORMAL_NOISE_OCTAVES, COMPOSED_REMOVED_FEATURE_TYPES, upgradePackMcmetaJson, upgradeNoiseJson, upgradeDensityFunctionJson, upgradeNoiseSettingsJson, upgradeBlockStateJson, upgradeCarverJson, upgradeFeatureJson, upgradePlacedFeatureJson, upgradeBiomeJson, upgradeStructureJson, upgradeDimensionTypeJson, renderDatapackUpgradeMarkdown, upgradeDataPack } from './core/datapack-upgrade.mjs';
export { MCFUNCTION_SCHEMA_VERSION, MCFUNCTION_AUDIT_KIND, parseMcfunction, migrateMcfunction, auditDataPackFunctions } from './core/mcfunction.mjs';
export { DATAPACK_PACKAGE_KIND, DATAPACK_PARITY_PLAN_KIND, packageDataPackAsHmod, createDataPackParityPlan, datapackUpgradeToText } from './core/datapack-package.mjs';
export { MC_ERA_SCHEMA_VERSION, MC_ERAS, DEFAULT_TARGET_HORIZON_VERSIONS, isStableVersion, parseMcVersion, compareMcVersions, eraForVersion, detectMinecraftEra, resolveTargetVersion, planVersionUpgradeHops } from './core/mc-version.mjs';
export { MAPPINGS_PARSER_SCHEMA_VERSION, MAPPING_PROVENANCE_TAGS, parseSrgMappings, parseTsrgMappings, parseTinyMappings, parseProguardMappings, parseMcpCsvMappings, mergeSymbolIndexes, parseMappingsFile, remapSourceSymbols } from './core/mappings-parser.mjs';
export { MC_ID_UPGRADE_SCHEMA_VERSION, upgradeBlockId, upgradeItemId, upgradeEntityId, upgradeBiomeId, upgradeOreDictToTag, upgradeIdentifierMap } from './core/mc-upgrade-ids.mjs';
export { MC_DATA_UPGRADE_SCHEMA_VERSION, convertItemNbtToComponents, upgradeLegacyLangFile, upgradeLegacyRecipeJson, upgradeLegacyLootTableJson, upgradeModDataTree } from './core/mc-upgrade-data.mjs';
export { MC_API_UPGRADE_SCHEMA_VERSION, rewriteLegacyJavaSource, renderUpgradeReportMarkdown, upgradeLegacyModSources } from './core/mc-upgrade-api.mjs';
export { MC_UPGRADE_SCHEMA_VERSION, MC_UPGRADE_KIND, upgradeHistoricalMod, upgradeHistoricalModToText } from './core/mc-upgrade.mjs';
export { MC_UPGRADE_HANDOFF_SCHEMA_VERSION, MC_UPGRADE_HANDOFF_KIND, DEFAULT_HANDOFF_BYTE_BUDGET, buildHistoricalUpgradeHandoff, evaluateHistoricalHandoffProgress } from './core/mc-upgrade-handoff.mjs';
export { HMOD_UPGRADE_AUDIT_SCHEMA_VERSION, HMOD_UPGRADE_AUDIT_KIND, SURFACE_DIFF_KIND, SURFACE_COMMAND_KIND, SUPPORTED_SURFACE_SCHEMA_VERSIONS, RETIRED_HORIZON_FILES, diffHorizonSurfaces, runHorizonSurfaceCommand, auditHmodUpgrade } from './core/hmod-upgrade-audit.mjs';
