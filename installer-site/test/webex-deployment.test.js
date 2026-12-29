import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

import { simulatedCodecs } from './fixtures/simulated-codec.js';
import { installationCases, interruptActivation, interruptStaging } from './fixtures/staging.js';
import { manifest } from './fixtures/native-package.js';
import { localWebex } from '../server/webex-local.mjs';
import { createCodecTransport } from '../simulator/codec-transport.js';
import { createCommandTrace } from '../simulator/command-trace.js';
import { codecCredentials, deploymentScenario, switchCredentials } from '../simulator/scenario.js';
import { validateWebexCatalyst } from '../src/webex/validation.js';
import { validationRuntime } from './fixtures/validation-runtime.js';
import { nextLogOffset, startupEvidence } from '../src/deployment-evidence.js';
import { roomPlan } from '../src/plan.js';
import { deployRoom } from '../src/deploy.js';
import { createWebexApi } from '../src/webex/api.js';
import { deploymentCommands, openWebexCodec, verifyWebexSoftware } from '../src/webex/codec.js';

const sections = (key) => key.replace(/\[(\d+)\]/g, '.$1').split('.');

test('deploys over Webex for Two-Way and Three-Way, with source sent as a multiline command body', async (t) => {
  for (const { label, macroFiles, three, saves } of await installationCases(t)) {
    await t.test(label, async (fixture) => {
      const reviewed = deploymentScenario(three ? 'three-way' : '');
      reviewed.macroFiles = macroFiles;
      const simulate = createCodecTransport(reviewed, createCommandTrace());
      const targets = [reviewed.target, ...reviewed.settings.nodes];
      const devices = new Map(targets.map(({ host }, index) => ['webex-' + index, simulate('wss://' + host)]));
      const writes = [];
      let testingRetry = false;
      let audioReads;
      const settingsWrites = [];
      const helper = validationRuntime((deviceId, method, args, body) => {
        if (method === 'Post') {
          assert.equal(body, '{}');
          writes.push({ deviceId, name: 'HttpClient.Post' });
        }
        return devices.get(deviceId).command('HttpClient ' + method, args, body);
      });
      fixture.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url.origin, 'https://webexapis.com');
        assert.equal(options.headers.Authorization, 'Bearer fixture-token');
        const isCommand = url.pathname.startsWith('/v1/xapi/command/');
        const payload = options.body && JSON.parse(options.body);
        const deviceId = isCommand ? payload.deviceId : url.searchParams.get('deviceId');
        const codec = devices.get(deviceId);
        assert.ok(codec);
        if (isCommand) {
          const name = url.pathname.split('/').at(-1);
          assert.ok(!name.startsWith('HttpClient.'));
          if (name === 'Message.Send' || payload.arguments?.Name?.startsWith('DWS_Validate_') ||
              (name === 'Macros.Macro.Get' && helper.records.size)) {
            const result = await helper.command(deviceId, name, payload.arguments, options.signal, payload.body);
            return Response.json({ deviceId, result });
          }
          if (['Macros.Macro.Save', 'Macros.Macro.Activate'].includes(name)) {
            if (name === 'Macros.Macro.Save' && !testingRetry) assert.equal(payload.arguments.Overwrite, 'False');
            if (name === 'Macros.Macro.Save') assert.equal(typeof payload.body, 'string');
            writes.push({ deviceId, name });
          }
          const result = await codec.command(name.replaceAll('.', ' '), payload.arguments, payload.body);
          if (name === 'Macros.Log.Get') {
            const Line = result.Line.map(({ Source, Message }, i) => ({ id: i + 1, Macro: Source, Message }));
            return Response.json({ deviceId, result: { Offset: payload.arguments.Offset + Line.length, Line } });
          }
          return Response.json({ deviceId, result });
        }
        if (url.pathname === '/v1/deviceConfigurations') {
          if (options.method === 'PATCH') {
            const items = {};
            for (const { op, path, value } of payload) {
              assert.equal(op, 'replace');
              const key = path.split('/')[0];
              await codec.config.set(sections(key), value);
              items[key] = { value };
            }
            settingsWrites.push({ deviceId, items });
            return Response.json({ deviceId, items });
          }
          const key = url.searchParams.get('key');
          if (audioReads !== undefined && key === 'Audio.ConnectorSetup' && ++audioReads === 1) {
            return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
          }
          return Response.json({ deviceId, items: { [key]: { value: await codec.config.get(sections(key)) } } });
        }
        if (url.pathname === '/v1/xapi/schema') {
          const commands = Object.fromEntries(url.searchParams.getAll('command').map((name) => [name, {}]));
          return Response.json([{ deviceId, commands }]);
        }
        assert.equal(url.pathname, '/v1/xapi/status/');
        const names = url.searchParams.getAll('name');
        if (names.length > 1) {
          return Response.json({ deviceId, result: { Peripherals: await codec.status.get('Peripherals ConnectedDevice') } });
        }
        const path = sections(names[0]);
        const value = await codec.status.get(path);
        const result = path.reduceRight((branch, key) => /^\d+$/.test(key) ? [{ id: key, ...branch }] : { [key]: branch }, value);
        return Response.json({ deviceId, result });
      });
      const api = createWebexApi({ accessToken: () => 'fixture-token' }, { validationTemplate: helper.validationTemplate });
      const schema = await api.commandSchema('webex-0', deploymentCommands);
      assert.deepEqual(Object.keys(schema), deploymentCommands);
      const open = (_device, index, signal) => openWebexCodec(api, 'webex-' + index, signal);
      const inputs = {
        reviewed, cloud: true, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '654321' },
        switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
      };
      const fresh = () => {
        const transport = createCodecTransport(reviewed, createCommandTrace());
        targets.forEach(({ host }, index) => devices.set('webex-' + index, transport('wss://' + host)));
        return open;
      };
      const runs = await interruptStaging(inputs, fresh);
      assert.equal(runs, 3 * saves);
      assert.ok(writes.every(write => write.name === 'Macros.Macro.Save'));
      testingRetry = true;
      await interruptActivation(inputs, fresh);
      testingRetry = false;
      writes.length = 0;
      settingsWrites.length = 0;
      audioReads = 0;
      targets.forEach(({ host }, index) => devices.set('webex-' + index, simulate('wss://' + host)));
      const switchResult = await validateWebexCatalyst(api, 'webex-0', switchCredentials, reviewed.room);
      assert.equal(helper.records.size, 0);
      assert.equal(switchResult.state, 'verified');
      assert.deepEqual(await deployRoom({
        reviewed, open, switchResult, cloud: true, saveSwitch: true,
        credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '654321' }, wait: async () => {},
      }), { state: 'verified' });
      assert.equal(helper.records.size, 0);
      assert.equal(audioReads, 2);
      const settings = roomPlan(reviewed)[0].settings;
      assert.deepEqual(settingsWrites, [{ deviceId: 'webex-0', items: Object.fromEntries(
        settings.map(([path, value]) => [path.join('.').replace(/\.(\d+)/g, '[$1]'), { value }])) }]);
      assert.equal(writes.filter(write => write.name === 'Macros.Macro.Save').length, saves);
      assert.deepEqual(writes[0], { deviceId: 'webex-0', name: 'HttpClient.Post' });
      assert.deepEqual(writes.filter(({ name }) => name === 'Macros.Macro.Activate').map(({ deviceId }) => deviceId),
        three ? ['webex-1', 'webex-2', 'webex-0'] : ['webex-1', 'webex-0']);
    });
  }
});

