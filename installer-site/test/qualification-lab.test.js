import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { localWebex } from '../server/webex-local.mjs';
import { readRuntime } from '../server/local-installer.mjs';
import { runtimeSnapshot } from '../src/macro-source.js';
import { createWebexApi } from '../src/webex/api.js';
import { qualificationScenario, simulatedWebex } from '../simulator/qualification.js';
import { normalizeSerial } from '../src/device.js';

function request(input = {}, headers = {}, address = '::1') {
  let serve;
  localWebex().configureServer({ middlewares: { use(handler) { serve = handler; } } });
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(input))]), {
    url: '/__local/qualification', method: 'POST', socket: { remoteAddress: address },
    headers: { host: 'localhost:5180', origin: 'http://localhost:5180', 'sec-fetch-site': 'same-origin',
      authorization: 'Bearer test-token', 'content-type': 'application/json', ...headers },
  });
  const res = Object.assign(new EventEmitter(), {
    writeHead(status, headers) { this.status = status; assert.equal(headers['Cache-Control'], 'no-store'); },
  });
  return new Promise(resolve => {
    res.end = body => resolve({ status: res.status, result: body && JSON.parse(body) });
    serve(req, res, assert.fail);
  });
}

async function lab(t, threeWay = false) {
  const snapshot = await readRuntime();
  const devices = qualificationScenario(threeWay, runtimeSnapshot(snapshot, snapshot.revision));
  const items = devices.map((d, i) => ({
    id: d.deviceId, serial: d.serial, product: 'Codec Pro G2', devicePlatform: 'Cisco',
    connectionStatus: 'connected', permissions: ['xapi'], displayName: 'fixture-secret',
    ip: i ? 'node-' + i + '.example.test' : 'primary.example.test',
  }));
  const input = { orgId: 'org-id', targets: items.map(({ id, serial }) => ({ id, serial: normalizeSerial(serial) })) };
  const calls = [];
  const state = { devices, calls, input };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = url.pathname;
    const body = init.body && JSON.parse(init.body);
    const id = body?.deviceId ?? url.searchParams.get('deviceId');
    calls.push({ url, init, id });
    if (path === '/v1/people/me') return Response.json({ orgId: input.orgId });
    if (path === '/v1/organizations/org-id') return Response.json({ id: input.orgId, displayName: 'Lab' });
    if (path === '/v1/devices') return Response.json({ items });
    if (path.startsWith('/v1/devices/')) return Response.json(items.find(d => path.endsWith('/' + d.id)));
    if (state.throttle && path === '/v1/deviceConfigurations') return new Response('secret', { status: 429 });
    if (url.searchParams.get('key') === 'Video.Input.Connector[7].CameraControl.Mode') {
      return Response.json({ deviceId: id, items: {} });
    }
    return simulatedWebex(devices.find(d => d.deviceId === id), url, init);
  });
  return state;
}

for (const threeWay of [false, true]) {
  test('N12 Webex lab reads installed files and state in role order ' + (threeWay ? 'Three-Way' : 'Two-Way'), async t => {
    const { devices, input, calls } = await lab(t, threeWay);
    const discovery = await request();
    assert.equal(discovery.result.devices.length, devices.length);
    assert.ok(!JSON.stringify(discovery.result).includes('example.test'));
    const { status, result } = await request(input);
    assert.equal(status, 200);
    assert.equal(result.samples.length, devices.length);
    assert.equal(result.samples[0].readings.roleOrder, true);
    assert.equal(result.generatedBaseline, 'Unavailable');
    assert.equal(result.startup, 'Not sampled');
    for (const [index, { role, readings }] of result.samples.entries()) {
      assert.equal(role, devices[index].role);
      assert.equal(readings.stateAgreement, true);
      assert.equal(readings.platformMatch, true);
      assert.equal(readings.revisionMatch, true);
      assert.equal(readings.runtime, 'Running');
      assert.equal(readings.macros, 'expected flags');
      assert.equal(readings.logs, undefined);
      for (const file of devices[index].macros) {
        const key = file.name.slice(0, -3);
        assert.equal(readings[key], ['DWS_State', 'DWS_Config'].includes(key) ? 'observed' : true);
      }
    }
    assert.doesNotMatch(JSON.stringify(result), /test-token|fixture|org-id|example\.test|SIM|sim-|export default|SWITCH_PASSWORD|MACRO_LOGIN|NAV-/);
    for (const { url, init } of calls) {
      assert.equal(url.origin, 'https://webexapis.com');
      if (init.method === 'GET') continue;
      assert.equal(init.method, 'POST');
      assert.match(url.pathname, /^\/v1\/xapi\/command\/Macros\.(Runtime\.Status|Macro\.Get)$/);
      assert.equal(JSON.parse(init.body).body, undefined);
    }
  });
}

