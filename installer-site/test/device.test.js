import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { hasRequiredPeripherals, missingPeripherals, normalizeHost, normalizeSerial, openCodecSession, primaryCompatibilityIssues, verifyCodecAdministrator, verifyNodeCodec } from '../src/device.js';

function fakeCodec({
  serial = 'ABC123',
  activeCalls = '0',
  platform = 'Codec Pro G2',
  experience = 'RoomOS',
  roomOs = 'RoomOS 27.1.1',
  avIntegrator,
  switchResponse,
  switchError,
  macroInventory = { Macro: [{ Name: 'DWS_Core', Active: 'True' }] },
  peripherals = { ConnectedDevice: [
    { Type: 'AudioMicrophone', Name: 'Table Microphone Pro', SerialNumber: 'MIC-1', ID: 'mic-1', Status: 'Connected' },
    { Type: 'RoomScheduler', Name: 'Scheduler', Model: 'WallMount', Role: 'Scheduler', Status: 'Connected' },
    { Type: 'TouchPanel', Status: 'LostConnection' },
  ] },
  hang = false,
  becomeReady = true,
} = {}) {
  const xapi = new EventEmitter();
  const operations = [];
  let closed = 0;
  xapi.status = {
    get: async (name) => {
      operations.push(['status', name]);
      if (hang) return new Promise(() => {});
      return {
        'SystemUnit Hardware Module SerialNumber': { Value: serial },
        'SystemUnit ProductPlatform': platform,
        'SystemUnit PrimaryPlatformExperience': experience,
        'SystemUnit Software Version': roomOs,
        'SystemUnit Software OptionKeys AVIntegrator': avIntegrator,
        'SystemUnit State NumberOfActiveCalls': activeCalls,
        'Peripherals ConnectedDevice': peripherals,
        'Video Input Connector 1 Connected': 'True',
        'Video Input Connector 2 Connected': { Value: 'True' },
        'Video Input Connector 3 Connected': 'False',
      }[Array.isArray(name) ? name.join(' ') : name];
    },
  };
  xapi.config = {
    get: async (name) => {
      operations.push(['config', name]);
      throw new Error('Unexpected configuration read');
    },
  };
  xapi.command = async (name, params) => {
    operations.push(['command', name, params]);
    if (name === 'HttpClient Get') {
      if (switchError) throw switchError;
      return switchResponse;
    }
    return macroInventory;
  };
  xapi.close = () => {
    closed += 1;
    xapi.emit('close');
  };

  return {
    xapi,
    operations,
    get closed() { return closed; },
    connect: (address, options) => {
      assert.equal(address, 'wss://codec.example.com');
      assert.deepEqual(options, { username: 'admin', password: 'test-fixture', loglevel: 'silent' });
      if (becomeReady) queueMicrotask(() => xapi.emit('ready'));
      return xapi;
    },
  };
}

const credentials = { host: 'codec.example.com', username: 'admin', password: 'test-fixture' };

test('normalizes endpoint identity and rejects ambiguous or insecure inputs', () => {
  assert.equal(normalizeHost(' https://CODEC.example.com:8443/ '), 'codec.example.com:8443');
  assert.equal(normalizeHost('[2001:db8::1]'), '[2001:db8::1]');
  assert.equal(normalizeSerial(' abc-123 '), 'ABC123');
  for (const host of ['http://codec.example.com', 'user@codec.example.com', 'codec.example.com/path', 'codec.example.com?x=1', 'codec.example.com\\x']) {
    assert.throws(() => normalizeHost(host));
  }
});

