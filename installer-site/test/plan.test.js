import assert from 'node:assert/strict';
import test from 'node:test';
import { deploymentScenario } from '../simulator/scenario.js';
import { control as controlFiles, modularPackage } from './fixtures/native-package.js';
import { roomPlan } from '../src/plan.js';

async function payload(macros, name) {
  const source = macros.find((macro) => macro.name === name).content;
  const module = await import('data:text/javascript,' + encodeURIComponent(source));
  return module.default;
}

test('previews the Two Way runtime and generated payloads for each codec with redacted secrets', async () => {
  const { macroFiles } = deploymentScenario('');
  const [primary, node] = roomPlan({
    target: { host: 'primary.example.test' },
    room: { topology: 'two-way', switchModel: 'C9200CX-8P' },
    settings: {
      nodes: [{ host: 'node.example.test', alias: 'South', displays: '2', presenter: 'None' }],
      microphoneSource: 'ip:MIC-PRESENTER',
      automation: 'Presenter',
      reinforcement: false,
    },
    primary: { platform: 'Codec Pro', peripherals: [
      { type: 'AudioMicrophone', serial: 'MIC-PRESENTER' },
      { type: 'AudioMicrophone', serial: 'MIC-AUDIENCE' },
    ] },
    nodeChecks: [{ observed: { platform: 'Codec Pro G2', peripherals: [
      { type: 'AudioMicrophone', serial: 'MIC-NODE' },
      { role: 'Controller', id: 'NAV-NODE' },
    ] } }],
    macroFiles,
  });
  assert.deepEqual(primary.macros.map(({ name }) => name),
    ['DWS_Core.js', 'DWS_Communication.js', 'DWS_Switch.js', 'DWS_Storage.js', 'DWS_Peripherals.js', 'DWS_UI.js', 'DWS_AudioRouting.js', 'DWS_Camera.js', 'DWS_Workspace.js', 'DWS_Audio.js', 'DWS_Images.js', 'DWS_Navigator.js', 'DWS_Config.js', 'DWS_State.js']);
  assert.deepEqual(node.macros.map(({ name }) => name), ['DWS_Navigator.js', 'DWS_Node.js', 'DWS_State.js']);
  assert.equal(primary.macros[0].role, 'Save and activate');
  assert.equal(primary.macros[1].role, 'Save as inactive module');
  assert.ok(primary.changes.some((change) => change.includes('1080p60')));
  const config = await payload(primary.macros, 'DWS_Config.js');
  assert.equal(config.VERSION, macroFiles[0].manifest.version);
  assert.equal(config.REVISION, macroFiles[0].revision);
  assert.equal(config.NWAY, 'Two Way');
  assert.equal(config.SWITCH_TYPE, '8 Port');
  assert.equal(config.PRESENTER_MIC, 'MIC-PRESENTER');
  assert.equal(config.REINFORCEMENT_GAIN, -26);
  assert.ok(!('AUTO_DUCKING' in config));
  assert.deepEqual(config.PRIMARY_MICS, ['MIC-AUDIENCE']);
  assert.deepEqual(config.NODE1_MICS, ['MIC-NODE']);
  assert.deepEqual(config.NODE2_MICS, []);
  for (const key of ['SWITCH_USERNAME', 'SWITCH_PASSWORD', 'MACRO_LOGIN', 'UNLOCK_PIN']) {
    assert.equal(config[key], '[redacted]');
  }
  assert.deepEqual(await payload(primary.macros, 'DWS_State.js'), { STATE: 'Split' });
  assert.deepEqual(await payload(node.macros, 'DWS_State.js'), {
    VERSION: config.VERSION, REVISION: config.REVISION, STATE: 'Split', SCREENS: 'Dual Screen', NAV_CONTROL: 'NAV-NODE',
    NAV_SCHEDULER: undefined, NAV_MANAGEMENT: 'ConditionalBoot', BOOT_PORTS: '5,6,7',
    NAV_CONTROL_SERIAL: undefined, PLATFORM: 'Codec Pro G2', OS_MODE: 'RoomOS',
  });
});

test('uses the shared Room Architecture display count for every Node', async () => {
  const [primary, ...nodes] = roomPlan({
    target: { host: 'primary.example.test' },
    room: { topology: 'three-way', switchModel: 'C9200CX-12P', displays: '1' },
    settings: {
      nodes: ['North', 'South'].map((alias) => ({ alias, displays: '2' })),
      microphoneSource: 'none',
    },
    primary: { platform: 'Codec Pro' },
    nodeChecks: [1, 2].map(() => ({ observed: { platform: 'Codec Pro' } })),
    macroFiles: deploymentScenario('three-way').macroFiles,
  });
  const config = await payload(primary.macros, 'DWS_Config.js');
  assert.equal(config.NODE1_DISPLAYS, 'Single Screen');
  assert.equal(config.NODE2_DISPLAYS, 'Single Screen');
  assert.equal(config.PRESENTER_MIC, 'None');
  assert.equal(config.REINFORCEMENT, 'Off');
  assert.equal(config.REINFORCEMENT_GAIN, -26);
  for (const node of nodes) assert.equal((await payload(node.macros, 'DWS_State.js')).SCREENS, 'Single Screen');
});

