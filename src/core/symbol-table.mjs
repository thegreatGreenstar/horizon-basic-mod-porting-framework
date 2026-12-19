// Deterministic multi-file symbol table, import resolver, and inheritance graph.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import { comparePaths } from './shared.mjs';
import { toPascalCase, toScreamingSnake, toSnakeCase } from './java-ast.mjs';

export const SYMBOL_TABLE_SCHEMA_VERSION = 1;

// Curated Minecraft / Fabric / NeoForge base types mapped to Horizon Part / entrypoint hints.
// Unknown external types are tagged 'external-unresolved' rather than guessed.
export const KNOWN_EXTERNAL_TYPES = Object.freeze({
  Block: Object.freeze({ fqn: 'net.minecraft.world.level.block.Block', horizonPart: 'BlockPart', category: 'block' }),
  BaseEntityBlock: Object.freeze({ fqn: 'net.minecraft.world.level.block.BaseEntityBlock', horizonPart: 'BlockPart', category: 'block' }),
  Item: Object.freeze({ fqn: 'net.minecraft.world.item.Item', horizonPart: 'ItemPart', category: 'item' }),
  BlockItem: Object.freeze({ fqn: 'net.minecraft.world.item.BlockItem', horizonPart: 'ItemPart', category: 'item' }),
  BlockEntity: Object.freeze({ fqn: 'net.minecraft.world.level.block.entity.BlockEntity', horizonPart: 'BlockEntityPart', category: 'block_entity' }),
  AbstractContainerMenu: Object.freeze({ fqn: 'net.minecraft.world.inventory.AbstractContainerMenu', horizonPart: 'MenuPart', category: 'menu' }),
  Fluid: Object.freeze({ fqn: 'net.minecraft.world.level.material.Fluid', horizonPart: 'FluidPart', category: 'fluid' }),
  FlowingFluid: Object.freeze({ fqn: 'net.minecraft.world.level.material.FlowingFluid', horizonPart: 'FluidPart', category: 'fluid' }),
  Entity: Object.freeze({ fqn: 'net.minecraft.world.entity.Entity', horizonPart: 'EntityPart', category: 'entity' }),
  LivingEntity: Object.freeze({ fqn: 'net.minecraft.world.entity.LivingEntity', horizonPart: 'EntityPart', category: 'entity' }),
  Mob: Object.freeze({ fqn: 'net.minecraft.world.entity.Mob', horizonPart: 'EntityPart', category: 'entity' }),
  Screen: Object.freeze({ fqn: 'net.minecraft.client.gui.screens.Screen', horizonPart: 'Screen', category: 'screen' }),
  SimpleConfig: Object.freeze({ fqn: 'SimpleConfig', horizonPart: 'Config', category: 'config' }),
  ModInitializer: Object.freeze({ fqn: 'net.fabricmc.api.ModInitializer', horizonPart: 'ModEntrypoint', category: 'entrypoint' }),
  ClientModInitializer: Object.freeze({ fqn: 'net.fabricmc.api.ClientModInitializer', horizonPart: 'ClientEntrypoint', category: 'entrypoint' }),
  DedicatedServerModInitializer: Object.freeze({ fqn: 'net.fabricmc.api.DedicatedServerModInitializer', horizonPart: 'ServerEntrypoint', category: 'entrypoint' }),
});

function sortByKey(arr, keyFn) {
  return [...arr].sort((a, b) => comparePaths(keyFn(a), keyFn(b)));
}

function stripGenerics(raw) {
  return String(raw ?? '').trim().replace(/<.*>$/, '').replace(/\?$/, '').trim();
}

function simpleName(raw) {
  const clean = stripGenerics(raw);
  if (!clean) return '';
  const parts = clean.split('.');
  return parts[parts.length - 1];
}

function rustModuleForSymbolKind(kind) {
  switch (kind) {
    case 'constant':
      return 'crate::generated::constants';
    case 'enum':
    case 'record':
    case 'data class':
      return 'crate::generated::types';
    case 'method':
      return 'crate::generated::helpers';
    case 'config':
      return 'crate::generated::config';
    default:
      return 'crate::generated::types';
  }
}

function buildFqn(packageName, parentType, name) {
  const nested = parentType ? `${parentType}.${name}` : name;
  return packageName ? `${packageName}.${nested}` : nested;
}

