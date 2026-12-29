import assert from 'node:assert/strict';
import test from 'node:test';
import { deployRoom } from '../src/deploy.js';
import { deploymentScenario } from '../simulator/scenario.js';
import { control as controlFiles, modularPackage } from './fixtures/native-package.js';
import { simulatedCodecs } from './fixtures/simulated-codec.js';

const codec = {
  platform: 'Codec Pro G2', experience: 'cisco', roomOs: 'RoomOS 27.1.1', activeCalls: 0, macros: [], peripherals: [],
};
const primary = { host: 'primary.example.test', serial: 'PRIMARY001', model: codec.platform };
const { macroFiles } = deploymentScenario('');
const credentials = {
  nodes: { username: 'node-admin', password: 'node-fixture' },
  switch: { username: 'switch-admin', password: 'switch-fixture' }, pin: '0123',
};

function setup(threeWay, scenario) {
  const nodes = [1, ...(threeWay ? [2] : [])].map((number) => ({
    host: 'node-' + number + '.example.test', serial: 'NODE00' + number, alias: 'Room ' + number,
    model: codec.platform, displays: String(number), presenter: 'None',
  }));
  const reviewed = {
    target: primary,
    room: { topology: threeWay ? 'three-way' : 'two-way', experience: 'cisco', switchModel: threeWay ? 'C9200CX-12P' : 'C9200CX-8P' },
    settings: { nodes, microphoneSource: 'usb', automation: 'Off', reinforcement: false },
    primary: { ...codec, videoInputs: threeWay ? [true, true, true] : [true, true] },
    nodeChecks: nodes.map(({ serial }) => ({ observed: { ...codec, peripherals: [
      { type: 'TouchPanel', role: 'Controller', id: 'nav-' + serial, serial: 'SN-' + serial },
    ] } })),
    macroFiles,
  };
  const operations = [];
  const progress = [];
  const args = {
    reviewed, credentials, switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
    activationHistory: new Map(), wait: async () => {},
    open: simulatedCodecs(reviewed, { scenario, operations }), onProgress: (event) => progress.push(event),
  };
  return { args, operations, progress };
}

for (const threeWay of [false, true]) {
  test('stages the Primary first and activates it last in ' + (threeWay ? 'Three Way' : 'Two Way'), async () => {
    const { args, operations, progress } = setup(threeWay);
    assert.deepEqual(await deployRoom(args), { state: 'verified' });
    const nodesFirst = threeWay ? [1, 2, 0] : [1, 0];
    assert.deepEqual(operations.filter(([kind]) => kind === 'activate').map(([, index]) => index), nodesFirst);
    const activation = operations.findIndex(([kind]) => kind === 'activate');
    const saves = operations.map(([kind], index) => kind === 'save' ? index : -1).filter((index) => index >= 0);
    assert.deepEqual([...new Set(saves.map((index) => operations[index][1]))], threeWay ? [0, 1, 2] : [0, 1]);
    assert.ok(saves.at(-1) < activation);
    for (const index of saves) {
      const [, device, name] = operations[index];
      assert.deepEqual(operations[index + 1], ['read', device, name]);
    }
    for (const index of nodesFirst) {
      const restart = operations.findIndex(([kind, target]) => kind === 'restart' && target === index);
      assert.deepEqual(operations.slice(restart + 1, restart + 3), [['close', index], ['open', index]]);
    }
    assert.equal(progress.filter(({ state }) => state === 'verified').length, nodesFirst.length);
    assert.deepEqual(progress.filter(event => event.subject === 'switch').map(event => [event.phase, event.state]),
      [['startup', 'running'], ['startup', 'registered']]);
    assert.ok(!JSON.stringify(progress).includes(credentials.nodes.password));
  });
}

test('stale equipment, wrong identity, experience mismatch, baseline failure and unreachable codecs stop all writes', async () => {
  const noWrites = ['save', 'set', 'activate', 'deactivate', 'restart'];
  for (const scenario of ['node-2-mismatch', 'node-2-busy', 'node-2-unavailable', 'node-2-experience', 'node-2-baseline']) {
    const { args, operations, progress } = setup(true, scenario);
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
    assert.ok(!operations.some(([kind]) => noWrites.includes(kind)));
    assert.match(progress.at(-1).label, /Node 2/);
  }
  const { args, operations, progress } = setup(true);
  const open = args.open;
  args.open = async (target, index) => {
    const session = await open(target, index);
    if (index !== 2) return session;
    const observed = await session.readNodeChecks();
    return { ...session, readNodeChecks: async () => ({ ...observed,
      peripherals: [{ type: 'AudioMicrophone', serial: 'NEW-MIC' }],
    }) };
  };
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
  assert.match(progress.at(-1).detail, /room equipment differs/);
  assert.ok(!operations.some(([kind]) => noWrites.includes(kind)));
});

