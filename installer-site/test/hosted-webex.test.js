import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';

const site = 'https://devicescoe.github.io/DivisibleWorkspaceBlueprint/';

async function bundled(entry, mode) {
  const output = await build({ configFile: false, mode, logLevel: 'error',
    define: { 'import.meta.env.VITE_INSTALLER_URL': JSON.stringify(site) },
    build: { write: false, lib: { entry: 'src/webex/' + entry + '.js', formats: ['es'], fileName: entry } },
  });
  const module = [output].flat()[0].output.find(file => file.isEntry);
  return import('data:text/javascript;base64,' + Buffer.from(module.code).toString('base64'));
}

test('only the official Pages address accepts production sign-in and callbacks', async t => {
  const oauth = await bundled('oauth', 'official');
  const preview = await bundled('oauth', 'production');
  const browser = new EventTarget();
  let request;
  const popup = { location: { replace(url) { request = new URL(url); } }, close() {} };
  browser.open = () => popup;
  const storage = new Map();
  const replacements = [];
  Object.assign(globalThis, {
    location: new URL(site), window: browser,
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key) },
    history: { replaceState: (_, __, path) => replacements.push(path) },
  });
  t.after(() => {
    for (const key of ['window', 'history', 'location', 'sessionStorage']) delete globalThis[key];
  });
  assert.equal(preview.createWebexSession('fixture').configured, false);
  for (const url of ['http://localhost:5180/', 'https://marklula.github.io/DivisibleWorkspaceBlueprint/',
    site + 'qualification.html', site.slice(0, -1), site + 'other/', new URL('/', site)]) {
    globalThis.location = new URL(url);
    assert.equal(oauth.createWebexSession('fixture').configured, false);
    assert.equal(oauth.createWebexSession('fixture', undefined, { qualification: true }).configured, false);
    assert.equal(oauth.receiveWebexCallback(), false);
  }
  globalThis.location = new URL(site);
  const expired = t.mock.fn();
  const session = oauth.createWebexSession('fixture', expired);
  t.after(() => session.clear());
  assert.equal(session.configured, true);
  function message(data, origin = location.origin, source = popup) {
    browser.dispatchEvent(Object.assign(new Event('message'), { source, origin, data }));
  }
  const pending = session.signIn();
  assert.equal(request.origin, 'https://webexapis.com');
  assert.equal(request.searchParams.get('redirect_uri'), site);
  assert.equal(request.searchParams.get('scope').split(' ').length, 6);
  const state = request.searchParams.get('state');
  const forged = { state, type: 'blueprint-webex-callback', denied: true };
  message(forged, 'https://wrong.example');
  message(forged, location.origin, {});
  message({ ...forged, state: 'wrong' });
  browser.opener = { postMessage: (data, origin) => message(data, origin) };
  browser.close = () => {};
  location.hash = new URLSearchParams({ state, access_token: 'fixture', token_type: 'bearer', expires_in: '300' });
  assert.equal(oauth.receiveWebexCallback(), true);
  await pending;
  assert.deepEqual(replacements, ['/DivisibleWorkspaceBlueprint/']);
  assert.equal(session.accessToken(), 'fixture');
  assert.equal(storage.size, 1);
  const clock = t.mock.method(Date, 'now', () => Number.MAX_SAFE_INTEGER);
  assert.equal(session.accessToken(), undefined);
  assert.equal(expired.mock.callCount(), 1);
  assert.equal(storage.size, 0);
  clock.mock.restore();
  const denied = session.signIn();
  globalThis.location = new URL(site + '?error=access_denied&state=' + request.searchParams.get('state'));
  assert.equal(oauth.receiveWebexCallback(), true);
  await assert.rejects(denied, /not granted/);
  assert.equal(session.accessToken(), undefined);
  const retry = session.signIn();
  message({ type: 'blueprint-webex-callback', state: request.searchParams.get('state'), token: 'fixture', expiresIn: 60 });
  await retry;
  session.clear();
  assert.equal(storage.size, 0);
  assert.equal(session.accessToken(), undefined);
});

test('hosted Cloud Workflow uses the Webex API even when local proxy is requested', async t => {
  const { createWebexApi } = await bundled('api', 'official');
  const api = createWebexApi({ accessToken: () => 'fixture' }, { local: true });
  const calls = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, 'https://webexapis.com');
    throw Error('Offline');
  });
  await assert.rejects(api.deviceDetails('fixture'), /Offline/);
  assert.equal(calls.mock.callCount(), 1);
});