test('the web installer assigns each Node its own Controller and movable scheduler', async () => {
  const reviewed = deploymentScenario('three-way');
  for (const [i, { observed }] of reviewed.nodeChecks.entries()) {
    observed.peripherals.push({ type: 'RoomScheduler', id: 'SCHED-' + (i + 1) });
    reviewed.settings.nodes[i].scheduler = 'Movable';
  }
  const [primary, ...nodes] = roomPlan(reviewed);
  const config = await payload(primary.macros, 'DWS_Config.js');
  for (const [i, node] of nodes.entries()) {
    const state = await payload(node.macros, 'DWS_State.js');
    const role = 'NODE' + (i + 1);
    assert.equal(state.NAV_CONTROL, 'NAV-SIM-' + role);
    assert.equal(state.NAV_SCHEDULER, 'SCHED-' + (i + 1));
    assert.equal(config[role + '_NAV_CONTROL'], state.NAV_CONTROL);
    assert.equal(config[role + '_NAV_SCHEDULER'], state.NAV_SCHEDULER);
  }
});

test('builds the MTR startup contract and reserved Primary input settings', async () => {
  const [primary, node] = roomPlan({
    target: { host: 'primary.example.test' },
    room: { topology: 'two-way', switchModel: 'C9200CX-12P', experience: 'mtr', displays: '2' },
    settings: { nodes: [{ alias: 'East' }], microphoneSource: 'analog', reinforcement: true },
    primary: { platform: 'Cisco Codec Pro G2', peripherals: [] },
    nodeChecks: [{ observed: { platform: 'Codec Pro G2', peripherals: [{ type: 'RoomScheduler', id: 'SCHEDULER' }] } }],
    macroFiles: deploymentScenario('mtr').macroFiles,
  });
  const config = await payload(primary.macros, 'DWS_Config.js');
  const state = await payload(node.macros, 'DWS_State.js');
  assert.equal(config.OS_MODE, 'MTR');
  assert.equal(config.PLATFORM, 'Codec Pro G2');
  assert.equal(config.REINFORCEMENT, 'On');
  assert.equal(config.REINFORCEMENT_GAIN, -26);
  assert.ok(!('AUTO_DUCKING' in config));
  assert.equal(config.SWITCH_TYPE, '12 Port');
  assert.equal(config.NODE1_DISPLAYS, state.SCREENS);
  assert.equal(state.SCREENS, 'Dual Screen');
  assert.equal(state.NAV_SCHEDULER, undefined);
  assert.equal(state.OS_MODE, 'MTR');
  const settings = new Map(primary.settings.map(([path, value]) => [path.join(' '), value]));
  assert.equal(settings.get('Video Input Connector 2 Name'), 'Disabled: Reserved Input');
  assert.equal(settings.get('Video Input Connector 2 InputSourceType'), 'camera');
  assert.ok(!settings.has('Video Output Connector 1 HDCPPolicy'));
});

test('N02 plans the declared inventory and generates matching screens and switch keys for both topologies', async () => {
  const macroFiles = modularPackage();
  for (const [switchModel, key] of [['C9200CX-8P', '8 Port'], ['C9200CX-12P', '12 Port'],
    ['C9200-24P', '24 Port'], ['C9300-48P', '48 Port']]) {
    const reviewed = deploymentScenario(key === '8 Port' ? '' : 'three-way');
    reviewed.room.switchModel = switchModel;
    for (const displays of ['1', '2']) {
      reviewed.room.displays = displays;
      const [primary, ...nodes] = roomPlan({ ...reviewed, macroFiles });
      assert.equal(primary.macros.length, 14);
      assert.deepEqual(primary.macros.filter(m => m.active).map(m => m.name), ['DWS_Core.js']);
      const config = await payload(primary.macros, 'DWS_Config.js');
      assert.equal(config.SWITCH_TYPE, key);
      assert.equal(config.VERSION, macroFiles[0].manifest.version);
      assert.equal(config.REVISION, macroFiles[0].revision);
      for (const [i, node] of nodes.entries()) {
        assert.deepEqual(node.macros.map(m => [m.name, m.active]), [['DWS_Navigator.js', false], ['DWS_Node.js', true], ['DWS_State.js', false]]);
        const state = await payload(node.macros, 'DWS_State.js');
        assert.equal(state.VERSION, config.VERSION);
        assert.equal(state.REVISION, config.REVISION);
        assert.equal(state.SCREENS, displays === '1' ? 'Single Screen' : 'Dual Screen');
        assert.equal(config['NODE' + (i + 1) + '_DISPLAYS'], state.SCREENS);
      }
    }
  }
});

