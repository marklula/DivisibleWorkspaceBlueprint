import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { codecModelsForExperience } from '../src/device.js';
import { supportedSwitches, switchConfigurationPaths, wiringDiagramFilename } from '../src/prerequisites.js';

const root = new URL('../../', import.meta.url);
const repo = 'DevicesCoe/DivisibleWorkspaceBlueprint';
const main = 'https://github.com/' + repo + '/blob/main/';
const raw = 'https://raw.githubusercontent.com/' + repo + '/refs/heads/main/';
const site = 'https://devicescoe.github.io/DivisibleWorkspaceBlueprint/';

test('README and installer link to the production site and case-correct upstream files', async () => {
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const html = await readFile(new URL('installer-site/index.html', root), 'utf8');
  assert.ok(readme.includes('[Launch Web Installer](' + site + ')'));
  const paths = new Set();
  for (const [, href] of readme.matchAll(/\]\(([^)]+)\)/g)) {
    if (href.startsWith('#') || href === site) continue;
    const url = new URL(href, main);
    assert.ok(url.href.startsWith(main), href);
    paths.add(url.href.slice(main.length));
  }
  for (const [, href] of html.matchAll(/href="(https:\/\/[^"]*github[^"]+)"/g)) {
    const prefix = [main, raw].find(value => href.startsWith(value));
    assert.ok(prefix, href);
    paths.add(href.slice(prefix.length));
  }
  for (const file of ['AdministratorGuide.pdf', 'EndUserGuide.pdf']) {
    assert.ok(html.includes(raw + file));
    assert.ok(readme.includes(main + file));
  }
  const directories = new Map();
  for (const path of paths) {
    let directory = root;
    for (const component of path.split('/')) {
      if (!directories.has(directory.href)) directories.set(directory.href, await readdir(directory));
      assert.ok(directories.get(directory.href).includes(component), path);
      directory = new URL(component + '/', directory);
    }
  }
  for (const path of switchConfigurationPaths()) assert.ok(paths.has(path), path);
  assert.equal([...paths].filter(path => path.endsWith('.xlsx')).length, 4);
  const diagrams = await readdir(new URL('wire-diagrams/', root));
  for (const pdf of diagrams.filter(file => file.endsWith('.pdf'))) assert.ok(paths.has('wire-diagrams/' + pdf), pdf);
});

test('every selectable room has its matching PDF and Zoom stays a wiring reference', async () => {
  const readme = await readFile(new URL('README.md', root), 'utf8');
  const pdfs = await readdir(new URL('wire-diagrams/', root));
  const references = new Set();
  for (const [topology, prefix] of [['two-way', '2W'], ['three-way', '3W']]) {
    for (const [switchModel] of supportedSwitches(topology)) {
      for (const experience of ['cisco', 'mtr']) {
        const room = { topology, switchModel, experience };
        for (const model of codecModelsForExperience(experience)) {
          const filename = wiringDiagramFilename(room, model);
          assert.ok(pdfs.includes(filename), filename);
          assert.ok(filename.startsWith(prefix + '-'));
          assert.equal(filename.endsWith('-MTR.pdf'), experience === 'mtr');
          references.add(filename);
        }
        assert.equal(wiringDiagramFilename({ ...room, experience: 'zoom' }, 'Codec Pro G2'), undefined);
      }
    }
  }
  assert.equal(references.size, 28);
  const room = { topology: 'two-way', switchModel: 'C9200CX-8P', experience: 'cisco' };
  assert.equal(wiringDiagramFilename(room, 'Codec Pro'), '2W-G1-8P.pdf');
  assert.equal(wiringDiagramFilename({ ...room, topology: 'three-way' }, 'Codec Pro'), undefined);
  assert.equal(wiringDiagramFilename({ ...room, experience: 'mtr' }, 'Codec Pro'), undefined);
  const rows = readme.split('\n').filter(row => row.startsWith('| Codec Pro G2 |') && row.includes('-MTR.pdf'));
  assert.equal(rows.length, 7);
  for (const row of rows) {
    const links = [...row.matchAll(/\((wire-diagrams\/[^)]+)\)/g)].map(match => match[1]);
    assert.equal(links.length, 3);
    assert.equal(links[1], links[2]);
  }
});