test('Codec Pro G2 Cloud staging reconciles Manual acknowledged by Webex but still Auto on the Primary', async t => {
  const scenarios = ['recovered', 'already manual', 'delayed', 'rejected', 'busy', 'wrong model',
    'still auto', 'cloud stale', 'missing', 'locked', 'wrong device'];
  for (const scenario of scenarios) {
    await t.test(scenario, async fixture => {
      const reviewed = deploymentScenario('');
      const operations = [], progress = [], writes = [];
      const open = simulatedCodecs(reviewed, { operations });
      const key = 'Audio.ConnectorSetup';
      let current = scenario === 'already manual' ? 'Manual' : 'Auto';
      const helper = validationRuntime(assert.fail, { audio: {
        platform: scenario === 'wrong model' ? 'Codec EQ' : 'Codec Pro G2',
        calls: scenario === 'busy' ? 1 : 0,
        get: async () => current,
        async set(value) {
          writes.push(value);
          if (scenario === 'rejected') throw Error('private error');
          if (scenario !== 'still auto') current = value;
        },
      } });
      const api = createWebexApi({ accessToken: () => 'fixture-token' }, { validationTemplate: helper.validationTemplate });
      let batch, patches = 0, reads = 0;
      fixture.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url.origin, 'https://webexapis.com');
        const deviceId = 'webex-0';
        const payload = options.body && JSON.parse(options.body);
        if (url.pathname.startsWith('/v1/xapi/command/')) {
          assert.equal(payload.deviceId, deviceId);
          const result = await helper.command(deviceId, url.pathname.split('/').at(-1), payload.arguments, options.signal, payload.body);
          return Response.json({ deviceId, result });
        }
        assert.equal(url.searchParams.get('deviceId'), deviceId);
        if (url.pathname === '/v1/xapi/status/') return Response.json({ deviceId, result: await helper.status() });
        assert.equal(url.pathname, '/v1/deviceConfigurations');
        if (options.method === 'PATCH') {
          patches++;
          batch = Object.fromEntries(payload.map(({ path, value }) => [path.split('/')[0], { value }]));
          assert.equal(batch[key].value, 'Manual');
          batch[key].appliedConfigurationValue = { value: 'Auto' };
          return Response.json({ deviceId, items: batch });
        }
        const setting = url.searchParams.get('key');
        if (setting !== key) return Response.json({ deviceId, items: { [setting]: batch[setting] } });
        reads++;
        const value = scenario === 'delayed' ? 'Manual' : reads === 1 ? 'Auto' : current;
        const applied = scenario === 'cloud stale' || (scenario === 'delayed' && reads < 3) ? 'Auto' : value;
        const configured = { value, editability: { isEditable: scenario !== 'locked' } };
        const item = { value, source: 'configured', appliedConfigurationValue: { value: applied }, sources: { configured } };
        return Response.json({ deviceId: scenario === 'wrong device' ? 'webex-1' : deviceId,
          items: scenario === 'missing' ? {} : { [key]: item } });
      });
      const result = await deployRoom({
        reviewed, cloud: true, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '654321' },
        switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
        async open(device, index, signal) {
          const session = await open(device, index);
          if (index) return session;
          const webex = openWebexCodec(api, 'webex-0', signal);
          return { ...session, setSettings: webex.setSettings, confirmG2Audio: webex.confirmG2Audio,
            readSetting: path => batch ? webex.readSetting(path) : session.readSetting(path) };
        },
        wait: async () => {}, onProgress: event => progress.push(event),
      });
      const success = ['recovered', 'already manual', 'delayed'].includes(scenario);
      assert.equal(result.state, success ? 'verified' : 'failed', progress.at(-1).detail);
      assert.equal(patches, 1);
      const shouldWrite = ['recovered', 'rejected', 'still auto', 'cloud stale'].includes(scenario);
      assert.deepEqual(writes, shouldWrite ? ['Manual'] : []);
      if (['delayed', 'locked', 'wrong device', 'missing'].includes(scenario)) assert.equal(helper.calls.length, 0);
      if (scenario === 'delayed') assert.equal(reads, 3);
      if (scenario === 'cloud stale') assert.equal(reads, 5);
      assert.equal(helper.records.size, 0);
      assert.equal(helper.events.size, 0);
      if (success) assert.ok(reads > 1);
      else {
        assert.match(progress.at(-1).detail, /Could not confirm Audio ConnectorSetup is Manual/);
        assert.ok(!operations.some(([kind, index]) => kind === 'activate' || (kind === 'save' && index)));
      }
    });
  }
});