test('N12 lab rejects incorrect scope, untrusted requests, writes and arbitrary paths', async t => {
  const { input, calls } = await lab(t);
  assert.equal((await request({}, {}, '192.0.2.1')).status, 403);
  assert.equal((await request({}, { origin: 'https://example.test' })).status, 403);
  assert.equal((await request({}, { authorization: '' })).status, 401);
  for (const data of [{ ...input, command: 'Macros.Runtime.Restart' }, { ...input, targets: input.targets.slice(1) },
    { ...input, targets: [input.targets[0], input.targets[0]] }]) assert.equal((await request(data)).status, 400);
  const api = createWebexApi({ accessToken: () => 'test-token' }, { qualification: true });
  await assert.rejects(api.command('sim-0', 'Macros.Runtime.Restart'), /read-only/);
  await assert.rejects(api.setConfiguration('sim-0', 'Standby.Control', 'Off'), /read-only/);
  assert.equal(calls.length, 0);
  assert.equal((await request({ ...input, orgId: 'other' })).status, 403);
  input.targets[1].serial = 'OTHER';
  assert.equal((await request(input)).status, 409);
  assert.ok(!calls.some(c => c.id));
});

test('N12 lab stops on serial mismatch and throttling without a retry', async t => {
  const state = await lab(t);
  const module = state.devices[0].status.SystemUnit.Hardware.Module;
  const serial = module.SerialNumber;
  module.SerialNumber = 'other';
  const mismatch = await request(state.input);
  assert.deepEqual(mismatch.result.samples[0].readings, { identity: 'mismatch' });
  assert.equal(state.calls.filter(c => c.id).length, 1);
  module.SerialNumber = serial;
  state.throttle = true;
  const partial = await request(state.input);
  assert.equal(partial.result.samples[0].readings.connector, 'throttled');
  assert.equal(state.calls.filter(c => c.url.pathname === '/v1/deviceConfigurations').length, 1);
  assert.equal(state.calls.at(-1).url.pathname, '/v1/deviceConfigurations');
});

test('N12 lab detects changed source, revision and swapped Nodes without inferring approval', async t => {
  const { input, devices, calls } = await lab(t, true);
  const primary = devices[0];
  primary.macros.find(file => file.name === 'DWS_Core.js').content += 'changed';
  const config = primary.macros.find(file => file.name === 'DWS_Config.js');
  config.content = config.content.replace(primary.macroFiles[0].revision, 'different');
  input.targets = [input.targets[0], input.targets[2], input.targets[1]];
  const { result } = await request(input);
  assert.equal(result.samples.length, 1);
  assert.equal(result.samples[0].readings.roleOrder, false);
  assert.equal(result.samples[0].readings.revisionMatch, false);
  assert.equal(result.samples[0].readings.DWS_Core, false);
  assert.ok(calls.every(c => !c.id || c.id === 'sim-0'));
});

