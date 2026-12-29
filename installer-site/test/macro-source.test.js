import assert from 'node:assert/strict';
import test from 'node:test';
import { loadEntry } from './fixtures/roomos-runtime.js';
import { control, manifest, modularPackage } from './fixtures/native-package.js';
import { loadLocalMacros, loadMainMacros, readPackage, validRuntime } from '../src/macro-source.js';

const sha = 'a'.repeat(40);

function packageResponse(url) {
  if (url.endsWith('/macros/manifest.json')) return Response.json(manifest);
  const file = control.find(item => url.endsWith('/macros/' + item.name));
  return file ? new Response(file.source) : new Response(null, { status: 404 });
}

test('loads only the runtime macros from main and preserves their scopes', async (t) => {
  const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/commits/main')) return Response.json({ sha });
    return packageResponse(url);
  });
  const files = await loadMainMacros();
  assert.deepEqual(files.map(({ name, scope }) => [name, scope]), [
    ['DWS_Core.js', 'primary'], ['DWS_Communication.js', 'primary'], ['DWS_Switch.js', 'primary'], ['DWS_Storage.js', 'primary'], ['DWS_Peripherals.js', 'primary'], ['DWS_UI.js', 'primary'], ['DWS_AudioRouting.js', 'primary'], ['DWS_Camera.js', 'primary'], ['DWS_Workspace.js', 'primary'], ['DWS_Audio.js', 'primary'],
    ['DWS_Images.js', 'primary'], ['DWS_Navigator.js', 'shared'], ['DWS_Node.js', 'node'],
  ]);
  assert.deepEqual(requests.mock.calls.slice(2).map(({ arguments: [url] }) => url), files.map(({ name }) =>
    'https://raw.githubusercontent.com/DevicesCoe/DivisibleWorkspaceBlueprint/' + sha + '/macros/' + name));
  assert.deepEqual(files[0].manifest, manifest);
  assert.ok(files.every((file, index) => file.source === control[index].source));
});

test('fails deployment preparation if any main branch macro is unavailable', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => url.endsWith('/commits/main') ? Response.json({ sha }) : url.endsWith('/DWS_Node.js')
    ? new Response(null, { status: 404 })
    : packageResponse(url));
  await assert.rejects(loadMainMacros(), /Unable to load DWS_Node\.js.*main branch/);
});

test('a partial download retries the same commit and subsequent attempts reuse the exact files', async t => {
  let branch = sha;
  const run = {};
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/commits/main')) return Response.json({ sha: branch });
    if (url.endsWith('DWS_Node.js') && branch === sha) {
      branch = 'b'.repeat(40);
      return new Response(' ');
    }
    return packageResponse(url);
  });
  await assert.rejects(loadMainMacros(undefined, run), /DWS_Node/);
  const files = await loadMainMacros(undefined, run);
  assert.ok(validRuntime(files));
  assert.ok(files.every(file => file.revision === sha));
  assert.equal(await loadMainMacros(undefined, run), files);
  assert.equal(requests.mock.callCount(), 2 + 2 * control.length);
  assert.equal(validRuntime([...files.slice(1), { ...files[0], revision: branch }]), false);
  assert.equal(validRuntime(files.slice(1)), false);
});

test('rejects an unresolved revision before any source requests', async t => {
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json({ sha: 'main' }));
  await assert.rejects(loadMainMacros(), /resolve/);
  assert.equal(requests.mock.callCount(), 1);
});

