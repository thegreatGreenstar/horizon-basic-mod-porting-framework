import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
}

const TASK_SECTIONS = ['References', 'Research', 'On-device data', 'Plan', 'How to prove it', 'Source checks', 'Gaps and open questions'];

function missingTaskSections(text) {
  return TASK_SECTIONS.filter((label) => !text.includes(label));
}

function refKeys(text) {
  return [...text.matchAll(/^\* \*\*\[([A-Z0-9-]+)\]\*\*/gm)].map((match) => match[1]);
}

function firstLine(text) {
  return text.split(/\r?\n/)[0];
}

function duplicateValues(values) {
  const seen = new Set();
  const duplicates = new Set();
  for (const value of values) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return [...duplicates].sort();
}

function unknownCitedKeys(text, keys) {
  const stripped = text.replace(/`[^`]*`/g, '');
  const cited = new Set([...stripped.matchAll(/\[([A-Z][A-Z0-9-]+)\]/g)].map((match) => match[1]));
  return [...cited].filter((key) => key !== 'KEY' && !keys.includes(key)).sort();
}

function skillErrors(raw, dirName) {
  const text = raw.replace(/\r\n/g, '\n');
  const errors = [];
  const match = text.match(/^---\n([\s\S]+?)\n---\n/);
  if (!match) return ['missing frontmatter'];
  const frontmatter = match[1];
  const name = frontmatter.match(/^name: (.+)$/m)?.[1];
  if (name !== dirName) errors.push(`frontmatter name ${name ?? '(none)'} does not match directory ${dirName}`);
  if (!/^description: .*Use it when .+$/m.test(frontmatter)) errors.push('missing description with a "Use it when" clause');
  return errors;
}

function claudeSymlinkErrors(dir) {
  const target = path.join(dir, 'CLAUDE.md');
  let stat;
  try {
    stat = fs.lstatSync(target);
  } catch {
    return ['CLAUDE.md missing'];
  }
  if (!stat.isSymbolicLink()) return ['CLAUDE.md is not a symlink'];
  const link = fs.readlinkSync(target);
  const errors = [];
  if (link !== 'AGENTS.md') errors.push(`CLAUDE.md points to ${link} instead of AGENTS.md`);
  if (!fs.existsSync(path.resolve(dir, link))) {
    errors.push(`CLAUDE.md target ${link} does not exist`);
  } else if (fs.readFileSync(target, 'utf8') !== fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')) {
    errors.push('CLAUDE.md content differs from AGENTS.md');
  }
  return errors;
}

function findNode(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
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
    assert.deepEqual(skillErrors(text, name), [], `${file} frontmatter is invalid`);
    for (const needle of needles) assert.ok(text.includes(needle), `${file} missing ${needle}`);
  }
});

test('build docs warn about native trust and install locations', () => {
  const flat = (rel) => read(rel).replace(/\s+/g, ' ');
  for (const rel of ['skills/build-verify/SKILL.md', 'docs/porting-playbook.md']) {
    assert.match(flat(rel), /horizon-mods\//i, `${rel} must name the content install directory`);
    assert.match(flat(rel), /horizon-native-mods\//i, `${rel} must name the native install directory`);
    assert.match(flat(rel), /horizon-mods\.txt/i, `${rel} must name the enable file`);
    assert.match(flat(rel), /--trust-native-code/, `${rel} must name the native trust flag`);
    assert.match(flat(rel), /unsandboxed|cannot be sandboxed/i, `${rel} must warn that native code is unsandboxed`);
  }
});

test('pilot selection records four tiers, licences and evidence sources', () => {
  const text = read('docs/pilot-ports.md');
  const flat = text.replace(/\s+/g, ' ');
  const names = ['Shine', 'AppleSkin', 'Comforts', "Farmer's Delight"];
  for (const name of names) assert.ok(flat.includes(name), `missing pilot ${name}`);
  const positions = names.map((name) => flat.indexOf(name));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), 'pilots must be in P1 to P4 order, Shine first and Farmer\'s Delight fourth');
  assert.match(flat, /\| P1 \| Shine \|/);
  assert.match(flat, /\| P4 \| Farmer's Delight \|/);
  for (const tier of ['client/rendering', 'data/content', 'logic/client', 'block entity/machine']) assert.ok(flat.includes(tier), `missing tier ${tier}`);
  for (const licence of ['MIT', 'The Unlicense', 'LGPL-3.0-or-later', 'PolyForm Shield 1.0.0']) assert.ok(flat.includes(licence), `missing licence ${licence}`);
  for (const evidence of ['Source for requirements', 'original as oracle', 'independently written port']) {
    assert.ok(flat.includes(evidence), `missing evidence source ${evidence}`);
  }
  assert.match(flat, /outside this repository/);
  assert.match(flat, /nothing from the workspace is committed/i);
  assert.match(flat, /## Triage results/);
  assert.match(flat, /## One-session sizing/);
  for (const number of ['#119', '#120', '#121', '#124']) assert.ok(flat.includes(number), `missing pilot brief ${number}`);
  assert.match(flat, /no toolkit bug was observed/i);
  const record = fs.readFileSync(path.join(ROOT, 'docs/pilot-ports.md'));
  assert.equal(record.includes(0), false, 'the pilot record must be text');
  assert.doesNotMatch(record.toString('utf8'), /UEsDB|JVBERi0|data:[a-z/+]+;base64/, 'the pilot record must not embed a mod binary');
});

test('conversion briefs keep issue 143 synthetic scope and candidate split', () => {
  for (const rel of ['docs/wasm-to-native-conversion.md', 'docs/native-to-wasm-conversion.md']) {
    const flat = read(rel).replace(/\s+/g, ' ');
    assert.match(flat, /keep #126 to #132 scoped to synthetic fixtures/i, `${rel} must record the synthetic scope`);
    assert.match(flat, /maintainer personally uses and intends to maintain/i, `${rel} must limit real ports`);
    assert.match(flat, /docs\/conversion-candidates\.md/, `${rel} must point at the candidate list`);
  }
});

test('conversion candidates split native and wasm routes without retargeting synthetic leaves', () => {
  const flat = read('docs/conversion-candidates.md').replace(/\s+/g, ' ');
  for (const name of ['Lithium', 'FerriteCore', 'Mouse Tweaks', 'Ksyxis']) assert.ok(flat.includes(name), `missing native candidate ${name}`);
  for (const name of ['No Chat Reports', 'Leaves Be Gone', 'Villager Names', 'Universal Graves']) assert.ok(flat.includes(name), `missing wasm candidate ${name}`);
  assert.match(flat, /already on Horizon/i);
  assert.match(flat, /AppleSkin/);
  assert.match(flat, /keep #126 to #132 scoped to synthetic fixtures/i);
  assert.match(flat, /personally uses and intends to maintain/i);
  assert.match(flat, /\[MODRINTH-API\]/);
  assert.match(flat, /\[HORIZON-MOD-INDEX\]/);
  assert.match(flat, /#149/);
  assert.match(flat, /optimization-first entries are deprioritized/i);
  assert.match(flat, /simple mod/i);
});

test('black-box guidance keeps clean-room and observation requirements', () => {
  const flat = (rel) => read(rel).replace(/\s+/g, ' ');
  for (const rel of ['docs/porting-playbook.md', 'skills/triage/SKILL.md', 'docs/observation-evidence.md']) {
    assert.match(flat(rel), /all rights reserved|no licence/i, `${rel} must name the restrictive licence case`);
    assert.match(flat(rel), /permission/i, `${rel} must name the publication permission gate`);
    assert.match(flat(rel), /redact/i, `${rel} must require redaction`);
    assert.match(flat(rel), /limitations/i, `${rel} must require recorded limitations`);
  }
  const template = fs.readFileSync(path.join(ROOT, 'docs/observation-evidence.md'));
  assert.equal(template.includes(0), false, 'the evidence template must be text');
  assert.doesNotMatch(template.toString('utf8'), /data:[a-z/+]+;base64|UEsDB|JVBERi0/, 'the template must not embed a copied binary');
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
  for (const rel of ['docs/policy.md', 'skills/triage/SKILL.md', 'skills/convert/SKILL.md']) {
    const flat = read(rel).replace(/\s+/g, ' ');
    assert.match(flat, /personal usage/i, `${rel} must document personal usage prompt`);
    assert.match(flat, /public redistribution/i, `${rel} must document public redistribution gate`);
    assert.match(flat, /responsibility disclaimer/i, `${rel} must document responsibility disclaimer`);
    assert.match(flat, /--opt-out/i, `${rel} must document --opt-out for default-on open-source transpilation`);
  }
});

test('.gitattributes keeps text files LF on every platform', () => {
  const attributes = read('.gitattributes');
  assert.match(attributes, /^\* text=auto eol=lf$/m, 'text files must check out with LF');
  assert.match(attributes, /^\*\.jar binary$/m, 'the fixture archive must stay binary');
});

test('AGENTS.md and CLAUDE.md use a symlink and required docs exist', () => {
  const agents = fs.lstatSync(path.join(ROOT, 'AGENTS.md'));
  assert.ok(agents.isFile());
  assert.deepEqual(claudeSymlinkErrors(ROOT), []);

  const requiredDocs = [
    'docs/porting-playbook.md',
    'docs/research-notes.md',
    'docs/env-probe.md',
    'docs/cli.md',
    'docs/policy.md',
    'docs/phase-5-dependencies.md',
    'docs/parity-plan-schema.md',
    'docs/todo.md',
    'docs/refs.md',
    'docs/testing.md',
    'docs/horizon.md',
    'docs/upstream.md',
    'docs/roadmap.json',
    'docs/observation-evidence.md',
    'docs/pilot-ports.md',
    'docs/wasm-to-native-conversion.md',
    'docs/native-to-wasm-conversion.md',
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
  assert.match(flat('docs/horizon.md'), /--json` is a global launcher option/);
  assert.ok(!flat('docs/horizon.md').includes('global flag placement is *(unverified)*'), 'the launcher JSON placement is resolved');
  assert.match(flat('docs/research-notes.md'), /Windows and macOS Horizon home defaults are still unverified/);
  assert.match(flat('docs/policy.md'), /Ported mods stay outside this repository/i);
  const notices = flat('THIRD_PARTY_NOTICES.md');
  assert.match(notices, /Horizon.*GNU LGPL version 3/, 'notices must record the verified Horizon licence');
  assert.match(notices, /code merged before the change stays MIT/, 'notices must record the pre-change MIT grant');
  assert.ok(!read('docs/refs.md').includes('docs/modding/src/native-route/'), 'refs must not point at the stale native-route path');
  assert.match(flat('docs/porting-playbook.md'), /never committed here/i);
  assert.match(flat('docs/porting-playbook.md'), /caller-supplied workspace outside this repository/i);
  assert.match(flat('skills/triage/SKILL.md'), /external workspace/i);
  const ignore = read('.gitignore');
  assert.match(ignore, /^\*\.hmod$/m, '.gitignore must ignore ported .hmod outputs');
  assert.match(ignore, /^ports\/$/m, '.gitignore must ignore a local ports workspace');
  assert.match(ignore, /^port-workspaces\/$/m, '.gitignore must ignore local port workspaces');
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
  assert.deepEqual(missingTaskSections(task), [], 'task template is missing a required section');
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
  const keys = refKeys(refs);
  assert.ok(keys.length >= 20);
  assert.deepEqual(duplicateValues(keys), [], 'duplicate refs key');
  assert.deepEqual(unknownCitedKeys(read('docs/roadmap.json'), keys), [], 'roadmap cites unknown ref key');
  for (const doc of ['docs/horizon.md', 'docs/upstream.md', 'docs/research-notes.md', 'docs/porting-playbook.md', 'docs/policy.md', 'docs/parity-plan-schema.md']) {
    assert.deepEqual(unknownCitedKeys(read(doc), keys), [], `${doc} cites unknown ref key`);
  }
});

