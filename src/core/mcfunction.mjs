// Deterministic .mcfunction command parser, 1.21-26.2 -> 26.3 syntax
// migrator, and compatibility auditor.
// Treats .mcfunction contents strictly as data; never executes commands.
// Internal module of src/core.mjs. Import public symbols from '../core.mjs'.

import fs from 'node:fs';
import path from 'node:path';
import { comparePaths, exists, readText, relative, walkFiles } from './shared.mjs';

export const MCFUNCTION_SCHEMA_VERSION = 1;
export const MCFUNCTION_AUDIT_KIND = 'horizon-port-mcfunction-audit';

const EXECUTE_SUBCOMMANDS = new Set([
  'align',
  'anchored',
  'as',
  'at',
  'facing',
  'if',
  'in',
  'on',
  'positioned',
  'rotated',
  'run',
  'store',
  'summon',
  'unless',
]);

// Deterministic legacy item NBT -> data component rewrites for simple literal values.
const LEGACY_ITEM_NBT_REWRITES = [
  { key: 'CustomModelData', pattern: /CustomModelData\s*:\s*(-?\d+)/, component: (m) => `minecraft:custom_model_data={floats:[${m[1]}]}` },
  { key: 'Unbreakable', pattern: /Unbreakable\s*:\s*(?:1b?|true)/i, component: () => 'minecraft:unbreakable={}' },
  { key: 'Damage', pattern: /Damage\s*:\s*(\d+)/, component: (m) => `minecraft:damage=${m[1]}` },
];

function normalizeId(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  return trimmed.includes(':') ? trimmed : `minecraft:${trimmed}`;
}

function splitLogicalLines(text) {
  const physical = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const logical = [];
  let buffer = '';
  let startLine = 1;
  let continued = false;

  for (let i = 0; i < physical.length; i += 1) {
    const rawLine = physical[i];
    const lineNum = i + 1;
    const trimmedStart = continued ? rawLine.trimStart() : rawLine;
    if (!continued) {
      startLine = lineNum;
      buffer = trimmedStart;
    } else {
      buffer += trimmedStart;
    }
    // Trailing odd backslash indicates line continuation.
    const trailingBs = buffer.match(/\\+$/);
    if (trailingBs && trailingBs[0].length % 2 === 1 && !buffer.trimStart().startsWith('#')) {
      buffer = buffer.slice(0, -1);
      continued = true;
    } else {
      logical.push({ line: startLine, text: buffer });
      buffer = '';
      continued = false;
    }
  }
  if (continued && buffer.length > 0) {
    logical.push({ line: startLine, text: buffer });
  }
  return logical;
}

function extractExecuteChain(commandBody) {
  const tokens = commandBody.split(/\s+/).filter(Boolean);
  if (tokens[0] !== 'execute') return null;
  const subcommands = [];
  let runCommand = null;
  let i = 1;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok === 'run') {
      runCommand = tokens.slice(i + 1).join(' ') || null;
      break;
    }
    if (EXECUTE_SUBCOMMANDS.has(tok)) {
      subcommands.push(tok);
    }
    i += 1;
  }
  return { subcommands, runCommand };
}

function extractTargetSelectors(commandBody) {
  const matches = commandBody.match(/@[apersn](?:\[[^\]]*\])?/g) ?? [];
  return matches.sort(comparePaths);
}

