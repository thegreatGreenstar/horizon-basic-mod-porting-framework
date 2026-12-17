import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

test('skills have valid frontmatter and required phase commands', () => {
  const expected = {
    triage: ['horizon-port', 'env', 'inspect', 'classify', 'report', 'extract', 'parity'],
    convert: ['horizon-mod.toml', 'ported_from', 'Hooks', 'assets/', 'data/'],
    'build-verify': ['horizon-port env', 'cargo horizon-mod build', 'cargo horizon-mod check', '--trust-native-code'],
    parity: ['horizon-port parity compare', 'PARITY ACHIEVED', 'PASS'],
  };
  for (const [name, needles] of Object.entries(expected)) {
    const file = `skills/${name}/SKILL.md`;
    assert.ok(fs.existsSync(path.join(ROOT, file)), `missing ${file}`);
    const text = read(file);
    assert.match(text, /^---\nname: [a-z-]+\ndescription: .+\n---\n/);
    const frontmatter = text.match(/^---\n([\s\S]+?)\n---\n/)[1];
    assert.match(frontmatter, new RegExp(`^name: ${name}$`, 'm'));
    assert.match(frontmatter, /^description: .*Use it when .+$/m);
    for (const needle of needles) assert.ok(text.includes(needle), `${file} missing ${needle}`);
  }
});

