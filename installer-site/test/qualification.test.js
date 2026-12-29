import assert from 'node:assert/strict';
import test from 'node:test';
import { expandedRuntime } from './fixtures/staging.js';
import { generatedFingerprints, installedPackage } from '../src/installed-package.js';
import { qualifyReadings } from '../scripts/qualify-readings.mjs';
import { qualificationScenario, simulatedLocal, simulatedWebex } from '../simulator/qualification.js';
import { createWebexApi } from '../src/webex/api.js';

async function replay(t, device, options = {}) {
  const { role, serial, deviceId } = device;
  const expected = options.expected ?? { ...await installedPackage(device.macroFiles), generated: await generatedFingerprints(device.macros) };
  const target = { role, serial, installed: true, offset: 0, expected, ...options };
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => simulatedWebex(device, url, init));
  try {
    const local = await qualifyReadings({ ...target, xapi: simulatedLocal(device) });
    assert.equal(fetch.mock.callCount(), 0);
    const api = createWebexApi({ accessToken: () => 'simulated' });
    const cloud = await qualifyReadings({ ...target, api, deviceId });
    assert.ok(fetch.mock.callCount() > 0);
    for (const { arguments: [url, init] } of fetch.mock.calls) {
      assert.equal(url.origin, 'https://webexapis.com');
      if (init.method === 'GET') continue;
      assert.equal(init.method, 'POST');
      assert.match(url.pathname, /^\/v1\/xapi\/command\/Macros\.(Macro\.Get|Log\.Get|Runtime\.Status)$/);
      const args = JSON.parse(init.body).arguments;
      if (args?.Content === 'True') assert.ok(device.macros.some(file => file.name === args.Name + '.js'));
    }
    const { schema, ...readings } = cloud.readings;
    assert.deepEqual(readings, local.readings);
    assert.equal(local.provider, 'Local');
    assert.equal(cloud.provider, 'Webex');
    assert.equal(cloud.role, role);
    assert.ok(!JSON.stringify([local, cloud]).includes(serial));
    assert.doesNotMatch(JSON.stringify([local, cloud]), /const STATE|Starting up|fixture-secret/);
    return cloud.readings;
  } finally {
    fetch.mock.restore();
  }
}

test('AT01: native reads before writes and distinct installed evidence on each role', async t => {
  for (const threeWay of [false, true]) {
    const devices = qualificationScenario(threeWay);
    assert.equal(devices.length, threeWay ? 3 : 2);
    for (const device of devices) {
      const before = await replay(t, device, { installed: false });
      assert.equal(before.identity, 'matched');
      assert.equal(before.platform, 'Codec Pro G2');
      assert.equal(before.release, 'RoomOS 27.1.1');
      assert.equal(before.experience, 'RoomOS');
      assert.equal(before.calls, 0);
      assert.equal(before.presentation, 'Off');
      assert.equal(before.peripherals, 2);
      assert.equal(before.cameras, 1);
      assert.ok(before.schema.every(item => item.advertised));
      assert.equal(before.macros, device.macros.length);
      assert.equal(before.logs, 2);
      assert.equal(before.state, undefined);
      assert.equal(before.controls, undefined);
      const after = await replay(t, device);
      assert.equal(after.macros, 'expected flags');
      for (const file of device.macros) assert.equal(after[file.name.slice(0, -3)], true);
      assert.equal(after.logs, true);
      assert.equal(after.runtime, 'Running');
      assert.equal(after.stateAgreement, true);
      assert.equal(after.controls, device.role === 'Primary' ? 'Split' : undefined);
      assert.equal(after.standby, device.role === 'Primary' ? undefined : 'On');
    }
  }
});

test('AT01/AT02: schema omission and provider errors remain separate from runtime evidence', async t => {
  const [device] = qualificationScenario();
  delete device.commands['Macros.Runtime.Status'];
  const absent = await replay(t, device);
  assert.equal(absent.schema[0].advertised, false);
  assert.equal(absent.runtime, 'unavailable');
  assert.equal(absent.macros, 'expected flags');
  assert.equal(absent.logs, true);
  const cleared = t.mock.fn();
  const api = createWebexApi({ accessToken: () => 'simulated', clear: cleared });
  for (const [status, cause] of [[401, 'authentication'], [403, 'permission'], [429, 'throttled'],
    [404, 'unavailable'], [200, 'malformed'], [0, 'timeout']]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
      if (!status) throw new DOMException('fixture-secret', 'TimeoutError');
      return new Response('fixture-secret', { status });
    });
    const report = await qualifyReadings({ api, role: device.role, deviceId: device.deviceId, serial: device.serial });
    assert.deepEqual(report.readings, { identity: cause });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
  assert.equal(cleared.mock.callCount(), 1);
});