test('N02 declared capabilities block unsupported room selections', () => {
  const macroFiles = modularPackage();
  const manifest = macroFiles[0].manifest;
  const reviewed = { ...deploymentScenario('three-way'), macroFiles };
  const unsupported = deploymentScenario('mtr');
  unsupported.nodeChecks[0].observed.platform = 'Codec Pro';
  assert.throws(() => roomPlan({ ...unsupported, macroFiles }), /Room Architecture/);
  manifest.experiences = ['cisco'];
  assert.throws(() => roomPlan({ ...deploymentScenario('mtr'), macroFiles }), /Room Architecture/);
  for (const change of [{ switchModel: 'C9200CX-8P' }, { displays: '3' }, { topology: 'two-way' },
    { topology: 'four-way' }, { experience: 'unknown' }]) {
    assert.throws(() => roomPlan({ ...reviewed, room: { ...reviewed.room, ...change } }), /Room Architecture/);
  }
  manifest.switchTypes = ['8 Port'];
  assert.throws(() => roomPlan(reviewed), /Room Architecture/);
});

test('N02 the original preview retains Cisco Rooms and per-Node display selections', async () => {
  const reviewed = deploymentScenario('three-way');
  delete reviewed.room.experience;
  delete reviewed.room.displays;
  reviewed.settings.nodes.forEach((node, i) => { node.displays = String(i + 1); });
  const [primary, first, second] = roomPlan({ ...reviewed, macroFiles: controlFiles });
  assert.equal((await payload(primary.macros, 'DWS_Config.js')).OS_MODE, 'RoomOS');
  assert.equal((await payload(first.macros, 'DWS_State.js')).SCREENS, 'Single Screen');
  assert.equal((await payload(second.macros, 'DWS_State.js')).SCREENS, 'Dual Screen');
});

test('conditional Boot binds the panel identities and keeps codec credentials off Nodes', async () => {
  const room = deploymentScenario('three-way');
  const credentials = { nodes: { username: 'Installer', password: 'test:only' },
    switch: { username: 'switch', password: 'different' } };
  for (const [i, node] of room.settings.nodes.entries()) {
    node.scheduler = i === 0 ? 'Movable' : 'Direct';
    room.nodeChecks[i].observed.peripherals.push({ type: 'RoomScheduler', id: 'scheduler' + i, serial: 'SN' + i });
  }
  const plans = roomPlan(room, credentials);
  assert.deepEqual(roomPlan(room, credentials), plans);
  const config = await payload(plans[0].macros, 'DWS_Config.js');
  assert.ok(!Object.keys(config).some(key => /NAV_.*LOGIN/.test(key)));
  for (const [index, plan] of plans.slice(1).entries()) {
    const state = await payload(plan.macros, 'DWS_State.js');
    assert.equal(atob(config.MACRO_LOGIN), 'Installer:test:only');
    assert.equal(state.NAV_MANAGEMENT, 'ConditionalBoot');
    assert.equal(state.NAV_MANAGEMENT, config.NAV_MANAGEMENT);
    assert.equal(state.MACRO_LOGIN, undefined);
    assert.equal(state.PRIMARY_HOST, undefined);
    assert.equal(state.PRIMARY_SERIAL, undefined);
    assert.ok(state.BOOT_PORTS.length > 0);
    assert.ok(!Object.keys(state).some(key => /NAV_.*LOGIN/.test(key)));
    if (index) assert.equal(state.NAV_SCHEDULER_SERIAL, undefined);
    for (const key of index ? ['NAV_CONTROL'] : ['NAV_CONTROL', 'NAV_SCHEDULER']) {
      const prefix = 'NODE' + (index + 1) + '_';
      assert.equal(config[prefix + key + '_SERIAL'], state[key + '_SERIAL']);
    }
  }
  const preview = JSON.stringify(roomPlan(room));
  assert.ok(!JSON.stringify(plans).includes(btoa('Installer_nav:test:only')));
  assert.ok(!preview.includes(credentials.nodes.password));
  assert.ok(!preview.includes(config.MACRO_LOGIN));
  const mtr = await payload(roomPlan(deploymentScenario('mtr'), credentials)[1].macros, 'DWS_State.js');
  assert.ok(!mtr.MACRO_LOGIN && !mtr.NAV_CONTROL_LOGIN && !mtr.NAV_MANAGEMENT);
  room.primary.peripherals.push({ type: 'TouchPanel', id: 'other', serial: 'SN0' });
  assert.throws(() => roomPlan(room, credentials), /identities/);
});
