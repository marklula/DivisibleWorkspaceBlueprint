import assert from 'node:assert/strict';
import test from 'node:test';
import { installationCases, interruptActivation, interruptStaging } from './fixtures/staging.js';
import { createCodecTransport } from '../simulator/codec-transport.js';
import { createCommandTrace } from '../simulator/command-trace.js';
import { codecCredentials, deploymentScenario, switchCredentials } from '../simulator/scenario.js';
import { inspectCatalyst, persistCatalyst } from '../src/catalyst.js';
import { deployRoom } from '../src/deploy.js';
import { basicToken, openCodecSession } from '../src/device.js';

test('the Two-Way simulator validates and saves the C9200CX-8P and traces deployment requests', async () => {
  const reviewed = deploymentScenario('');
  const trace = createCommandTrace();
  const connect = createCodecTransport(reviewed, trace);
  const open = (device, _index, signal) => openCodecSession(connect, { ...codecCredentials, host: device.host }, { enableDeployment: true, signal });
  trace.setStage({ stage: 'Switch Validation' });
  const primary = await open(reviewed.target, 0);
  const inspected = await inspectCatalyst(primary, switchCredentials, reviewed.room);
  assert.equal(inspected.state, 'verified');
  assert.equal(inspected.model, 'C9200CX-8P');
  const switchResult = await persistCatalyst(primary, switchCredentials, reviewed.room, inspected);
  primary.close();
  trace.setStage({ stage: 'Deployment', phase: 'preflight', attempt: 1 });
  const result = await deployRoom({
    reviewed, open, switchResult, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '987654' },
    onProgress: ({ phase }) => trace.setStage({ stage: 'Deployment', phase, attempt: 1 }), wait: async () => {},
  });
  assert.deepEqual(result, { state: 'verified' });
  const log = trace.jsonLines();
  assert.ok(!log.includes(codecCredentials.password));
  assert.ok(!log.includes(basicToken(switchCredentials)));
  assert.ok(!log.includes('987654'));
  const entries = log.trim().split('\n').map(JSON.parse);
  const switches = entries.filter(({ request }) => request === 'xCommand HttpClient Get');
  assert.equal(switches.length, 9);
  assert.ok(switches.every(({ stage, codec, parameters }) => stage === 'Switch Validation' &&
    codec === 'Primary Codec' && parameters.Header.includes('Authorization: [redacted]')));
  const save = entries.find(({ request }) => request === 'xCommand HttpClient Post');
  assert.equal(save.result, 'HTTP 204');
  const firstSave = entries.find(({ request }) => request === 'xCommand Macros Macro Save');
  assert.equal(firstSave.codec, 'Primary Codec');
  assert.equal(firstSave.phase, 'staging');
  assert.ok(firstSave.bodyBytes > 0);
  assert.deepEqual(entries.filter(({ request }) => request === 'xCommand Macros Macro Activate').map(({ codec, phase }) => [codec, phase]),
    [['Node 1', 'startup'], ['Primary Codec', 'startup']]);
});