test('reads identity, hardware and macro inventory without polling configuration', async () => {
  const target = fakeCodec();
  const session = await openCodecSession(target.connect, credentials);
  assert.equal(await session.readIdentity(), 'ABC123');
  assert.equal(target.operations.length, 1);
  assert.deepEqual(await session.readChecks(), {
    platform: 'Codec Pro G2',
    experience: 'cisco',
    roomOs: 'RoomOS 27.1.1',
    activeCalls: 0,
    macros: [{ name: 'DWS_Core', active: true }],
    peripherals: [
      { type: 'AudioMicrophone', name: 'Table Microphone Pro', model: null, role: null, serial: 'MIC-1', id: 'mic-1' },
      { type: 'RoomScheduler', name: 'Scheduler', model: 'WallMount', role: 'Scheduler', serial: null, id: null },
    ],
    videoInputs: [true, true],
    avIntegrator: null,
  });
  assert.deepEqual(target.operations.filter(([type]) => type === 'command'), [
    ['command', 'Macros Macro Get', { Content: 'False' }],
  ]);
  assert.ok(!target.operations.some(([type]) => type === 'config'));
  session.close();
  session.close();
  assert.equal(target.closed, 1);
});

test('maps supported codec Software Experiences and leaves unexpected values unverified', async () => {
  for (const [experience, expected] of [['MicrosoftTeamsRooms', 'mtr'], ['CiscoRooms', 'cisco'], ['Zoom', null], [null, null]]) {
    const target = fakeCodec({ experience });
    const session = await openCodecSession(target.connect, credentials);
    assert.equal((await session.readNodeChecks()).experience, expected);
    session.close();
  }
});

test('reports malformed or unavailable results as unknown', async () => {
  const target = fakeCodec({ activeCalls: 'Disconnected', macroInventory: {}, peripherals: {} });
  const session = await openCodecSession(target.connect, credentials);
  const observed = await session.readChecks();
  assert.equal(observed.activeCalls, null);
  assert.equal(observed.macros, null);
  assert.equal(observed.peripherals, null);
  session.close();
});

test('reads the reported software version and checks the installer minimum release', async () => {
  const cases = [
    ['27.1', null],
    ['28.0', null],
    ['RoomOS 27.1.0', false],
    ['RoomOS 27.1.1', true],
    ['ce27.1.1.0 b7224552262', true],
    ['27.1.1invalid', null],
    ['27.1.1.', null],
    ['ce27.1.2.4.b7224552262', true],
    [{ Value: 'RoomOS 27.10.1' }, true],
    ['RoomOS 28.0.0', true],
    ['RoomOS 27.0.99', false],
    ['ce26.12.4.0.build', false],
    ['RoomOS 27.1unknown', null],
    [null, null],
  ];
  for (const [roomOs, expected] of cases) {
    const target = fakeCodec({ roomOs });
    const session = await openCodecSession(target.connect, credentials);
    try {
      assert.deepEqual(await session.checkInstallerSoftware(), { version: roomOs?.Value ?? roomOs, supported: expected });
      assert.deepEqual(target.operations, [['status', 'SystemUnit Software Version']]);
    } finally {
      session.close();
    }
  }
});

test('reads only connected peripherals without enabling deployment', async () => {
  const target = fakeCodec({ peripherals: { ConnectedDevice: [
    { Type: 'AudioLoudspeaker', Name: 'Cisco Ceiling Speaker Pro', SerialNumber: 'SPEAKER-1', Status: 'Connected' },
    { Type: 'TouchPanel', Model: { Value: 'tablestand' }, Role: 'Controller', SerialNumber: 'NAV-1', Status: 'Connected' },
    { Type: 'AudioMicrophone', Name: 'Table Microphone Pro', Status: 'LostConnection' },
  ] } });
  const session = await openCodecSession(target.connect, credentials);
  assert.deepEqual(await session.readPeripherals(), [
    { type: 'AudioLoudspeaker', name: 'Cisco Ceiling Speaker Pro', model: null, role: null, serial: 'SPEAKER-1', id: null },
    { type: 'TouchPanel', name: null, model: 'TableStand', role: 'Controller', serial: 'NAV-1', id: null },
  ]);
  assert.deepEqual(target.operations, [['status', 'Peripherals ConnectedDevice']]);
  session.close();
});