test('AT03: wrong identity, missing branches, duplicates and unknown status cannot establish membership', async t => {
  const [, , node] = qualificationScenario(true);
  assert.deepEqual(await replay(t, node, { serial: 'WRONG' }), { identity: 'mismatch' });
  const records = node.status.Peripherals.ConnectedDevice;
  records[0].Role = 'Unknown';
  assert.equal((await replay(t, node)).peripherals, 'unknown role');
  records[0].Role = 'Controller';
  records.push(records[0]);
  assert.equal((await replay(t, node)).peripherals, 'duplicate identity');
  records.pop();
  delete records[1].Status;
  assert.equal((await replay(t, node)).peripherals, 'incomplete');
  delete node.status.Peripherals;
  delete node.status.Cameras;
  const missing = await replay(t, node);
  assert.equal(missing.peripherals, 'missing branch');
  assert.equal(missing.cameras, 'missing branch');
});

test('AT03: installed state, controls, standby, activation and fresh startup vary independently', async t => {
  const [primary, node] = qualificationScenario();
  primary.saved = 'Combined Node1';
  node.saved = 'Combined';
  for (const device of [primary, node]) {
    assert.equal((await replay(t, device)).stateAgreement, false);
  }
  primary.status.UserInterface.Extensions.Widget = [
    { WidgetId: 'dws_split' }, { WidgetId: 'dws_combined_details', Value: 'fixture-secret' },
  ];
  node.settings['Standby.Control'] = 'Off';
  for (const device of [primary, node]) {
    device.commands['Macros.Runtime.Status'] = { RuntimeStatus: 'Stopped' };
    device.commands['Macros.Macro.Get'].Macro[0].Name = device.role === 'Primary' ? 'DWS_Node' : 'DWS_Core';
    const result = await replay(t, device, { offset: 2 });
    assert.equal(result.stateAgreement, true);
    assert.equal(result.logs, false);
    assert.equal(result.macros, 'unexpected flags');
    assert.equal(result.runtime, 'Stopped');
  }
  primary.status.UserInterface.Extensions.Widget = [];
  assert.equal((await replay(t, primary)).stateAgreement, undefined);
});

test('AT02: an invalid Local path differs from a timeout, and neither causes a Cloud retry', async t => {
  const [device] = qualificationScenario();
  const xapi = simulatedLocal(device);
  const get = xapi.status.get;
  const fetch = t.mock.method(globalThis, 'fetch', assert.fail);
  xapi.status.get = path => {
    if (path === 'Conference Presentation Mode') throw Object.assign(new Error('fixture-secret'), { code: 3 });
    if (path === 'Video Output Connector') throw new DOMException('fixture-secret', 'TimeoutError');
    return get(path);
  };
  const target = { role: device.role, serial: device.serial, xapi };
  const { readings } = await qualifyReadings(target);
  assert.equal(readings.presentation, 'invalid path or method');
  assert.equal(readings.displays, 'timeout');
  assert.equal(readings.runtime, undefined);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(qualifyReadings({ ...target, api: {}, deviceId: device.deviceId }), /Invalid qualification/);
});

test('AT03: a local preview is independent of call count and presentation mode', async t => {
  const [primary] = qualificationScenario();
  primary.status.Conference.Presentation.LocalInstance = [{ SendingMode: 'LocalOnly' }];
  primary.status.Cameras.PresenterTrack.Availability = 'Off';
  primary.settings['Audio.Output.HDMI[2].Delay.DelayMs'] = '25';
  const result = await replay(t, primary);
  assert.equal(result.calls, 0);
  assert.equal(result.presentation, 'Off');
  assert.deepEqual(result.localSharing, ['LocalOnly']);
  assert.equal(result.tracking, 'Off');
  assert.equal(result.detected, false);
  assert.equal(result.connector, 2);
  assert.equal(result.cameraControl, 'On');
  assert.equal(result['delay.HDMI[2]'], 25);
  assert.deepEqual(result.displays, [{ id: 1, connected: true }]);
  assert.deepEqual(result.audio, [{ id: 2, connectors: 1, inputs: 1 }]);
});

test('AT03: an active state macro precludes reading its content', async t => {
  const [device] = qualificationScenario();
  device.commands['Macros.Macro.Get'].Macro[1].Active = 'True';
  const result = await replay(t, device);
  assert.equal(result.macros, 'unexpected flags');
  assert.equal(result.state, undefined);
  assert.equal(result.stateAgreement, undefined);
});

test('N04 qualification compares the full reviewed release and generated records in both workflows', async t => {
  const macroFiles = expandedRuntime();
  const [device] = qualificationScenario(true, macroFiles);
  const expected = { ...await installedPackage(macroFiles), generated: await generatedFingerprints(device.macros) };
  for (const name of [...expected.roles.primary.modules, 'DWS_Config', 'DWS_State']) {
    const file = device.macros.find(file => file.name === name + '.js');
    const original = file.content;
    file.content = name === 'DWS_State' ? 'export default { STATE: "Split", PENDING: {} };' : 'fixture-secret';
    const readings = await replay(t, device, { expected });
    assert.equal(readings[name], false, name);
    file.content = original;
  }
  const inventory = device.commands['Macros.Macro.Get'].Macro;
  inventory.push({ Name: 'DWS_Node', Active: 'False' });
  assert.equal((await replay(t, device, { expected })).macros, 'unexpected flags');
});
