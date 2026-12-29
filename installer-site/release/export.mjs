import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkInventory, checkVersions, inventory, scripts } from '../scripts/check-release.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const reviewedBase = 'e0d3cf6c4d7532a0ac222558f72da572e4f10d91';
const reviewedSource = '165ca17356bd8caba3a08d2699d2c8e5f61f8a88';
const remote = 'https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint';
const options = { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 };
const git = (cwd, args, input) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args],
  { ...options, cwd, input }).trimEnd();
const repo = (...args) => git(root, args);
const jsonAt = (sha, path) => JSON.parse(repo('show', sha + ':' + path));
const site = 'installer-site/';
const retired = [
  'CloudInstallationGuide.pdf', 'Divisible Workspaces Blueprint.pdf', 'PremiseInstallationGuide.pdf',
  'macros/DWS_Setup.js', 'macros/DWS_Wizard.js',
];
const replacements = new Map([
  [site + 'README.md', site + 'release/README.md.in'],
  [site + 'vite.config.js', site + 'vite.production.js'],
]);
const development = new Set([
  '.github/workflows/build-installer.yml', '.gitignore', 'AGENTS.md', 'GLOSSARY.md', 'Divisible Workspaces Blueprint.pdf',
  ...['.env.local.example', '.gitignore', 'qualification.html', 'scripts/check-hosted-package.mjs',
    'scripts/qualify-readings.mjs', 'src/qualification.js', 'src/room-mark.svg',
    'src/assets/cisco-room-navigator-wall.png', 'src/assets/zoom-logo.png'].map(p => site + p),
  ...replacements.keys(),
]);

function entries(ref) {
  const result = new Map();
  for (const row of repo('ls-tree', '-rz', ref).split('\0').slice(0, -1)) {
    const [header, path] = row.split('\t');
    const [mode, type, oid] = header.split(' ');
    assert.equal(mode + ' ' + type, '100644 blob', 'Expected a regular file: ' + path);
    result.set(path, oid);
  }
  return result;
}

export function selectFiles(source, base) {
  const selected = new Map();
  const excluded = new Set(source.keys());
  for (const path of inventory()) {
    const from = replacements.get(path) ?? path;
    assert.ok(source.has(from), 'Missing input: ' + from);
    selected.set(path, source.get(from));
    excluded.delete(from);
  }
  for (const path of excluded) {
    if (development.has(path) || /^(agents|docs|installer-site\/(test|server|simulator|release))\//.test(path)) continue;
    if (/^installer-site\/src\/assets\/wire-diagrams\/(?:fullres\/)?[23]W-(?:EQ|G2)-(?:8|12|24)P\.(?:png|webp)$/.test(path)) continue;
    throw Error('Unclassified input: ' + path);
  }
  assert.deepEqual([...base.keys()].filter(path => !selected.has(path)).sort(), retired, 'Review upstream removals');
  assert.equal(selected.get('LICENSE.txt'), base.get('LICENSE.txt'), 'Review license changes');
  return { selected, excluded: [...excluded].sort() };
}

function cleanLatest() {
  assert.equal(repo('branch', '--show-current'), 'latest', 'Run from latest');
  assert.equal(repo('status', '--porcelain', '--untracked-files=all'), '', 'Commit or set aside local changes first');
  return repo('rev-parse', 'HEAD');
}

function buildCandidate(directory, source, base, selected) {
  const run = (...args) => git(directory, args);
  assert.equal(run('rev-parse', 'HEAD'), base);
  const pkg = jsonAt(source, site + 'package.json');
  assert.equal(pkg.scripts['build:official'], scripts['build:official']);
  pkg.scripts = scripts;
  const packageBlob = git(directory, ['hash-object', '-w', '--stdin'], JSON.stringify(pkg, null, 2) + '\n');
  selected.set(site + 'package.json', packageBlob);

  // Populate only the new detached worktree's index from committed blobs. Never stage a directory.
  run('read-tree', '--empty');
  git(directory, ['update-index', '--index-info'], [...selected].map(([path, oid]) =>
    '100644 ' + oid + '\t' + path + '\n').join(''));
  run('checkout-index', '--all');
  const tree = run('write-tree');
  const files = entries(tree);
  checkInventory([...files.keys()].map(path => [path, '100644']));
  assert.deepEqual(files, selected);
  const before = entries(base);
  const changes = [];
  for (const path of [...new Set([...selected.keys(), ...before.keys()])].sort()) {
    const old = before.get(path), oid = selected.get(path);
    const status = !old ? 'added' : !oid ? 'removed' : old === oid ? 'unchanged' : 'modified';
    changes.push({ path, status, old, oid });
  }
  // Some reviewed inputs contain CRLF or trailing spaces, including byte-sensitive runtime sources.
  const diff = spawnSync('git', ['diff', '--check', base, tree], { ...options, cwd: directory });
  if (diff.status !== 0 && diff.status !== 2) throw Error(diff.stderr || 'Unable to check diff');
  const warnings = diff.stdout.split('\n').filter(line => line && !line.startsWith('+'));
  const original = entries(reviewedSource);
  for (const warning of warnings) {
    const path = warning.split(':')[0];
    assert.ok(selected.has(path) && selected.get(path) === original.get(path) &&
      warning.endsWith(': trailing whitespace.'), 'New diff warning: ' + warning);
  }
  if (diff.status) assert.ok(warnings.length);
  const checks = verify(directory);
  assert.equal(run('write-tree'), tree);
  run('diff', '--exit-code', '--quiet');
  for (const file of changes.filter(item => item.oid)) {
    const bytes = readFileSync(join(directory, file.path));
    const oid = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    assert.equal(oid, file.oid, 'Checkout bytes differ: ' + file.path);
    file.sha256 = createHash('sha256').update(bytes).digest('hex');
  }
  return { tree, changes, checks, inheritedWhitespace: warnings };
}

function verify(directory) {
  const cwd = join(directory, site);
  const checks = [];
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(VITE_|DWS_|GITHUB_|WEBEX_|APTABASE_|INSTALLER_URL$)/.test(key)) delete env[key];
  }
  function check(command, args, settings = {}) {
    console.log(command, ...args);
    execFileSync(command, args, { cwd, env: { ...env, ...settings }, stdio: 'inherit' });
    checks.push({ command: [command, ...args].join(' '), passed: true });
  }
  check('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  check('npm', ['run', 'check:release']);
  check('npm', ['run', 'build:check']);
  const sha = 'c'.repeat(40);
  check('npm', ['run', 'build:official'], {
    GITHUB_SHA: sha, VITE_WEBEX_CLIENT_ID: 'release-fixture',
    VITE_INSTALLER_URL: 'https://devicescoe.github.io/DivisibleWorkspaceBlueprint/',
    VITE_APTABASE_APP_KEY: 'A-EU-0000000000',
  });
  const dist = join(cwd, 'dist');
  assert.deepEqual(readFileSync(join(dist, 'LICENSE.txt')), readFileSync(join(directory, 'LICENSE.txt')));
  const assets = join(dist, 'assets');
  const files = readdirSync(assets);
  assert.equal(files.filter(name => name.endsWith('.pdf')).length, 42);
  const js = files.filter(name => name.endsWith('.js')).map(name => readFileSync(join(assets, name), 'utf8')).join('');
  assert.ok(js.includes(sha) && js.includes('release-fixture'));
  for (const value of ['/__local/', 'localhost:5180', '/commits/main', '/webex/api', 'qualification.html',
    'marklula/', '/simulator/', 'wire-diagrams/undefined']) assert.ok(!js.includes(value), value);
  checks.push({ command: 'Official fixture bundle, wiring PDFs and license', passed: true });
  return checks;
}