test('requires a Pro room microphone and a controller Navigator on the same Codec', () => {
  const mic = { type: 'AudioMicrophone', name: 'Cisco Ceiling Microphone Pro' };
  const navigator = { type: 'TouchPanel', role: 'Controller', name: 'Cisco Room Navigator' };
  for (const inventory of [
    null, undefined, [], [mic], [navigator], [mic, mic],
    [mic, { ...navigator, role: 'Scheduler' }],
    [mic, { ...navigator, role: 'RoomScheduler', model: 'WallMount' }],
    [mic, { ...navigator, role: 'WebApp' }],
    [mic, { ...navigator, name: 'Cisco Touch 10' }],
    [navigator, { ...mic, name: 'Cisco Table Microphone' }],
    [navigator, { ...mic, name: 'USB Microphone Pro' }],
    [navigator, { ...mic, name: null }],
    [navigator, { ...mic, type: 'Other' }],
  ]) assert.equal(hasRequiredPeripherals(inventory), false);
  assert.equal(hasRequiredPeripherals([mic, navigator]), true);
  assert.equal(hasRequiredPeripherals([{ ...mic, name: 'Table Microphone Pro' }, navigator]), true);
});

test('identifies only missing peripherals and distinguishes an unreadable inventory from an empty one', () => {
  const microphone = { type: 'AudioMicrophone', name: 'Cisco Table Microphone Pro' };
  const navigator = { type: 'TouchPanel', name: 'Cisco Room Navigator', role: 'Controller' };
  const needsNavigator = 'a Room Navigator in Control Mode';
  const needsMicrophone = 'either a Cisco Ceiling Microphone Pro or a Cisco Table Microphone Pro';
  assert.equal(missingPeripherals(null), null);
  assert.deepEqual(missingPeripherals([]), [needsNavigator, needsMicrophone]);
  assert.deepEqual(missingPeripherals([microphone, { ...navigator, role: 'Scheduler' }]), [needsNavigator]);
  assert.deepEqual(missingPeripherals([navigator]), [needsMicrophone]);
  assert.deepEqual(missingPeripherals([microphone, navigator]), []);
});

test('local peripheral refresh reads current xAPI status and excludes lost devices', async () => {
  const mic = { Type: 'AudioMicrophone', Name: 'Cisco Table Microphone Pro', Status: 'Connected' };
  const panel = { Type: 'TouchPanel', Model: 'TableStand', Role: 'Controller', Status: 'LostConnection' };
  const target = fakeCodec({ peripherals: { ConnectedDevice: [mic, panel] } });
  const session = await openCodecSession(target.connect, credentials);
  try {
    assert.equal(hasRequiredPeripherals(await session.readPeripherals()), false);
    panel.Status = 'Connected';
    assert.equal(hasRequiredPeripherals(await session.readPeripherals()), true);
    mic.Status = 'LostConnection';
    assert.equal(hasRequiredPeripherals(await session.readPeripherals()), false);
    assert.deepEqual(target.operations, Array(3).fill(['status', 'Peripherals ConnectedDevice']));
  } finally {
    session.close();
  }
});

test('reads the platform experience alone for Local Sign-In', async () => {
  const cases = [
    ['Cisco', 'cisco'],
    [{ Value: 'MicrosoftTeams' }, 'mtr'],
    ['Zoom', null],
    [null, null],
  ];
  for (const [experience, expected] of cases) {
    const target = fakeCodec({ experience });
    const session = await openCodecSession(target.connect, credentials);
    try {
      assert.equal(await session.readExperience(), expected);
      assert.deepEqual(target.operations, [['status', 'SystemUnit PrimaryPlatformExperience']]);
    } finally {
      session.close();
    }
  }
});