function resolveBaseName(name, fileEntry, typeByFqn, typesBySimple) {
  const clean = stripGenerics(name);
  if (!clean) return null;

  // 1. Direct FQN match
  if (typeByFqn.has(clean)) return typeByFqn.get(clean);

  // 2. Explicit import match
  for (const imp of fileEntry.explicitImports) {
    if (imp === clean || imp.endsWith(`.${clean}`)) {
      if (typeByFqn.has(imp)) return typeByFqn.get(imp);
      const ext = KNOWN_EXTERNAL_TYPES[simpleName(imp)];
      if (ext) return { fqn: imp, external: true, ...ext };
      return { fqn: imp, external: true, status: 'external-unresolved', horizonPart: null, category: 'external' };
    }
  }

  // 3. Same-package match
  if (fileEntry.packageName) {
    const samePkg = `${fileEntry.packageName}.${clean}`;
    if (typeByFqn.has(samePkg)) return typeByFqn.get(samePkg);
  }

  // 4. Wildcard import match
  for (const imp of fileEntry.wildcardImports) {
    const candidate = `${imp}.${clean}`;
    if (typeByFqn.has(candidate)) return typeByFqn.get(candidate);
  }

  // 5. Unique local simple-name match
  const locals = typesBySimple.get(simpleName(clean));
  if (locals && locals.length === 1) return locals[0];

  // 6. Known external Minecraft/loader base type
  const known = KNOWN_EXTERNAL_TYPES[simpleName(clean)];
  if (known) return { fqn: known.fqn, external: true, ...known };

  return { fqn: clean, external: true, status: 'external-unresolved', horizonPart: null, category: 'external' };
}

/**
 * Walk a type's inheritance chain safely with cycle detection.
 */
export function classifyInheritance(fqn, table) {
  const start = table.types[fqn];
  if (!start) return { fqn, chain: [], cyclic: false, horizonParts: [] };

  const visited = new Set([fqn]);
  const queue = [...(start.extends ?? []), ...(start.implements ?? [])];
  const chain = [];
  const horizonParts = new Set();
  let cyclic = false;

  while (queue.length > 0) {
    const parentFqn = queue.shift();
    if (!parentFqn) continue;
    if (visited.has(parentFqn)) {
      if (parentFqn === fqn || chain.includes(parentFqn)) cyclic = true;
      continue;
    }
    visited.add(parentFqn);
    chain.push(parentFqn);

    const ext = KNOWN_EXTERNAL_TYPES[simpleName(parentFqn)];
    if (ext?.horizonPart) horizonParts.add(ext.horizonPart);

    const parent = table.types[parentFqn];
    if (parent && !parent.external) {
      for (const next of [...(parent.extends ?? []), ...(parent.implements ?? [])]) {
        queue.push(next);
      }
    }
  }

  return {
    fqn,
    chain: chain.sort(comparePaths),
    cyclic,
    horizonParts: [...horizonParts].sort(comparePaths),
  };
}

/**
 * Build a deterministic cross-file symbol table, import index, and inheritance graph
 * from parsed AST IR records produced by `parseModSourceFile()`.
 */
