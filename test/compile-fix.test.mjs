import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  COMPILE_FIX_KIND,
  COMPILE_FIX_SCHEMA_VERSION,
  EXCLUDED_AUTOFIX_CODES,
  HANDOFF_KIND,
  HANDOFF_SCHEMA_VERSION,
  applyRustDiagnosticFixes,
  buildAgentHandoff,
} from '../src/core.mjs';

function tempDir(t, prefix = 'hzk-compile-fix-') {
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

function makeMockCargo(dir, scriptBody) {
  const scriptPath = path.join(dir, 'mock-cargo.mjs');
  fs.writeFileSync(scriptPath, `#!/usr/bin/env node\n${scriptBody}\n`, 'utf8');
  fs.chmodSync(scriptPath, 0o755);
  return scriptPath;
}

function compilerMsg({ level = 'error', code = null, message, file, line = 1, col = 1, byteStart, byteEnd, replacement, applicability = 'MachineApplicable', children = [] }) {
  const spans = file ? [{
    file_name: file,
    byte_start: byteStart ?? 0,
    byte_end: byteEnd ?? 0,
    line_start: line,
    line_end: line,
    column_start: col,
    column_end: col + Math.max(1, (byteEnd ?? 0) - (byteStart ?? 0)),
    is_primary: true,
    text: [],
    label: null,
    suggested_replacement: replacement ?? null,
    suggestion_applicability: replacement !== undefined ? applicability : null,
    expansion: null,
  }] : [];
  return JSON.stringify({
    reason: 'compiler-message',
    message: {
      message,
      code: code ? { code, explanation: null } : null,
      level,
      spans,
      children,
    },
  });
}

test('compile-fix constants are exported and frozen', () => {
  assert.equal(COMPILE_FIX_SCHEMA_VERSION, 1);
  assert.equal(COMPILE_FIX_KIND, 'horizon-port-compile-fix');
  assert.equal(HANDOFF_SCHEMA_VERSION, 1);
  assert.equal(HANDOFF_KIND, 'horizon-port-agent-handoff');
  assert.ok(Object.isFrozen(EXCLUDED_AUTOFIX_CODES));
  assert.ok(EXCLUDED_AUTOFIX_CODES.includes('E0502'));
  assert.ok(EXCLUDED_AUTOFIX_CODES.includes('E0597'));
});

test('applyRustDiagnosticFixes returns blocked when cargo is missing', (t) => {
  const dir = tempDir(t);
  writeFile(dir, 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n');
  const res = applyRustDiagnosticFixes(dir, {
    env: { PATH: '' },
    cargoPath: path.join(dir, 'nonexistent-cargo'),
  });
  assert.equal(res.kind, COMPILE_FIX_KIND);
  assert.equal(res.schemaVersion, COMPILE_FIX_SCHEMA_VERSION);
  assert.equal(res.status, 'blocked');
  assert.equal(res.converged, false);
  assert.equal(res.iterations, 0);
  assert.match(res.blockedReason, /cargo/i);
  assert.ok(!res.blockedReason.includes(dir), 'must not leak absolute temp paths');
});

test('applyRustDiagnosticFixes returns blocked when local Horizon SDK is missing and checkSdk is enabled', (t) => {
  const dir = tempDir(t);
  writeFile(
    dir,
    'Cargo.toml',
    '[package]\nname = "demo"\nversion = "0.1.0"\n[dependencies]\nhorizon-mod-api = { path = ".horizon/sdk/api/crates/horizon-mod-api" }\n',
  );
  const cargo = makeMockCargo(dir, 'process.exit(0);');
  const res = applyRustDiagnosticFixes(dir, { cargoPath: cargo, checkSdk: true });
  assert.equal(res.status, 'blocked');
  assert.match(res.blockedReason, /sdk/i);
});

test('applyRustDiagnosticFixes returns blocked when cargo reports no matching horizon-mod-api package', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  writeFile(
    dir,
    'Cargo.toml',
    '[package]\nname = "demo"\nversion = "0.1.0"\n[dependencies]\nhorizon-mod-api = { path = ".horizon/sdk/api/crates/horizon-mod-api" }\n',
  );
  const cargo = makeMockCargo(
    dir,
    'process.stderr.write("error: no matching package named `horizon-mod-api` found\\n"); process.exit(101);',
  );
  const res = applyRustDiagnosticFixes(dir, { cargoPath: cargo });
  assert.equal(res.status, 'blocked');
  assert.equal(res.stopReason, 'missing-sdk');
  assert.match(res.blockedReason, /sdk/i);
});

test('applyRustDiagnosticFixes converges across passes with reverse-offset MachineApplicable patches', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const original = [
    'use std::collections::HashMap;',
    'pub fn calc(v: i32) -> f64 {',
    '    let x = 1;',
    '    x = v;',
    '    x',
    '}',
    '',
  ].join('\n');
  writeFile(dir, 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n');
  const srcPath = writeFile(dir, 'src/lib.rs', original);

  const uStart = original.indexOf('use std::collections::HashMap;\n');
  const uEnd = uStart + 'use std::collections::HashMap;\n'.length;
  const mutStart = original.indexOf('let x = 1;') + 'let '.length;
  const mutEnd = mutStart;
  const castStart = original.indexOf('    x\n') + 4;
  const castEnd = castStart + 1;

  const stateFile = path.join(dir, 'cargo-calls.txt');
  const msg1 = compilerMsg({
    level: 'warning',
    code: 'unused_imports',
    message: 'unused import: `std::collections::HashMap`',
    file: 'src/lib.rs',
    line: 1,
    byteStart: uStart,
    byteEnd: uEnd,
    replacement: '',
  });
  const msg2 = compilerMsg({
    level: 'error',
    code: 'E0384',
    message: 'cannot assign twice to immutable variable `x`',
    file: 'src/lib.rs',
    line: 3,
    byteStart: mutStart,
    byteEnd: mutEnd,
    replacement: 'mut ',
  });
  const msg3 = compilerMsg({
    level: 'error',
    code: 'E0308',
    message: 'mismatched types: expected `f64`, found `i32`',
    file: 'src/lib.rs',
    line: 5,
    byteStart: castStart,
    byteEnd: castEnd,
    replacement: 'x as f64',
  });

  const cargo = makeMockCargo(dir, `
    import fs from 'node:fs';
    const count = fs.existsSync(${JSON.stringify(stateFile)})
      ? Number(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'))
      : 0;
    fs.writeFileSync(${JSON.stringify(stateFile)}, String(count + 1));
    if (count === 0) {
      process.stdout.write(${JSON.stringify(`${msg1}\n${msg2}\n${msg3}\n`)});
      process.exit(101);
    }
    process.stdout.write(JSON.stringify({ reason: 'build-finished', success: true }) + '\\n');
    process.exit(0);
  `);

  const res = applyRustDiagnosticFixes(dir, { cargoPath: cargo, maxIterations: 3 });
  assert.equal(res.status, 'passed');
  assert.equal(res.converged, true);
  assert.equal(res.iterations, 2);
  assert.equal(res.remainingErrors.length, 0);
  assert.equal(res.appliedFixes.length, 3);
  const patched = fs.readFileSync(srcPath, 'utf8');
  assert.ok(!patched.includes('HashMap'), 'unused import should be removed');
  assert.ok(patched.includes('let mut x = 1;'), 'missing mut should be inserted');
  assert.ok(patched.includes('x as f64'), 'primitive cast should be applied');
  assert.ok(!JSON.stringify(res).includes(dir), 'must not leak absolute workspace path');
});

test('applyRustDiagnosticFixes refuses excluded borrow-checker codes and stops on no-progress', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const src = 'pub fn bad(a: &mut Vec<i32>) { let b = &a[0]; a.push(1); let _ = b; }\n';
  writeFile(dir, 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n');
  const srcPath = writeFile(dir, 'src/lib.rs', src);

  const borrowMsg = compilerMsg({
    level: 'error',
    code: 'E0502',
    message: 'cannot borrow `*a` as mutable because it is also borrowed as immutable',
    file: 'src/lib.rs',
    line: 1,
    byteStart: 46,
    byteEnd: 55,
    replacement: '/* bad */',
    applicability: 'MachineApplicable',
  });
  const cargo = makeMockCargo(dir, `
    process.stdout.write(${JSON.stringify(`${borrowMsg}\n`)});
    process.exit(101);
  `);

  const res = applyRustDiagnosticFixes(dir, { cargoPath: cargo, maxIterations: 3 });
  assert.equal(res.status, 'failed');
  assert.equal(res.converged, false);
  assert.equal(res.stopReason, 'no-progress');
  assert.equal(res.appliedFixes.length, 0);
  assert.equal(res.remainingErrors.length, 1);
  assert.equal(res.remainingErrors[0].code, 'E0502');
  assert.equal(fs.readFileSync(srcPath, 'utf8'), src, 'source must remain untouched for excluded code');
});

test('applyRustDiagnosticFixes enforces maxIterations cap even when errors decrease', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  writeFile(dir, 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n');
  writeFile(dir, 'src/lib.rs', 'let a = 1;\nlet b = 2;\nlet c = 3;\n');
  const stateFile = path.join(dir, 'iter.txt');

  const cargo = makeMockCargo(dir, `
    import fs from 'node:fs';
    const n = fs.existsSync(${JSON.stringify(stateFile)})
      ? Number(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'))
      : 0;
    fs.writeFileSync(${JSON.stringify(stateFile)}, String(n + 1));
    const lines = [];
    if (n === 0) {
      lines.push(${JSON.stringify(compilerMsg({ level: 'error', code: 'E0384', message: 'cannot assign', file: 'src/lib.rs', line: 1, byteStart: 4, byteEnd: 4, replacement: 'mut ' }))});
      lines.push(${JSON.stringify(compilerMsg({ level: 'error', code: 'E0999', message: 'other1', file: 'src/lib.rs', line: 2 }))});
      lines.push(${JSON.stringify(compilerMsg({ level: 'error', code: 'E0999', message: 'other2', file: 'src/lib.rs', line: 3 }))});
    } else {
      lines.push(${JSON.stringify(compilerMsg({ level: 'error', code: 'E0384', message: 'cannot assign', file: 'src/lib.rs', line: 2, byteStart: 19, byteEnd: 19, replacement: 'mut ' }))});
      lines.push(${JSON.stringify(compilerMsg({ level: 'error', code: 'E0999', message: 'other2', file: 'src/lib.rs', line: 3 }))});
    }
    process.stdout.write(lines.join('\\n') + '\\n');
    process.exit(101);
  `);

  const res = applyRustDiagnosticFixes(dir, { cargoPath: cargo, maxIterations: 2 });
  assert.equal(res.status, 'failed');
  assert.equal(res.converged, false);
  assert.equal(res.iterations, 2);
  assert.equal(res.stopReason, 'max-iterations');
});

test('applyRustDiagnosticFixes ignores diagnostic spans outside projectDir', (t) => {
  if (process.platform === 'win32') {
    t.skip('mock cargo scripts use a POSIX shebang');
    return;
  }
  const dir = tempDir(t);
  const project = path.join(dir, 'proj');
  const outside = writeFile(dir, 'secret.rs', 'do not touch\n');
  writeFile(project, 'Cargo.toml', '[package]\nname = "demo"\nversion = "0.1.0"\n');
  writeFile(project, 'src/lib.rs', 'pub fn ok() {}\n');

  const escapeMsg = compilerMsg({
    level: 'error',
    code: 'E0384',
    message: 'escape attempt',
    file: '../secret.rs',
    line: 1,
    byteStart: 0,
    byteEnd: 12,
    replacement: 'pwned',
  });
  const cargo = makeMockCargo(dir, `
    process.stdout.write(${JSON.stringify(`${escapeMsg}\n`)});
    process.exit(101);
  `);

  const res = applyRustDiagnosticFixes(project, { cargoPath: cargo, maxIterations: 2 });
  assert.equal(res.appliedFixes.length, 0);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'do not touch\n');
});