test('N12 lab sign-in uses the installer callback without Device write scope or session storage', async t => {
  const { createWebexSession } = await import('../src/webex/oauth.js');
  const browser = new EventTarget();
  const storage = { getItem: t.mock.fn(), setItem: t.mock.fn(), removeItem: t.mock.fn() };
  const origin = 'http://localhost:5180';
  let authorize;
  const popup = { location: { replace(url) { authorize = new URL(url); } }, close() {} };
  browser.open = () => popup;
  Object.assign(globalThis, { window: browser, sessionStorage: storage, location: new URL(origin + '/qualification.html') });
  const session = createWebexSession('fixture', assert.fail, { qualification: true });
  try {
    const signIn = session.signIn();
    const params = authorize.searchParams;
    browser.dispatchEvent(Object.assign(new Event('message'), {
      source: popup, origin, data: { type: 'blueprint-webex-callback', state: params.get('state'),
        token: 'fixture', tokenType: 'Bearer', expiresIn: 300 },
    }));
    await signIn;
    assert.equal(params.get('redirect_uri'), origin + '/');
    assert.ok(!params.get('scope').includes('devices_write'));
    assert.ok(params.get('scope').includes('spark:xapi_commands'));
    assert.equal(session.accessToken(), 'fixture');
    session.clear();
    assert.equal(session.accessToken(), undefined);
    for (const op of Object.values(storage)) assert.equal(op.mock.callCount(), 0);
  } finally {
    session.clear();
    delete globalThis.window;
    delete globalThis.location;
    delete globalThis.sessionStorage;
  }
});

test('N12 disconnect interrupts the active reading and prevents further device queries', async t => {
  const { qualifyInstallation } = await import('../server/qualification.mjs');
  const { input, calls } = await lab(t);
  const controller = new AbortController();
  const fetch = globalThis.fetch;
  const intercept = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.pathname === '/v1/xapi/status/') {
      controller.abort();
      init.signal.throwIfAborted();
    }
    return fetch(url, init);
  });
  await assert.rejects(qualifyInstallation('fixture', input, controller.signal), { name: 'AbortError' });
  assert.equal(intercept.mock.callCount(), calls.length + 1);
  assert.ok(calls.every(call => !call.id));
});

test('N12 requests indexed Webex fields and keeps missing preview evidence unknown', async t => {
  const { devices, input, calls } = await lab(t);
  const [primary] = devices;
  delete primary.status.Conference.Presentation.LocalInstance;
  primary.settings['Cameras.PresenterTrack.Connector'] = '7';
  primary.status.Video.Output.Connector[0].Connected = { Value: 'True' };
  const { result } = await request(input);
  const { readings } = result.samples[0];
  assert.equal(readings.localSharing, 'missing branch');
  assert.equal(readings.cameraControl, 'missing setting');
  assert.equal(readings.controls, 'Split');
  assert.deepEqual(readings.displays, [{ id: 1, connected: true }]);
  assert.deepEqual(readings.audio, [{ id: 2, connectors: 1, inputs: 1 }]);
  const names = calls.filter(call => call.id === primary.deviceId).flatMap(call => call.url.searchParams.getAll('name'));
  for (const path of ['Conference.Presentation.LocalInstance[*].SendingMode', 'Video.Output.Connector[*].Connected',
    'Audio.Output.LocalOutput[*].Channels', 'Audio.Output.LocalOutput[*].Connector[*]', 'Audio.Output.LocalOutput[*].Input[*].Gain',
    'UserInterface.Extensions.Widget[*].WidgetId', 'UserInterface.Extensions.Widget[*].Value']) assert.ok(names.includes(path));
});

test('N12 runtime readings distinguish explicit state from acknowledgement and conflicting fields', async t => {
  const { devices, input } = await lab(t);
  const [primary, node] = devices;
  primary.commands['Macros.Runtime.Status'] = { status: 'OK', 'fixture-secret': 'sensitive-value' };
  node.commands['Macros.Runtime.Status'] = { RuntimeStatus: 'Running', IsRunning: false };
  const { result } = await request(input);
  assert.equal(result.samples[0].readings.runtime, 'malformed');
  assert.deepEqual(result.samples[0].readings.runtimeShape, [
    { field: 'status', type: 'string' }, { field: 'other', type: 'string' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /fixture-secret|sensitive-value/);
  assert.equal(result.samples[1].readings.runtime, 'malformed');
  primary.commands['Macros.Runtime.Status'] = { IsRunning: 'True' };
  node.commands['Macros.Runtime.Status'] = { RuntimeState: 'starting' };
  const retry = await request(input);
  assert.equal(retry.result.samples[0].readings.runtime, 'Running');
  assert.equal(retry.result.samples[0].readings.runtimeField, 'IsRunning');
  assert.equal(retry.result.samples[1].readings.runtime, 'Starting');
});