function extractFunctionRefs(commandBody) {
  const refs = [];
  const fnRe = /(?:^|\s)function\s+(#?[a-z0-9_.-]+:[a-z0-9_./-]+|#?[a-z0-9_./-]+)/g;
  let m;
  while ((m = fnRe.exec(commandBody)) !== null) {
    const raw = m[1];
    const isTag = raw.startsWith('#');
    const id = normalizeId(isTag ? raw.slice(1) : raw);
    if (id && !id.includes('$(')) {
      refs.push({ kind: isTag ? 'tag' : 'function', id, raw });
    }
  }
  return refs;
}

/**
 * Parse a .mcfunction file deterministically into structured commands,
 * comments, macro lines, execute chains, selectors, and function/tag refs.
 */
export function parseMcfunction(text, relPath = '<unknown>') {
  const logical = splitLogicalLines(text);
  const comments = [];
  const commands = [];
  const macros = [];
  const functionRefs = [];
  const tagRefs = [];
  const selectors = new Set();
  const rootCounts = {};

  for (const entry of logical) {
    const trimmed = entry.text.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      comments.push({ line: entry.line, text: trimmed });
      continue;
    }
    const isMacro = trimmed.startsWith('$') || /\$\([^)]+\)/.test(trimmed);
    const stripped = trimmed.startsWith('$') ? trimmed.slice(1).trimStart() : trimmed;
    const withoutSlash = stripped.startsWith('/') ? stripped.slice(1) : stripped;
    const rootCommand = (withoutSlash.split(/\s+/)[0] ?? '').toLowerCase();

    if (rootCommand) {
      rootCounts[rootCommand] = (rootCounts[rootCommand] ?? 0) + 1;
    }

    const executeChain = rootCommand === 'execute' ? extractExecuteChain(withoutSlash) : null;
    const lineSelectors = extractTargetSelectors(withoutSlash);
    for (const sel of lineSelectors) selectors.add(sel);

    const refsTarget = executeChain?.runCommand ?? withoutSlash;
    const refs = extractFunctionRefs(refsTarget);
    for (const ref of refs) {
      if (ref.kind === 'tag') tagRefs.push({ line: entry.line, id: ref.id });
      else functionRefs.push({ line: entry.line, id: ref.id });
    }

    const macroVars = [...trimmed.matchAll(/\$\(([a-zA-Z0-9_.-]+)\)/g)].map((m) => m[1]);
    if (isMacro) {
      macros.push({ line: entry.line, variables: [...new Set(macroVars)].sort(comparePaths), text: trimmed });
    }

    commands.push({
      line: entry.line,
      rootCommand,
      isMacro,
      macroVariables: [...new Set(macroVars)].sort(comparePaths),
      executeChain,
      selectors: lineSelectors,
      functionRefs: refs.map((r) => ({ kind: r.kind, id: r.id })),
      text: trimmed,
    });
  }

  const rootCommands = {};
  for (const key of Object.keys(rootCounts).sort(comparePaths)) {
    rootCommands[key] = rootCounts[key];
  }

  return {
    schemaVersion: MCFUNCTION_SCHEMA_VERSION,
    path: relPath,
    commentCount: comments.length,
    commandCount: commands.length,
    macroCount: macros.length,
    comments,
    commands,
    macros,
    rootCommands,
    selectors: [...selectors].sort(comparePaths),
    functionRefs: functionRefs.sort((a, b) => a.line - b.line || comparePaths(a.id, b.id)),
    tagRefs: tagRefs.sort((a, b) => a.line - b.line || comparePaths(a.id, b.id)),
  };
}

function rewriteSimpleItemNbt(lineText) {
  // Matches simple give/item commands with trailing {Key:Value} NBT on an item id.
  const match = lineText.match(/^(.*\b(?:give|clear)\s+\S+\s+[a-z0-9_.-]+(?::[a-z0-9_./-]+)?)\{([^{}]+)\}(.*)$/);
  if (!match) return { text: lineText, changed: false, manual: null };
  const [, prefix, nbtBody, suffix] = match;
  const parts = nbtBody.split(',').map((p) => p.trim()).filter(Boolean);
  const components = [];
  const unresolved = [];

  for (const part of parts) {
    let matched = false;
    for (const rule of LEGACY_ITEM_NBT_REWRITES) {
      const m = part.match(rule.pattern);
      if (m && m[0] === part) {
        components.push(rule.component(m));
        matched = true;
        break;
      }
    }
    if (!matched) unresolved.push(part);
  }

  if (unresolved.length > 0 || components.length === 0) {
    return {
      text: lineText,
      changed: false,
      manual: `legacy item NBT could not be rewritten unambiguously: {${nbtBody}}`,
    };
  }
  return {
    text: `${prefix}[${components.join(',')}]${suffix}`,
    changed: true,
    manual: null,
  };
}

/**
 * Deterministically migrate .mcfunction path and unambiguous command syntax
 * from 1.21-26.2 toward 26.3. Dynamic $() macros and ambiguous item NBT are
 * flagged for manual review rather than guessed.
 */
export function migrateMcfunction(text, relPath = '<unknown>', options = {}) {
  const targetPath = relPath.replace(/^(data\/[^/]+\/)functions(\/.*)$/, '$1function$2');
  const parsed = parseMcfunction(text, relPath);
  const logical = splitLogicalLines(text);
  const outLines = [];
  const changes = [];
  const manualReview = [];
  let changed = targetPath !== relPath;

  if (targetPath !== relPath) {
    changes.push({ line: 0, kind: 'path-rename', from: relPath, to: targetPath });
  }

  for (const entry of logical) {
    const trimmed = entry.text.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      outLines.push(entry.text);
      continue;
    }

    let nextText = entry.text;
    const isMacro = trimmed.startsWith('$') || /\$\([^)]+\)/.test(trimmed);
    if (isMacro) {
      manualReview.push({
        line: entry.line,
        code: 'dynamic-macro',
        reason: 'Dynamic $() macro command cannot be statically expanded or rewritten safely.',
      });
      outLines.push(nextText);
      continue;
    }

    if (options.stripLeadingSlash !== false && nextText.startsWith('/')) {
      nextText = nextText.slice(1);
      changed = true;
      changes.push({ line: entry.line, kind: 'strip-leading-slash', detail: 'Removed legacy leading slash' });
    }

    const nbtRes = rewriteSimpleItemNbt(nextText);
    if (nbtRes.changed) {
      nextText = nbtRes.text;
      changed = true;
      changes.push({ line: entry.line, kind: 'item-nbt-to-component', detail: 'Converted legacy item NBT to data component syntax' });
    } else if (nbtRes.manual) {
      manualReview.push({
        line: entry.line,
        code: 'ambiguous-item-nbt',
        reason: nbtRes.manual,
      });
    }

    outLines.push(nextText);
  }

  const output = outLines.join('\n');
  return {
    schemaVersion: MCFUNCTION_SCHEMA_VERSION,
    from: relPath,
    to: targetPath,
    status: manualReview.length > 0 ? 'notFaithful' : (changed ? 'rewritten' : 'leftAsIs'),
    changed,
    output: text.endsWith('\n') && !output.endsWith('\n') ? `${output}\n` : output,
    changes,
    manualReview,
    parsed,
  };
}

