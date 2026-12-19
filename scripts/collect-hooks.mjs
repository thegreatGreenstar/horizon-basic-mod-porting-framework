#!/usr/bin/env node
// Regenerates src/horizon-hooks.mjs from a local checkout of Horizon's hook
// catalog. The catalog is not vendored: pass the directory you fetched from
// horizon-rust/horizon at the pinned commit, for example
//
//   node scripts/collect-hooks.mjs --hooks-dir /path/to/hooks --out src/horizon-hooks.mjs
//
// The output is deterministic: every collection is sorted, no timestamps or
// absolute paths are written, and only hook and counterpart identifiers are
// copied, never Horizon source code.

import fs from 'node:fs';
import path from 'node:path';

const HORIZON_REPOSITORY = 'horizon-rust/horizon';
const HORIZON_COMMIT = '54699dc201d14644885729d2de040141ff730b15';
const HOOKS_PATH = 'crates/horizon-mod-vocab/src/hooks';
const NEOFORGE_COUNTERPARTS_PATH = 'docs/design/mod-api/neoforge-extensions.md';
const NEOFORGE_DATA_PATH = 'docs/design/mod-api/neoforge-data.md';
const MIN_GROUP_HOOKS = 3;

function parseArgs(argv) {
  const args = { hooksDir: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--hooks-dir') args.hooksDir = argv[++i];
    else if (flag === '--out') args.out = argv[++i];
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!args.hooksDir) throw new Error('--hooks-dir is required');
  return args;
}

function compareStrings(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function uniqueSorted(values) {
  return [...new Set(values)].sort(compareStrings);
}

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => compareStrings(a.name, b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.endsWith('.rs')) files.push(full);
  }
  return files;
}

