import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkInventory, checkLinks, checkVersions, inventory, scripts } from '../scripts/check-release.mjs';
import { selectFiles } from '../release/export.mjs';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const entries = inventory().map(path => [path, '100644']);
const retired = ['CloudInstallationGuide.pdf', 'PremiseInstallationGuide.pdf', 'Divisible Workspaces Blueprint.pdf',
  'macros/DWS_Setup.js', 'macros/DWS_Wizard.js'];
const base = new Map(['LICENSE.txt', ...retired].map(path => [path, path]));

function inputs() {
  const paths = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').slice(0, -1);
  return new Map(paths.map(path => [path, path]));
}

test('export selects only production inputs and maps the production configuration and guide', () => {
  const source = inputs();
  const { selected, excluded } = selectFiles(source, base);
  assert.equal(selected.size, 186);
  assert.equal(selected.get('installer-site/vite.config.js'), 'installer-site/vite.production.js');
  assert.equal(selected.get('installer-site/README.md'), 'installer-site/release/README.md.in');
  assert.deepEqual([...selected.keys()].filter(p => p.endsWith('.cfg')).length, 19);
  for (const ext of ['.pdf', '.csv']) {
    assert.equal([...selected.keys()].filter(p => p.startsWith('wire-diagrams/') && p.endsWith(ext)).length, 42);
  }
  assert.equal([...selected.keys()].filter(p => p.startsWith('macros/')).length, 15);
  for (const name of ['macros/DWS_Validation.js', 'installer-site/src/validation/report.js',
    'installer-site/scripts/runtime-inputs.mjs']) assert.ok(selected.has(name));
  for (const name of ['installer-site/src/qualification.js', 'installer-site/server/webex-local.mjs',
    'installer-site/release/export.mjs', '.github/workflows/build-installer.yml']) assert.ok(excluded.includes(name));
  for (const path of retired) assert.ok(!selected.has(path));
  assert.deepEqual(selectFiles(new Map([...source].reverse()), base).selected, selected);
  assert.deepEqual(Object.keys(scripts), ['check:release', 'build:check', 'build:official']);
  checkInventory(entries);
  checkLinks([...selected.keys()], p => read(selected.get(p)));
});

test('rejects unknown inputs, unexpected upstream deletions, license changes and missing dependencies', () => {
  const source = inputs();
  for (const path of ['.env', 'macros/DWS_Config.js', 'installer-site/src/debug.js', 'wire-diagrams/lab.pdf']) {
    assert.throws(() => selectFiles(new Map(source).set(path, path), base), /Unclassified/);
  }
  assert.throws(() => selectFiles(source, new Map(base).set('new-upstream.md', 'new')), /removals/);
  assert.throws(() => selectFiles(source, new Map(base).set('LICENSE.txt', 'changed')), /license/);
  source.delete('installer-site/src/webex/accounts.js');
  assert.throws(() => selectFiles(source, base), /Missing input/);
});

test('release checks reject symlinks, missing files, extra tracked files and version drift', () => {
  assert.throws(() => checkInventory([['README.md', '120000']]), /regular file/);
  assert.throws(() => checkInventory(entries.slice(1)), /Missing release/);
  assert.throws(() => checkInventory([...entries, ['.scratch/debug', '100644']]), /Unexpected/);
  const manifest = JSON.parse(read('macros/manifest.json'));
  const pkg = JSON.parse(read('installer-site/package.json'));
  const lock = JSON.parse(read('installer-site/package-lock.json'));
  assert.equal(checkVersions(manifest, pkg, lock), manifest.version);
  assert.throws(() => checkVersions(manifest, { ...pkg, version: '1.0.1' }, lock), /versions differ/);
  lock.packages[''].version = '1.0.1';
  assert.throws(() => checkVersions(manifest, pkg, lock), /versions differ/);
});

test('case mismatches and fork dependencies fail even on a case-insensitive volume', () => {
  const { selected } = selectFiles(inputs(), base);
  for (const href of ['../license.txt', 'https://github.com/marklula/DivisibleWorkspaceBlueprint/blob/latest/LICENSE.txt']) {
    assert.throws(() => checkLinks(inventory(), p => read(selected.get(p)) +
      (p === 'installer-site/README.md' ? '\n[License](' + href + ')' : '')), /missing path|outside upstream/);
  }
});