test('reads the AV Integrator option for a Primary Codec EQ', async () => {
  const target = fakeCodec({ platform: 'Room Kit EQ', avIntegrator: 'False' });
  const session = await openCodecSession(target.connect, credentials);
  const observed = await session.readChecks();
  assert.equal(observed.avIntegrator, false);
  assert.match(primaryCompatibilityIssues(observed)[0], /Install the AV Integrator license/);
  session.close();
});

test('verifies credentials with read-only Codec identity and Admin checks', async () => {
  const target = { host: credentials.host, serial: 'abc-123' };
  const valid = fakeCodec({ macroInventory: { status: 'OK' } });
  assert.deepEqual(await verifyCodecAdministrator(valid.connect, target, credentials), { verified: true });
  assert.deepEqual(valid.operations, [
    ['status', 'SystemUnit Hardware Module SerialNumber'],
    ['command', 'Macros Macro Get', { Content: 'False' }],
  ]);
  assert.equal(valid.closed, 1);

  const denied = fakeCodec({ macroInventory: { status: 'Error' } });
  assert.match((await verifyCodecAdministrator(denied.connect, target, credentials)).message, /could not verify administrator access/i);
  assert.equal(denied.closed, 1);

  const wrongCodec = fakeCodec({ serial: 'OTHER' });
  assert.match((await verifyCodecAdministrator(wrongCodec.connect, target, credentials)).message, /did not match/);
  assert.deepEqual(wrongCodec.operations, [['status', 'SystemUnit Hardware Module SerialNumber']]);
  assert.equal(wrongCodec.closed, 1);

  const stalled = fakeCodec({ hang: true });
  const controller = new AbortController();
  const cancelled = verifyCodecAdministrator(stalled.connect, target, credentials, controller.signal);
  await new Promise(setImmediate);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(stalled.closed, 1);
});

test('checks the expected Node serial before inventory and closes each verification session', async () => {
  const node = { host: credentials.host, serial: 'abc-123', model: 'Codec Pro G2' };
  const verified = fakeCodec();
  const result = await verifyNodeCodec(verified.connect, node, credentials);
  assert.equal(result.state, 'verified');
  assert.equal(result.observed.peripherals[0].serial, 'MIC-1');
  assert.equal(verified.closed, 1);
  assert.deepEqual(verified.operations.filter(([type]) => type === 'command'), [
    ['command', 'Macros Macro Get', { Content: 'False' }],
  ]);
  assert.ok(!verified.operations.some(([type]) => type === 'config'));

  const wrongNode = fakeCodec({ serial: 'OTHER' });
  assert.match((await verifyNodeCodec(wrongNode.connect, node, credentials)).message, /did not match/);
  assert.deepEqual(wrongNode.operations, [['status', 'SystemUnit Hardware Module SerialNumber']]);
  assert.equal(wrongNode.closed, 1);

  const busy = fakeCodec({ activeCalls: '1' });
  assert.match((await verifyNodeCodec(busy.connect, node, credentials)).message, /active calls/);
  const unavailable = fakeCodec({ peripherals: {} });
  assert.equal((await verifyNodeCodec(unavailable.connect, node, credentials)).state, 'unavailable');
  const unreachable = await verifyNodeCodec(() => { throw new Error('Socket unavailable'); }, node, credentials);
  assert.equal(unreachable.state, 'failed');
  assert.match(unreachable.message, /reach or sign in/);
});