test('deployment uses the successful Switch Validation result without rechecking the Catalyst', async () => {
  const allowed = setup(false, 'switch-unavailable');
  allowed.args.switchResult.model += '-TEST-SUFFIX';
  const open = allowed.args.open;
  allowed.args.open = async (...args) => ({ ...await open(...args), readSwitch: undefined, catalystRequest: undefined });
  assert.deepEqual(await deployRoom(allowed.args), { state: 'verified' });
  const blocked = setup(false);
  blocked.args.switchResult.state = 'failed';
  assert.deepEqual(await deployRoom(blocked.args), { state: 'failed', writeAttempted: false });
  assert.deepEqual(blocked.operations, []);
});

test('deployment saves a cloud-validated switch before staging and blocks writes if the switch changed', async () => {
  for (const changed of [false, true]) {
    const { args, operations, progress } = setup(false);
    args.saveSwitch = true;
    Object.assign(args.switchResult, { hostname: 'dws-switch', version: '17.15.1' });
    if (changed) args.switchResult.serial = 'OTHER-SWITCH';
    const result = await deployRoom(args);
    const switchSave = operations.findIndex(([kind, method]) => kind === 'switch' && method === 'Post');
    const codecWrite = operations.findIndex(([kind]) => kind === 'set' || kind === 'save');
    const switchEvents = progress.filter(event => event.subject === 'switch');
    assert.deepEqual(switchEvents.map(event => event.state), changed ? ['running', 'failed'] :
      ['running', 'saved', 'running', 'registered']);
    assert.ok(switchEvents.every(event => event.index === undefined && event.label === 'Switch'));
    assert.equal(progress.findLast(event => event.index === 0 && event.phase === 'preflight').state, 'complete');
    if (changed) {
      assert.deepEqual(result, { state: 'failed', writeAttempted: false });
      assert.equal(switchSave, -1);
      assert.equal(codecWrite, -1);
      assert.match(progress.at(-1).detail, /Catalyst check changed/);
    } else {
      assert.deepEqual(result, { state: 'verified' });
      assert.ok(switchSave >= 0 && switchSave < codecWrite);
    }
  }
});

test('partial writes and readback failures retain progress and prevent activation', async () => {
  for (const scenario of ['node-2-write-failed', 'node-2-readback-failed']) {
    const { args, operations, progress } = setup(true, scenario);
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
    assert.ok(!operations.some(([kind]) => kind === 'activate'));
    assert.equal(progress.at(-1).state, 'failed');
    assert.match(progress.at(-1).label, /Node 2/);
    assert.ok(progress.some(({ label, phase, state }) => label === 'Primary Codec' && phase === 'staging' && state === 'complete'));
  }
});

test('a Primary staging failure stops before staging or starting any Node', async () => {
  const { args, operations, progress } = setup(true, 'primary-setting-failed');
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
  assert.ok(!operations.some(([kind]) => ['save', 'activate', 'restart'].includes(kind)));
  assert.equal(progress.at(-1).label, 'Primary Codec');
  assert.equal(progress.at(-1).phase, 'staging');
});

test('Primary startup rejects changed state even with fresh logs', async () => {
  const { args } = setup(true, 'primary-not-split');
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
  const failed = setup(true, 'primary-startup-failed');
  assert.deepEqual(await deployRoom(failed.args), { state: 'failed', writeAttempted: true });
  assert.match(failed.progress.at(-1).label, /Primary Codec/);
  assert.equal(failed.progress.at(-1).phase, 'startup');
});

test('local control system registration failure emits a warning without blocking Deployment', async () => {
  const { args, progress } = setup(true, 'primary-no-registration');
  assert.deepEqual(await deployRoom(args), { state: 'verified' });
  assert.match(progress.at(-1).detail, /local Link-Local Switch registration/);
  assert.equal(progress.at(-1).state, 'warning');
  assert.equal(progress.at(-1).subject, 'switch');
  assert.equal(progress.findLast(event => event.index === 0 && event.phase === 'startup').state, 'verified');
});