export function buildSymbolTable(parsedFiles) {
  const files = sortByKey(Array.isArray(parsedFiles) ? parsedFiles : [], (f) => f.file ?? '');
  const fileIndex = {};
  const typesMap = new Map();
  const typesBySimple = new Map();
  const constantsMap = new Map();
  const fieldsMap = new Map();
  const methodsMap = new Map();
  const symbolsBySimple = new Map();

  const registerSimple = (simple, entry) => {
    if (!symbolsBySimple.has(simple)) symbolsBySimple.set(simple, []);
    symbolsBySimple.get(simple).push(entry);
  };

  // Pass 1: index files, imports, types, enums, records, constants, fields, and methods.
  for (const parsed of files) {
    const relPath = parsed.file ?? '';
    const pkg = parsed.packageName ?? null;
    const allImports = [...new Set(parsed.imports ?? [])].sort(comparePaths);
    const explicitImports = allImports.filter((imp) => !imp.endsWith('.*'));
    const wildcardImports = allImports
      .filter((imp) => imp.endsWith('.*'))
      .map((imp) => imp.slice(0, -2));
    const staticImports = [...new Set(parsed.staticImports ?? [])].sort(comparePaths);

    const fileEntry = {
      file: relPath,
      language: parsed.language ?? 'java',
      packageName: pkg,
      explicitImports,
      wildcardImports,
      staticImports,
      declaredTypes: [],
    };
    fileIndex[relPath] = fileEntry;

    // Type declarations (from upgraded IR `types`, plus enums/records fallback if a synthetic record lacks `types`)
    const declaredTypes = [...(parsed.types ?? [])];
    const seenTypeNames = new Set(declaredTypes.map((t) => buildFqn(pkg, t.parentType ?? null, t.name)));
    for (const en of parsed.enums ?? []) {
      const fqn = buildFqn(pkg, null, en.name);
      if (!seenTypeNames.has(fqn)) {
        declaredTypes.push({ file: relPath, kind: 'enum', name: en.name, parentType: null, modifiers: [], annotations: [], extends: [], implements: [], line: 1 });
        seenTypeNames.add(fqn);
      }
    }
    for (const rec of parsed.records ?? []) {
      const fqn = buildFqn(pkg, null, rec.name);
      if (!seenTypeNames.has(fqn)) {
        declaredTypes.push({ file: relPath, kind: 'record', name: rec.name, parentType: null, modifiers: [], annotations: [], extends: [], implements: [], line: 1 });
        seenTypeNames.add(fqn);
      }
    }

    for (const decl of sortByKey(declaredTypes, (d) => `${d.parentType ?? ''}.${d.name}`)) {
      const fqn = buildFqn(pkg, decl.parentType ?? null, decl.name);
      const rustName = toPascalCase(decl.name);
      const rustPath = `${rustModuleForSymbolKind(decl.kind)}::${rustName}`;
      const record = {
        fqn,
        simpleName: decl.name,
        packageName: pkg,
        file: relPath,
        kind: decl.kind,
        parentType: decl.parentType ?? null,
        modifiers: [...(decl.modifiers ?? [])].sort(comparePaths),
        annotations: [...(decl.annotations ?? [])].sort(comparePaths),
        rawExtends: [...(decl.extends ?? [])],
        rawImplements: [...(decl.implements ?? [])],
        extends: [],
        implements: [],
        rustName,
        rustPath,
        external: false,
      };
      typesMap.set(fqn, record);
      fileEntry.declaredTypes.push(fqn);
      if (!typesBySimple.has(decl.name)) typesBySimple.set(decl.name, []);
      typesBySimple.get(decl.name).push(record);
      registerSimple(decl.name, { kind: decl.kind, fqn, rustPath, file: relPath, ownerType: null });
    }

    const ownerName = fileEntry.declaredTypes[0] ? simpleName(fileEntry.declaredTypes[0]) : null;
    for (const c of sortByKey(parsed.constants ?? [], (x) => x.originalName)) {
      const ownerFqn = fileEntry.declaredTypes[0] ?? (pkg ? `${pkg}.${relPath}` : relPath);
      const fqn = `${ownerFqn}.${c.originalName}`;
      const rustName = c.rustName ?? toScreamingSnake(c.originalName);
      const rustPath = `crate::generated::constants::${rustName}`;
      const entry = {
        fqn,
        simpleName: c.originalName,
        ownerType: ownerName,
        ownerFqn,
        file: relPath,
        rawType: c.rawType,
        rustType: c.rustType,
        rustName,
        rustPath,
        kind: 'constant',
      };
      constantsMap.set(fqn, entry);
      registerSimple(c.originalName, entry);
      if (ownerName) registerSimple(`${ownerName}.${c.originalName}`, entry);
    }

    for (const f of sortByKey(parsed.fields ?? [], (x) => x.originalName)) {
      const ownerFqn = fileEntry.declaredTypes[0] ?? (pkg ? `${pkg}.${relPath}` : relPath);
      const fqn = `${ownerFqn}.${f.originalName}`;
      const rustName = f.rustName ?? toSnakeCase(f.originalName);
      const rustPath = `crate::generated::config::${rustName}`;
      const entry = {
        fqn,
        simpleName: f.originalName,
        ownerType: ownerName,
        ownerFqn,
        file: relPath,
        rawType: f.rawType,
        rustType: f.rustType,
        rustName,
        rustPath,
        kind: 'field',
      };
      fieldsMap.set(fqn, entry);
      registerSimple(f.originalName, entry);
      if (ownerName) registerSimple(`${ownerName}.${f.originalName}`, entry);
    }

    for (const m of sortByKey(parsed.methods ?? [], (x) => x.originalName)) {
      const ownerFqn = fileEntry.declaredTypes[0] ?? (pkg ? `${pkg}.${relPath}` : relPath);
      const fqn = `${ownerFqn}.${m.originalName}`;
      const rustName = m.rustName ?? toSnakeCase(m.originalName);
      const rustPath = `crate::generated::helpers::${rustName}`;
      const entry = {
        fqn,
        simpleName: m.originalName,
        ownerType: ownerName,
        ownerFqn,
        file: relPath,
        isStatic: Boolean(m.isStatic),
        params: (m.params ?? []).map((p) => ({ name: p.originalName, rawType: p.rawType, rustType: p.rustType })),
        returnType: m.returnType,
        transpiled: Boolean(m.transpiled),
        rustName,
        rustPath,
        kind: 'method',
      };
      methodsMap.set(fqn, entry);
      registerSimple(m.originalName, entry);
      if (ownerName) registerSimple(`${ownerName}.${m.originalName}`, entry);
    }
  }

  // Pass 2: resolve inheritance links and detect Horizon part subclasses.
  const sortedTypeFqns = [...typesMap.keys()].sort(comparePaths);
  const sortedTypes = {};
  for (const fqn of sortedTypeFqns) {
    const rec = typesMap.get(fqn);
    const fileEntry = fileIndex[rec.file];
    rec.extends = rec.rawExtends.map((name) => resolveBaseName(name, fileEntry, typesMap, typesBySimple)?.fqn).filter(Boolean);
    rec.implements = rec.rawImplements.map((name) => resolveBaseName(name, fileEntry, typesMap, typesBySimple)?.fqn).filter(Boolean);
    delete rec.rawExtends;
    delete rec.rawImplements;
    sortedTypes[fqn] = rec;
  }

  const inheritance = {};
  const horizonPartCandidates = [];
  for (const fqn of sortedTypeFqns) {
    const info = classifyInheritance(fqn, { types: sortedTypes });
    inheritance[fqn] = info;
    if (info.horizonParts.length > 0) {
      horizonPartCandidates.push({
        fqn,
        file: sortedTypes[fqn].file,
        kind: sortedTypes[fqn].kind,
        horizonParts: info.horizonParts,
        cyclic: info.cyclic,
      });
    }
  }

  // Pass 3: deterministic cross-file reference edges (types referenced via imports/extends/implements).
  const edges = [];
  for (const fqn of sortedTypeFqns) {
    const rec = sortedTypes[fqn];
    for (const parentFqn of [...rec.extends, ...rec.implements]) {
      edges.push({
        from: fqn,
        to: parentFqn,
        kind: rec.extends.includes(parentFqn) ? 'extends' : 'implements',
        external: !Object.prototype.hasOwnProperty.call(sortedTypes, parentFqn),
      });
    }
  }
  const sortedEdges = sortByKey(edges, (e) => `${e.from}:${e.kind}:${e.to}`);

  const toSortedRecord = (map) => {
    const out = {};
    for (const key of [...map.keys()].sort(comparePaths)) {
      out[key] = map.get(key);
    }
    return out;
  };

  const sortedSymbolsBySimple = {};
  for (const key of [...symbolsBySimple.keys()].sort(comparePaths)) {
    sortedSymbolsBySimple[key] = sortByKey(symbolsBySimple.get(key), (s) => `${s.fqn}:${s.file}`);
  }

  return {
    schemaVersion: SYMBOL_TABLE_SCHEMA_VERSION,
    kind: 'horizon-port-symbol-table',
    files: fileIndex,
    types: sortedTypes,
    constants: toSortedRecord(constantsMap),
    fields: toSortedRecord(fieldsMap),
    methods: toSortedRecord(methodsMap),
    inheritance,
    horizonPartCandidates: sortByKey(horizonPartCandidates, (c) => c.fqn),
    edges: sortedEdges,
    symbolsBySimple: sortedSymbolsBySimple,
    stats: {
      files: files.length,
      types: sortedTypeFqns.length,
      constants: constantsMap.size,
      fields: fieldsMap.size,
      methods: methodsMap.size,
      edges: sortedEdges.length,
      horizonPartCandidates: horizonPartCandidates.length,
    },
  };
}

