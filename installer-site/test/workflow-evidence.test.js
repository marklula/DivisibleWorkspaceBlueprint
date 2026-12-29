import assert from 'node:assert/strict';
import test from 'node:test';
import { checkMacroCapacity } from '../src/capacity.js';
import { inspectCatalyst, persistCatalyst } from '../src/catalyst.js';
import { logEntries, nextLogOffset, roomStateScenarios, savedRoomState, startupEvidence } from '../src/deployment-evidence.js';
import { switchConfigurationPath } from '../src/prerequisites.js';
import { simulatedCodecs } from './fixtures/simulated-codec.js';

test('counts inactive UTF-8 source but replaces planned names and activation states', async () => {
  const saved = {
    DWS_Core: { source: 'x'.repeat(2 * 1024 * 1024), active: true },
    inactive: { source: '⏯', active: false },
  };
  const inventory = Object.entries(saved).map(([name, { active }]) => ({ name, active }));
  const session = { readMacro: async (name) => saved[name] };
  const result = await checkMacroCapacity(session, inventory, [{ name: 'DWS_Core.js', active: true, content: 'é' }]);
  assert.equal(result.state, 'failed');
  assert.equal(result.peakBytes, 2 * 1024 * 1024 + 3);
  assert.equal(result.totalBytes, 5);
  assert.equal(result.storedCount, 2);
  assert.deepEqual(result.activeNames, ['DWS_Core']);
  assert.equal((await checkMacroCapacity(session, inventory, [])).state, 'failed');
  assert.equal((await checkMacroCapacity(session, [...inventory, { name: 'missing', active: false }], [])).state, 'unavailable');
  const planned = Array.from({ length: 11 }, (_, i) => ({ name: 'DWS_' + i, active: true, content: '0' }));
  assert.equal((await checkMacroCapacity(session, [], planned)).state, 'failed');
});

test('initialization verification requires complete log evidence at the captured offset', () => {
  const raw = [{ Offset: 20, Source: 'DWS_Core', Message: 'DWS: Starting up as Primary Node.' },
    { Offset: 22, Source: 'DWS_Core', Message: 'DWS: Primary startup readiness verified.' }];
  const entries = logEntries({ Line: raw });
  assert.equal(nextLogOffset(entries), 23);
  const verified = (records, offset) => startupEvidence(records, offset, false).map((entry) => entry.verified);
  assert.deepEqual(verified(entries, 20), [true, true]);
  assert.deepEqual(verified(entries, 21), [false, false]);
  assert.deepEqual(verified(logEntries({ Line: [raw[0], { ...raw[1], Offset: 19 }] }), 19), [true, false]);
  assert.deepEqual(verified(logEntries({ Line: [raw[0], { ...raw[1], Source: 'DWS_Node' }] }), 20), [true, false]);
  assert.deepEqual(verified(logEntries({ Line: [...raw, {
    Offset: 23, Level: 'Error', Source: 'DWS_Core', Message: 'Local control system registration failed',
  }] }), 20), [true, true]);
  for (const source of ['', 'system', 'DWS_Core_helper', 'DWS_Node']) {
    assert.deepEqual(verified([entries[0], { ...entries[1], source }], 20), [true, false]);
  }
  assert.deepEqual(verified([...entries, { ...entries[0], offset: 23 }], 20), [true, false]);
  assert.deepEqual(verified([{ ...entries[0], offset: 22 }, entries[1]], 20), [true, false]);
  assert.deepEqual(verified([entries[0], { ...entries[1], message: 'DWS: Initialization complete.' }], 20), [true, false]);
  assert.equal(nextLogOffset(logEntries({ Line: [{ Offset: 'unknown' }] })), null);
  assert.deepEqual(roomStateScenarios(true).map(({ expected }) => expected), [
    ['Combined All', 'Combined', 'Combined'], ['Split', 'Split', 'Split'],
  ]);
});