test('N02 pins the manifest and all expanded sources in the same directory across a failed download', async t => {
  const files = modularPackage();
  const root = 'https://raw.githubusercontent.com/DevicesCoe/DivisibleWorkspaceBlueprint/' + sha + '/macros/';
  let fail = true;
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/commits/main')) return Response.json({ sha: fail ? sha : 'b'.repeat(40) });
    assert.ok(url.startsWith(root));
    if (url === root + 'manifest.json') return fail ? Response.json(files[0].manifest) : new Response(null, { status: 404 });
    const file = files.find(item => url === root + item.name);
    assert.ok(file);
    if (fail && file.name === 'DWS_Camera.js') return new Response(null, { status: 404 });
    return new Response(file.source);
  });
  const run = {};
  await assert.rejects(loadMainMacros(undefined, run), /DWS_Camera/);
  assert.equal(run.files, undefined);
  fail = false;
  const runtime = await loadMainMacros(undefined, run);
  assert.equal(runtime.length, 13);
  assert.ok(runtime.every(file => file.revision === sha && Object.isFrozen(file)));
  assert.throws(() => runtime[0].manifest.files[0].imports.pop(), TypeError);
  assert.equal(await loadMainMacros(undefined, run), runtime);
  await assert.rejects(loadLocalMacros(undefined, run), /saved runtime revision/);
  assert.equal(requests.mock.calls.filter(call => call.arguments[0].endsWith('/commits/main')).length, 1);
  assert.deepEqual(requests.mock.calls.slice(1).map(call => call.arguments[0]),
    ['manifest.json', ...files.map(file => file.name), ...files.map(file => file.name)].map(name => root + name));
});

test('N02 the full and reduced inventories have exact source graphs', async () => {
  assert.ok(validRuntime(control));
  const files = modularPackage().filter(file => file.name !== 'DWS_Workspace.js');
  const release = files[0].manifest;
  release.files = release.files.filter(file => file.name !== 'DWS_Workspace');
  release.files[0].imports = release.files[0].imports.filter(path => path !== './DWS_Workspace');
  assert.equal(validRuntime(files), false);
  // Model an intermediate release with the factory local to Core.
  const workspace = control.find(file => file.name === 'DWS_Workspace.js');
  files[0].source = files[0].source.replace("import { createWorkspace } from './DWS_Workspace';",
    () => workspace.source.replace('export function createWorkspace', 'function createWorkspace'));
  assert.ok(validRuntime(files));
  const source = control.find(file => file.name === 'DWS_Switch.js').source;
  const { DWS_SWITCH_PORTS } = await import('data:text/javascript,' + encodeURIComponent(source));
  assert.deepEqual(Object.keys(DWS_SWITCH_PORTS), manifest.switchTypes);
  assert.equal(validRuntime(control.map(({ manifest, ...file }) => file)), false);
});

test('N02 missing or malformed manifests stop before source downloads', async t => {
  for (const response of [new Response(null, { status: 404 }), new Response(null, { status: 403 }), new Response('{'), Response.json(null),
    new Response(new Uint8Array([255])), Response.json({ ...manifest, schema: 2 })]) {
    const request = t.mock.method(globalThis, 'fetch', async url => url.endsWith('/commits/main') ? Response.json({ sha }) : response);
    const run = {};
    await assert.rejects(loadMainMacros(undefined, run));
    assert.equal(request.mock.callCount(), 2);
    assert.equal(run.files, undefined);
    request.mock.restore();
  }
});

test('N02 a new Deployment cannot supply a revision in place of resolving main', async t => {
  const requests = t.mock.method(globalThis, 'fetch', packageResponse);
  await assert.rejects(loadMainMacros(undefined, { revision: sha }), /saved runtime revision/);
  assert.equal(requests.mock.callCount(), 0);
});

test('N02 retries a malformed manifest at the pinned commit before downloading sources', async t => {
  let attempts = 0;
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/commits/main')) return Response.json({ sha });
    if (url.endsWith('/manifest.json') && ++attempts === 1) return new Response('{');
    return packageResponse(url);
  });
  const run = {};
  await assert.rejects(loadMainMacros(undefined, run));
  assert.equal(requests.mock.callCount(), 2);
  assert.equal((await loadMainMacros(undefined, run))[0].revision, sha);
  assert.equal(attempts, 2);
  assert.equal(requests.mock.calls.filter(call => call.arguments[0].endsWith('/commits/main')).length, 1);
});

