#!/usr/bin/env node
// Zero-dependency test wrapper: runs every test/*.test.mjs with Node's built-in runner.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(here)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(here, name));

if (!files.length) {
  process.stderr.write('No test files found in test/\n');
  process.exit(1);
}

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const rawTimeout = process.env.TEST_TIMEOUT_MS;
const parsedTimeout = rawTimeout ? Number.parseInt(rawTimeout, 10) : NaN;
const timeoutMs = Number.isInteger(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;

const result = spawnSync(process.execPath, ['--test', `--test-timeout=${timeoutMs}`, ...files], {
  stdio: 'inherit',
  timeout: timeoutMs + 5000,
});
if (result.error) {
  process.stderr.write(`${result.error.message}\n`);
  process.exit(1);
}
if (result.signal) {
  process.stderr.write(`Test run terminated by signal ${result.signal} (timeout ${timeoutMs}ms)\n`);
  process.exit(1);
}
process.exit(result.status ?? 1);