test('Primary Cloud staging reports a throttled settings batch without replay or activation', async t => {
  const reviewed = deploymentScenario('');
  const requests = [], progress = [], operations = [];
  const open = simulatedCodecs(reviewed, { operations });
  const api = createWebexApi({ accessToken: () => 'fixture-token' });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url.pathname, options.method]);
    return new Response('sensitive response', { status: 429, headers: { 'Retry-After': '17' } });
  });
  const result = await deployRoom({
    reviewed, cloud: true, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '654321' },
    switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
    async open(device, index, signal) {
      const codec = openWebexCodec(api, 'webex-' + index, signal);
      return { ...await open(device, index), setSettings: codec.setSettings, setSetting: codec.setSetting, close: codec.close };
    },
    onProgress: event => progress.push(event),
  });
  assert.equal(result.state, 'failed');
  assert.deepEqual(requests, [['/v1/deviceConfigurations', 'PATCH']], progress.at(-1).detail);
  assert.equal(progress.at(-1).phase, 'staging');
  assert.ok(!operations.some(([kind]) => ['save', 'activate', 'restart'].includes(kind)));
  assert.match(progress.at(-1).detail, /settings.*429.*17 seconds/i);
  assert.doesNotMatch(JSON.stringify(progress), /sensitive response|fixture-token/);
});

