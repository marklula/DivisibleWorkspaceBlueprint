import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { control, modularPackage } from './fixtures/native-package.js';
import { localInstaller } from '../server/local-installer.mjs';
import { loadLocalMacros, loadMainMacros, validRuntime } from '../src/macro-source.js';
import { roomPlan } from '../src/plan.js';
import { deploymentScenario } from '../simulator/scenario.js';

async function request(url, { details, directory, site = 'same-origin', address = '::1', method = 'GET' } = {}) {
  let handle;
  localInstaller(details, directory).configureServer({ middlewares: { use(fn) { handle = fn; } } });
  const response = {
    writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
    end(body) { this.body = body; },
  };
  await handle({
    url, method, headers: { host: 'localhost:5180', 'sec-fetch-site': site },
    socket: { localPort: 5180, remoteAddress: address },
  }, response, () => { response.status = 404; });
  return response;
}

test('localhost loads only the working runtime files and pins them through retries', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/__local/macros');
    assert.equal(options.cache, 'no-store');
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    return new Response(response.body);
  });
  const run = {};
  const files = await loadLocalMacros(undefined, run);
  assert.ok(validRuntime(files));
  assert.match(run.revision, /^local-[a-f0-9]{64}$/);
  assert.deepEqual(files.map(file => file.name), ['DWS_Core.js', 'DWS_Communication.js', 'DWS_Switch.js', 'DWS_Storage.js', 'DWS_Peripherals.js', 'DWS_UI.js', 'DWS_AudioRouting.js', 'DWS_Camera.js', 'DWS_Workspace.js', 'DWS_Audio.js', 'DWS_Images.js', 'DWS_Navigator.js', 'DWS_Node.js']);
  for (const file of files) {
    const bytes = await readFile(new URL('../../macros/' + file.name, import.meta.url));
    assert.ok(file.source === new TextDecoder().decode(bytes), file.name);
    assert.ok(Object.isFrozen(file));
  }
  assert.equal(await loadLocalMacros(undefined, run), files);
  await assert.rejects(loadMainMacros(undefined, run), /saved runtime revision/);
  assert.equal(calls.mock.callCount(), 1);
  const reviewed = deploymentScenario('three-way');
  const plans = roomPlan({ ...reviewed, macroFiles: files });
  for (const [i, plan] of plans.entries()) {
    const generated = plan.macros.find(file => file.name === (i ? 'DWS_State.js' : 'DWS_Config.js'));
    assert.ok(generated.content.includes(JSON.stringify(run.revision)));
  }
});

test('local deployment fails without falling back to GitHub or mixing revisions', async t => {
  const snapshot = JSON.parse((await request('/__local/macros')).body);
  const { files } = snapshot;
  const cases = [
    new Response(null, { status: 500 }), Response.json({ ...snapshot, files: files.slice(1) }),
    Response.json({ ...snapshot, revision: 'a'.repeat(40) }),
    Response.json({ ...snapshot, manifestText: snapshot.manifestText + ' ' }),
    ...[{ source: ' ' }, { source: '<html>' }, { revision: 'local-' + 'b'.repeat(64) }].map(change =>
      Response.json({ ...snapshot, files: [{ ...files[0], ...change }, ...files.slice(1)] })),
  ];
  for (const response of cases) {
    const calls = t.mock.method(globalThis, 'fetch', async () => response);
    const run = {};
    await assert.rejects(loadLocalMacros(undefined, run), /local runtime macros/);
    assert.deepEqual(run, {});
    assert.deepEqual(calls.mock.calls.map(call => call.arguments[0]), ['/__local/macros']);
    calls.mock.restore();
  }
});

test('local macros and optional saved details stay separate and restricted to same-origin loopback requests', async () => {
  const details = '{"targets":[]}';
  assert.equal((await request('/__local/sign-in')).status, 404);
  assert.equal((await request('/__local/sign-in', { details })).body, details);
  assert.equal((await request('/__local/macros/DWS_Core.js')).status, 404);
  for (const url of ['/__local/macros', '/__local/sign-in']) {
    for (const change of [{ site: 'cross-site' }, { address: '192.0.2.1' }, { method: 'POST' }]) {
      assert.equal((await request(url, { details, ...change })).status, 403);
    }
  }
});

test('N02 local loading requires the manifest and includes every declared source in the revision', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dws-runtime-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = pathToFileURL(root + '/');
  const read = () => request('/__local/macros', { directory });
  for (const file of control) {
    if (file.name !== 'DWS_Workspace.js') await writeFile(join(root, file.name), file.source);
  }
  assert.equal((await read()).status, 500);

  const files = modularPackage();
  const manifest = files[0].manifest;
  const saveManifest = () => writeFile(join(root, 'manifest.json'), JSON.stringify(manifest));
  await saveManifest();
  assert.equal((await read()).status, 500);
  for (const file of files) await writeFile(join(root, file.name), file.source);
  const calls = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/__local/macros');
    const response = await read();
    return new Response(response.body, { status: response.status });
  });
  const run = {};
  const initial = await loadLocalMacros(undefined, run);
  assert.equal(initial.length, 13);
  assert.ok(initial.every(file => file.revision === run.revision && Object.isFrozen(file)));
  assert.equal(roomPlan({ ...deploymentScenario('three-way'), macroFiles: initial })[0].macros.length, 14);
  manifest.experiences = ['cisco'];
  await saveManifest();
  assert.equal(await loadLocalMacros(undefined, run), initial);
  assert.equal(calls.mock.callCount(), 1);
  const changed = await loadLocalMacros();
  assert.notEqual(changed[0].revision, run.revision);
  const camera = files.find(file => file.name === 'DWS_Camera.js');
  await writeFile(join(root, camera.name), camera.source + '\n// changed');
  assert.notEqual((await loadLocalMacros())[0].revision, changed[0].revision);
  await writeFile(join(root, camera.name), 'export const wrong = true;');
  await assert.rejects(loadLocalMacros(), /local runtime macros/);
  await writeFile(join(root, 'manifest.json'), '{');
  assert.equal((await read()).status, 500);
});