test('fresh installation stops before writes when another Blueprint macro is active', async () => {
  const { args, operations, progress } = setup(false);
  args.reviewed.primary.macros = [{ name: 'DWS_Unexpected', active: true }];
  args.open = simulatedCodecs(args.reviewed, { operations });
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
  assert.match(progress.at(-1).detail, /active Blueprint/);
});

test('a same-session rerun restages every codec after a startup failure and protects active codecs in a fresh session', async () => {
  const { args, operations, progress } = setup(true, 'node-2-startup-failed');
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
  assert.deepEqual(operations.filter(([kind]) => kind === 'activate').map(([, index]) => index), [1, 2]);
  assert.match(progress.at(-1).label, /Node 2/);
  assert.deepEqual(await deployRoom({ ...args, activationHistory: new Map() }), { state: 'failed', writeAttempted: false });
  args.open.setScenario(undefined);
  operations.length = 0;
  assert.deepEqual(await deployRoom(args), { state: 'verified' });
  assert.deepEqual([...new Set(operations.filter(([kind]) => kind === 'save').map(([, index]) => index))], [0, 1, 2]);
  assert.deepEqual(operations.filter(([kind]) => kind === 'activate').map(([, index]) => index), [1, 2, 0]);
});

test('MTR requires the declared Software Experience before writes', async () => {
  const { args, operations, progress } = setup(true);
  args.reviewed.room.experience = 'mtr';
  args.reviewed.macroFiles = structuredClone(macroFiles);
  args.reviewed.macroFiles[0].manifest.experiences = ['cisco'];
  args.reviewed.primary = { ...args.reviewed.primary, experience: 'mtr' };
  args.reviewed.nodeChecks = args.reviewed.nodeChecks.map(({ observed }) => ({ observed: { ...observed, experience: 'mtr' } }));
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
  assert.deepEqual(operations, []);
  assert.match(progress.at(-1).detail, /Room Architecture/);
  args.reviewed.macroFiles = deploymentScenario('mtr-three-way').macroFiles;
  args.open = simulatedCodecs(args.reviewed, { operations });
  assert.deepEqual(await deployRoom(args), { state: 'verified' });
});

test('missing, mixed or invalid runtime identities block Deployment before opening any session', async () => {
  for (const bad of [{revision: undefined}, {revision: 'b'.repeat(40)}, {source:'  '}, {scope:'primary'}]) {
    const { args, operations } = setup(false);
    args.reviewed.macroFiles = macroFiles.map(file => file.scope === 'node' ? {...file, ...bad} : file);
    assert.deepEqual(await deployRoom(args), { state:'failed', writeAttempted:false });
    assert.deepEqual(operations, []);
  }
});

test('a missing mandatory Post Deployment read on Node 2 stops before staging', async () => {
  const { args, operations, progress } = setup(true);
  args.prepareValidation = async (_, i) => i === 2 ? 'Node 2 needs access to Macros Runtime Status.' : undefined;
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
  assert.equal(progress.at(-1).index, 2);
  assert.match(progress.at(-1).detail, /Runtime Status/);
  assert.equal(operations.some(([kind]) => ['save', 'activate', 'restart'].includes(kind)), false);
});

test('N02 preflight protects both workflows from invalid package formats', async () => {
  for (const cloud of [false, true]) {
    for (const fault of ['manifest', 'version', 'installer', 'protocol', 'switch', 'source', 'revision', 'partial']) {
      const { args, operations } = setup(true);
      const files = modularPackage();
      if (fault === 'partial') files.pop();
      if (fault === 'manifest') files.forEach(file => delete file.manifest);
      if (fault === 'version') files[0].manifest.version = '0.0.0';
      if (fault === 'installer') files[0].manifest.installer++;
      if (fault === 'protocol') files[0].manifest.protocol = 'DWS5';
      if (fault === 'switch') files[0].manifest.switchTypes = ['8 Port'];
      if (fault === 'source') files[0].source += "\nimport './DWS_Storage';";
      if (fault === 'revision') files[1].revision = 'a'.repeat(40);
      args.reviewed.macroFiles = files;
      assert.deepEqual(await deployRoom({ ...args, cloud }), { state: 'failed', writeAttempted: false });
      assert.deepEqual(operations, []);
    }
  }
});

