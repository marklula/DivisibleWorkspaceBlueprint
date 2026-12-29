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