/**
 * Resolve an identifier (`ClassName`, `ClassName.CONST`, `ClassName.helper`, or FQN)
 * within the context of `contextFile`. Returns a deterministic descriptor tagged with
 * `resolution: 'local' | 'external-known' | 'external-unresolved'`.
 */
export function resolveSymbol(table, contextFile, ident) {
  const query = String(ident ?? '').trim();
  if (!query) return { resolved: false, resolution: 'external-unresolved', ident: query, rustPath: null };

  const fileEntry = table?.files?.[contextFile] ?? {
    packageName: null,
    explicitImports: [],
    wildcardImports: [],
    staticImports: [],
  };

  const lookupLocal = (fqn) => {
    if (table.types?.[fqn]) return { resolved: true, resolution: 'local', ...table.types[fqn] };
    if (table.constants?.[fqn]) return { resolved: true, resolution: 'local', ...table.constants[fqn] };
    if (table.fields?.[fqn]) return { resolved: true, resolution: 'local', ...table.fields[fqn] };
    if (table.methods?.[fqn]) return { resolved: true, resolution: 'local', ...table.methods[fqn] };
    return null;
  };

  // 1. Direct FQN match
  const direct = lookupLocal(query);
  if (direct) return direct;

  // 2. Qualified member lookup: `Owner.MEMBER`
  if (query.includes('.')) {
    const lastDot = query.lastIndexOf('.');
    const ownerPart = query.slice(0, lastDot);
    const memberPart = query.slice(lastDot + 1);
    const ownerResolved = resolveSymbol(table, contextFile, ownerPart);
    if (ownerResolved.resolved && ownerResolved.resolution === 'local') {
      const candidate = `${ownerResolved.fqn}.${memberPart}`;
      const found = lookupLocal(candidate);
      if (found) return found;
    }
    const qualifiedMatches = table.symbolsBySimple?.[query];
    if (qualifiedMatches?.length === 1) {
      return { resolved: true, resolution: 'local', ...qualifiedMatches[0] };
    }
  }

  // 3. Explicit static import match
  for (const imp of fileEntry.staticImports) {
    if (imp.endsWith(`.${query}`)) {
      const found = lookupLocal(imp);
      if (found) return found;
    }
    if (imp.endsWith('.*')) {
      const ownerFqn = imp.slice(0, -2);
      const found = lookupLocal(`${ownerFqn}.${query}`);
      if (found) return found;
    }
  }

  // 4. Explicit type import match
  for (const imp of fileEntry.explicitImports) {
    if (imp === query || imp.endsWith(`.${query}`)) {
      const found = lookupLocal(imp);
      if (found) return found;
      const ext = KNOWN_EXTERNAL_TYPES[simpleName(imp)];
      if (ext) return { resolved: true, resolution: 'external-known', fqn: ext.fqn, horizonPart: ext.horizonPart, category: ext.category, rustPath: null };
      return { resolved: false, resolution: 'external-unresolved', fqn: imp, rustPath: null };
    }
  }

  // 5. Same-package match
  if (fileEntry.packageName) {
    const samePkg = lookupLocal(`${fileEntry.packageName}.${query}`);
    if (samePkg) return samePkg;
  }

  // 6. Wildcard import match
  for (const imp of fileEntry.wildcardImports) {
    const wild = lookupLocal(`${imp}.${query}`);
    if (wild) return wild;
  }

  // 7. Unique local simple-name match
  const simpleMatches = table.symbolsBySimple?.[query];
  if (simpleMatches?.length === 1) {
    return { resolved: true, resolution: 'local', ...simpleMatches[0] };
  }

  // 8. Curated known external Minecraft/loader type
  const known = KNOWN_EXTERNAL_TYPES[simpleName(query)];
  if (known) {
    return {
      resolved: true,
      resolution: 'external-known',
      fqn: known.fqn,
      horizonPart: known.horizonPart,
      category: known.category,
      rustPath: null,
    };
  }

  return { resolved: false, resolution: 'external-unresolved', ident: query, rustPath: null };
}