function functionIdFromPath(relPath) {
  const m = relPath.match(/^data\/([^/]+)\/(?:function|functions)\/(.+)\.mcfunction$/i);
  if (!m) return null;
  return `${m[1]}:${m[2]}`;
}

/**
 * Audit all .mcfunction files and function tags inside a data pack directory.
 * Reports function call graphs, dangling in-pack function calls, legacy plural
 * function paths, dynamic macros, and manual-review findings deterministically.
 */
export function auditDataPackFunctions(root) {
  const rootAbs = path.resolve(String(root));
  const dataDir = path.join(rootAbs, 'data');
  const definedFunctions = new Set();
  const definedFunctionTags = new Set();
  const legacyPaths = [];
  const files = [];

  if (exists(dataDir)) {
    const all = [];
    walkFiles(dataDir, (file) => {
      all.push({ file, rel: `data/${relative(dataDir, file)}` });
    });
    all.sort((a, b) => comparePaths(a.rel, b.rel));

    for (const item of all) {
      if (/^data\/[^/]+\/functions\//.test(item.rel) || /^data\/[^/]+\/tags\/functions\//.test(item.rel)) {
        legacyPaths.push(item.rel);
      }
      const fnId = functionIdFromPath(item.rel);
      if (fnId) {
        definedFunctions.add(fnId);
        const text = readText(item.file);
        const parsed = parseMcfunction(text, item.rel);
        const migrated = migrateMcfunction(text, item.rel);
        files.push({
          id: fnId,
          path: item.rel,
          targetPath: migrated.to,
          commandCount: parsed.commandCount,
          macroCount: parsed.macroCount,
          functionRefs: parsed.functionRefs,
          tagRefs: parsed.tagRefs,
          manualReview: migrated.manualReview,
        });
      }
      const tagMatch = item.rel.match(/^data\/([^/]+)\/tags\/(?:function|functions)\/(.+)\.json$/i);
      if (tagMatch) {
        definedFunctionTags.add(`${tagMatch[1]}:${tagMatch[2]}`);
      }
    }
  }

  const danglingCalls = [];
  for (const f of files) {
    for (const ref of f.functionRefs) {
      // Only flag dangling references for namespaces defined inside this pack
      // or explicitly minecraft: when not referencing vanilla built-ins.
      const ns = ref.id.split(':')[0];
      const packHasNs = [...definedFunctions].some((id) => id.startsWith(`${ns}:`));
      if (packHasNs && !definedFunctions.has(ref.id)) {
        danglingCalls.push({ from: f.path, line: ref.line, target: ref.id, kind: 'function' });
      }
    }
    for (const ref of f.tagRefs) {
      const ns = ref.id.split(':')[0];
      const packHasNs = [...definedFunctionTags].some((id) => id.startsWith(`${ns}:`));
      if (packHasNs && !definedFunctionTags.has(ref.id)) {
        danglingCalls.push({ from: f.path, line: ref.line, target: `#${ref.id}`, kind: 'tag' });
      }
    }
  }

  const totalMacros = files.reduce((acc, f) => acc + f.macroCount, 0);
  const manualReviewCount = files.reduce((acc, f) => acc + f.manualReview.length, 0);
  return {
    schemaVersion: MCFUNCTION_SCHEMA_VERSION,
    kind: MCFUNCTION_AUDIT_KIND,
    summary: {
      functionCount: files.length,
      tagCount: definedFunctionTags.size,
      legacyPathCount: legacyPaths.length,
      macroCount: totalMacros,
      danglingCallCount: danglingCalls.length,
      manualReviewCount,
    },
    definedFunctions: [...definedFunctions].sort(comparePaths),
    definedFunctionTags: [...definedFunctionTags].sort(comparePaths),
    legacyPaths: legacyPaths.sort(comparePaths),
    danglingCalls: danglingCalls.sort((a, b) => comparePaths(a.from, b.from) || a.line - b.line || comparePaths(a.target, b.target)),
    files,
  };
}