test('the Teams simulator verifies both codec experiences, stages Teams settings, and checks startup logs', async () => {
  const reviewed = deploymentScenario('mtr');
  const trace = createCommandTrace();
  const connect = createCodecTransport(reviewed, trace);
  const open = (device, _index, signal) => openCodecSession(connect, { ...codecCredentials, host: device.host }, { enableDeployment: true, signal });
  const primary = await open(reviewed.target, 0);
  const switchResult = await inspectCatalyst(primary, switchCredentials, reviewed.room);
  assert.equal(switchResult.state, 'verified');
  primary.close();

  const progress = [];
  const result = await deployRoom({
    reviewed, open, switchResult, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '987654' },
    onProgress: (event) => {
      progress.push(event);
      trace.setStage({ stage: 'Deployment', phase: event.phase, attempt: 1 });
    },
    wait: async () => {},
  });
  assert.deepEqual(result, { state: 'verified' });
  const entries = trace.jsonLines().trim().split('\n').map(JSON.parse);
  const firstSave = entries.find(({ request }) => request === 'xCommand Macros Macro Save');
  assert.equal(firstSave.codec, 'Primary Codec');
  const experienceChecks = entries.filter(({ request }) => request === 'xStatus SystemUnit PrimaryPlatformExperience');
  assert.deepEqual(experienceChecks.map(({ codec }) => codec), ['Primary Codec', 'Node 1']);
  assert.ok(experienceChecks.every(({ sequence }) => sequence < firstSave.sequence));
  const reservedInput = entries.find(({ request, parameters }) =>
    request === 'xConfiguration Video Input Connector 2 InputSourceType' && parameters?.Value);
  assert.equal(reservedInput.codec, 'Primary Codec');
  assert.equal(reservedInput.parameters.Value, 'camera');
  const startup = progress.filter(({ phase, state }) => phase === 'startup' && state === 'verified');
  assert.deepEqual(startup.map(({ index, evidence }) => [index, evidence.map(({ verified }) => verified)]),
    [[1, [true, true]], [0, [true, true]]]);

  const primaryAfter = await open(reviewed.target, 0);
  const nodeAfter = await open(reviewed.settings.nodes[0], 1);
  try {
    assert.match((await primaryAfter.readMacro('DWS_Config'))?.source, /\bOS_MODE: "MTR"/);
    const state = (await nodeAfter.readMacro('DWS_State'))?.source;
    assert.match(state, /\bOS_MODE: "MTR"/);
    assert.match(state, /\bSCREENS: "Single Screen"/);
  } finally {
    primaryAfter.close();
    nodeAfter.close();
  }
});

test('a simulated Node 2 startup timeout blocks Primary activation and permits a full deployment', async () => {
  const scenario = 'node-2-startup-failed';
  const reviewed = deploymentScenario(scenario);
  const trace = createCommandTrace();
  const connect = createCodecTransport(reviewed, trace, { scenario });
  const open = (device, _index, signal) => openCodecSession(connect, { ...codecCredentials, host: device.host }, { enableDeployment: true, signal });
  const primary = await open(reviewed.target, 0);
  const switchResult = await inspectCatalyst(primary, switchCredentials, reviewed.room);
  primary.close();
  const activationHistory = new Map();
  const run = (attempt) => deployRoom({
    reviewed, open, switchResult, activationHistory,
    credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '987654' },
    onProgress: ({ phase }) => trace.setStage({ stage: 'Deployment', phase, attempt }), wait: async () => {},
  });

  assert.equal((await run(1)).state, 'failed');
  assert.equal((await run(2)).state, 'verified');
  const entries = trace.jsonLines().trim().split('\n').map(JSON.parse);
  for (const attempt of [1, 2]) {
    const requests = entries.filter((entry) => entry.attempt === attempt);
    assert.equal(requests.find(({ request }) => request === 'xCommand Macros Macro Save').codec, 'Primary Codec');
    const activated = requests.filter(({ request }) => request === 'xCommand Macros Macro Activate');
    assert.deepEqual(activated.map(({ codec }) => codec),
      attempt === 1 ? ['Node 1', 'Node 2'] : ['Node 1', 'Node 2', 'Primary Codec']);
  }
});

test('N04 Local activation interruptions and changed libraries in both topologies', async t => {
  for (const { macroFiles, three } of await installationCases(t)) {
    const reviewed = { ...deploymentScenario(three ? 'three-way' : ''), macroFiles };
    await interruptActivation({
      reviewed, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '987654' },
      switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
    }, () => {
      const connect = createCodecTransport(reviewed, createCommandTrace());
      return (device, _index, signal) => openCodecSession(connect, { ...codecCredentials, host: device.host },
        { enableDeployment: true, signal });
    });
  }
});

test('N03 interrupts each Local save and both readbacks on fresh Two-Way and Three-Way codecs', async t => {
  for (const { macroFiles, saves, three } of await installationCases(t)) {
    const reviewed = { ...deploymentScenario(three ? 'three-way' : ''), macroFiles };
    const runs = await interruptStaging({
      reviewed, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '987654' },
      switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' },
    }, () => {
      const connect = createCodecTransport(reviewed, createCommandTrace());
      return (device, _index, signal) => openCodecSession(connect, { ...codecCredentials, host: device.host },
        { enableDeployment: true, signal });
    });
    assert.equal(runs, 3 * saves);
  }
});