test('Cloud staging requires every patched setting on the selected device', async t => {
  const api = createWebexApi({ accessToken: () => 'fixture-token' });
  const codec = openWebexCodec(api, 'webex-0');
  const settings = roomPlan(deploymentScenario(''))[0].settings;
  let wrongDevice = false;
  const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const entries = JSON.parse(options.body).map(({ path, value }) => [path.split('/')[0], { value }]);
    if (!wrongDevice) entries.pop();
    return Response.json({ deviceId: wrongDevice ? 'webex-1' : 'webex-0', items: Object.fromEntries(entries) });
  });
  await assert.rejects(codec.setSettings(settings), /did not confirm/);
  wrongDevice = true;
  await assert.rejects(codec.setSettings(settings), /did not confirm/);
  codec.close();
  assert.equal(requests.mock.callCount(), 2);
});

test('N12 Webex configuration reads honor throttling without retrying writes', async t => {
  const key = 'Audio.ConnectorSetup';
  const id = 'webex-0';
  const api = createWebexApi({ accessToken: () => 'fixture-token' });
  const calls = [];
  let delay = '3';
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(options.method);
    return new Response(null, { status: 429, headers: delay == null ? {} : { 'Retry-After': delay } });
  });
  const tick = async ms => {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(ms);
  };
  const throttled = { cause: 429 };
  const finished = assert.rejects(api.configuration(id, key), throttled);
  await tick(2999);
  assert.deepEqual(calls, ['GET']);
  await tick(1);
  await finished;
  assert.deepEqual(calls, ['GET', 'GET']);
  delay = undefined;
  const fallback = assert.rejects(api.configuration(id, key), throttled);
  await tick(59999);
  assert.equal(calls.length, 3);
  await tick(1);
  await fallback;
  assert.equal(calls.length, 4);
  calls.length = 0;
  const controller = new AbortController();
  const cancelled = assert.rejects(api.configuration(id, key, controller.signal), { name: 'AbortError' });
  await tick(59000);
  controller.abort();
  await cancelled;
  await tick(60000);
  assert.deepEqual(calls, ['GET']);
  delay = '3600';
  await assert.rejects(api.configuration(id, key), throttled);
  delay = '0';
  await assert.rejects(api.setConfiguration(id, key, 'Manual'), throttled);
  await assert.rejects(api.command(id, 'Macros.Runtime.Restart'), throttled);
  assert.deepEqual(calls.slice(1), ['GET', 'PATCH', 'POST']);
});

