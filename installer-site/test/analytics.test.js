import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { installerAnalytics } from '../src/analytics.js';
import { supportedCodecModels } from '../src/device.js';
import { supportedSwitches } from '../src/prerequisites.js';

const installerUrl = 'https://installer.example.test/blueprint/';
const config = { appKey: 'A-EU-0000000000', installerUrl, page: new URL(installerUrl) };
const local = {
  topology: 'two-way', workflow: 'local', experience: 'cisco', displays: '1',
  codecModels: ['Codec EQ', 'Codec Pro'], switchModel: 'C9200CX-8P',
};
const localProps = {
  room_count: 2, primary_codec: 'Codec EQ', node_1_codec: 'Codec Pro',
  screen_configuration: 'single', experience: 'cisco', switch_model: 'C9200CX-8P', workflow: 'local',
};
const localSelections = [
  'Rooms · Two-Way', 'Primary · Codec EQ', 'Node 1 · Codec Pro', 'Screen · Single Display',
  'Experience · Cisco Rooms', 'Switch · C9200CX-8P', 'Workflow · Local',
];
const cloud = {
  topology: 'three-way', workflow: 'cloud', experience: 'mtr', displays: '2',
  codecModels: Array(3).fill('Codec Pro G2'), switchModel: 'C9200CX-12P',
};

test('only the configured HTTPS installer can load analytics', () => {
  for (const appKey of [undefined, '', 'invalid', 'A-EU-', 'A-DEV-123', 'A-SH-123', 'A-EU-123\n']) {
    assert.equal(installerAnalytics({ ...config, appKey }), undefined);
  }
  for (const installerUrl of [undefined, '', 'http://installer.example.test/blueprint/',
    'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/']) {
    const page = installerUrl ? new URL(installerUrl) : config.page;
    assert.equal(installerAnalytics({ ...config, installerUrl, page }), undefined);
  }
  for (const path of ['https://fork.example.test/blueprint/', 'https://installer.example.test:8080/blueprint/',
    '../', 'preview/', 'qualification.html', 'simulator/', '#access_token=private', '?error=denied&state=private']) {
    assert.equal(installerAnalytics({ ...config, page: new URL(path, installerUrl) }), undefined);
  }
});

test('rejects invalid picker values without loading the SDK', () => {
  let loads = 0;
  const start = installerAnalytics(config, async () => { loads++; });
  for (const invalid of [
    { topology: 'four-way' }, { experience: 'other' }, { displays: '3' }, { workflow: 'premise' },
    { codecModels: ['Codec Pro', 'serial'] }, { codecModels: Array(2) }, { codecModels: undefined },
    { codecModels: cloud.codecModels }, { experience: 'mtr' }, { switchModel: 'other' },
    { ...cloud, switchModel: local.switchModel },
  ]) assert.equal(start({ ...local, ...invalid }), undefined);
  assert.equal(loads, 0);
});

test('one immutable snapshot per installation, including fresh starts in the same tab', async () => {
  const events = [], keys = [];
  const start = installerAnalytics(config, async () => ({
    init: key => keys.push(key),
    trackEvent: (name, props) => events.push([name, props]),
  }));
  const values = structuredClone(local);
  const pass = start({ ...values, pin: 'private', serial: 'private', credentials: {}, registration: 'cloud' });
  values.codecModels[0] = 'changed';
  await setImmediate();
  const localStart = [['installation_started', localProps], ...localSelections.map(name => [name, undefined])];
  assert.deepEqual(events, localStart);
  pass();
  pass();
  const next = start(cloud);
  next();
  await setImmediate();
  const cloudProps = {
    room_count: 3, primary_codec: 'Codec Pro G2', node_1_codec: 'Codec Pro G2', node_2_codec: 'Codec Pro G2',
    screen_configuration: 'dual', experience: 'mtr', switch_model: 'C9200CX-12P', workflow: 'cloud',
  };
  assert.deepEqual(keys, [config.appKey]);
  assert.deepEqual(events, [
    ...localStart, ['installation_validated', localProps],
    ['installation_started', cloudProps],
    ['Rooms · Three-Way', undefined], ['Primary · Codec Pro G2', undefined],
    ['Node 1 · Codec Pro G2', undefined], ['Node 2 · Codec Pro G2', undefined],
    ['Screen · Dual Display', undefined], ['Experience · Microsoft Teams Rooms', undefined],
    ['Switch · C9200CX-12P', undefined], ['Workflow · Cloud', undefined],
    ['installation_validated', cloudProps],
  ]);
});