test('N01 and N02 reject quoted module bindings before evaluation or planning', () => {
  const files = structuredClone(control);
  const routing = files.find(file => file.name === 'DWS_AudioRouting.js');
  const audio = files.find(file => file.name === 'DWS_Audio.js');
  routing.source = routing.source.replace('import { SAM }', "import { 'absent' as SAM }");
  audio.source = "import xapi from 'xapi'; const SAM = {}; export { SAM as 'available' };";
  assert.equal(validRuntime(files), false);
  const installed = new Map(files.map(file => [file.name.slice(0, -3), file.source]));
  for (const name of ['xapi', 'DWS_State', 'DWS_Config']) installed.set(name, { default: {} });
  assert.throws(() => loadEntry(installed, 'DWS_Core', {}), /Unsupported module binding/);
});

test('N02 validates the full manifest before constructing any source path', async () => {
  const changes = {
    installer: m => m.installer++, protocol: m => m.protocol = 'DWS5', layout: m => m.directory = '.',
    screens: m => m.screens = 'numeric', experience: m => m.experiences.push('other'),
    switch: m => m.switchTypes.push('96 Port'), duplicateKey: m => m.switchTypes.push('8 Port'),
    extra: m => m.base = 'elsewhere', generated: m => m.generated.node.push('DWS_Config'),
    unsafe: m => m.files[1].file = '../DWS_Audio.js', alias: m => m.files[2].file = 'DWS_Core.js',
    unknown: m => Object.assign(m.files[4], { name: 'DWS_Unknown', file: 'DWS_Unknown.js' }),
    duplicate: m => m.files[4] = m.files[1], missing: m => m.files.splice(1, 1),
    role: m => m.files[3].role = 'node', entry: m => m.files[3].entry = true,
    inactive: m => m.files.find(file => file.name === 'DWS_Node').entry = false, crossRole: m => m.files[3].imports.push('./DWS_Node'),
    nodeState: m => m.files.find(file => file.name === 'DWS_Node').imports.pop(),
    backEdge: m => m.files[2].imports.push('./DWS_Core'),
    orphan: m => m.files[0].imports = m.files[0].imports.filter(path => path !== './DWS_Workspace'), unknownEdge: m => m.files[0].imports.push('./DWS_Other'),
    cycle: m => { m.files[1].imports.push('./DWS_Switch'); m.files[2].imports.push('./DWS_Communication'); },
  };
  const original = manifest;
  for (const [name, change] of Object.entries(changes)) {
    const data = structuredClone(original);
    change(data);
    const paths = [];
    await assert.rejects(readPackage(async path => {
      paths.push(path);
      return new TextEncoder().encode(JSON.stringify(data));
    }), undefined, name);
    assert.deepEqual(paths, ['manifest.json'], name);
  }
});

test('N02 rejects source drift, malformed syntax, undeclared dependencies and missing bindings', () => {
  const files = modularPackage();
  const change = (name, fields) => files.map(file => file.name === name ? { ...file, ...fields } : file);
  assert.ok(!validRuntime(files.slice(0, -1)));
  assert.ok(!validRuntime(change('DWS_UI.js', { revision: sha })));
  assert.ok(!validRuntime(change('DWS_UI.js', { scope: 'node' })));
  const images = "import images from './DWS_Images';\n";
  assert.ok(validRuntime(change('DWS_UI.js', { source: images + 'export function createUI() {}' })));
  for (const source of ['', '// factory', 'export function createUI(', 'export const other = 1;',
    "export { createUI } from './DWS_Workspace';", "import './DWS_Camera'; export const createUI = 1;",
    "export function createUI() { return import('./DWS_Camera'); }"]) {
    assert.equal(validRuntime(change('DWS_UI.js', { source: images + source })), false, source);
  }
  const core = files[0].source;
  assert.ok(validRuntime(change('DWS_Core.js', { source: "/* import './DWS_Other'; */\n" + core })));
  for (const path of ['DWS_UI', './DWS_UI.js', './other/DWS_UI', '../DWS_UI', './DWS_Camera']) {
    assert.equal(validRuntime(change('DWS_Core.js', { source: core.replace('./DWS_UI', path) })), false, path);
  }
});