test('N12 localhost forwards Webex Retry-After and withholds the error body', async t => {
  let relay;
  localWebex().configureServer({ middlewares: { use: middleware => { relay = middleware; } } });
  t.mock.method(globalThis, 'fetch', async () => new Response('private error', {
    status: 429, headers: { 'Retry-After': '12' },
  }));
  const request = Object.assign(Readable.from([]), {
    url: '/webex/api/v1/deviceConfigurations?deviceId=webex-0&key=Audio.ConnectorSetup',
    method: 'GET', headers: { host: 'localhost:5180', 'sec-fetch-site': 'same-origin', authorization: 'Bearer fixture-token' },
  });
  let status, headers;
  const body = await new Promise(resolve => relay(request, {
    writeHead(code, fields) { status = code; headers = fields; }, end: resolve,
  }, assert.fail));
  assert.equal(status, 429);
  assert.equal(headers['Retry-After'], '12');
  assert.equal(body, undefined);
});

test('N12 Webex log pages preserve the restart boundary and entry attribution', async t => {
  const deviceId = 'webex-0';
  const line = (id, Macro, Message) => ({ id, Macro, Message, Level: 'Info', Timestamp: '00:00:00' });
  const start = 'DWS: Starting up as Primary Node.';
  const ready = 'DWS: Primary startup readiness verified.';
  const history = Array.from({ length: 14 }, (_, i) => line(i + 1, 'runtime', 'Earlier activity'));
  history[12] = line(13, 'DWS_Core', start);
  history[13] = line(14, 'DWS_Core', ready);
  let result = { Offset: 14, Line: history };
  const offsets = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.pathname, '/v1/xapi/command/Macros.Log.Get');
    offsets.push(JSON.parse(options.body).arguments.Offset);
    return Response.json({ deviceId, result });
  });
  const codec = openWebexCodec(createWebexApi({ accessToken: () => 'fixture-token' }), deviceId);
  const baseline = await codec.readMacroLogs();
  const offset = nextLogOffset(baseline);
  assert.equal(offset, 14);
  const evidence = entries => startupEvidence(entries, offset, false).map(item => item.verified);
  assert.deepEqual(evidence(baseline), [false, false]);
  result = { Offset: 16, Line: [line(1, 'DWS_Core', start), line(2, 'DWS_Node', ready)] };
  assert.deepEqual(evidence(await codec.readMacroLogs(offset)), [true, false]);
  result.Line[1].Macro = 'DWS_Core';
  assert.deepEqual(evidence(await codec.readMacroLogs(offset)), [true, true]);
  result.Line[0].id = 15;
  result.Line[1].id = 16;
  assert.deepEqual(evidence(await codec.readMacroLogs(offset)), [true, true]);
  result.Offset = 14;
  result.Line = history;
  assert.deepEqual(evidence(await codec.readMacroLogs(offset)), [false, false]);
  assert.deepEqual(offsets, [0, 14, 14, 14, 14]);
  codec.close();
});

test('recognizes an empty Webex macro inventory after validation cleanup', async () => {
  const primary = openWebexCodec({ command: async () => ({}) }, 'webex-0');
  assert.deepEqual(await primary.readMacroInventory(), []);
  primary.close();
});

