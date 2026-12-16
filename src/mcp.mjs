#!/usr/bin/env node
// Dependency-free stdio MCP server for horizon-port-kit.
// Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout. Diagnostics go to stderr.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inspectMod,
  classifyMod,
  buildReport,
  renderReport,
  extractMod,
  mapJavaToHorizon,
  createParityPlan,
  planToJson,
  compareParity,
  searchRegistry,
  searchRegistryOnline,
  probeHorizonEnv,
} from './core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

function packageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
    return pkg.version || '0.1.0';
  } catch {
    return '0.1.0';
  }
}

const SERVER_INFO = {
  name: 'horizon-port-kit',
  version: packageVersion(),
};

const TOOLS = [
  {
    name: 'inspect',
    description: 'Inspect a Minecraft Java mod directory, .jar, .zip or Horizon .hmod archive. Returns deterministic JSON inspection data.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'classify',
    description: 'Classify a mod as Works, Partly or Doesn\'t-run with reasons and mapping counts.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'report',
    description: 'Build a deterministic Markdown Horizon port report for a mod.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
      },
      required: ['input'],
      additionalProperties: false,
    },
  },
  {
    name: 'extract',
    description: 'Extract assets, data and metadata from a mod into an output directory and write extraction-report.txt.',
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'Path to a mod directory, .jar, .zip or .hmod archive.' },
        out: { type: 'string', description: 'Output directory for extracted content.' },
        force: { type: 'boolean', description: 'Replace an existing output directory.', default: false },
        inventory: { type: 'boolean', description: 'Also write inventory-report.txt listing source and class paths, sizes and SHA-256 digests without copying file bodies.', default: false },
      },
      required: ['input', 'out'],
      additionalProperties: false,
    },
  },
  {
    name: 'parity',
    description: 'Create a parity plan or compare a parity plan with evidence. Action "plan" returns plan JSON with a deterministic planDigest. Action "compare" returns a comparison result object with planDigest and planErrors; a stale or malformed plan can never achieve parity.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['plan', 'compare'], description: 'Operation to perform.' },
        input: { type: 'string', description: 'Mod path for action "plan".' },
        mechanics: { type: 'array', items: { type: 'object' }, description: 'Mechanics values { name, group, value, unit, source } to record as plan rows for action "plan".' },
        plan: { type: 'object', description: 'Parity plan object for action "compare".' },
        planPath: { type: 'string', description: 'Path to a parity plan JSON file for action "compare".' },
        evidence: { type: 'string', description: 'Evidence text (PASS/FAIL/BLOCKED/PENDING lines or JSON) for action "compare".' },
        evidencePath: { type: 'string', description: 'Path to an evidence file for action "compare".' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'search',
    description: 'Search the built-in Java-to-Horizon API map, local mod roots and an optional Horizon registry index file. Launcher search is opt-in because it may use the network.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search text. Empty matches all entries.' },
        roots: { type: 'array', items: { type: 'string' }, description: 'Local mod roots to scan.' },
        index: { type: 'string', description: 'Optional registry index JSON path (Horizon index schema 1).' },
        limit: { type: 'integer', minimum: 1, description: 'Maximum local mods to return. Defaults to 500.' },
        launcher: { type: 'boolean', description: 'Opt in to horizon-launcher mods search. Off by default because it may use the network.', default: false },
        launcherTimeout: { type: 'integer', minimum: 1, description: 'Launcher search timeout in milliseconds.' },
        sources: {
          type: 'array',
          items: { enum: ['modrinth', 'curseforge'] },
          description: 'Opt in to online project search. One request per source over TLS 1.3 or later.',
        },
        onlineLimit: { type: 'integer', minimum: 1, maximum: 25, description: 'Results requested per online source. Defaults to 10.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'env',
    description: 'Probe the local Horizon environment: launcher, cargo horizon-mod, rust, java, unzip and game directories.',
    inputSchema: {
      type: 'object',
      properties: {
        gameDir: { type: 'string', description: 'Optional Horizon game directory override.' },
        runVersions: { type: 'boolean', description: 'Run version probes on found tools.', default: true },
      },
      additionalProperties: false,
    },
  },
];