test('all picker choices produce distinct selection names within the Aptabase limit', async () => {
  const names = new Set();
  const start = installerAnalytics(config, async () => ({
    init() {},
    trackEvent(name) {
      if (name !== 'installation_started') names.add(name);
    },
  }));
  for (const [switchModel] of supportedSwitches(local.topology)) start({ ...local, switchModel });
  for (const model of supportedCodecModels) {
    start({ ...cloud, experience: 'cisco', codecModels: Array(3).fill(model) });
  }
  start(cloud);
  await setImmediate();
  assert.equal(names.size, 27);
  for (const name of names) assert.ok(name.length <= 60, name);
  for (const [model] of supportedSwitches(local.topology)) assert.ok(names.has('Switch · ' + model));
  for (const role of ['Primary', 'Node 1', 'Node 2']) {
    for (const model of supportedCodecModels) assert.ok(names.has(role + ' · ' + model));
  }
});

test('a rejected selection does not interrupt reporting or cause replay', async () => {
  const events = [];
  const start = installerAnalytics(config, async () => ({
    init() {},
    async trackEvent(name) {
      events.push(name);
      if (name === 'Primary · Codec EQ') throw Error('offline');
    },
  }));
  const pass = start(local);
  await setImmediate();
  pass();
  pass();
  await setImmediate();
  assert.deepEqual(events, ['installation_started', ...localSelections, 'installation_validated']);
});

test('SDK errors and stalled requests never block the caller or trigger retries', async () => {
  for (const load of [
    async () => { throw Error('unavailable'); },
    async () => ({ init() { throw Error('disabled'); } }),
    async () => ({ init() {}, async trackEvent() { throw Error('offline'); } }),
    async () => ({ init() {}, trackEvent: () => new Promise(() => {}) }),
  ]) {
    let loads = 0;
    const start = installerAnalytics(config, () => { loads++; return load(); });
    const pass = start(local);
    assert.equal(pass(), undefined);
    await setImmediate();
    assert.equal(loads, 1);
  }
});

test('intercepted web SDK requests use one EU key across locales and omit credentials', async t => {
  const requests = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, ...options });
    return new Response(null, { status: 204 });
  });
  // Isolate the SDK's cached browser locale as if each import was a new page.
  for (const locale of ['en-US', 'de-DE', 'ja-JP']) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { languages: [locale] } });
    const sdk = await import(import.meta.resolve('@aptabase/web') + '?' + locale);
    const start = installerAnalytics(config, async () => sdk);
    const twoWay = { ...localProps, node_1_codec: 'Codec EQ' };
    const threeWay = {
      room_count: 3, primary_codec: 'Codec Pro', node_1_codec: 'Codec EQ', node_2_codec: 'Codec Pro G2',
      screen_configuration: 'dual', experience: 'cisco', switch_model: 'C9200CX-12P', workflow: 'cloud',
    };
    const passLocal = start({ ...local, codecModels: ['Codec EQ', 'Codec EQ'],
      host: 'private', alias: 'private', email: 'private' });
    passLocal();
    const passCloud = start({ ...cloud, experience: 'cisco', codecModels: ['Codec Pro', 'Codec EQ', 'Codec Pro G2'] });
    passCloud();
    await setImmediate();
    const bodies = requests.map(request => JSON.parse(request.body));
    assert.deepEqual(bodies.map(body => body.eventName), [
      'installation_started', 'Rooms · Two-Way', 'Primary · Codec EQ', 'Node 1 · Codec EQ',
      'Screen · Single Display', 'Experience · Cisco Rooms', 'Switch · C9200CX-8P', 'Workflow · Local',
      'installation_validated',
      'installation_started', 'Rooms · Three-Way', 'Primary · Codec Pro', 'Node 1 · Codec EQ',
      'Node 2 · Codec Pro G2', 'Screen · Dual Display', 'Experience · Cisco Rooms', 'Switch · C9200CX-12P',
      'Workflow · Cloud', 'installation_validated',
    ]);
    assert.deepEqual(bodies.filter(body => 'props' in body).map(body => body.props), [twoWay, twoWay, threeWay, threeWay]);
    for (const request of requests.splice(0)) {
      assert.equal(request.url, 'https://eu.aptabase.com/api/v0/event');
      assert.equal(request.method, 'POST');
      assert.equal(request.credentials, 'omit');
      assert.equal(request.headers['App-Key'], config.appKey);
      assert.equal(request.headers.Authorization, undefined);
      const body = JSON.parse(request.body);
      const fields = ['eventName', 'sessionId', 'systemProps', 'timestamp'];
      if (body.eventName.startsWith('installation_')) fields.push('props');
      assert.deepEqual(Object.keys(body).sort(), fields.sort());
      assert.deepEqual(Object.keys(body.systemProps).sort(), ['appVersion', 'isDebug', 'locale', 'sdkVersion']);
      assert.equal(body.systemProps.locale, locale);
      assert.doesNotMatch(JSON.stringify(request), /private/);
    }
  }
});
