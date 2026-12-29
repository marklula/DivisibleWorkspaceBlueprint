import assert from 'node:assert/strict';
import test from 'node:test';

import { localWebex } from '../server/webex-local.mjs';
import { hasRequiredPeripherals } from '../src/device.js';
import { createWebexApi } from '../src/webex/api.js';
import { peripheralStatusNames } from '../src/webex/peripheral-status.js';

const codecId = 'fixture-codec';

test('reads the selected Codec peripherals with Webex status access', async (t) => {
  const fixture = { deviceId: codecId, result: { Peripherals: { ConnectedDevice: [
    { id: 2, Type: 'TouchPanel', Name: 'Navigator', Model: 'TableStand', Role: 'Controller', SerialNumber: 'NAV1', ID: 'panel1', Status: 'Connected' },
    { id: 4, Type: 'AudioMicrophone', SerialNumber: 'MIC1', Status: 'Connected' },
    { id: 8, Type: 'AudioMicrophone', SerialNumber: 'MIC2', Status: 'LostConnection' },
    { id: 9, Type: 'Camera', Name: 'Quad Camera', SerialNumber: 'CAM1', Status: 'Connected' },
  ] }, Cameras: { Camera: [
    { id: 1, Connected: 'True', Model: 'Quad Camera', SerialNumber: 'CAM1' },
    { id: 2, Connected: true, Model: 'PTZ Camera', SerialNumber: 'CAM2' },
    { id: 3, Connected: 'False', Model: 'PTZ Camera', SerialNumber: 'CAM3' },
  ] } } };
  const fetch = t.mock.method(globalThis, 'fetch', async (path, options) => {
    const url = new URL(path, 'http://localhost:5180');
    assert.equal(url.pathname, '/webex/api/v1/xapi/status/');
    assert.equal(url.searchParams.get('deviceId'), codecId);
    assert.deepEqual(url.searchParams.getAll('name'), peripheralStatusNames);
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(options.method, 'GET');
    return Response.json(fixture);
  });
  const api = createWebexApi({ accessToken: () => 'fixture-token' }, { local: true });

  assert.deepEqual(await api.readPeripherals(codecId), [
    { type: 'TouchPanel', name: 'Navigator', model: 'TableStand', role: 'Controller', serial: 'NAV1', id: 'panel1' },
    { type: 'AudioMicrophone', name: null, model: null, role: null, serial: 'MIC1', id: null },
    { type: 'Camera', name: 'Quad Camera', model: null, role: null, serial: 'CAM1', id: null },
    { type: 'Camera', name: 'PTZ Camera', model: null, role: null, serial: 'CAM2', id: null },
  ]);
  fixture.result = { Cameras: { Camera: { id: 1, Connected: 'True', Model: 'Quad Camera' } } };
  assert.deepEqual(await api.readPeripherals(codecId), [
    { type: 'Camera', name: 'Quad Camera', model: null, role: null, serial: null, id: null },
  ]);
  fixture.result = {};
  assert.deepEqual(await api.readPeripherals(codecId), []);
  fixture.result = { Peripherals: { ConnectedDevice: [{ id: 4, SerialNumber: 'MIC1' }] } };
  await assert.rejects(api.readPeripherals(codecId), /readable peripheral inventory/);
  fixture.deviceId = 'unexpected-codec';
  await assert.rejects(api.readPeripherals(codecId), /selected Codec/);
  fetch.mock.mockImplementation(async () => new Response('', { status: 403 }));
  await assert.rejects(api.readPeripherals(codecId), { cause: 403 });
});

test('Webex refresh requires both peripherals on each Primary and Node independently', async (t) => {
  const mic = { Type: 'AudioMicrophone', Name: 'Cisco Ceiling Microphone Pro', Status: 'Connected' };
  const controller = { Type: 'TouchPanel', Role: 'Controller', Model: 'WallMount', Status: 'Connected' };
  const devices = {
    primary: [mic, mic, controller],
    node1: [controller],
    node2: [mic, { ...controller, Role: 'Scheduler' }],
  };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, 'https://webexapis.com');
    assert.equal(url.pathname, '/v1/xapi/status/');
    const deviceId = url.searchParams.get('deviceId');
    return Response.json({ deviceId, result: { Peripherals: { ConnectedDevice: devices[deviceId] } } });
  });
  const api = createWebexApi({ accessToken: () => 'fixture-token' });
  const refresh = async () => Promise.all(Object.keys(devices).map(async id => hasRequiredPeripherals(await api.readPeripherals(id))));
  assert.deepEqual(await refresh(), [true, false, false]);
  devices.node1.push(mic);
  devices.node2.push(controller);
  assert.deepEqual(await refresh(), [true, true, true]);
  devices.primary = [];
  assert.deepEqual(await refresh(), [false, true, true]);
});

test('the localhost relay permits only the required peripheral status query', async (t) => {
  let relay;
  localWebex().configureServer({ middlewares: { use: (middleware) => { relay = middleware; } } });
  const query = new URLSearchParams({ deviceId: codecId });
  for (const name of peripheralStatusNames) query.append('name', name);
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://webexapis.com/v1/xapi/status/?' + query);
    assert.equal(options.method, 'GET');
    return Response.json({ deviceId: codecId, result: {} });
  });
  function status(parameters) {
    const request = {
      url: '/webex/api/v1/xapi/status/?' + parameters,
      method: 'GET',
      headers: { host: 'localhost:5180', 'sec-fetch-site': 'same-origin', authorization: 'Bearer fixture-token' },
    };
    return new Promise((resolve) => relay(request, { writeHead: resolve, end() {} }, assert.fail));
  }
  assert.equal(await status(query), 200);
  const other = new URLSearchParams(query);
  other.append('name', 'SystemUnit.*');
  assert.equal(await status(other), 404);
  other.delete('name');
  other.append('name', 'Peripherals.*');
  assert.equal(await status(other), 404);
  assert.equal(upstream.mock.callCount(), 1);
});