test('N06 the checked-in manifest permits Deployment in both topologies', async () => {
  for (const three of [false, true]) {
    const { args, operations } = setup(three);
    args.reviewed.macroFiles = controlFiles;
    assert.deepEqual(await deployRoom(args), { state: 'verified' });
    assert.deepEqual(operations.filter(([action]) => action === 'activate').map(([, index]) => index),
      three ? [1, 2, 0] : [1, 0]);
  }
});

test('N03 saves dependencies first and verifies the entire inactive package before activation', async () => {
  for (const three of [false, true]) {
    const { args, operations } = setup(three);
    const files = modularPackage();
    const ui = files.find(file => file.name === 'DWS_UI.js');
    ui.source = "import { createCamera } from './DWS_Camera';\n" + ui.source;
    ui.manifest.files.find(file => file.name === 'DWS_UI').imports.push('./DWS_Camera');
    args.reviewed.macroFiles = files;
    args.reviewed.primary.macros = [{ name: 'Unrelated', active: true }];
    args.open = simulatedCodecs(args.reviewed, { operations });
    assert.deepEqual(await deployRoom(args), { state: 'verified' });
    const staged = operations.slice(0, operations.findIndex(([action]) => action === 'activate'));
    const saves = staged.filter(([action]) => action === 'save');
    assert.equal(saves.length, three ? 20 : 17);
    const primary = saves.filter(([, i]) => i === 0).map(([, , name]) => name);
    assert.ok(primary.includes('DWS_Images') && primary.indexOf('DWS_Images') < primary.indexOf('DWS_UI'));
    assert.ok(primary.indexOf('DWS_Audio') < primary.indexOf('DWS_AudioRouting'));
    assert.ok(primary.indexOf('DWS_Peripherals') < primary.indexOf('DWS_AudioRouting'));
    assert.ok(primary.indexOf('DWS_Camera') < primary.indexOf('DWS_UI'));
    assert.equal(primary.at(-1), 'DWS_Core');
    assert.ok(!primary.includes('Unrelated'));
    for (const i of three ? [1, 2] : [1]) {
      assert.deepEqual(saves.filter(([, index]) => index === i).map(([, , name]) => name), ['DWS_Navigator', 'DWS_State', 'DWS_Node']);
    }
    const finalReads = staged.slice(staged.findLastIndex(([action]) => action === 'save') + 2);
    for (const [, i, file] of saves) {
      assert.ok(finalReads.some(([action, index, name]) => action === 'read' && index === i && name === file), file);
    }
    assert.deepEqual(operations.filter(([action]) => action === 'activate').map(([, , name]) => name),
      three ? ['DWS_Node', 'DWS_Node', 'DWS_Core'] : ['DWS_Node', 'DWS_Core']);
  }
});

test('N03 rejects unowned inactive files, wrong roles and ambiguous inventories before writes', async () => {
  for (const name of ['DWS_Config', 'DWS_Camera', 'DWS_Node', 'DWS_Core.js', 'dws_core', 'DWS_Unknown']) {
    const { args, operations } = setup(true);
    args.reviewed.primary.macros = [{ name, active: false }];
    args.open = simulatedCodecs(args.reviewed, { operations });
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false }, name);
    assert.ok(!operations.some(([action]) => ['save', 'activate', 'set'].includes(action)));
  }
});

test('N03 catches late source, activity and inventory drift on the Primary after Node staging', async () => {
  for (const fault of ['source', 'active', 'missing', 'extra', 'duplicate']) {
    const { args, operations, progress } = setup(true);
    args.reviewed.macroFiles = modularPackage();
    const open = args.open;
    const late = () => operations.some(([action, i]) => action === 'save' && i === 2);
    args.open = async (device, index) => {
      const session = await open(device, index);
      if (index) return session;
      return { ...session,
        async readMacroInventory() {
          const inventory = await session.readMacroInventory();
          if (late()) {
            if (fault === 'missing') return inventory.filter(file => file.name !== 'DWS_Camera');
            if (fault === 'extra') inventory.push({ name: 'DWS_Node', active: false });
            if (fault === 'duplicate') inventory.push(inventory.find(file => file.name === 'DWS_Camera'));
          }
          return inventory;
        },
        async readMacro(name) {
          const record = await session.readMacro(name);
          if (late() && name === 'DWS_Camera') {
            if (fault === 'active') return { ...record, active: true };
            if (fault === 'source') return { ...record, source: 'changed' };
          }
          return record;
        },
      };
    };
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true }, fault);
    assert.equal(progress.at(-1).index, 0);
    assert.equal(progress.at(-1).phase, 'staging');
    assert.equal(progress.at(-1).filename, fault === 'extra' ? 'DWS_Node.js' : 'DWS_Camera.js');
    assert.ok(!operations.some(([action]) => action === 'activate'));
  }
});