test('the Webex relay limits Deployment commands and configuration writes', async (t) => {
  let relay;
  localWebex().configureServer({ middlewares: { use: (middleware) => { relay = middleware; } } });
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  function status(path, method, data) {
    const request = Object.assign(Readable.from(data ? [Buffer.from(JSON.stringify(data))] : []), {
      url: '/webex/api/v1/' + path, method,
      headers: {
        host: 'localhost:5180', 'sec-fetch-site': 'same-origin', authorization: 'Bearer fixture-token',
        'content-type': method === 'PATCH' ? 'application/json-patch+json' : 'application/json',
      },
    });
    return new Promise((resolve) => relay(request, { writeHead: resolve, end() {} }, assert.fail));
  }
  const patch = { op: 'replace', path: 'Video.Input.Connector[2].Name/sources/configured/value', value: 'Node 1' };
  const macro = { deviceId: 'webex-0', arguments: { Name: 'DWS_Core', Overwrite: 'True', Transpile: 'False' }, body: 'export default {};' };
  assert.equal(await status('deviceConfigurations?deviceId=webex-0', 'PATCH', [patch]), 200);
  assert.equal(await status('deviceConfigurations?deviceId=webex-0', 'PATCH', [{ ...patch, path: 'Macros.Mode/sources/configured/value' }]), 400);
  for (const [key, value] of [['HttpClient.Mode', 'On'], ['HttpClient.AllowInsecureHTTPS', 'True']]) {
    const enable = { op: 'replace', path: key + '/sources/configured/value', value };
    assert.equal(await status('deviceConfigurations?deviceId=webex-0', 'PATCH', [enable]), 200);
    assert.equal(await status('deviceConfigurations?deviceId=webex-0', 'PATCH', [{ ...enable, value: 'False' }]), 400);
  }
  assert.equal(await status('xapi/command/Macros.Macro.Save', 'POST', macro), 200);
  assert.equal(await status('xapi/command/Macros.Macro.Save', 'POST',
    { ...macro, arguments: { ...macro.arguments, Overwrite: true } }), 400);
  assert.equal(await status('xapi/command/Macros.Macro.Save', 'POST', { ...macro, arguments: { ...macro.arguments, Name: 'Other' } }), 400);
  // N03 permits only the exact library names for inactive staging.
  const libraries = manifest.files.filter(file => !file.entry).map(file => file.name);
  for (const Name of libraries) {
    assert.equal(await status('xapi/command/Macros.Macro.Save', 'POST',
      { ...macro, arguments: { ...macro.arguments, Name, Overwrite: 'False' } }), 200, Name);
    assert.equal(await status('xapi/command/Macros.Macro.Activate', 'POST',
      { deviceId: macro.deviceId, arguments: { Name } }), 400, Name);
  }
  for (const Name of ['DWS_Storage.js', 'DWS_UI_extra', 'DWS_Unlisted', ['DWS_Core']]) {
    assert.equal(await status('xapi/command/Macros.Macro.Save', 'POST',
      { ...macro, arguments: { ...macro.arguments, Name } }), 400);
    assert.equal(await status('xapi/command/Macros.Macro.Activate', 'POST',
      { deviceId: macro.deviceId, arguments: { Name } }), 400);
  }
  assert.equal(await status('xapi/command/Macros.Macro.RemoveAll', 'POST', { deviceId: 'webex-0' }), 404);
  assert.equal(await status('xapi/status/?deviceId=webex-0&name=SystemUnit.Hardware.Module.SerialNumber', 'GET'), 200);
  assert.equal(await status('xapi/schema?deviceId=webex-0&command=Macros.Macro.Save', 'GET'), 200);
  assert.equal(upstream.mock.callCount(), 6 + libraries.length);

  assert.equal(await status('xapi/schema?deviceId=webex-0&command=Macros.Runtime.Status', 'GET'), 200);
  assert.equal(await status('xapi/command/Macros.Runtime.Status', 'POST', { deviceId: 'webex-0' }), 200);
  for (const name of ['Conference.Presentation.Mode', 'Conference.Presentation.LocalInstance[*].SendingMode']) {
    assert.equal(await status('xapi/status/?deviceId=webex-0&name=' + name, 'GET'), 200);
  }
  assert.equal(await status('deviceConfigurations?deviceId=webex-0&key=Standby.Control', 'GET'), 200);
  for (const name of ['Conference.Presentation.LocalInstance', 'UserInterface.Extensions.Widget', 'Cameras.PresenterTrack.Availability']) {
    assert.equal(await status('xapi/status/?deviceId=webex-0&name=' + name, 'GET'), 404);
  }
  for (const key of ['Cameras.PresenterTrack.Connector', 'Audio.Output.HDMI[2].Delay.DelayMs']) {
    assert.equal(await status('deviceConfigurations?deviceId=webex-0&key=' + key, 'GET'), 404);
  }
  assert.equal(upstream.mock.callCount(), 11 + libraries.length);
  assert.equal(await status('xapi/command/Macros.Runtime.Status', 'POST', { deviceId: 'webex-0', arguments: {} }), 400);
  assert.equal(await status('xapi/status/?deviceId=webex-0&name=Conference.Call', 'GET'), 404);
  assert.equal(await status('deviceConfigurations?deviceId=webex-0', 'PATCH',
    [{ ...patch, path: 'Standby.Control/sources/configured/value' }]), 400);
  upstream.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  assert.equal(await status('xapi/schema?deviceId=webex-0&command=Macros.Macro.Get', 'GET'), 404);
  assert.equal(upstream.mock.callCount(), 12 + libraries.length);
  const batch = [patch, { ...patch, path: 'Audio.ConnectorSetup/sources/configured/value', value: 'Manual' }];
  upstream.mock.mockImplementation(async () => Response.json({}));
  const send = data => status('deviceConfigurations?deviceId=webex-0', 'PATCH', data);
  assert.equal(await send(batch), 200);
  assert.deepEqual(JSON.parse(upstream.mock.calls.at(-1).arguments[1].body), batch);
  assert.equal(await send([]), 400);
  assert.equal(await send([patch, patch]), 400);
  assert.equal(await send([...batch, { ...patch, path: 'Macros.Mode/sources/configured/value' }]), 400);
  assert.equal(await send([...batch, { ...patch, path: 'HttpClient.Mode/sources/configured/value', value: 'On' }]), 400);
  assert.equal(upstream.mock.callCount(), 13 + libraries.length);
});