function main(args) {
  const create = args[0] === '--create';
  assert.ok((create && args.length === 4) || (args.length === 1 && args[0] === '--dry-run'),
    'Use --dry-run or --create <source> <base> <tree> from the reviewed report');
  assert.ok(Number(process.versions.node.split('.')[0]) >= 24, 'Use Node.js 24');
  for (const name of ['GIT_INDEX_FILE', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) {
    assert.ok(!process.env[name], 'Unset ' + name + ' before exporting');
  }
  const source = cleanLatest();
  assert.equal(repo('remote', 'get-url', 'upstream').replace(/\.git$/, ''), remote);
  repo('fetch', '--no-tags', 'upstream', 'main:refs/remotes/upstream/main');
  const base = repo('rev-parse', 'upstream/main');
  assert.equal(base, reviewedBase, 'Upstream changed. Review the diff and update the approved base before exporting.');
  const version = checkVersions(jsonAt(source, 'macros/manifest.json'), jsonAt(source, site + 'package.json'),
    jsonAt(source, site + 'package-lock.json'));
  const branch = 'release/' + version;
  if (create) {
    assert.deepEqual(args.slice(1, 3), [source, base], 'The reviewed inputs changed');
    assert.equal(repo('branch', '--list', branch), '', 'Release branch already exists');
  }
  const { selected, excluded } = selectFiles(entries(source), entries(base));
  const temp = mkdtempSync(join(tmpdir(), 'blueprint-release-'));
  const directory = join(temp, 'candidate');
  repo('worktree', 'add', '--quiet', '--detach', '--no-checkout', directory, base);
  try {
    const report = { version, source, base, branch, excluded, ...buildCandidate(directory, source, base, selected) };
    assert.equal(cleanLatest(), source);
    assert.equal(repo('rev-parse', 'upstream/main'), base);
    const reports = join(root, '.scratch', 'production');
    mkdirSync(reports, { recursive: true });
    const path = join(reports, version + '-' + source.slice(0, 12) + (create ? '-candidate' : '-dry-run') + '.json');
    if (create) {
      assert.equal(report.tree, args[3], 'The candidate differs from the reviewed tree');
      assert.equal(repo('ls-remote', 'upstream', 'refs/heads/main').split('\t')[0], base, 'Upstream changed during export');
      git(directory, ['commit', '--quiet', '-m', 'Release Divisible Workspace Blueprint ' + version]);
      report.commit = git(directory, ['rev-parse', 'HEAD']);
      assert.equal(repo('rev-parse', report.commit + '^{tree}'), report.tree);
      assert.equal(repo('show', '-s', '--format=%P', report.commit), base);
      repo('branch', branch, report.commit);
    }
    writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
    console.log('Report:', path);
    console.log('Verified', selected.size, 'files. Inherited whitespace warnings:', report.inheritedWhitespace.length);
    console.log(create ? branch + ' ' + report.commit : 'After review: --create ' + [source, base, report.tree].join(' '));
  } finally {
    // Only this process's unique scratch checkout is removed, including its dependencies and dist.
    repo('worktree', 'remove', '--force', directory);
    rmdirSync(temp);
  }
}

if (import.meta.main) main(process.argv.slice(2));