test('buildAgentHandoff is deterministic, sorted, path-redacted, and reports token savings', (t) => {
  const dir = tempDir(t);
  const project = path.join(dir, 'out');
  writeFile(project, 'src/lib.rs', Array.from({ length: 30 }, (_, i) => `// line ${i + 1} of generated rust code`).join('\n') + '\n');

  const transpileResult = {
    mod: { id: 'demo_mod', originalId: 'demomod', version: '1.0.0', loader: 'fabric', license: 'MIT' },
    conversionStatus: 'partial',
    planDigest: 'sha256:0123456789abcdef',
    metrics: {
      baselineWithoutTranspile: { estimatedTotalTokens: 4000 },
    },
    unresolvedItems: [
      { category: 'render', file: path.join(project, 'src/Client.java'), line: 42, summary: 'Custom shader pass', candidateHooks: ['render_level'] },
      { category: 'mixin', file: 'src/PlayerMixin.java', line: 10, summary: 'HEAD inject on tick', candidateHooks: ['entity_tick_post'], parityRowId: 'row-mixin-1' },
    ],
  };

  const fixResult = {
    status: 'failed',
    blockedReason: null,
    iterations: 2,
    appliedFixes: [{ code: 'unused_imports', file: 'src/lib.rs', line: 1 }],
    remainingErrors: [
      { code: 'E0502', level: 'error', message: 'cannot borrow as mutable', file: 'src/lib.rs', line: 12 },
    ],
  };

  const h1 = buildAgentHandoff(transpileResult, fixResult, { projectDir: project, maxSnippetLines: 6 });
  const h2 = buildAgentHandoff(transpileResult, fixResult, { projectDir: project, maxSnippetLines: 6 });
  assert.deepEqual(h1, h2);
  assert.equal(JSON.stringify(h1, null, 2), JSON.stringify(h2, null, 2));
  assert.equal(h1.kind, HANDOFF_KIND);
  assert.equal(h1.schemaVersion, HANDOFF_SCHEMA_VERSION);
  assert.equal(h1.modId, 'demo_mod');
  assert.equal(h1.items.length, 3);
  assert.equal(h1.items[0].kind, 'compile-error', 'compile errors come first');
  assert.equal(h1.items[0].code, 'E0502');
  assert.ok(h1.items[0].snippet.split('\n').length <= 6);
  assert.ok(h1.tokenEstimateRaw >= h1.tokenEstimateHandoff);
  assert.ok(h1.tokenSavingsRatio >= 0 && h1.tokenSavingsRatio <= 1);
  assert.ok(!JSON.stringify(h1).includes(project), 'must redact projectDir absolute path');
  assert.ok(!JSON.stringify(h1).includes(os.tmpdir()), 'must redact tmpdir path');

  const outFile = path.join(project, 'HANDOFF.json');
  buildAgentHandoff(transpileResult, fixResult, { projectDir: project, maxSnippetLines: 6, outPath: outFile });
  assert.equal(fs.readFileSync(outFile, 'utf8'), `${JSON.stringify(h1, null, 2)}\n`);
});