function asText(value) {
  return typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`;
}

function requireString(args, key) {
  if (typeof args?.[key] !== 'string' || !args[key].trim()) {
    throw new Error(`Missing required string argument: ${key}`);
  }
  return args[key];
}

async function callTool(name, args = {}) {
  switch (name) {
    case 'inspect':
      return asText(inspectMod(requireString(args, 'input')));
    case 'classify':
      return asText(classifyMod(requireString(args, 'input')));
    case 'report': {
      const input = requireString(args, 'input');
      return renderReport(buildReport(input));
    }
    case 'extract': {
      const input = requireString(args, 'input');
      const out = requireString(args, 'out');
      const result = extractMod(input, out, { force: Boolean(args.force), inventory: Boolean(args.inventory) });
      return asText({
        outDir: result.outDir,
        reportPath: result.reportPath,
        files: result.files,
        mod: result.mod,
        report: result.report,
        inventory: result.inventory,
      });
    }
    case 'parity': {
      if (args.action === 'plan') {
        const input = requireString(args, 'input');
        const inspection = inspectMod(input);
        const mapping = mapJavaToHorizon(inspection);
        return asText(planToJson(createParityPlan(inspection, mapping, {
          mechanics: Array.isArray(args.mechanics) ? args.mechanics : undefined,
        })));
      }
      if (args.action === 'compare') {
        let plan = args.plan;
        if (!plan && typeof args.planPath === 'string') {
          plan = JSON.parse(fs.readFileSync(args.planPath, 'utf8'));
        }
        if (!plan) throw new Error('parity compare requires plan or planPath');
        let evidence = args.evidence;
        if (evidence === undefined && typeof args.evidencePath === 'string') {
          evidence = fs.readFileSync(args.evidencePath, 'utf8');
        }
        if (evidence === undefined) throw new Error('parity compare requires evidence or evidencePath');
        return asText(compareParity(plan, evidence));
      }
      throw new Error('parity action must be "plan" or "compare"');
    }
    case 'search': {
      const query = typeof args.query === 'string' ? args.query : '';
      const sources = Array.isArray(args.sources) ? args.sources : [];
      const searchOptions = {
        roots: Array.isArray(args.roots) ? args.roots : [],
        index: typeof args.index === 'string' ? args.index : null,
        limit: Number.isInteger(args.limit) ? args.limit : undefined,
        launcher: args.launcher === true,
        launcherTimeout: Number.isInteger(args.launcherTimeout) ? args.launcherTimeout : undefined,
      };
      const result = sources.length
        ? await searchRegistryOnline(query, {
          ...searchOptions,
          sources,
          onlineLimit: Number.isInteger(args.onlineLimit) ? args.onlineLimit : undefined,
        })
        : searchRegistry(query, searchOptions);
      return asText(result);
    }
    case 'env': {
      return asText(probeHorizonEnv({
        gameDir: typeof args.gameDir === 'string' ? args.gameDir : null,
        runVersions: args.runVersions !== false,
      }));
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}

async function handleMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    sendError(null, -32600, 'Invalid Request');
    return;
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
      ? requested
      : DEFAULT_PROTOCOL_VERSION;
    sendResult(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
      instructions: 'Inspect, classify, extract, plan and verify Horizon ports of Minecraft Java mods. Reports are deterministic text.',
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    return;
  }
  if (method === 'notifications/cancelled' || method === 'notifications/roots/list_changed') {
    return;
  }
  if (method === 'ping') {
    if (!isNotification) sendResult(id, {});
    return;
  }
  if (method === 'tools/list') {
    if (isNotification) return;
    sendResult(id, { tools: TOOLS });
    return;
  }
  if (method === 'tools/call') {
    if (isNotification) return;
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (typeof name !== 'string' || !TOOLS.some((tool) => tool.name === name)) {
      sendError(id, -32602, `Unknown tool: ${String(name)}`);
      return;
    }
    try {
      const text = await callTool(name, args);
      sendResult(id, {
        content: [{ type: 'text', text }],
        isError: false,
      });
    } catch (err) {
      sendResult(id, {
        content: [{ type: 'text', text: `Error: ${err.message}` }],
        isError: true,
      });
    }
    return;
  }
  if (method === 'resources/list') {
    if (!isNotification) sendResult(id, { resources: [] });
    return;
  }
  if (method === 'prompts/list') {
    if (!isNotification) sendResult(id, { prompts: [] });
    return;
  }
  if (!isNotification) {
    sendError(id, -32601, `Method not found: ${String(method)}`);
  }
}

let buffer = '';
let queue = Promise.resolve();

function enqueueLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch (err) {
    queue = queue.then(() => sendError(null, -32700, `Parse error: ${err.message}`));
    return;
  }
  queue = queue.then(() => handleMessage(message)).catch((err) => {
    process.stderr.write(`horizon-port-mcp: internal error: ${err.stack || err.message}\n`);
    if (message && message.id !== undefined && message.id !== null) {
      sendError(message.id, -32603, `Internal error: ${err.message}`);
    }
  });
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() ?? '';
  for (const line of lines) enqueueLine(line);
});
process.stdin.on('end', () => {
  if (buffer.trim()) enqueueLine(buffer);
  buffer = '';
  queue.finally(() => {
    process.exitCode = 0;
  });
});

process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