test('N12 rejects inconsistent log pages and keeps empty logs distinct from failed reads', () => {
  const first = { id: 1, Macro: 'runtime', Message: 'First' };
  const second = { ...first, id: 2, Message: 'Second' };
  assert.equal(nextLogOffset(logEntries({ Offset: 0 })), 0);
  assert.equal(nextLogOffset(logEntries({ Offset: 2, Line: [first, second] })), 2);
  for (const Offset of [-1, 1, 1.5, 'bad', 65535, null]) {
    assert.equal(logEntries({ Offset, Line: [first, second] }), null);
  }
  for (const Line of [[first, first], [second, first], [first, { ...second, Offset: 9 }],
    [first, { ...second, Message: null }], [first, null]]) {
    assert.equal(logEntries({ Offset: 2, Line }), null);
  }
  assert.equal(logEntries({}), null);
  assert.equal(logEntries({ Offset: 14 }), null);
  assert.equal(logEntries({ Offset: 14, Line: [] }), null);
  assert.equal(logEntries({ Offset: 0, Log: { Line: first } }), null);
  assert.equal(logEntries({ Offset: 1, Line: first })[0].source, 'runtime');
  assert.equal(logEntries({ Offset: 0, status: 'Error' }), null);
});

test('Catalyst save requires the same chassis and verified hostname, IOS XE version, and VLANs', async () => {
  const room = { topology: 'two-way', switchModel: 'C9200CX-8P' };
  let serial = 'switch-1';
  let hostname = 'dws-switch';
  let version = '17.15.1';
  let correct = true;
  let saved = 0;
  let saveResponse = { status: 204 };
  const session = {
    async catalystRequest(method, path) {
      if (method === 'Post') { saved += 1; return saveResponse; }
      let body;
      if (path.includes('device-hardware-data')) body = {
        'Cisco-IOS-XE-device-hardware-oper:device-hardware-data': { 'device-hardware': {
          'device-inventory': [{ 'part-number': 'C9200CX-8P-2X2G-E', 'serial-number': serial }],
          'device-system-data': { 'software-version': 'Cisco IOS XE Software, Version ' + version },
        } },
      };
      else if (path.includes('/interface/GigabitEthernet')) body = {
        'Cisco-IOS-XE-native:GigabitEthernet': Array.from({ length: 8 }, (_, i) => ({
          name: '1/0/' + (i + 1), 'switchport-config': { switchport: {
            'Cisco-IOS-XE-switch:access': { vlan: { vlan: correct && i >= 4 ? 200 : 100 } },
            'Cisco-IOS-XE-switch:mode': { access: [null] },
          } },
        })),
      };
      else body = { 'Cisco-IOS-XE-native:native': { hostname,
        interface: { Vlan: [{ name: 100, ip: { address: { primary: { address: '169.254.1.254', mask: '255.255.255.0' } } } }] } } };
      return { status: 200, body: JSON.stringify(body) };
    },
  };
  const reviewed = await inspectCatalyst(session, {}, room);
  assert.equal(reviewed.state, 'verified');
  assert.deepEqual(reviewed.checks, { hostname: true, iosXeVersion: true, vlans: true });
  serial = 'switch-2';
  await assert.rejects(persistCatalyst(session, {}, room, reviewed), /changed/);
  serial = 'switch-1';
  hostname = 'different-switch';
  const wrongHostname = await inspectCatalyst(session, {}, room);
  assert.equal(wrongHostname.state, 'failed');
  assert.deepEqual(wrongHostname.checks, { hostname: false, iosXeVersion: true, vlans: true });
  await assert.rejects(persistCatalyst(session, {}, room, wrongHostname), /changed/);
  hostname = 'dws-switch';
  version = '17.14.1';
  const oldVersion = await inspectCatalyst(session, {}, room);
  assert.equal(oldVersion.state, 'failed');
  assert.deepEqual(oldVersion.checks, { hostname: true, iosXeVersion: false, vlans: true });
  version = '17.15.1';
  correct = false;
  const wrongVlans = await inspectCatalyst(session, {}, room);
  assert.equal(wrongVlans.state, 'failed');
  assert.deepEqual(wrongVlans.checks, { hostname: true, iosXeVersion: true, vlans: false });
  await assert.rejects(persistCatalyst(session, {}, room, reviewed), /changed/);
  assert.equal(saved, 0);
  correct = true;
  for (const response of [{ status: 204 }, { status: 200 }, { status: null }]) {
    saveResponse = response;
    assert.equal((await persistCatalyst(session, {}, room, reviewed)).state, 'verified');
  }
  for (const response of [null, { status: 403 }]) {
    saveResponse = response;
    await assert.rejects(persistCatalyst(session, {}, room, reviewed), /could not save/i);
  }
  assert.equal(saved, 5);
});