test('skill examples are real transcripts and licence gates match policy', () => {
  for (const name of ['triage', 'convert', 'build-verify', 'parity']) {
    const file = `skills/${name}/SKILL.md`;
    const text = read(file);
    const example = text.match(/## Example\n([\s\S]*)$/);
    assert.ok(example, `${file} has no Example section`);
    const block = example[1].match(/```(?:text|sh)\n([\s\S]*?)```/);
    assert.ok(block, `${file} example is not a fenced transcript`);
    const transcript = block[1];
    assert.match(transcript, /^\$ .+/m, `${file} example has no command line`);
    assert.doesNotMatch(transcript, /\/home\/|\/Users\/|\/tmp\/|[A-Za-z]:\\|\bgreenstar\b/, `${file} example leaks a machine path`);
    for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (/^(?:https?:|#|mailto:)/.test(target)) continue;
      const [rel] = target.split('#');
      assert.ok(fs.existsSync(path.resolve(ROOT, 'skills', name, rel)), `${file} links to missing ${rel}`);
    }
  }
  for (const name of ['triage', 'convert']) {
    const text = read(`skills/${name}/SKILL.md`);
    for (const needle of ['Licence and clean-room gate', 'docs/policy.md', 'Permissive', 'Copyleft', 'All rights reserved', 'No-derivatives', 'Unknown']) {
      assert.match(text, new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), `${name} licence gate missing ${needle}`);
    }
  }
});

test('AGENTS.md and CLAUDE.md use a symlink and required docs exist', () => {
  const agents = fs.lstatSync(path.join(ROOT, 'AGENTS.md'));
  assert.ok(agents.isFile());
  const claude = fs.lstatSync(path.join(ROOT, 'CLAUDE.md'));
  assert.ok(claude.isSymbolicLink(), 'CLAUDE.md must be a symlink to AGENTS.md');
  assert.equal(fs.readlinkSync(path.join(ROOT, 'CLAUDE.md')), 'AGENTS.md');
  assert.equal(fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8'), read('AGENTS.md'));

  const requiredDocs = [
    'docs/porting-playbook.md',
    'docs/research-notes.md',
    'docs/env-probe.md',
    'docs/cli.md',
    'docs/policy.md',
    'docs/parity-plan-schema.md',
    'docs/todo.md',
    'docs/refs.md',
    'docs/testing.md',
    'docs/horizon.md',
    'docs/upstream.md',
    'docs/roadmap.json',
    'README.md',
    '.github/ISSUE_TEMPLATE/task.yml',
    '.github/ISSUE_TEMPLATE/tracker.yml',
    '.github/ISSUE_TEMPLATE/config.yml',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/workflows/test.yml',
    '.gitignore',
  ];
  for (const rel of requiredDocs) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `missing ${rel}`);
    assert.ok(fs.statSync(path.join(ROOT, rel)).size > 0, `empty ${rel}`);
  }
  assert.ok(read('docs/porting-playbook.md').includes('https://') || read('docs/research-notes.md').includes('https://'));
  const flat = (rel) => read(rel).replace(/\s+/g, ' ');
  assert.match(flat('docs/policy.md'), /support every mod in theory/i);
  assert.match(flat('docs/policy.md'), /Ported mods.*never committed here/i);
  assert.match(flat('AGENTS.md'), /Ported mods.*never be committed here/i);
  assert.match(flat('README.md'), /never committed to this repository/i);
  assert.match(read('docs/todo.md'), /What an issue must contain/);
  assert.match(read('AGENTS.md'), /docs\/policy\.md/);
  assert.match(read('AGENTS.md'), /no third-party runtime dependencies|Do not add third-party/i);
  assert.match(read('AGENTS.md'), /## Issue size/);
  assert.match(flat('AGENTS.md'), /Combine fragments/);
  assert.match(flat('AGENTS.md'), /Split what is too big/);
});

test('issue templates, PR contract and workflow carry the required contract', () => {
  const task = read('.github/ISSUE_TEMPLATE/task.yml');
  for (const label of ['References', 'Research', 'On-device data', 'Plan', 'How to prove it', 'Source checks', 'Gaps and open questions']) {
    assert.ok(task.includes(label), `task template missing ${label}`);
  }
  const tracker = read('.github/ISSUE_TEMPLATE/tracker.yml');
  assert.ok(tracker.includes('Goal'));
  assert.ok(tracker.includes('Children'));

  const pr = read('.github/PULL_REQUEST_TEMPLATE.md');
  assert.ok(pr.includes('N/A'));
  assert.ok(pr.includes('never as "passed"'));
  assert.ok(pr.includes('node test/run-tests.mjs'));
  assert.ok(pr.includes('No third-party runtime dependencies added'));
  assert.ok(pr.includes('clean-room') || pr.includes('cleanroom'));

  const workflow = read('.github/workflows/test.yml');
  assert.ok(workflow.includes('node test/run-tests.mjs'));
  for (const version of ['20', '22', '24']) assert.ok(workflow.includes(version));
  assert.ok(!workflow.includes('npm install'));
  assert.match(workflow, /permissions:\s*\n\s*contents: read/);
});

test('refs keys are unique and cited keys in roadmap exist', () => {
  const refs = read('docs/refs.md');
  const keys = [...refs.matchAll(/^\* \*\*\[([A-Z0-9-]+)\]\*\*/gm)].map((m) => m[1]);
  assert.ok(keys.length >= 20);
  assert.equal(new Set(keys).size, keys.length, 'duplicate refs key');
  const stripCode = (text) => text.replace(/`[^`]*`/g, '');
  const roadmapText = stripCode(read('docs/roadmap.json'));
  const cited = new Set([...roadmapText.matchAll(/\[([A-Z][A-Z0-9-]+)\]/g)].map((m) => m[1]));
  for (const key of cited) {
    if (key === 'KEY') continue;
    assert.ok(keys.includes(key), `roadmap cites unknown ref key [${key}]`);
  }
  for (const doc of ['docs/horizon.md', 'docs/upstream.md', 'docs/research-notes.md', 'docs/porting-playbook.md', 'docs/policy.md', 'docs/parity-plan-schema.md']) {
    const text = stripCode(read(doc));
    for (const match of text.matchAll(/\[([A-Z][A-Z0-9-]+)\]/g)) {
      const key = match[1];
      if (key === 'KEY') continue;
      assert.ok(keys.includes(key), `${doc} cites unknown ref key [${key}]`);
    }
  }
});

test('roadmap.json is a valid complete tree with one-session leaves', async () => {
  const { validateRoadmap, flattenTree } = await import('../scripts/sync-issues.mjs');
  const data = JSON.parse(read('docs/roadmap.json'));
  const errors = validateRoadmap(data);
  assert.deepEqual(errors, []);
  const nodes = flattenTree(data.root);
  assert.equal(nodes.filter((node) => node.kind === 'roadmap').length, 1);
  assert.ok(nodes.filter((node) => node.kind === 'sector').length >= 8);
  assert.ok(nodes.filter((node) => node.kind === 'subsector').length >= 16);
  assert.ok(nodes.filter((node) => node.kind === 'leaf').length >= 30);
  for (const node of nodes) {
    assert.ok(node.references && node.research && node.plan && node.proof && node.sourceChecks && node.gaps, `${node.key} incomplete`);
  }
});

test('runtime sources have zero third-party imports and package metadata is clean', async () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.ok(pkg.scripts.start.includes('src/mcp.mjs'));
  assert.ok(pkg.scripts.test.includes('test/run-tests.mjs'));
  assert.ok(pkg.bin['horizon-port']);
  assert.ok(pkg.bin['horizon-port-mcp']);
  for (const [name, target] of Object.entries(pkg.bin)) {
    assert.ok(fs.existsSync(path.join(ROOT, target)), `bin ${name} missing ${target}`);
  }

  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.mjs$/.test(entry.name)) files.push(full);
    }
  };
  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'test'));
  walk(path.join(ROOT, 'scripts'));
  assert.ok(files.length >= 8);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const specifiers = [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)]
      .map((m) => m[1]);
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:') || specifier.startsWith('.') || specifier.startsWith('/'),
        `${path.relative(ROOT, file)} imports third-party module ${specifier}`);
    }
    const requires = [...text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
    for (const specifier of requires) {
      assert.ok(specifier.startsWith('node:') || specifier.startsWith('.'), `${path.relative(ROOT, file)} requires third-party module ${specifier}`);
    }
  }
});