test('N12 guided Webex runtime reads accept the EQ Running field and reject ambiguous status', async () => {
  for (const [result, expected] of [
    [{ Running: true }, true], [{ Running: 'True' }, true], [{ Running: false }, false],
    [{ Running: { Value: 'False' } }, false], [{ status: 'OK' }, null], [{ Running: 'Unknown' }, null],
    [{ Running: false, RuntimeStatus: 'Running' }, null], [{ RuntimeStatus: 'Running' }, true],
    [{ State: 'Starting' }, false], [{ Status: 'Stopped' }, false], ['started', true],
  ]) {
    const session = openWebexCodec({
      async command(id, name, args) {
        assert.equal(id, 'fixture');
        assert.equal(name, 'Macros.Runtime.Status');
        assert.equal(args, undefined);
        return result;
      },
    }, 'fixture');
    assert.equal(await session.runtimeRunning(), expected, JSON.stringify(result));
    session.close();
  }
});

test('N12 Webex distinguishes missing idle preview data from active content and failed reads', async () => {
  let mode = 'Off', instances;
  const session = openWebexCodec({
    async status(id, [name]) {
      assert.equal(id, 'fixture');
      if (name === 'Conference.Presentation.Mode') return { Conference: { Presentation: { Mode: mode } } };
      assert.equal(name, 'Conference.Presentation.LocalInstance[*].SendingMode');
      if (instances === null) throw Error('offline');
      return instances === undefined ? {} : { Conference: { Presentation: { LocalInstance: instances } } };
    },
  }, 'fixture');
  assert.equal(await session.validation.sharing(), 'Preview unknown');
  instances = [];
  assert.equal(await session.validation.sharing(), 'Off');
  instances = [{ SendingMode: 'LocalOnly' }];
  assert.equal(await session.validation.sharing(), 'Preview');
  instances = null;
  assert.equal(await session.validation.sharing(), null);
  mode = 'Sending';
  instances = [{ SendingMode: 'LocalRemote' }];
  assert.equal(await session.validation.sharing(), 'Sending');
  session.close();
});

test('Webex requires supported RoomOS evidence for every Codec before account changes', async () => {
  const devices = [{ id: 'primary' }, { id: 'node1' }, { id: 'node2' }];
  for (const version of ['ce27.1.1.0.b7224552262', '27.1.0', '27.1', undefined]) {
    const reads = [];
    const api = { async status(id, names) {
      reads.push([id, names]);
      if (!version && id === 'node2') throw new Error('Unavailable');
      return { SystemUnit: { Software: { Version: id === 'node2' ? version : 'RoomOS 27.1.1' } } };
    } };
    const check = verifyWebexSoftware(api, devices);
    if (version?.startsWith('ce')) await check;
    else await assert.rejects(check, /27\.1\.1.*Node 2/);
    assert.deepEqual(reads, devices.map(({ id }) => [id, ['SystemUnit.Software.Version']]));
  }
});