test('recognizes and verifies the 48-port Catalyst models in both room topologies', async () => {
  for (const switchModel of ['C9200L-48P', 'C9200-48P', 'C9300L-48P', 'C9300-48P']) {
    for (const [topology, folder] of [['two-way', '2Way'], ['three-way', '3Way']]) {
      const room = { topology, switchModel };
      assert.equal(switchConfigurationPath(topology, switchModel), `switch-configs/${folder}/${switchModel}/ciscortr.cfg`);
      const open = simulatedCodecs({ room, primary: {}, nodeChecks: [] });
      const session = await open({ serial: 'SIM-PRIMARY' }, 0);
      const result = await inspectCatalyst(session, {}, room);
      assert.equal(result.state, 'verified', `${topology} ${switchModel}`);
      assert.deepEqual(result.checks, { hostname: true, iosXeVersion: true, vlans: true });
      session.close();
    }
  }
});

test('N03 checks the UTF-8 byte and active limits at peak and completion', async () => {
  const inventory = Array.from({ length: 9 }, (_, i) => ({ name: 'Other' + i, active: true }));
  const session = { readMacro: async () => ({ active: true, source: 'é' }) };
  const entry = { name: 'DWS_Node.js', active: true, content: 'x'.repeat(2 * 1024 * 1024 - 18) };
  const exact = await checkMacroCapacity(session, inventory, [entry]);
  assert.equal(exact.state, 'verified');
  assert.equal(exact.peakBytes, 2 * 1024 * 1024);
  assert.equal(exact.peakActive, 10);
  assert.equal((await checkMacroCapacity(session, inventory, [{ ...entry, content: entry.content + 'x' }])).state, 'failed');
  assert.equal((await checkMacroCapacity(session, [...inventory, { name: 'Other9', active: true }],
    [{ ...entry, content: 'x' }])).state, 'failed');
  const old = { name: 'DWS_Node', active: false };
  const prior = { readMacro: async () => ({ active: false, source: 'x'.repeat(2 * 1024 * 1024) }) };
  const transient = await checkMacroCapacity(prior, [old], [
    { name: 'DWS_State.js', active: false, content: 'x' }, { ...entry, content: 'y' },
  ]);
  assert.equal(transient.peakBytes, 2 * 1024 * 1024 + 1);
  assert.equal(transient.totalBytes, 2);
  assert.equal(transient.state, 'failed');
});

test('N04 only exported completed state survives read-only checks after transitions', () => {
  const read = source => savedRoomState({ active: false, source });
  assert.equal(read('const STATE = "Split"; const PENDING = undefined; export default { STATE, PENDING, ' +
    'LAST_PRIMARY: {target: "Split", finalizing: true} };'), 'Split');
  assert.equal(read('const VERSION = "revision"; const STATE = "Split"; export default { VERSION, STATE, ' +
    'LAST_OPERATION: "Split:1_2_3_1:4_5", SPLIT_SETTINGS: undefined };'), 'Split');
  for (const source of [
    '// STATE: "Split",', 'export default {STATE: "Split", STATE: "Combined"};',
    'const STATE = "Split"; export default {STATE: "Combined All"};',
    'export default {STATE: "Split", PENDING: {finalizing: true}};',
    'export default {STATE: "Split", VERSION: "v", SPLIT_SETTINGS: {}};',
    'export default {STATE: "Split", CAPTURED_OPERATION: "x"};',
    'export default {STATE: "Split", BUSY_OPERATION: "x"};',
    'export default {STATE: "Split", PENDING: getPending()};',
  ]) assert.equal(read(source), undefined);
});