test('playbook walkthrough commands exist in the CLI usage and stay path-free', () => {
  const playbook = read('docs/porting-playbook.md');
  const start = playbook.indexOf('## 9. Walkthrough');
  const end = playbook.indexOf('## 10. Current limitations');
  assert.ok(start >= 0 && end > start, 'walkthrough section missing');
  const section = playbook.slice(start, end);
  const cli = read('src/cli.mjs');
  const commands = [...section.matchAll(/^horizon-port ([a-z][a-z-]*)(?: (plan|compare))?/gm)]
    .map((match) => (match[2] ? `${match[1]} ${match[2]}` : match[1]));
  assert.ok(new Set(commands).size >= 6, `expected at least 6 distinct CLI commands, saw ${new Set(commands).size}`);
  for (const command of new Set(commands)) {
    assert.ok(cli.includes(command), `walkthrough uses a CLI command missing from the usage: ${command}`);
  }
  assert.doesNotMatch(section, /\/home\/|\/Users\/|[A-Za-z]:\\/, 'walkthrough leaks a machine path');
  assert.match(section, /blocked/, 'walkthrough must label unavailable build steps');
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

test('docs validators reject broken inputs', async () => {
  const { validateRoadmap, flattenTree } = await import('../scripts/sync-issues.mjs');
  const data = JSON.parse(read('docs/roadmap.json'));
  const clone = () => JSON.parse(JSON.stringify(data));

  const roadmap = clone();
  findNode(roadmap.root, (node) => node.kind === 'leaf').plan = '';
  assert.ok(validateRoadmap(roadmap).some((error) => /missing plan/.test(error)), 'empty leaf plan must fail');

  const withChild = clone();
  findNode(withChild.root, (node) => node.kind === 'leaf').children = [{ key: 'extra', title: 'Extra', kind: 'leaf' }];
  assert.ok(validateRoadmap(withChild).some((error) => /must not have children/.test(error)), 'leaf with children must fail');

  const childless = clone();
  findNode(childless.root, (node) => node.kind === 'subsector').children = [];
  assert.ok(validateRoadmap(childless).some((error) => /has no children/.test(error)), 'tracker without children must fail');

  const duplicated = clone();
  const sectorTitle = flattenTree(duplicated.root).find((node) => node.kind === 'sector').title;
  findNode(duplicated.root, (node) => node.kind === 'leaf').title = sectorTitle;
  assert.ok(validateRoadmap(duplicated).some((error) => /duplicate title/.test(error)), 'duplicate title must fail');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-docs-'));
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# Rules\n');
    assert.deepEqual(claudeSymlinkErrors(dir), ['CLAUDE.md missing']);
    fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'));
    assert.deepEqual(claudeSymlinkErrors(dir), []);
    fs.unlinkSync(path.join(dir, 'CLAUDE.md'));
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# Rules\n');
    assert.deepEqual(claudeSymlinkErrors(dir), ['CLAUDE.md is not a symlink']);
    fs.unlinkSync(path.join(dir, 'CLAUDE.md'));
    fs.symlinkSync('README.md', path.join(dir, 'CLAUDE.md'));
    assert.ok(claudeSymlinkErrors(dir).some((error) => /points to README\.md/.test(error)), 'wrong symlink target must fail');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  assert.deepEqual(skillErrors('---\nname: triage\ndescription: Port mods. Use it when porting.\n---\n', 'triage'), []);
  assert.deepEqual(skillErrors('---\r\nname: triage\r\ndescription: Port mods. Use it when porting.\r\n---\r\n', 'triage'), []);
  assert.equal(firstLine('#!/usr/bin/env node\r\nrest'), '#!/usr/bin/env node');
  assert.ok(skillErrors('---\nname: convert\ndescription: Port mods. Use it when porting.\n---\n', 'triage').some((error) => /does not match directory/.test(error)), 'mismatched skill name must fail');
  assert.ok(skillErrors('---\nname: triage\ndescription: Port mods.\n---\n', 'triage').some((error) => /missing description/.test(error)), 'skill without a "Use it when" clause must fail');

  const fullTemplate = TASK_SECTIONS.join('\n');
  assert.deepEqual(missingTaskSections(fullTemplate), []);
  assert.deepEqual(missingTaskSections(TASK_SECTIONS.filter((label) => label !== 'How to prove it').join('\n')), ['How to prove it']);

  assert.deepEqual(duplicateValues(['A', 'B', 'A']), ['A']);
  assert.deepEqual(unknownCitedKeys('see [KNOWN] and `[CODE]` and [MISSING]', ['KNOWN']), ['MISSING']);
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
    const full = path.join(ROOT, target);
    assert.ok(fs.existsSync(full), `bin ${name} missing ${target}`);
    assert.match(firstLine(fs.readFileSync(full, 'utf8')), /^#!\/usr\/bin\/env node$/, `bin ${name} needs a node shebang`);
    // Windows checkouts carry no POSIX executable bits, so there is no mode to check there.
    if (process.platform !== 'win32') {
      assert.ok(fs.statSync(full).mode & 0o111, `bin ${name} (${target}) is not executable`);
    }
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

test('core modules under src/core have zero third-party imports and the barrel is the only public entry', () => {
  const coreDir = path.join(ROOT, 'src', 'core');
  const files = fs.readdirSync(coreDir).filter((name) => name.endsWith('.mjs')).sort();
  assert.ok(files.length >= 10, `expected the split core modules under src/core, found ${files.length}`);
  for (const name of files) {
    const text = fs.readFileSync(path.join(coreDir, name), 'utf8');
    const specifiers = [...text.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)]
      .map((m) => m[1]);
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith('node:') || specifier.startsWith('.') || specifier.startsWith('/'),
        `src/core/${name} imports third-party module ${specifier}`);
    }
  }
  const barrel = read('src/core.mjs');
  const barrelSpecifiers = [...barrel.matchAll(/(?:^|\n)\s*export\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(barrelSpecifiers.length >= 10, 'src/core.mjs must re-export the src/core modules');
  for (const specifier of barrelSpecifiers) {
    assert.ok(specifier.startsWith('./core/'), `src/core.mjs must re-export only from ./core/*, found ${specifier}`);
  }
  for (const entry of ['src/cli.mjs', 'src/mcp.mjs']) {
    const specifiers = [...read(entry).matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const relative = specifiers.filter((specifier) => specifier.startsWith('.'));
    assert.deepEqual(relative, ['./core.mjs'], `${entry} must import implementation symbols only from ./core.mjs`);
  }
});
