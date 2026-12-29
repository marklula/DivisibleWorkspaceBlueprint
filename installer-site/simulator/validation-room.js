import { prepareInstallation } from '../src/validation/installation.js';
import { deployRoom } from '../src/deploy.js';
import { openCodecSession, peripheralInventory } from '../src/device.js';
import { openWebexCodec } from '../src/webex/codec.js';
import { createCodecTransport } from './codec-transport.js';
import { deploymentScenario, codecCredentials, switchCredentials } from './scenario.js';

export const presets = {
  healthy: 'Healthy room', wrong: 'Wrong serial', runtime: 'Stopped runtime', source: 'Macro mismatch',
  microphone: 'Missing Node microphone', pairing: 'Incorrect Navigator role', camera: 'Disconnected camera',
  speaker: 'Disconnected speaker', registration: 'Registration warning', offline: 'Codec unreachable',
  expired: 'Session expired', export: 'PDF generation failure',
};

const parts = key => key.replace(/\[(\d+)\]/g, '.$1').split('.');
function mockWebex(codecs) {
  return {
    async status(id, [name, ...rest]) {
      if (rest.length) return { Peripherals: await codecs[id].status.get('Peripherals ConnectedDevice'),
        Cameras: { Camera: await codecs[id].status.get('Cameras Camera') } };
      const path = parts(name.replace('[*].SendingMode', ''));
      const value = await codecs[id].status.get(path);
      return path.reduceRight((v, key) => /^\d+$/.test(key) ? [{ id: key, ...v }] : { [key]: v }, value);
    },
    command: (id, name, args, signal, body) => codecs[id].command(name.replaceAll('.', ' '), args, body),
    configuration: (id, key) => codecs[id].config.get(parts(key)),
    configurationItem: async (id, key) => ({ value: await codecs[id].config.get(parts(key)) }),
    setConfiguration: (id, key, value) => codecs[id].config.set(parts(key), value),
    async setConfigurations(id, settings) {
      for (const [key, value] of settings) await codecs[id].config.set(parts(key), value);
    },
    async readPeripherals(id) {
      return peripheralInventory(await codecs[id].status.get('Peripherals ConnectedDevice'));
    },
  };
}

export async function startLab(options) {
  const { three, teams, workflow, displays, equipment, automation, microphone, reinforcement } = options;
  const reviewed = deploymentScenario(teams ? three ? 'mtr-three-way' : 'mtr' : three ? 'three-way' : '');
  if (options.macroFiles) reviewed.macroFiles = options.macroFiles;
  const { room, settings, target, primary, nodeChecks } = reviewed;
  room.displays = String(displays);
  settings.automation = automation;
  settings.microphoneSource = microphone.toLowerCase();
  settings.reinforcement = reinforcement;
  if (microphone === 'Cisco') {
    primary.peripherals.push({ type: 'AudioMicrophone', serial: 'PRESENTER', name: 'Table Microphone Pro' });
    settings.microphoneSource = 'ip:PRESENTER';
  }
  const targets = [target, ...settings.nodes];
  reviewed.equipment = targets.map(({ serial }, i) => {
    const choice = equipment[i];
    const observed = i ? nodeChecks[i - 1].observed : primary;
    if (choice.speakers !== 'Quad Camera') {
      observed.peripherals.push({ type: 'AudioSpeaker', serial: 'SPK-' + serial, name: choice.speakers });
    }
    const controllerId = observed.peripherals.find(p => p.role === 'Controller').id;
    let schedulerId;
    if (!['None', 'Standalone'].includes(choice.scheduler)) {
      schedulerId = 'BOOK-' + serial;
      observed.peripherals.push({ type: 'TouchPanel', id: schedulerId, serial: schedulerId, role: 'Scheduler', name: 'Room Navigator' });
    }
    if (i) settings.nodes[i - 1].scheduler = choice.scheduler;
    return { ...choice, controllerId, schedulerId };
  });
  const cloud = workflow === 'Cloud';
  const connect = createCodecTransport(reviewed, { record: async (_, operation) => operation() });
  const codecs = cloud ? targets.map(t => connect('wss://' + t.host)) : [];
  const api = mockWebex(codecs);
  const events = [];
  const switchResult = { state: 'verified', serial: 'SIM-SWITCH-1', model: room.switchModel, version: '17.15' };
  const installation = await prepareInstallation({ reviewed, macroFiles: reviewed.macroFiles, switchResult,
    wiring: (three ? '3W-G2-12P' : '2W-G2-8P') + (teams ? '-MTR' : '') + '.pdf',
    simulated: true, orgId: cloud ? 'simulated' : undefined,
    targets: cloud ? targets.map((_, i) => ({ id: 'sim-' + i, softwareExperience: room.experience })) : undefined });
  const result = await deployRoom({
    prepareValidation: installation.preflight,
    reviewed, cloud, credentials: { nodes: codecCredentials, switch: switchCredentials, pin: '1234' },
    switchResult,
    open: (t, i, signal) => cloud ? openWebexCodec(api, i, signal) :
      openCodecSession(connect, { host: t.host, ...codecCredentials }, { enableDeployment: true, signal }),
    wait: async () => {},
    onProgress({ index, phase, state }) {
      if (phase !== 'preflight' || !events.some(e => e.index === index && e.phase === phase && e.state === 'complete')) {
        events.push({ index, phase, state });
      }
    },
  });
  codecs.forEach(codec => codec.close());
  if (result.state !== 'verified') throw new Error('Simulated Deployment failed. Review the equipment and retry.');
  const run = installation.verified(events, false);
  run.fixture = { fault: 'healthy', readMacros: connect.readMacros };
  return { run, roomState: run.fixture };
}