// Return the `#[hook(...)]` attribute blocks with their end offset. Bracket and
// paren depth is tracked so a `neoforge = [...]` list does not end the block.
function hookAttributes(text) {
  const blocks = [];
  let from = 0;
  while (true) {
    const start = text.indexOf('#[hook(', from);
    if (start === -1) break;
    let depth = 0;
    let end = start + 1;
    for (; end < text.length; end += 1) {
      const ch = text[end];
      if (ch === '(' || ch === '[') depth += 1;
      else if (ch === ')' || ch === ']') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    blocks.push({ attr: text.slice(start, end + 1), end: end + 1 });
    from = end + 1;
  }
  return blocks;
}

function stringValues(fragment) {
  return [...fragment.matchAll(/"([^"]*)"/g)].map((match) => match[1].trim()).filter(Boolean);
}

function parseCounterparts(attr, field = 'neoforge') {
  const values = [];
  const re = new RegExp(`\\b${field}\\s*=\\s*("([^"]*)"|\\[([\\s\\S]*?)\\])`, 'g');
  let match;
  while ((match = re.exec(attr))) {
    if (match[2] !== undefined) values.push(match[2].trim());
    else values.push(...stringValues(match[3]));
  }
  return values;
}

function parseStringField(attr, field) {
  const match = attr.match(new RegExp(`${field}\\s*=\\s*"([^"]*)"`));
  return match ? match[1] : null;
}

function familyOf(counterpart) {
  return counterpart.split(/[.(]/)[0].trim();
}

function familyParts(counterpart) {
  return counterpart.split(/,\s*/).map(familyOf).filter(Boolean);
}

function slug(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function collect(hooksDir) {
  const files = walk(hooksDir);
  const declarations = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const block of hookAttributes(text)) {
      const rest = text.slice(block.end);
      const fn = rest.match(/\bfn\s+([a-z0-9_]+)\s*\(/);
      if (!fn) continue;
      const counterparts = parseCounterparts(block.attr, 'neoforge');
      const fabric = parseCounterparts(block.attr, 'fabric');
      const paper = parseCounterparts(block.attr, 'paper');
      declarations.push({
        hook: fn[1],
        file: path.basename(file),
        counterparts,
        fabric,
        paper,
        side: parseStringField(block.attr, 'side'),
        contract: parseStringField(block.attr, 'contract'),
        out: parseStringField(block.attr, 'out'),
        cancellable: /\bcancellable\s*=\s*true\b/.test(block.attr),
      });
    }
  }
  return { files, declarations };
}

function summarize(declarations, files) {
  const real = (value) => value && !/^none\b/i.test(value);
  const withCounterpart = declarations.filter((d) => d.counterparts.some(real));
  const withFabric = declarations.filter((d) => d.fabric.some(real));
  const withPaper = declarations.filter((d) => d.paper.some(real));
  const withoutCounterpart = declarations.filter((d) => !d.counterparts.some(real));
  const missingAttribute = declarations.filter((d) => d.counterparts.length === 0);
  const explicitNone = declarations.filter((d) => d.counterparts.length > 0 && !d.counterparts.some(real));

  const catalog = declarations
    .map((declaration) => ({
      name: declaration.hook,
      side: declaration.side,
      contract: declaration.contract,
      cancellable: Boolean(declaration.cancellable),
      out: declaration.out ?? null,
      neoforge: uniqueSorted(declaration.counterparts.filter(real)),
      fabric: uniqueSorted(declaration.fabric.filter(real)),
      paper: uniqueSorted(declaration.paper.filter(real)),
    }))
    .sort((a, b) => (
      compareStrings(a.name, b.name)
      || compareStrings(a.side, b.side)
      || compareStrings(a.contract, b.contract)
      || compareStrings(a.out, b.out)
    ));

  const families = new Map();
  for (const declaration of withCounterpart) {
    for (const counterpart of declaration.counterparts.filter(real)) {
      for (const family of familyParts(counterpart)) {
        if (!families.has(family)) families.set(family, { hooks: new Set(), counterparts: new Set() });
        families.get(family).hooks.add(declaration.hook);
        families.get(family).counterparts.add(counterpart);
      }
    }
  }

  const groups = [...families.entries()]
    .filter(([, value]) => value.hooks.size >= MIN_GROUP_HOOKS)
    .map(([family, value]) => ({
      id: slug(family),
      family,
      neoforge: [...value.counterparts].sort(compareStrings),
      hooks: [...value.hooks].sort(compareStrings),
      sources: ['HORIZON-HOOKS-DIR', 'HORIZON-NEOFORGE'],
    }))
    .sort((a, b) => compareStrings(a.family, b.family));

  const groupedHooks = new Set(groups.flatMap((group) => group.hooks));
  const ungroupedFamilies = [...families.entries()]
    .filter(([, value]) => value.hooks.size < MIN_GROUP_HOOKS)
    .map(([family]) => family)
    .sort(compareStrings);

  const summary = {
    sourceFiles: files.length,
    filesWithHookDeclarations: new Set(declarations.map((d) => d.file)).size,
    hookDeclarations: declarations.length,
    withNeoForgeCounterpart: withCounterpart.length,
    withFabricCounterpart: withFabric.length,
    withPaperCounterpart: withPaper.length,
    withoutNeoForgeCounterpart: withoutCounterpart.length,
    missingNeoForgeAttribute: missingAttribute.length,
    explicitNoneCounterpart: explicitNone.length,
    neoforgeFamilies: families.size,
    groupedFamilies: groups.length,
    groupedHooks: groupedHooks.size,
    ungroupedFamilies: ungroupedFamilies.length,
    indexedHooks: catalog.length,
    minHooksPerGroup: MIN_GROUP_HOOKS,
  };
  return { catalog, groups, summary };
}

function render({ catalog, groups, summary }) {
  const source = {
    repository: HORIZON_REPOSITORY,
    commit: HORIZON_COMMIT,
    hooksPath: HOOKS_PATH,
    neoforgeCounterpartsPath: NEOFORGE_COUNTERPARTS_PATH,
    neoforgeDataPath: NEOFORGE_DATA_PATH,
    refs: ['HORIZON-HOOKS-DIR', 'HORIZON-NEOFORGE', 'HORIZON-NEOFORGE-DATA'],
  };
  const catalogLines = catalog.map((entry) => `  ${JSON.stringify(entry)},`);
  return [
    '// Horizon Hooks reference data.',
    '// Generated by scripts/collect-hooks.mjs from the sources named below.',
    '// Do not edit by hand. Regenerate with:',
    '//   node scripts/collect-hooks.mjs --hooks-dir <path-to-hooks> --out src/horizon-hooks.mjs',
    '',
    `export const HOOK_SOURCE = ${JSON.stringify(source, null, 2)};`,
    '',
    `export const HOOK_SUMMARY = ${JSON.stringify(summary, null, 2)};`,
    '',
    '// Hook families with at least HOOK_SUMMARY.minHooksPerGroup declarations.',
    '// Each entry names the exact NeoForge counterparts declared in the hook',
    '// attributes and the exact Horizon hook method names that declare them.',
    `export const HOOK_GROUPS = ${JSON.stringify(groups, null, 2)};`,
    '',
    '// Full compact catalog of every declared Horizon hook and its exact',
    '// NeoForge, Fabric and Paper counterparts (excluding explicit "none").',
    'export const HOOK_CATALOG = [',
    ...catalogLines,
    '];',
    '',
  ].join('\n');
}

const args = parseArgs(process.argv.slice(2));
const collected = collect(args.hooksDir);
const result = summarize(collected.declarations, collected.files);
const output = render(result);
if (args.out) {
  fs.writeFileSync(args.out, output, 'utf8');
  process.stdout.write(`wrote ${args.out}: ${result.summary.hookDeclarations} declarations, ${result.summary.indexedHooks} indexed, ${result.summary.groupedFamilies} groups, ${result.summary.groupedHooks} grouped hooks\n`);
} else {
  process.stdout.write(output);
}