test('N03 retries only matching same-session saves after a lost acknowledgement', async () => {
  for (const delivered of [true, false]) {
    const { args, operations } = setup(true);
    args.reviewed.macroFiles = modularPackage();
    const open = args.open;
    let interrupted = false;
    args.open = async (device, index) => {
      const session = await open(device, index);
      return { ...session, async saveMacro(name, source, overwrite) {
        if (index === 1 && name === 'DWS_State' && !interrupted) {
          interrupted = true;
          if (delivered) await session.saveMacro(name, source, overwrite);
          throw Error('Response lost');
        }
        return session.saveMacro(name, source, overwrite);
      } };
    };
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
    assert.ok(!operations.some(([action]) => action === 'activate'));
    assert.deepEqual(await deployRoom({ ...args, activationHistory: new Map() }), { state: 'failed', writeAttempted: false });
    const primary = await open(args.reviewed.target, 0);
    const saved = await primary.readMacro('DWS_Camera');
    await primary.saveMacro('DWS_Camera', 'changed', true);
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
    await primary.saveMacro('DWS_Camera', saved.source, true);
    assert.deepEqual(await deployRoom(args), { state: 'verified' });
    assert.equal(args.activationHistory.size, 0);
  }
});

test('N03 retry stops if a library changes between preflight and overwrite', async () => {
  const { args, operations, progress } = setup(true);
  args.reviewed.macroFiles = modularPackage();
  args.open = simulatedCodecs(args.reviewed, { scenario: 'node-2-write-failed', operations });
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
  const primary = await args.open(args.reviewed.target, 0);
  operations.length = 0;
  args.prepareValidation = async (session, index) => {
    if (!index) await session.saveMacro('DWS_Camera', 'changed', true);
  };
  assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true });
  assert.equal(progress.at(-1).filename, 'DWS_Camera.js');
  assert.equal((await primary.readMacro('DWS_Camera')).source, 'changed');
  assert.ok(!operations.some(([action]) => action === 'activate'));
});

test('N03 preflight checks every codec before staging and leaves unrelated macros intact', async () => {
  for (const three of [false, true]) {
    for (const count of [9, 10]) {
      const { args, operations } = setup(three);
      args.reviewed.macroFiles = modularPackage();
      const node = args.reviewed.nodeChecks.at(-1);
      const macros = Array.from({ length: count }, (_, i) => ({ name: 'Other' + i, active: true }));
      node.observed = { ...node.observed, macros };
      args.open = simulatedCodecs(args.reviewed, { operations });
      const result = await deployRoom(args);
      if (count === 10) {
        assert.deepEqual(result, { state: 'failed', writeAttempted: false });
        assert.ok(!operations.some(([action]) => ['save', 'set', 'activate'].includes(action)));
      } else {
        assert.deepEqual(result, { state: 'verified' });
        const last = await args.open(args.reviewed.settings.nodes.at(-1), three ? 2 : 1);
        assert.deepEqual((await last.readMacroInventory()).filter(file => file.name.startsWith('Other')), macros);
      }
    }
  }
});

test('N04 activation logs cannot verify a silent restart, and an incomplete Node stops the room', async () => {
  for (const fault of ['silent', 'inactive', 'extra', 'missing', 'changed']) {
    const { args, operations, progress } = setup(true);
    const open = args.open;
    let activated = false, restarted = false;
    args.open = async (target, index) => {
      const session = await open(target, index);
      if (index !== 1) return session;
      return { ...session,
        async setMacroActive(name, active) {
          await session.setMacroActive(name, active);
          activated = true;
        },
        async restartRuntime() {
          restarted = true;
          if (fault !== 'silent') await session.restartRuntime();
        },
        async readMacroLogs(offset) {
          if (fault !== 'silent' || !activated) return session.readMacroLogs(offset);
          return ['DWS: Starting up as Node.', 'DWS: Node startup readiness verified.']
            .map((message, offset) => ({ message, offset, source: 'DWS_Node' }));
        },
        async readMacroInventory() {
          const inventory = await session.readMacroInventory();
          if (!restarted) return inventory;
          if (fault === 'missing') return inventory.filter(m => m.name !== 'DWS_State');
          if (fault === 'inactive') inventory.find(m => m.name === 'DWS_Node').active = false;
          if (fault === 'extra') inventory.push({ name: 'DWS_Core', active: true });
          return inventory;
        },
        async readMacro(name) {
          const file = await session.readMacro(name);
          return restarted && fault === 'changed' && name === 'DWS_Node' ? { ...file, source: 'modified' } : file;
        },
      };
    };
    assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: true }, fault);
    assert.deepEqual(operations.filter(([op]) => op === 'activate').map(([, i]) => i), [1]);
    assert.equal(progress.at(-1).phase, 'startup');
    if (fault !== 'silent') assert.ok(progress.at(-1).filename);
  }
});