test('reads only scoped Catalyst status and distinguishes known failures from unavailable evidence', async () => {
  const response = (version) => ({
    StatusCode: '200', Body: JSON.stringify({ 'Cisco-IOS-XE-native:native': { version, hostname: 'room-switch' } }),
  });
  const scenarios = [
    [{ switchResponse: response('17.15a') }, 'verified'],
    [{ switchResponse: response('17.15') }, 'verified'],
    [{ switchResponse: response('18.0.1') }, 'verified'],
    [{ switchResponse: response('17.14.99') }, 'failed'],
    [{ switchResponse: response('17.15unknown') }, 'unavailable'],
    [{ switchResponse: response('17') }, 'unavailable'],
    [{ switchResponse: response('17.9') }, 'failed'],
    [{ switchResponse: { StatusCode: '401' } }, 'failed'],
    [{ switchError: { data: { StatusCode: '403' } } }, 'failed'],
    [{ switchResponse: { StatusCode: '200', Body: '<invalid>' } }, 'unavailable'],
  ];
  for (const [fixture, expected] of scenarios) {
    const target = fakeCodec(fixture);
    const session = await openCodecSession(target.connect, credentials);
    const result = await session.readSwitch(credentials, false);
    assert.equal(result.state, expected);
    assert.equal(target.operations.length, 1);
    const [type, command, params] = target.operations[0];
    assert.equal(type, 'command');
    assert.equal(command, 'HttpClient Get');
    assert.equal(new URL(params.Url).searchParams.get('fields'), 'version;hostname');
    assert.equal(params.AllowInsecureHTTPS, 'False');
    assert.equal(params.Header[1], 'Authorization: Basic ' + btoa('admin:test-fixture'));
    session.close();
  }
});

test('distinguishes a successful Catalyst command without a status code from a rejected command', async () => {
  const target = fakeCodec();
  const session = await openCodecSession(target.connect, credentials);
  const save = () => session.catalystRequest('Post', 'operations/cisco-ia:save-config', credentials, '{}');
  target.xapi.command = async () => ({ status: 'OK' });
  assert.deepEqual(await save(), { status: null, body: null });
  target.xapi.command = async () => ({ status: 'Error' });
  assert.equal(await save(), null);
  target.xapi.command = async () => { throw new Error('Command rejected'); };
  assert.equal(await save(), null);
  session.close();
});

test('checks the third video input only for Three Way and reports known Primary incompatibilities', async () => {
  const target = fakeCodec();
  const session = await openCodecSession(target.connect, credentials);
  const twoWay = await session.readChecks();
  assert.deepEqual(primaryCompatibilityIssues(twoWay), []);
  const threeWay = await session.readChecks(true);
  assert.deepEqual(threeWay.videoInputs, [true, true, false]);
  assert.match(primaryCompatibilityIssues(threeWay)[0], /video input 3/);
  assert.match(primaryCompatibilityIssues({ roomOs: 'ce11.30.1' })[0], /27\.1\.1 or newer/);
  assert.match(primaryCompatibilityIssues({ platform: 'Desk Pro' })[0], /supported codec models/);
  assert.deepEqual(primaryCompatibilityIssues({ platform: 'Room Kit EQ', roomOs: 'RoomOS 27.1.1', videoInputs: [null] }), []);
  session.close();
});

test('timeouts, cancellation, and lost connections release the session', async () => {
  const unavailable = fakeCodec({ becomeReady: false });
  await assert.rejects(openCodecSession(unavailable.connect, credentials, { connectTimeout: 3 }), /timed out/);
  assert.equal(unavailable.closed, 1);

  const controller = new AbortController();
  const cancelled = fakeCodec({ becomeReady: false });
  const connection = openCodecSession(cancelled.connect, credentials, { signal: controller.signal });
  controller.abort();
  await assert.rejects(connection, { name: 'AbortError' });
  assert.equal(cancelled.closed, 1);

  const target = fakeCodec({ hang: true });
  const disconnections = [];
  const session = await openCodecSession(target.connect, credentials, {
    onDisconnect: (message) => disconnections.push(message),
    readTimeout: 3,
  });
  assert.equal(await session.readIdentity(), null);
  const outstanding = session.readIdentity();
  target.xapi.emit('error', new Error('Device disconnected'));
  assert.equal(await outstanding, null);
  assert.equal(disconnections.length, 1);
  assert.equal(target.closed, 1);
});
