import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'vite';

// Exercise the production Vite constants without making GitHub requests or writing a bundle.
test('N02 hosted Deployment accepts only the package paired with this installer build', async t => {
  const output = await build({ logLevel: 'error', build: {
    write: false, lib: { entry: 'src/macro-source.js', formats: ['es'], fileName: 'release' },
  } });
  const entry = [output].flat()[0].output.find(file => file.isEntry);
  const { loadMainMacros } = await import('data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'));
  const sha = 'a'.repeat(40);
  let changed;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/commits/main')) return Response.json({ sha });
    const name = url.split('/').at(-1);
    const source = await readFile(new URL('../../macros/' + name, import.meta.url), 'utf8');
    return new Response(name === changed ? source + ' ' : source);
  });
  const files = await loadMainMacros();
  assert.equal(files[0].revision, sha);
  for (changed of ['manifest.json', ...files.map(file => file.name)]) {
    const run = {};
    await assert.rejects(loadMainMacros(undefined, run), /match this installer/, changed);
    assert.equal(run.files, undefined);
  }
});

test('official installer keeps its build commit for new runs and retries after main advances', async t => {
  const sha = 'c'.repeat(40);
  const settings = {
    GITHUB_SHA: sha, GITHUB_REPOSITORY: 'DevicesCoe/DivisibleWorkspaceBlueprint', GITHUB_REF: 'refs/heads/main',
    VITE_INSTALLER_URL: 'https://devicescoe.github.io/DivisibleWorkspaceBlueprint/', VITE_WEBEX_CLIENT_ID: 'fixture',
  };
  const { officialRevision } = await import('../vite.config.js');
  for (const invalid of [{ GITHUB_SHA: 'main' }, { GITHUB_SHA: '' }, { GITHUB_REF: 'refs/heads/latest' },
    { GITHUB_REPOSITORY: 'fork/DivisibleWorkspaceBlueprint' }, { VITE_INSTALLER_URL: 'https://example.test/' },
    { VITE_WEBEX_CLIENT_ID: '' }]) {
    assert.throws(() => officialRevision({ ...settings, GITHUB_ACTIONS: 'true', ...invalid }));
  }
  const original = process.env;
  process.env = { ...original, ...settings };
  t.after(() => { process.env = original; });
  const output = await build({ mode: 'official', logLevel: 'error', build: {
    write: false, lib: { entry: 'src/macro-source.js', formats: ['es'], fileName: 'release' },
  } });
  const entry = [output].flat()[0].output.find(file => file.isEntry);
  const { loadMainMacros } = await import('data:text/javascript;base64,' + Buffer.from(entry.code).toString('base64'));
  const base = 'https://raw.githubusercontent.com/DevicesCoe/DivisibleWorkspaceBlueprint/' + sha + '/macros/';
  let unavailable = true;
  let changed = false;
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/commits/main')) return Response.json({ sha: 'd'.repeat(40) });
    assert.ok(url.startsWith(base));
    const name = url.slice(base.length);
    if (unavailable && name === 'DWS_Node.js') return new Response(null, { status: 404 });
    const source = await readFile(new URL('../../macros/' + name, import.meta.url), 'utf8');
    return new Response(changed && name === 'DWS_Core.js' ? source + ' ' : source);
  });
  const run = {};
  await assert.rejects(loadMainMacros(undefined, run), /DWS_Node/);
  unavailable = false;
  const files = await loadMainMacros(undefined, run);
  assert.equal(files.length, 13);
  assert.equal(await loadMainMacros(undefined, run), files);
  assert.ok((await loadMainMacros()).every(file => file.revision === sha));
  changed = true;
  await assert.rejects(loadMainMacros(), /match this installer/);
  assert.ok(requests.mock.calls.every(call => call.arguments[0].startsWith(base)));
});