test('N04 retries protect every codec from changed ownership, settings or a Split checkpoint', async () => {
  for (const fault of ['serial', 'inactive', 'config', 'primary', 'node', 'late', 'pin']) {
    const { args, operations } = setup(true, 'primary-startup-failed');
    assert.equal((await deployRoom(args)).state, 'failed');
    args.open.setScenario(undefined);
    const primary = await args.open(args.reviewed.target, 0);
    const node = await args.open(args.reviewed.settings.nodes[0], 1);
    const checkpoint = async session => {
      const saved = await session.readMacro('DWS_State');
      const field = session === node ? 'BUSY_OPERATION' : 'PENDING';
      await session.saveMacro('DWS_State', saved.source.replace('STATE:', field + ': {}, STATE:'), true);
    };
    if (fault === 'serial') args.reviewed.settings.nodes[0].serial = 'REPLACED';
    if (fault === 'inactive') await node.setMacroActive('DWS_Node', false);
    if (fault === 'config') await primary.saveMacro('DWS_Config', 'changed', true);
    if (fault === 'pin') args.credentials = { ...args.credentials, pin: '9876' };
    if (fault === 'node') await checkpoint(node);
    if (fault === 'primary') await checkpoint(primary);
    if (fault === 'late') args.prepareValidation = async (_, i) => {
      if (!i) await checkpoint(primary);
    };
    operations.length = 0;
    assert.equal((await deployRoom(args)).state, 'failed', fault);
    const writes = operations.filter(([op]) => ['set', 'activate', 'deactivate', 'restart', 'save'].includes(op));
    assert.deepEqual(writes, fault === 'late' ? [['save', 0, 'DWS_State']] : [], fault);
  }
});

test('N04 a lost deactivation reply is reconciled before restaging', async () => {
  for (const delivered of [true, false]) {
    const { args } = setup(true, 'primary-startup-failed');
    assert.equal((await deployRoom(args)).state, 'failed');
    args.open.setScenario(undefined);
    const result = await deployRoom({ ...args, async open(...params) {
      const session = await args.open(...params);
      return { ...session, async setMacroActive(name, active) {
        assert.equal(active, false);
        if (delivered) await session.setMacroActive(name, false);
        throw Error('Lost response');
      } };
    } });
    assert.equal(result.state, 'failed');
    assert.equal((await deployRoom(args)).state, 'verified');
  }
});

test('deployment no longer reserves space for a Navigator account suffix', async () => {
  const { args } = setup(false);
  args.credentials = { ...credentials, nodes: { ...credentials.nodes, username: 'a'.repeat(124) } };
  assert.equal((await deployRoom(args)).state, 'verified');
});

test('preflight rejects outdated or missing software evidence before writes', async () => {
  for (const cloud of [true, false]) {
    for (const role of ['primary', 'node', 'switch']) {
      for (const version of ['outdated', 'incomplete', 'missing']) {
        const { args, operations, progress } = setup(true);
        args.cloud = cloud;
        if (role === 'switch') {
          args.switchResult.version = { outdated: '17.14.9', incomplete: '17' }[version];
        } else {
          const codec = role === 'primary' ? args.reviewed.primary : args.reviewed.nodeChecks[1].observed;
          codec.roomOs = { outdated: '27.1.0', incomplete: '27.1' }[version];
        }
        assert.deepEqual(await deployRoom(args), { state: 'failed', writeAttempted: false });
        assert.match(progress.at(-1).detail, role === 'switch' ? /Switch Validation/ : /RoomOS 27\.1\.1/);
        assert.ok(!operations.some(([op]) => ['set', 'save', 'activate', 'restart'].includes(op)));
      }
    }
  }
});
