import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'acorn';
import { control as controlFiles, modularPackage } from './fixtures/native-package.js';
import { loadEntry } from './fixtures/roomos-runtime.js';
import { deployRoom } from '../src/deploy.js';
import { startupEvidence } from '../src/deployment-evidence.js';
import { codecCredentials, switchCredentials, deploymentScenario } from '../simulator/scenario.js';
import { roomPlan } from '../src/plan.js';
import { generatedFingerprint } from '../src/installed-package.js';
import { simulatedCodecs } from './fixtures/simulated-codec.js';

const interfaces = 'Cisco-IOS-XE-native:GigabitEthernet';
const accepted = { StatusCode: '200', Body: '<Command><MessageSendResult status="OK"/></Command>' };
function recordSourceWrites(lab) {
  const before = lab.calls('SetMainVideoSource').length;
  return () => lab.calls('SetMainVideoSource').slice(before);
}

async function sendNodeControl(peer, command) {
  await peer.run('startup');
  return peer.message('DWS4:Control:' + peer.status('dws_control_session') + ':' + command);
}

function assertRecoveryMessages(lab, record) {
  const messages = lab.calls('Post').map(([, xml]) => xml.match(/<Text>([^<]+)<\/Text>/)[1]);
  const expected = record.target === 'Split' ? record.tokens.map(token => 'DWS4:ClearSplitNotice:' + token) : [];
  assert.deepEqual(messages, expected);
}

function simulatedSource({ ConnectorId }) {
  return Array.isArray(ConnectorId) ? 'Composed' : String(ConnectorId);
}

function panelRevealFailure({ blockRecovery = false } = {}) {
  const fault = {
    active: true, revealed: false,
    intercept(path, params, xml) {
      if (params?.PanelId !== 'dws_controls') return;
      if (path.endsWith('Panel.Update')) fault.revealed = true;
      if (!fault.active || !fault.revealed) return;
      if (path.endsWith('Panel.Update') || (path.endsWith('Panel.Save') &&
          (blockRecovery || !xml.includes('dws_recheck')))) return { status: 'Error' };
    },
  };
  return fault;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const saved = { status: 'OK' };
const timeout = () => { throw new Error('sensitive transport details'); };

function snapshot(assignments) {
  const ports = assignments.map(([port, vlan]) => ({
    name: '1/0/' + port, 'switchport-config': { switchport: { 'Cisco-IOS-XE-switch:access': { vlan: { vlan } } } },
  }));
  return { StatusCode: 200, Body: JSON.stringify({ [interfaces]: ports }) };
}

const group = (ports, vlan) => ports.map(port => [port, vlan]);
const callPath = 'Status/SystemUnit/State/NumberOfActiveCalls';
const sharingPath = 'Status/Conference/Presentation';
const activityUrls = node => [callPath, sharingPath].map(path => 'https://node' + node + '.example/getxml?location=' + path);
function idle(calls = 0, mode = 'Off', extra = '', url = '') {
  const count = '<SystemUnit><State><NumberOfActiveCalls item="1">' + calls + '</NumberOfActiveCalls></State></SystemUnit>';
  const presentation = '<Conference><Presentation><Mode>' + mode + '</Mode>' + extra + '</Presentation></Conference>';
  const body = url.endsWith(callPath) ? count : url.endsWith(sharingPath) ? presentation : count + presentation;
  return { StatusCode: 200, Body: '<Status>' + body + '</Status>' };
}
const mic = serial => ({ Type: 'AudioMicrophone', SerialNumber: serial, Status: 'Connected' });
const nav = (ID, Role = 'Controller') => ({ Type: 'TouchPanel', ID, Status: 'Connected', Role });
function inventoryXML(devices, addCamera = true) {
  const entries = (addCamera ? [...devices, { Type: 'Camera', Status: 'Connected' }] : devices).map((device, i) =>
    '<ConnectedDevice item="' + (i + 1) + '">' + Object.entries(device).map(([key, value]) =>
      '<' + key + '>' + value + '</' + key + '>').join('') + '</ConnectedDevice>');
  return { StatusCode: 200, Body: '<Status><Peripherals>' + entries.join('') + '</Peripherals></Status>' };
}
async function readState(lab, index = -1) {
  const [params, source] = lab.calls('Macro.Save').at(index);
  assert.equal(params.Name, 'DWS_State');
  const module = await import('data:text/javascript,' + encodeURIComponent(source));
  return module.default;
}

async function restart(lab, options = {}) {
  const savedState = await readState(lab);
  lab.dispose();
  const next = runtime({ state: savedState.STATE, savedState, config: lab.DWS, peers: lab.peers, ...options });
  await next.run('registerLinkLocal = () => {}; init()');
  return next;
}

const target = group([5, 6, 7], 100);
const original = group([5, 6, 7], 200);

const flush = () => new Promise(resolve => setImmediate(resolve));

function scheduler(now, manual) {
  const queue = new Map();
  let id = 0, pumping = false;
  const earliest = timers => [...timers].sort((a, b) => a[1].due - b[1].due)[0];
  function cancel(key) {
    queue.get(key)?.owner.delete(key);
    queue.delete(key);
  }
  function fire([key, timer], time = timer.due) {
    cancel(key);
    clock.now = Math.max(clock.now, time);
    return timer.fn();
  }
  const hasShortTimer = () => [...queue.values()].some(timer => timer.ms < 3000);
  // Run through every earlier deadline, including long timers ahead of short retries.
  function pump() {
    if (manual || pumping || !hasShortTimer()) return;
    pumping = true;
    setImmediate(() => {
      pumping = false;
      if (!hasShortTimer()) return;
      fire(earliest(queue));
      pump();
    });
  }
  const clock = {
    now, cancel,
    schedule(owner, fn, ms) {
      const timer = { owner, fn, ms, due: clock.now + ms };
      owner.set(++id, timer);
      queue.set(id, timer);
      pump();
      return id;
    },
    async advance(ms) {
      const until = clock.now + ms;
      await flush();
      while (earliest(queue)?.[1].due <= until) {
        fire(earliest(queue));
        await flush();
      }
      clock.now = Math.max(clock.now, until);
    },
    async tick(owner, elapsed) {
      // Single-codec fault injection can explicitly delay a callback.
      const next = earliest(owner);
      assert.ok(next, 'no pending timer');
      await fire(next, elapsed === undefined ? next[1].due : clock.now + elapsed);
    },
  };
  return clock;
}

// Deferred unit tests inspect selected private bindings inside the service
// factory. Installed packages and reboot tests always use unmodified sources.
const serviceProbes = new Map();
function exposeService(files, name, bindings, writable) {
  const source = files.get('DWS_' + name);
  if (serviceProbes.has(source)) return files.set('DWS_' + name, serviceProbes.get(source));
  const { body } = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  const factory = body.find(node => node.declaration?.id?.name === 'create' + name).declaration;
  const offset = factory.body.body.at(-1).start;
  const probes = bindings.map(key => {
    const setter = writable.includes(key) ? ', set: value => { ' + key + ' = value; }' : '';
    return key + ': { get: () => ' + key + setter + ' }';
  });
  const instrumented = source.slice(0, offset) +
    'Object.defineProperties(globalThis, {' + probes.join(',') + '});\n' + source.slice(offset);
  serviceProbes.set(source, instrumented);
  files.set('DWS_' + name, instrumented);
}

// Exercise the actual confirmation handler, replacing only device I/O and clocks.
function runtime({ state = 'Split', savedState, peers = new Map(), now = 0, manualClock = false, clock = peers.values().next().value?.clock ?? scheduler(now, manualClock), three = false, patch, get, post, transport, save, connected = [], secondary = false, activity, primary, presentation, configure, setup, prompt, audio, config, nodeConfig, nodeOptions, status, intercept, afterPanelUpdate, remote, readXML, realSAM = false, installed, boot = false } = {}) {
  const logs = [], actions = [], handlers = {}, errors = [], warnings = [], delays = [];
  const subscribers = new Map();
  const listenerCount = path => subscribers.get(path)?.size ?? 0;
  const timers = new Map();
  const { advance } = clock;
  clock.now = Math.max(now, clock.now);
  let requirement = 'Minimum1', mainSource = '1';
  const macroRecords = new Map();
  const configValues = new Map();
  const panels = new Map(), widgets = new Map();
  // Direct transition tests start after Primary setup. Installed entries boot from scratch.
  const outputs = [installed ? { id: '2' } : defaultSpeaker(), { id: '905' }];
  let reinforcement = installed ? undefined : { id: '416', Name: 'DWS Reinforcement', Direct: 'On', Mute: 'On' };
  const home = { id: '1', Connector: ['USBInterface.1', 'Microphone.1', ...Array.from({length: 8}, (_, i) => 'Ethernet.' + (i + 1))] };
  async function saveRecord(params, source) {
    const result = save ? await save(params, source) : saved;
    if (result?.status === 'OK') macroRecords.set(params.Name, source);
    return result;
  }
  function devicesFor(index, mode) {
    if (remote) return remote(index, mode);
    const prefix = 'NODE' + index;
    const devices = mode === 'Split' ? DWS[prefix + '_MICS'].map(mic) : [];
    if (mode === 'Split' || DWS.OS_MODE === 'MTR') devices.push(nav(DWS[prefix + '_NAV_CONTROL']));
    if (mode === 'Split' && DWS[prefix + '_NAV_SCHEDULER']) {
      devices.push(nav(DWS[prefix + '_NAV_SCHEDULER'], 'Scheduler'));
    }
    return devices;
  }
  function peripheralRead(params) {
    const codec = peer(params);
    const index = params.Url.includes('node2.') ? 2 : 1;
    const override = readXML?.(params);
    if (override !== undefined) return override;
    if (params.Url.endsWith('/Status/Peripherals')) return inventoryXML(devicesFor(index, codec.run('CUR_STATE')));
    return { StatusCode: 200, Body: '<Configuration><Peripherals><Profile><TouchPanels>' + codec.profile() +
      '</TouchPanels></Profile></Peripherals></Configuration>' };
  }
  // Deliver XML messages to independent instances of the real Node macro.
  function peer(params) {
    const host = new URL(params.Url).hostname;
    if (!peers.has(host)) {
      const combined = state === 'Combined All' || state === (host.startsWith('node2') ? 'Combined Node2' : 'Combined Node1');
      const index = host.startsWith('node2') ? 2 : 1;
      const options = nodeOptions?.(host);
      const codec = runtime({ clock, secondary: true, state: combined ? 'Combined' : 'Split',
        connected: () => Promise.resolve(devicesFor(index, codec.run('CUR_STATE'))), ...options,
        nodeConfig: { OS_MODE: DWS.OS_MODE, NAV_CONTROL: DWS['NODE' + index + '_NAV_CONTROL'],
          NAV_SCHEDULER: DWS['NODE' + index + '_NAV_SCHEDULER'], ...options?.nodeConfig } });
      peers.set(host, codec);
    }
    return peers.get(host);
  }
  async function deliver(params, xml) {
    const message = xml.match(/<Text>([^<]+)<\/Text>/)[1];
    const dispatch = () => peer(params).message(message);
    if (transport) return transport({ params, message, dispatch });
    const response = post && message.startsWith('DWS4:Apply:') ? await post(params, xml) : accepted;
    if (response === accepted) {
      // Let synchronous device effects settle without waiting for blocked Node work.
      dispatch();
      await new Promise(resolve => process.nextTick(resolve));
    }
    return response;
  }
  async function receipt(params) {
    // Nodes are instantiated lazily. A first status read can precede the first POST.
    const firstRead = !peers.has(new URL(params.Url).hostname);
    const codec = peer(params);
    if (firstRead) await codec.run('startup');
    const value = codec.status();
    const visible = status ? status(params, value) : value;
    const session = codec.status('dws_control_session');
    const navStatus = codec.status('dws_nav_status');
    const management = navStatus ? '<Widget item="3"><WidgetId>dws_nav_status</WidgetId><Value>' + navStatus + '</Value></Widget>' : '';
    const control = session ? '<Widget item="2"><WidgetId>dws_control_session</WidgetId><Value>' + session +
      '</Value></Widget>' : '';
    return { StatusCode: 200, Body: '<Status><UserInterface><Extensions><Widget item="1">' +
      '<WidgetId>dws_transition_status</WidgetId><Value>' + visible +
      '</Value></Widget>' + control + management + '</Extensions></UserInterface></Status>' };
  }
  function xapiPath(path) {
    return new Proxy(() => {}, {
      get: (_, key) => xapiPath(path ? path + '.' + key : key),
      apply(_, self, args) {
        if (path.endsWith('.on')) {
          if (!subscribers.has(path)) {
            const listeners = new Set();
            subscribers.set(path, listeners);
            handlers[path] = value => {
              const results = [...listeners].map(listener => listener(value));
              return results.length === 1 ? results[0] : Promise.all(results);
            };
          }
          const listeners = subscribers.get(path);
          const listener = args.at(-1);
          listeners.add(listener);
          return () => {
            if (listeners.delete(listener) && !listeners.size) {
              subscribers.delete(path);
              delete handlers[path];
            }
          };
        }
        actions.push({ path, args });
        if (intercept) {
          const result = intercept(path, ...args);
          if (result !== undefined) return result;
        }
        if (audio && /^(Status|Command)\.Audio\./.test(path)) return audio(path, args[0]);
        if (path.startsWith('Config.') && path.endsWith('.set')) configValues.set(path.slice(0, -4), args[0]);
        if (path.endsWith('.get') && configValues.has(path.slice(0, -4))) return configValues.get(path.slice(0, -4));
        switch (path) {
          case 'Command.UserInterface.Extensions.Panel.Close': {
            const split = calls('Prompt.Display').at(-1)[0].FeedbackId.startsWith('confirmSplit_');
            handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({
              Origin: 'Controller', PeripheralId: args[0].PeripheralId,
              PageId: split ? 'dws_roomcontrols' : 'dws_room_control',
            });
            return saved;
          }
          case 'Command.UserInterface.Extensions.Panel.Save': {
            const { PanelId } = args[0];
            const Location = args[1].match(/<Location>([^<]+)/)[1];
            const Widget = [...args[1].matchAll(/<WidgetId>([^<]+)/g)].map(([, WidgetId]) => ({ WidgetId }));
            panels.set(PanelId, { PanelId, Location, Page: [{ Row: [{ Widget }] }] });
            return saved;
          }
          case 'Command.UserInterface.Extensions.Panel.Remove':
            panels.delete(args[0].PanelId);
            return saved;
          case 'Command.UserInterface.Extensions.Panel.Update':
            panels.set(args[0].PanelId, { ...panels.get(args[0].PanelId), ...args[0] });
            return afterPanelUpdate?.(path, ...args) ?? saved;
          case 'Command.UserInterface.Extensions.List': return { Extensions: { Panel: [...panels.values()] } };
          case 'Command.UserInterface.Extensions.Widget.SetValue':
          case 'Command.UserInterface.Extensions.Widget.UnsetValue':
            widgets.set(args[0].WidgetId, args[0]);
            return saved;
          case 'Status.UserInterface.Extensions.Widget.get': return [...widgets.values()];
          case 'Command.Video.Input.SetMainVideoSource':
            mainSource = simulatedSource(args[0]);
            return saved;
          case 'Status.Video.Input.MainVideoSource.get': return mainSource;
          case 'Command.Audio.LocalOutput.ConnectInput':
          case 'Command.Audio.LocalOutput.UpdateInputGain':
          case 'Command.Audio.LocalOutput.DisconnectInput':
            changeOutputLink(outputs, path, args[0]);
            return saved;
          case 'Command.Audio.LocalOutput.AddConnector':
          case 'Command.Audio.LocalOutput.RemoveConnector':
            outputs.find(output => Number(output.id) === args[0].OutputId).Connector = path.endsWith('AddConnector') ? ['HDMI.1'] : [];
            return saved;
          case 'Command.HttpClient.Patch': return patch ? patch(...args) : { StatusCode: '204' };
          case 'Status.SystemUnit.State.NumberOfActiveCalls.get': return primary ? primary() : '0';
          case 'Status.Conference.Presentation.get': return presentation ? presentation() : { Mode: 'Off' };
          case 'Command.UserInterface.Message.Prompt.Display': return prompt ? prompt(...args) : Promise.resolve(saved);
          case 'Command.Peripherals.TouchPanel.Configure': return configure ? configure(...args) : Promise.resolve(saved);
          case 'Config.Peripherals.Profile.TouchPanels.get': return Promise.resolve(requirement);
          case 'Config.Peripherals.Profile.TouchPanels.set':
            requirement = args[0];
            return Promise.resolve(saved);
          case 'Command.HttpClient.Get':
            if (args[0].Url.includes('/getxml?location=/')) return peripheralRead(args[0]);
            if (args[0].Url.endsWith('/Extensions/Widget')) return receipt(args[0]);
            if (args[0].Url.includes('/getxml')) return activity ? activity(...args) : idle(0, 'Off', '', args[0].Url);
            return get ? get(...args) : snapshot(target);
          case 'Command.HttpClient.Post': return deliver(...args);
          case 'Command.Macros.Macro.Save': return saveRecord(...args);
          case 'Command.Macros.Macro.Get': {
            const { Name, Content } = args[0];
            assert.equal(Content, 'True');
            return { Macro: [{ Name, Active: 'False', Content: macroRecords.get(Name) }] };
          }
          case 'Status.SystemUnit.ProductPlatform.get': return Promise.resolve('Codec Pro');
          case 'Status.Audio.Volume.get': return '47';
          case 'Config.Standby.Control.get': return 'On';
          case 'Config.Standby.Halfwake.Mode.get': return 'Auto';
          case 'Config.Video.Input.Connector.3.PresentationSelection.get':
          case 'Config.Video.Input.Connector.4.PresentationSelection.get': return 'OnConnect';
          case 'Config.Audio.Ultrasound.MaxVolume.get': return '55';
          case 'Status.Cameras.PresenterTrack.Availability.get': return 'Off';
          case 'Status.Cameras.PresenterTrack.PresenterDetected.get': return 'False';
          case 'Status.Call.get': return Promise.resolve('');
          case 'Status.Audio.Input.LocalInput.get': return structuredClone(reinforcement ? [home, reinforcement] : [home]);
          case 'Command.Audio.LocalInput.Add': {
            const { InputId, Name, Direct, Mute } = args[0];
            if (reinforcement) throw Error('duplicate input');
            reinforcement = { id: String(InputId), Name, Direct, Mute };
            return saved;
          }
          case 'Status.Audio.Output.LocalOutput.2.get': return structuredClone(outputs[0]);
          case 'Command.Audio.LocalInput.RemoveConnector':
          case 'Command.Audio.LocalInput.AddConnector': {
            const key = args[0].ConnectorType + '.' + args[0].ConnectorId;
            if (path.endsWith('RemoveConnector')) home.Connector = home.Connector.filter(value => value !== key);
            else home.Connector.push(key);
            return saved;
          }
          case 'Status.Audio.Output.LocalOutput.get': return structuredClone(outputs);
          case 'Status.Audio.Input.LocalInput.1.get': return Promise.resolve({ Connector: [] });
          case 'Status.Peripherals.ConnectedDevice.get': return typeof connected === 'function' ? connected() : Promise.resolve(connected);
          default: return Promise.resolve(saved);
        }
      },
    });
  }
  const DWS = {
    NWAY: three ? 'Three Way' : 'Two Way', OS_MODE: 'RoomOS', PLATFORM: 'Codec Pro',
    SWITCH_TYPE: three ? '12 Port' : '8 Port', REINFORCEMENT: 'Off', REINFORCEMENT_GAIN: -26,
    PRIMARY_VLAN: '100', NODE1_VLAN: '200', NODE2_VLAN: '300',
    NODE1_HOST: 'node1.example', NODE2_HOST: 'node2.example',
    UNLOCK_PIN: 'test-pin', MICS_HIGH_PRI: 30, MICS_HIGH_NODE1: 30, MICS_HIGH_NODE2: 30, AUTOMODE_DEFAULT: 'On',
    NODE1_NAV_CONTROL: 'nav1', NODE2_NAV_CONTROL: 'nav2', PRIMARY_DELAY: 0,
    NODE1_MICS: ['one'], NODE2_MICS: ['two'], PRIMARY_MICS: [], PRESENTER_MIC: 'USB',
  };
  Object.assign(DWS, config);
  const fixtures = {
    DWS_SEC: { STATE: state, OS_MODE: 'RoomOS', SCREENS: 'Single Screen',
      SPLIT_SETTINGS: state === 'Combined' ? { volume: 47, standby: 'On', halfwake: 'Auto',
        presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55 } : undefined, ...nodeConfig },
    SAM: { Start() {}, Stop() {}, Setup(config) {
      actions.push({ path: 'SAM.Setup', args: [config] });
      return setup ? setup(config) : Promise.resolve();
    } },
  };
  const intervals = new Set();
  const context = {
    btoa, atob,
    console: { log: message => logs.push(message), debug() {}, warn: (...args) => warnings.push(args.join(' ')), error: (...args) => errors.push(args.join(' ')) },
    Date: { now: () => clock.now },
    setInterval(fn, ms) {
      const timer = { fn, ms };
      intervals.add(timer);
      return timer;
    },
    clearInterval(timer) { intervals.delete(timer); },
    setTimeout(fn, ms) {
      if (ms < 3000) delays.push(ms);
      return clock.schedule(timers, fn, ms);
    },
    clearTimeout: clock.cancel,
  };
  const entry = secondary ? 'DWS_Node' : 'DWS_Core';
  const files = installed ? new Map(installed) : new Map(controlFiles
    .filter(file => file.scope === 'shared' || file.scope === (secondary ? 'node' : 'primary'))
    .map(file => [file.name.slice(0, -3), file.source]));
  files.set('xapi', { default: xapiPath('') });
  if (!installed) {
    files.set('DWS_State', { default: secondary ? fixtures.DWS_SEC : savedState ?? { STATE: state } });
    if (!secondary) {
      files.set('DWS_Config', { default: DWS });
      if (!boot) exposeService(files, 'AudioRouting', [
        'SAM', 'queueAudio', 'audienceEnabled', 'presenterEnabled', 'monitoringHandler', 'monitoringStarted',
        'monitoringPending', 'delayPending', 'delayVerified', 'setMicrophone', 'buildSAMConfig', 'routePresenter',
        'routeAudience', 'ethernetPresenter', 'microphoneState', 'verifyRemainingAudience', 'verifyReinforcement',
        'verifyMicrophoneRouting',
      ], ['audienceEnabled', 'presenterEnabled']);
      if (!boot) exposeService(files, 'Workspace', [
        'activeTransition', 'DWS_CUR_STATE', 'DWS_COMBINE_NODE1', 'DWS_COMBINE_NODE2',
        'selectedWorkspace', 'localActivity', 'noteActivity',
      ], ['DWS_CUR_STATE', 'DWS_COMBINE_NODE1', 'DWS_COMBINE_NODE2']);
      if (!boot) exposeService(files, 'Camera', [
        'cameraMode', 'validCameraSource', 'pendingCameraAllowed', 'correctingSource', 'pendingFallback',
        'fixedRepair', 'guardManualSource', 'resetCameraHistory', 'presenterMayTrack', 'selectCameraMode',
        'handleSAMEvents', 'DWS_AUTOMODE_STATE', 'DWS_PRESENTER_CAM_ID', 'DWS_PRESENTER_DETECTED', 'DWS_HOLD_TIME',
      ], ['DWS_AUTOMODE_STATE', 'DWS_HOLD_TIME']);
      if (!realSAM) files.set('DWS_Audio', { SAM: fixtures.SAM });
    }
  }
  const { run, evaluation } = loadEntry(files, entry, context, !installed && !boot);
  const calls = suffix => actions.filter(action => action.path.endsWith(suffix) &&
    (suffix !== 'Get' || action.path.endsWith('HttpClient.Get') && !action.args[0].Url.includes('/getxml'))).map(action => action.args);
  const request = action => run("workspace.requestTransition('" + action + "', 'controller')");
  const respond = (FeedbackId, OptionId = '1', PeripheralId = 'controller') =>
    handlers['Event.UserInterface.Message.Prompt.Response.on']({ FeedbackId, OptionId, PeripheralId });
  const confirm = async action => {
    await request(action);
    const feedback = run('activeTransition?.request.feedbackId');
    if (feedback) await respond(feedback);
  };
  const tick = elapsed => clock.tick(timers, elapsed);
  const dispose = () => [...timers.keys()].forEach(clock.cancel);
  const phase = () => run('activeTransition?.phase');
  const sent = verb => calls('Post').filter(([, xml]) => xml.includes('<Text>DWS4:' + verb + ':'));
  const activityReads = () => calls('HttpClient.Get').filter(([p]) => p.Url.endsWith(callPath) || p.Url.endsWith(sharingPath));
  return { logs, evaluation, panels, intervals, calls, run, confirm, request, respond, tick, advance, timers, clock, dispose, phase, handlers, listenerCount, errors, warnings, delays, DWS, peers,
    sent, activityReads, profile: () => requirement, elapse: ms => { clock.now += ms; }, message: handlers['Event.Message.Send.Text.on'],
    status: (id = 'dws_transition_status') => widgets.get(id)?.Value };

}

/**
 * Run the saved entry in a fresh codec and drain startup work on the manual clock.
 * Readiness here is specific to a fresh Split installation.
 * @param {number} index
 * @param {Map<string,string>} installed
 * @param {Function} [intercept]
 * @returns {Promise<{ready:boolean, logs:string[]}>}
 */
async function startEntry(index, installed, intercept) {
  const serial = 'NAV-SIM-NODE' + index;
  const lab = runtime({ secondary: index > 0, installed, manualClock: true, intercept(path, ...args) {
    const result = intercept?.(path, ...args);
    if (result !== undefined) return result;
    if (path.endsWith('Uptime.get')) return 100;
    if (index && path.endsWith('ConnectedDevice.get')) {
      return [{ ...nav(serial), SerialNumber: serial, NetworkAddress: '169.254.1.20' }];
    }
  } });
  await lab.evaluation;
  await lab.advance(0);
  const ready = index
    ? lab.status() === 'DWS4:Idle:Split' && lab.listenerCount('Event.Message.Send.Text.on') === 1
    : lab.status('dws_state') === 'Split' && lab.panels.get('dws_controls')?.Location === 'ControlPanel' &&
      ['Status.Video.Input.MainVideoSource.on', 'Status.SystemUnit.State.NumberOfActiveCalls.on',
        'Event.UserInterface.Extensions.Widget.Action.on', 'Status.Standby.State.on'].every(path => lab.listenerCount(path) === 1);
  lab.dispose();
  return { ready: ready && lab.errors.length === 0, logs: lab.logs };
}

const credentials = { nodes: codecCredentials, switch: switchCredentials, pin: '1234' };
const modular = modularPackage();

test('N02 generated capabilities start the real entries in both inventories', async () => {
  for (const macroFiles of [controlFiles, modular]) {
    for (const scenario of ['', 'three-way', 'mtr', 'mtr-three-way']) {
      const reviewed = { ...deploymentScenario(scenario), macroFiles };
      for (const displays of ['1', '2']) {
        reviewed.room.displays = displays;
        const plans = roomPlan(reviewed, credentials);
        for (const [index, plan] of plans.entries()) {
          const installed = new Map(plan.macros.map(file => [file.name.slice(0, -3), file.content]));
          const result = await startEntry(index, installed);
          assert.ok(result.ready, [macroFiles.length, scenario, displays, index].join(' '));
        }
      }
    }
  }
});

for (const topology of ['', 'three-way']) {
  test('N01 starts the checked-in package through Deployment ' + (topology || 'two-way'), async t => {
    const reviewed = { ...deploymentScenario(topology), macroFiles: controlFiles };
    const operations = [];
    const open = simulatedCodecs(reviewed, { operations, startEntry });
    const result = await deployRoom({ reviewed, open, credentials, wait: async () => {}, onProgress() {},
      switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' } });
    assert.equal(result.state, 'verified');
    for (const [index, target] of [reviewed.target, ...reviewed.settings.nodes].entries()) {
      assert.equal(await (await open(target, index)).runtimeRunning(), true);
    }
    const count = kind => operations.filter(([op]) => op === kind).length;
    t.diagnostic('Deployment saves ' + count('save') + ', readbacks ' + count('read'));
  });
}

/**
 * Stage directly to isolate startup from Deployment staging and permissions.
 * @param {number} index
 * @param {Function} [mutate] Fault to inject into the saved module map.
 * @param {Function} [intercept] Simulated xAPI response override.
 * @returns {Promise<object>} Staged codec with its entry activated.
 */
async function stagePackage(index, mutate, intercept) {
  const reviewed = { ...deploymentScenario('three-way'), macroFiles: modular };
  const plan = roomPlan(reviewed, credentials)[index];
  const open = simulatedCodecs(reviewed, { startEntry: (id, files) => startEntry(id, files, intercept) });
  const codec = await open(plan, index);
  const files = new Map(plan.macros.map(file => [file.name.slice(0, -3), file.content]));
  mutate?.(files);
  for (const [name, source] of files) {
    await codec.saveMacro(name, source);
    const saved = await codec.readMacro(name);
    assert.ok(saved.source === source && saved.active === false, name);
  }
  await codec.setMacroActive(index ? 'DWS_Node' : 'DWS_Core', true);
  return codec;
}

test('N03 stages and starts the expanded package with real entries in both topologies', async t => {
  for (const topology of ['', 'three-way']) {
    const reviewed = { ...deploymentScenario(topology), macroFiles: modular };
    const operations = [];
    const open = simulatedCodecs(reviewed, { operations, startEntry });
    const result = await deployRoom({ reviewed, open, credentials, wait: async () => {},
      switchResult: { state: 'verified', model: reviewed.room.switchModel, serial: 'SIM-SWITCH-1', version: '17.15' } });
    assert.equal(result.state, 'verified');
    for (const [index, target] of [reviewed.target, ...reviewed.settings.nodes].entries()) {
      assert.equal(await (await open(target, index)).runtimeRunning(), true);
    }
    const saves = operations.filter(([action]) => action === 'save').length;
    const reads = operations.filter(([action]) => action === 'read').length;
    assert.equal(saves, topology ? 20 : 17);
    assert.equal(reads, 3 * saves);
    t.diagnostic('Expanded Deployment saves ' + saves + ', readbacks ' + reads);
  }
});

test('N01 transport fixtures cannot synthesize success with a missing saved dependency', async () => {
  const reviewed = deploymentScenario('');
  const codec = await simulatedCodecs(reviewed)(reviewed.target, 0);
  await codec.saveMacro('DWS_Core', reviewed.macroFiles[0].source);
  await codec.setMacroActive('DWS_Core', true);
  await assert.rejects(codec.restartRuntime(), /Missing module DWS_Communication/);
  assert.deepEqual(await codec.readMacroLogs(), []);
  assert.equal(await codec.runtimeRunning(), false);
});

test('N01 a shared library has one instance per startup and fresh state after restart', async () => {
  const codec = await stagePackage(0, files => {
    files.set('DWS_Storage', files.get('DWS_Storage') + '\nexport const state = { count: 0 };');
    const probe = "import { state } from './DWS_Storage';\nconsole.log('instance ' + ++state.count);\n";
    for (const name of ['DWS_UI', 'DWS_Workspace']) files.set(name, probe + files.get(name));
  });
  await codec.restartRuntime();
  await codec.restartRuntime();
  const probes = (await codec.readMacroLogs()).map(line => line.message).filter(message => message.startsWith('instance '));
  assert.deepEqual(probes, ['instance 1', 'instance 2', 'instance 1', 'instance 2']);
});

test('N01 changing the startup comment leaves modular Core startup unchanged', async () => {
  const starts = [];
  for (const changeComment of [false, true]) {
    const paths = [];
    const codec = await stagePackage(0, files => {
      if (changeComment) {
        const source = files.get('DWS_Core').replace(/\/\/ START THE MACRO.*/, '// boot');
        files.set('DWS_Core', '// START THE MACRO\n' + source);
      }
    }, path => { paths.push(path); });
    await codec.restartRuntime();
    assert.equal(await codec.runtimeRunning(), true);
    const logs = await codec.readMacroLogs();
    assert.ok(startupEvidence(logs, 0, false).every(item => item.verified));
    starts.push({ logs, paths });
  }
  assert.deepEqual(starts[1], starts[0]);
});

test('N01 each Node starts from its own generated Split record without Primary modules', async () => {
  for (const index of [1, 2]) {
    const codec = await stagePackage(index);
    assert.deepEqual((await codec.readMacroInventory()).map(file => file.name), ['DWS_Navigator', 'DWS_Node', 'DWS_State']);
    await codec.restartRuntime();
    assert.equal(await codec.runtimeRunning(), true);
    assert.ok(startupEvidence(await codec.readMacroLogs(), 0, true).every(item => item.verified));
  }
});

for (const [fault, index, mutate, error] of [
  ['missing audio routing', 0, files => files.delete('DWS_AudioRouting'), /Missing module DWS_AudioRouting/],
  ['missing SAM', 0, files => files.delete('DWS_Audio'), /Missing module DWS_Audio/],
  ['missing UI library', 0, files => files.delete('DWS_UI'), /Missing module DWS_UI/],
  ['missing UI images', 0, files => files.delete('DWS_Images'), /Missing module DWS_Images/],
  ['missing peripherals library', 0, files => files.delete('DWS_Peripherals'), /Missing module DWS_Peripherals/],
  ['missing storage library', 0, files => files.delete('DWS_Storage'), /Missing module DWS_Storage/],
  ['missing switch library', 0, files => files.delete('DWS_Switch'), /Missing module DWS_Switch/],
  ['missing workspace library', 0, files => files.delete('DWS_Workspace'), /Missing module DWS_Workspace/],
  ['missing camera library', 0, files => files.delete('DWS_Camera'), /Missing module DWS_Camera/],
  ['missing generated configuration', 0, files => files.delete('DWS_Config'), /Missing module DWS_Config/],
  ['missing Node state', 1, files => files.delete('DWS_State'), /Missing module DWS_State/],
  ['broken transitive import', 0, files => files.set('DWS_UI',
    "import { missing } from './DWS_Storage';\n" + files.get('DWS_UI')), /Missing export missing from .\/DWS_Storage/],
]) {
  test('N01 blocks entry evaluation on ' + fault, async () => {
    const calls = [];
    const codec = await stagePackage(index, mutate, path => { calls.push(path); });
    await assert.rejects(codec.restartRuntime(), error);
    assert.deepEqual(calls, []);
    assert.deepEqual(await codec.readMacroLogs(), []);
    assert.equal(await codec.runtimeRunning(), false);
  });
}

test('N01 distinguishes early startup logs from usable controls and final Node publication', async () => {
  for (const index of [0, 1]) {
    const codec = await stagePackage(index, undefined, (path, params) => {
      if (!index && path.endsWith('MainVideoSource.get')) return '2';
      if (index && path.endsWith('Widget.SetValue') && params.Value === 'DWS4:Idle:Split') return { status: 'Error' };
    });
    await codec.restartRuntime();
    assert.deepEqual(startupEvidence(await codec.readMacroLogs(), 0, index > 0).map(item => item.verified), [true, false]);
    assert.equal(await codec.runtimeRunning(), false);
  }
});

test('N04 an acknowledged Node publication needs a unique idle Split readback', async () => {
  const idle = { WidgetId: 'dws_transition_status', Value: 'DWS4:Idle:Split' };
  for (const status of [[], [idle, idle], [{ ...idle, Value: 'DWS4:Starting' }]]) {
    const codec = await stagePackage(1, undefined, path => {
      if (path.endsWith('Extensions.Widget.get')) return status;
    });
    await codec.restartRuntime();
    assert.deepEqual(startupEvidence(await codec.readMacroLogs(), 0, true).map(line => line.verified), [true, false]);
  }
});

test('N04 missing Primary controls or a rejected Split publication withhold readiness', async () => {
  for (const id of ['dws_controls', 'dws_advanced', 'dws_state']) {
    const codec = await stagePackage(0, undefined, (path, params) => {
      if ((path.endsWith('Panel.Save') && params.PanelId === id) ||
          (path.endsWith('Widget.SetValue') && params.WidgetId === id)) return { status: 'Error' };
    });
    await codec.restartRuntime();
    assert.deepEqual(startupEvidence(await codec.readMacroLogs(), 0, false).map(line => line.verified), [true, false]);
  }
});

test('N06 Combine and Split move only participating accessory ports on every switch size', async () => {
  for (const size of [8, 12, 24, 48]) {
    for (const three of size === 8 ? [false] : [false, true]) {
      const width = size / (three ? 3 : 2);
      for (const nodes of three ? [[1], [2], [1, 2]] : [[1]]) {
        const combined = nodes.length === 2 ? 'Combined All' : 'Combined Node' + nodes[0];
        for (const action of ['Combine', 'Split']) {
          const split = action === 'Split';
          // The final port of each room block always belongs to its codec.
          const ports = nodes.flatMap(node => group(
            Array.from({ length: width - 1 }, (_, i) => node * width + i + 1), split ? (node + 1) * 100 : 100));
          const lab = runtime({ three, state: split ? combined : 'Split', config: { SWITCH_TYPE: size + ' Port' },
            patch: timeout, get: () => snapshot(ports) });
          for (const node of nodes) lab.run("DWS_COMBINE_NODE" + node + " = 'on'");
          await lab.confirm(action);
          const writes = lab.calls('Patch');
          assert.equal(writes.length, 1, [size, combined, action].join(' '));
          assert.deepEqual(JSON.parse(writes[0][1]), JSON.parse(snapshot(ports.map(([p, v]) => [p, String(v)])).Body));
          assert.deepEqual(lab.sent('Apply').map(([params]) => new URL(params.Url).hostname),
            nodes.map(node => 'node' + node + '.example'));
          lab.dispose();
        }
      }
    }
  }
});

test('N06 both Nodes and the Primary must still be idle before the third PATCH', async () => {
  for (const action of ['Combine', 'Split']) {
    for (const busy of ['primary', 'node1', 'node2']) {
      let reads = 0;
      const split = action === 'Split';
      const previous = [...group([5, 6, 7], split ? 100 : 200), ...group([9, 10, 11], split ? 100 : 300)];
      const lab = runtime({ three: true, state: split ? 'Combined All' : 'Split', patch: timeout,
        get() { reads++; return snapshot(previous); },
        primary: () => reads === 2 && busy === 'primary' ? '1' : '0',
        activity: ({ Url }) => idle(0, reads === 2 && Url.includes(busy + '.') ? 'Sending' : 'Off'),
      });
      lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
      await lab.confirm(action);
      assert.equal(reads, 2);
      assert.equal(lab.calls('Patch').length, 2);
      assert.equal(lab.sent('Apply').length, 0);
      assert.equal((await readState(lab)).PENDING.step, 'Switch');
      assert.equal(lab.phase(), 'AwaitingNodeCheck');
    }
  }
});

test('timeout with target VLANs already applied continues without replaying PATCH', async () => {
  const lab = runtime({ patch: timeout, connected: [mic('one'), nav('nav1')] });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.calls('Get').length, 1);
  assert.equal(lab.calls('Patch')[0][0].Url, lab.calls('Get')[0][0].Url);
  assert.match(lab.sent('Apply')[0][1], /<Text>DWS4:Apply:Combine:/);
  assert.equal((await readState(lab)).STATE, 'Split');
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  await lab.tick();
  assert.equal((await readState(lab)).STATE, 'Combined Node1');
  assert.equal((await readState(lab)).PENDING, undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
});

test('retry follows a confirmed previous VLAN on every affected port', async () => {
  const order = [];
  const lab = runtime({
    patch() { order.push('patch'); timeout(); },
    get() { order.push('read'); return snapshot(order.length === 2 ? original : target); },
  });
  await lab.confirm('Combine');
  assert.deepEqual(order, ['patch', 'read', 'patch', 'read']);
  assert.equal(lab.sent('Apply').length, 1);
});

test('repeated transient rejection stops after three checked writes', async () => {
  const lab = runtime({
    patch() { throw { data: { HttpClientPatchResult: { StatusCode: '503' } } }; },
    get: () => snapshot(original),
  });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 3);
  assert.equal(lab.calls('Get').length, 3);
  assert.equal(lab.sent('Apply').length, 0);
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
});

for (const [condition, get] of Object.entries({
  mixed: () => snapshot([original[0], ...target.slice(1)]),
  duplicate: () => snapshot([...original, original[0]]),
  missing: () => snapshot(original.slice(1)),
  unexpected: () => snapshot(group([5, 6, 7], 300)),
  malformed: () => ({ StatusCode: 200, Body: '{' }),
  inaccessible: timeout,
})) {
  test('stop on ' + condition + ' switch readback, even after HTTP 204', async () => {
    const lab = runtime({ get });
    await lab.confirm('Combine');
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 0);
    assert.equal((await readState(lab)).PENDING.step, 'Switch');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.calls('Panel.Save').length, 0);
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  });
}

test('permanent switch failure stops immediately without exposing device errors', async () => {
  const lab = runtime({ patch() { throw { data: { StatusCode: 401 }, message: 'sensitive' }; } });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.calls('Get').length, 0);
  assert.equal(lab.sent('Apply').length, 0);
  assert.match(lab.errors.join(), /401/);
  assert.doesNotMatch(lab.errors.join(), /sensitive/);
});

test('Three-Way Split uses only the previously combined Node and its home VLAN', async () => {
  const lab = runtime({ three: true, state: 'Combined Node2', get: () => snapshot(group([9, 10, 11], 300)) });
  await lab.confirm('Split');
  const ports = JSON.parse(lab.calls('Patch')[0][1])[interfaces];
  assert.deepEqual(ports.map(port => port.name), ['1/0/9', '1/0/10', '1/0/11']);
  assert.ok(ports.every(port => port['switchport-config'].switchport['Cisco-IOS-XE-switch:access'].vlan.vlan === '300'));
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal(lab.sent('Apply')[0][0].Url, 'https://node2.example/putxml');
  assert.match(lab.sent('Apply')[0][1], /<Text>DWS4:Apply:Split:/);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node2');
  await lab.tick(162000);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
});

test('Combined All waits for both Nodes and the Primary save, blocking duplicate writes', async () => {
  const pending = deferred(), saving = deferred();
  const lab = runtime({
    three: true, connected: [mic('one'), mic('two'), nav('nav1'), nav('nav2')], get: () => snapshot([...target, ...group([9, 10, 11], 100)]),
    post: params => params.Url.includes('node2') ? pending.promise : accepted,
    save: (_, body) => body.includes('"step":"Primary"') ? saving.promise : saved,
  });
  lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
  const done = lab.confirm('Combine');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.sent('Apply').length, 2);
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.calls('Macro.Save').length, 2);
  pending.resolve(accepted);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.calls('Macro.Save').length, 3);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.calls('Panel.Save').length, 0);
  saving.resolve(saved);
  await done;
  await lab.tick();
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined All');
});

test('Node timeouts and XML errors stop the operation without a blind retry', async () => {
  for (const post of [timeout, () => ({ StatusCode: 200, Body: '<MessageSendResult status="Error"/>' }),
    () => ({ StatusCode: 200, Body: '<html>login</html>' })]) {
    const lab = runtime({ post });
    await lab.confirm('Combine');
    assert.equal(lab.sent('Apply').length, 1);
    assert.equal((await readState(lab)).PENDING.step, 'Nodes');
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});

test('Node busy responses are bounded, invalid addresses fail before switch writes', async () => {
  const lab = runtime({ post: () => ({ StatusCode: 429 }) });
  await lab.confirm('Combine');
  assert.equal(lab.sent('Apply').length, 3);
  assert.deepEqual(lab.delays.filter(ms => ms !== 750), [500, 1000]);
  assert.equal((await readState(lab)).PENDING.step, 'Nodes');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  const invalid = runtime();
  invalid.DWS.NODE1_HOST = 'node1.example/path';
  await invalid.confirm('Combine');
  assert.equal(invalid.calls('Patch').length, 0);
});

test('failed Primary save stops readiness before local routing', async () => {
  for (const save of [timeout, () => ({ status: 'Error' })]) {
    const lab = runtime({ save });
    await lab.confirm('Combine');
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.sent('Apply').length, 0);
    assert.equal(lab.calls('LocalOutput.AddConnector').length, 0);
    const progress = lab.calls('Prompt.Display').filter(([p]) => p.FeedbackId.startsWith('progress_'));
    assert.deepEqual(progress.map(([p]) => [p.Target, p['Option.1']]), [['OSD', '0% Complete'], ['Controller', undefined]]);
    assert.equal(lab.intervals.size, 0);
    assert.equal(lab.calls('Prompt.Clear').at(-1)[0].FeedbackId, progress.at(-1)[0].FeedbackId);
    assert.match(lab.errors.join(), /Primary state/);
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});

test('Node waits for persistence, reports rejection and avoids rewriting state on startup', async () => {
  const pending = deferred();
  const lab = runtime({ secondary: true, save: () => pending.promise });
  assert.equal(lab.calls('Macro.Save').length, 0);
  let finished = false;
  await lab.message('DWS4:Prepare:Combine:10_1_5_1');
  const done = lab.message(lab.status().replace(':Ready:', ':Apply:')).then(() => { finished = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(lab.calls('Macro.Save').length, 1);
  pending.reject(new Error('sensitive'));
  await done;
  assert.match(lab.errors.join(), /Failed to save Combined/);
  assert.doesNotMatch(lab.errors.join(), /sensitive/);
});

test('includes microphones that arrived during the awaited writes', async () => {
  const lab = runtime({ connected: [{ Type: 'AudioMicrophone', SerialNumber: 'one', Status: 'Connected' }] });
  await lab.confirm('Combine');
  assert.equal(lab.run('activeTransition.inventory.foundMics'), 1);
});

test('partial Combined All after timeout never replays either port group', async () => {
  const lab = runtime({ three: true, patch: timeout, get: () => snapshot([...target, ...group([9, 10, 11], 300)]) });
  lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 0);
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
});

test('selection and confirmation belong to one request from the originating Controller', async () => {
  const first = deferred();
  const lab = runtime({ three: true, activity: () => first.promise });
  await lab.run('registerLinkLocal = () => {}; init()');
  const widget = (WidgetId, Value) => lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
    WidgetId, Value, Type: Value ? 'changed' : 'released', PeripheralId: 'controller',
  });
  await widget('dws_combine_node1', 'on');
  await widget('dws_combine');
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  await widget('dws_combine_node1', 'off');
  await widget('dws_combine_node2', 'on');
  await widget('dws_combine');
  assert.equal(lab.calls('Prompt.Display').length, 1);
  const feedback = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.respond(feedback, '1', 'other');
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  assert.equal(lab.calls('Patch').length, 0);
  assert.equal(lab.activityReads().length, 0);
  const pending = lab.respond(feedback);
  await flush();
  assert.deepEqual(lab.activityReads().map(([p]) => p.Url), activityUrls(1));
  await lab.respond(feedback);
  assert.equal(lab.sent('Prepare').length, 0);
  first.resolve(idle());
  await pending;
  assert.equal(lab.calls('Patch').length, 1);
  assert.deepEqual(lab.activityReads().map(([p]) => p.Url),
    Array(4).fill(activityUrls(1)).flat());
  assert.equal(lab.sent('Apply')[0][0].Url, 'https://node1.example/putxml');
});

test('a failed workspace alert cannot bypass selection, availability or persistence checks', async () => {
  for (const [options, title, diagnostic] of [
    [{ three: true }, 'Selection Required', /selection alert/],
    [{ primary: () => '1' }, 'Selected Workspace(s) in Use', /availability alert/],
    [{ save: timeout }, 'Workspace Change Incomplete', /workspace change alert/],
  ]) {
    for (const fail of [timeout, async () => timeout(), () => ({ status: 'Error', message: 'sensitive' })]) {
      const lab = runtime({
        ...options,
        intercept(path) { if (path.endsWith('Alert.Display')) return fail(); },
      });
      await lab.confirm('Combine');
      assert.equal(lab.calls('Alert.Display').at(-1)[0].Title, title);
      assert.equal(lab.calls('Patch').length, 0);
      assert.equal(lab.sent('Apply').length, 0);
      assert.equal(lab.phase(), undefined);
      const logs = [...lab.errors, ...lab.warnings].join();
      assert.match(logs, diagnostic);
      assert.doesNotMatch(logs, /sensitive/);
    }
  }
});

test('a failed confirmation releases the request and cannot authorize a later transition', async () => {
  for (const action of ['Combine', 'Split']) {
    for (const fail of [async () => timeout(), async () => ({ status: 'Error', message: 'sensitive' })]) {
      let attempt = 0;
      const lab = runtime({
        state: action === 'Combine' ? 'Split' : 'Combined Node1',
        prompt: p => p.FeedbackId.startsWith('confirm') && ++attempt === 1 ? fail() : saved,
      });
      await lab.request(action);
      const stale = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
      assert.equal(lab.timers.size, 0);
      assert.match(lab.errors.join(), /Could not request .* confirmation/);
      assert.doesNotMatch(lab.errors.join(), /sensitive/);
      await lab.request(action);
      const fresh = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
      assert.notEqual(fresh, stale);
      await lab.respond(stale);
      assert.equal(lab.calls('Patch').length, 0);
      assert.equal(lab.calls('Post').length, 0);
      await lab.respond(fresh, '2');
      assert.equal(lab.timers.size, 0);
      assert.equal(lab.calls('Panel.Close').length, 0);
      assert.equal(lab.activityReads().length, 0);
    }
  }
});

test('No, dismissal and expiry release the lock without accepting stale confirmations', async () => {
  const lab = runtime();
  await lab.request('Combine');
  const first = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.respond(first, '2');
  assert.equal(lab.phase(), undefined);
  await lab.request('Combine');
  const second = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  assert.notEqual(first, second);
  await lab.respond(first);
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  lab.handlers['Event.UserInterface.Message.Prompt.Cleared.on']({ FeedbackId: second });
  assert.equal(lab.phase(), undefined);
  await lab.request('Combine');
  const third = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.tick();
  await lab.respond(third);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('Panel.Close').length, 0);
  assert.equal(lab.activityReads().length, 0);
  assert.equal(lab.sent('Prepare').length, 0);
  assert.equal(lab.calls('Patch').length, 0);
});

const menuVisibility = 'Config.UserInterface.SettingsMenu.Visibility';
const menuMarker = 'dws_restore_settings_menu_auto';

for (const action of ['Split', 'Combine']) {
  test(action + ' closes Room Controls and restores the Primary settings menu before checks', async () => {
    const restored = deferred();
    let visibility = 'Auto';
    const lab = runtime({ state: action === 'Split' ? 'Combined Node1' : 'Split', manualClock: true,
      activity: () => idle(1),
      intercept(path, value) {
        if (path === menuVisibility + '.get') return visibility;
        if (path === 'Status.UserInterface.SettingsMenu.Visibility.get') return visibility === 'Auto' ? 'Visible' : 'Hidden';
        if (path === menuVisibility + '.set') {
          assert.ok(lab.panels.has(menuMarker));
          if (value === 'Auto') return restored.promise.then(() => { visibility = value; return saved; });
          visibility = value;
          return saved;
        }
      },
    });
    await lab.request(action);
    await lab.respond(lab.calls('Prompt.Display')[0][0].FeedbackId, '2');
    assert.equal(lab.calls(menuVisibility + '.set').length, 0);
    const pending = lab.confirm(action);
    await flush();
    assert.equal(visibility, 'Hidden');
    assert.equal(lab.panels.get(menuMarker).Location, 'Hidden');
    assert.equal(lab.calls('Panel.Close').length, 1);
    await lab.advance(200);
    assert.deepEqual(lab.calls(menuVisibility + '.set').flat(), ['Hidden', 'Auto']);
    assert.equal(lab.activityReads().length, 0);
    assert.equal(lab.calls('Prompt.Display').length, 2);
    restored.resolve();
    await pending;
    assert.equal(visibility, 'Auto');
    assert.equal(lab.panels.has(menuMarker), false);
    assert.equal(lab.activityReads().length, 2);
    assert.equal(lab.calls('Prompt.Display')[2][0]['Option.1'], '0% Complete');
  });

  test(action + ' waits for the Room Controls page to close after RoomOS accepts the command', async () => {
    const split = action === 'Split';
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', manualClock: true,
      intercept(path) { if (path.endsWith('Panel.Close')) return saved; },
      activity: () => idle(1),
    });
    await lab.request(action);
    const confirmation = lab.calls('Prompt.Display')[0][0];
    const pending = lab.respond(confirmation.FeedbackId);
    await flush();
    assert.equal(lab.calls('Panel.Close').length, 1);
    const pageClosed = lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on'];
    const page = { PageId: split ? 'dws_roomcontrols' : 'dws_room_control', PeripheralId: 'controller', Origin: 'Controller' };
    await pageClosed({ ...page, PeripheralId: 'other' });
    await pageClosed({ ...page, PageId: 'dws_adv_unlocked' });
    await pageClosed({ ...page, Origin: 'OSD' });
    await flush();
    assert.equal(lab.calls('Prompt.Display').length, 1);
    assert.equal(lab.activityReads().length, 0);
    await pageClosed(page);
    await pending;
    assert.equal(lab.calls('Prompt.Display')[1][0]['Option.1'], '0% Complete');
    assert.equal(lab.activityReads().length, 2);
    assert.equal(lab.timers.size, 0);
  });

  test(action + ' waits for Room Controls to close on the confirming Controller before readiness', async () => {
    const closed = deferred();
    const lab = runtime({
      state: action === 'Split' ? 'Combined Node1' : 'Split',
      intercept(path) { if (path.endsWith('Panel.Close')) return closed.promise; },
      activity: () => idle(1),
    });
    await lab.request(action);
    const feedback = lab.calls('Prompt.Display')[0][0].FeedbackId;
    await lab.respond(feedback, '1', 'other');
    assert.equal(lab.calls('Panel.Close').length, 0);
    const pending = lab.respond(feedback);
    await lab.respond(feedback);
    await flush();
    assert.deepEqual(lab.calls('Panel.Close').map(([p]) => ({ ...p })), [
      { Target: 'Controller', PeripheralId: 'controller' },
    ]);
    assert.equal(lab.calls('NumberOfActiveCalls.get').length + lab.calls('Presentation.get').length, 0);
    assert.equal(lab.activityReads().length, 0);
    assert.equal(lab.calls('Prompt.Display').length, 1);
    assert.equal(lab.sent('Prepare').length, 0);
    closed.resolve(saved);
    await pending;
    assert.equal(lab.activityReads().length, 2);
    assert.equal(lab.calls('Alert.Display').at(-1)[0].Title, 'Selected Workspace(s) in Use');
    assert.equal(lab.sent('Prepare').length, 0);
    assert.equal(lab.phase(), undefined);
  });

  test(action + ' checks each participating Node before preparation and just before writes', async () => {
    for (const blocked of [() => idle(1), () => idle(0, 'Sending'), timeout,
      () => ({ StatusCode: 200, Body: '<NumberOfActiveCalls>0</NumberOfActiveCalls>' }),
      () => ({ StatusCode: 200, Body: idle().Body.replace('</Status>', '') }),
      () => idle(0, 'Off', '<LocalInstance/>'),
      () => idle(0, 'Off', '<LocalInstance><SendingMode>LocalOnly</SendingMode></LocalInstance>')]) {
      let checks = 0;
      const lab = runtime({
        three: true, state: action === 'Split' ? 'Combined All' : 'Split',
        activity: args => args.Url.includes('node2') && ++checks > 2 ? blocked() : idle(),
      });
      lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
      await lab.confirm(action);
      assert.equal(lab.activityReads().length, 8);
      assert.equal(lab.calls('Patch').length, 0);
      assert.equal(lab.phase(), undefined);
      assert.equal(lab.timers.size, 0);
    }
  });
}

for (const [state, three, nodes] of [
  ['Split', false, [1]], ['Combined Node1', false, [1]],
  ['Combined Node1', true, [1]], ['Combined Node2', true, [2]], ['Combined All', true, [1, 2]],
]) {
  const action = state === 'Split' ? 'Combine' : 'Split';
  test(action + ' confirmation appears on release with slow Nodes in ' + (three ? 'Three-Way ' : 'Two-Way ') + state, async () => {
    const activity = deferred();
    const lab = runtime({ state, three, manualClock: true, activity: () => activity.promise });
    await lab.run('registerLinkLocal = () => {}; init()');
    const primaryReads = () => lab.calls('NumberOfActiveCalls.get').length + lab.calls('Presentation.get').length;
    const initialReads = primaryReads();
    const initialIntervals = lab.intervals.size;
    const request = lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
      WidgetId: 'dws_' + action.toLowerCase(), Type: 'released', PeripheralId: 'controller',
    });
    await flush();
    assert.deepEqual(lab.calls('Prompt.Display').map(([p]) => p.Title), ['Confirm ' + action + ' Room Request']);
    await request;
    assert.equal(primaryReads(), initialReads);
    assert.equal(lab.activityReads().length, 0);
    assert.equal(lab.calls('Prompt.Clear').length, 0);
    const confirmation = lab.calls('Prompt.Display')[0][0];
    assert.equal(confirmation.PeripheralId, 'controller');
    const pending = lab.respond(confirmation.FeedbackId);
    await flush();
    assert.deepEqual(lab.calls('Prompt.Display').slice(1).map(([p]) => [p.Target, p['Option.1']]),
      [['OSD', '0% Complete'], ['Controller', undefined]]);
    assert.equal(primaryReads(), initialReads + 2);
    assert.deepEqual(lab.activityReads().map(([p]) => p.Url), nodes.flatMap(activityUrls));
    assert.equal(lab.sent('Prepare').length, 0);
    activity.resolve(idle(1));
    await pending;
    assert.equal(lab.calls('Alert.Display').at(-1)[0].Title, 'Selected Workspace(s) in Use');
    assert.equal(lab.calls('Post').length + lab.calls('Patch').length + lab.calls('Macro.Save').length, 0);
    assert.equal(lab.intervals.size, initialIntervals);
    assert.equal(lab.phase(), undefined);
  });
}

test('Combine starts fresh Primary checks alongside progress and rejects intervening activity', async () => {
  const displayed = deferred();
  const lab = runtime({ prompt: p => p.Target === 'Controller' ? displayed.promise : saved });
  await lab.request('Combine');
  const reads = () => lab.calls('NumberOfActiveCalls.get').length + lab.calls('Presentation.get').length;
  assert.equal(reads(), 0);
  const pending = lab.respond(lab.calls('Prompt.Display')[0][0].FeedbackId);
  await flush();
  assert.equal(reads(), 2);
  assert.equal(lab.activityReads().length, 2);
  lab.run('noteActivity()');
  displayed.resolve(saved);
  await pending;
  assert.equal(lab.sent('Prepare').length, 0);
  assert.equal(lab.calls('Patch').length, 0);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.intervals.size, 0);
});

test('Split blocks after Yes on an unreachable participating Node, ignoring the independent Node', async () => {
  const lab = runtime({ three: true, state: 'Combined Node2', activity: timeout });
  await lab.confirm('Split');
  assert.deepEqual(lab.calls('Prompt.Display').map(([p]) => p['Option.1']), ['Yes', '0% Complete', undefined]);
  assert.deepEqual(lab.calls('HttpClient.Get').map(([p]) => p.Url), activityUrls(2));
  assert.equal(lab.sent('Prepare').length, 0);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('Patch').length, 0);
});

test('Primary call, local preview and failed status reads stop validation', async () => {
  for (const config of [{ primary: () => '1' }, { presentation: timeout },
    { presentation: () => ({ Mode: 'Off', LocalInstance: [{ SendingMode: 'LocalOnly' }] }) }]) {
    const lab = runtime(config);
    await lab.confirm('Combine');
    assert.equal(lab.sent('Prepare').length, 0);
    assert.equal(lab.intervals.size, 0);
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.phase(), undefined);
  }
});

for (const action of ['Combine', 'Split']) {
  test(action + ' shows phases on the Navigator and keeps percentage updates on the OSD', async () => {
    const split = action === 'Split';
    const devices = split ? [nav('nav1')] : [];
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', manualClock: true,
      get: () => snapshot(split ? original : target),
      connected: split ? [] : devices, remote: () => split ? devices : [],
    });
    await lab.request(action);
    const readiness = 'Verifying Codec Readiness';
    const progressId = lab.run('activeTransition.request.progressId');
    assert.deepEqual(lab.calls('Prompt.Display').map(([p]) => p.Title), ['Confirm ' + action + ' Room Request']);
    assert.equal(lab.calls('Prompt.Clear').length, 0);
    assert.equal(lab.intervals.size, 0);
    await lab.respond(lab.calls('Prompt.Display').at(-1)[0].FeedbackId);
    const updates = () => lab.calls('Prompt.Display').slice(1).map(([p]) => p);
    const migration = split ? 'Restoring Peripherals' : 'Migrating Peripherals';
    const osd = [[readiness, 0], ['Switching VLANs', 5], ['Setting Display Configuration', 10],
      ['Setting Audio and Video Configuration', 15], [migration, 20]];
    const phases = osd.map(([text]) => text);
    const [clock] = lab.intervals;
    assert.equal(lab.intervals.size, split ? 2 : 1);
    assert.equal(clock.ms, 1000);
    const peer = lab.peers.get('node1.example');
    const notices = peer.calls('Prompt.Display');
    assert.equal(notices.length, split ? 1 : 0);
    if (split) {
      const [notice] = notices[0];
      assert.equal(notice.Target, 'OSD');
      assert.equal(notice.Title, 'Splitting Rooms');
      assert.equal(notice.Text, 'Operation in Progress');
      assert.equal(notice['Option.1'], 'Please wait while this process completes.');
      assert.equal(notice['Option.2'], undefined);
      assert.equal(notice.Duration, 0);
    }
    lab.elapse(24000);
    await clock.fn();
    osd.push([migration, split ? 30 : 32]);
    lab.elapse((split ? 155000 : 135000) - 24000);
    await clock.fn();
    osd.push([migration, 89]);
    lab.elapse(5000);
    await clock.fn();
    assert.equal(updates().length, phases.length + osd.length);
    devices.push(mic('one'));
    if (!split) devices.push(nav('nav1'));
    await lab.tick();
    phases.push('Validating Codec State');
    osd.push([phases.at(-1), 90]);
    assert.equal(peer.calls('Prompt.Clear').length, 0);
    await lab.tick();
    for (const percent of [92, 94, 96, 98, 99]) osd.push([phases.at(-1), percent]);
    phases.push('Operation Completed Successfully');
    osd.push([phases.at(-1), 100]);
    await flush();
    assert.equal(peer.calls('Prompt.Display').length, notices.length);
    assert.equal(peer.calls('Prompt.Clear').length, split ? 1 : 0);
    if (split) {
      const [clear] = peer.calls('Prompt.Clear')[0];
      assert.equal(clear.Target, 'OSD');
      assert.equal(clear.FeedbackId, notices[0][0].FeedbackId);
    }
    await clock.fn();
    const controller = updates().filter(p => p.Target === 'Controller');
    assert.deepEqual(controller.map(p => p.Text), phases);
    assert.ok(controller.every(p => !Object.keys(p).some(key => key.startsWith('Option.'))));
    assert.deepEqual(updates().filter(p => p.Target === 'OSD').map(p => [p.Text, p['Option.1']]),
      osd.map(([text, percent]) => [text, percent + '% Complete']));
    const completionId = controller.at(-1).FeedbackId;
    assert.ok(completionId && completionId !== progressId);
    assert.ok(updates().every(p => p.FeedbackId === (p === controller.at(-1) ? completionId : progressId) &&
      p.Title === (split ? 'Splitting Rooms' : 'Combining Rooms') && !p['Option.2'] &&
      p.Duration === (p.Text === 'Operation Completed Successfully' ? 30 : 0)));
    assert.equal(lab.calls('Prompt.Clear').length, 0);
    assert.equal(lab.calls('Panel.Close').length, 1);
    assert.equal(lab.calls('Alert.Display').length, 0);
    assert.equal(lab.peers.get('node1.example').calls('Alert.Display').length, 0);
    assert.equal(lab.intervals.has(clock), false);
    assert.deepEqual([...lab.intervals].map(timer => timer.ms), split ? [] : [30000]);
    assert.equal(lab.phase(), undefined);
    const clear = lab.handlers['Event.UserInterface.Message.Prompt.Cleared.on'];
    await clear({ FeedbackId: progressId });
    await clear({ FeedbackId: 'unrelated' });
    assert.equal(lab.calls('Prompt.Clear').length, 0);
    await clear({ FeedbackId: completionId });
    await clear({ FeedbackId: completionId });
    assert.deepEqual(lab.calls('Prompt.Clear').map(([p]) => [p.Target, p.FeedbackId]), [['OSD', progressId]]);
    assert.equal(lab.phase(), undefined);
  });
}

test('an early Controller dismissal waits for the matching 100% OSD write', async () => {
  const display = deferred();
  const lab = runtime({ manualClock: true, connected: [mic('one'), nav('nav1')],
    prompt: p => p['Option.1'] === '100% Complete' ? display.promise : saved });
  await lab.confirm('Combine');
  const finishing = lab.tick();
  await flush();
  const last = target => lab.calls('Prompt.Display').findLast(([p]) => p.Target === target)[0];
  assert.equal(last('OSD')['Option.1'], '100% Complete');
  const dismissed = lab.handlers['Event.UserInterface.Message.Prompt.Cleared.on']({ FeedbackId: last('Controller').FeedbackId });
  assert.equal(lab.calls('Prompt.Clear').length, 0);
  display.resolve(saved);
  await Promise.all([finishing, dismissed]);
  assert.deepEqual(lab.calls('Prompt.Clear').map(([p]) => [p.Target, p.FeedbackId]), [['OSD', last('OSD').FeedbackId]]);
  assert.equal(lab.phase(), undefined);
  lab.dispose();
});

test('a slow switch holds its own step and a percentage tap cannot repeat the change', async () => {
  const switching = deferred();
  const lab = runtime({ manualClock: true, patch: () => switching.promise });
  const change = lab.confirm('Combine');
  await flush();
  const [timer] = lab.intervals;
  const last = () => lab.calls('Prompt.Display').at(-1)[0];
  lab.elapse(45000);
  await timer.fn();
  assert.equal(last().Text, 'Switching VLANs');
  assert.equal(last()['Option.1'], '9% Complete');
  const count = lab.calls('Prompt.Display').length;
  await lab.respond(last().FeedbackId);
  assert.equal(lab.calls('Prompt.Display').length, count + 1);
  assert.equal(last().Target, 'OSD');
  assert.equal(last()['Option.1'], '9% Complete');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 0);
  switching.resolve({ StatusCode: 204 });
  await change;
  assert.equal(last().Text, 'Migrating Peripherals');
  assert.equal(lab.sent('Apply').length, 1);
  lab.dispose();
});

test('a delayed progress update cannot overwrite Split recovery', async () => {
  const blocked = deferred();
  const lab = runtime({ state: 'Combined Node1', manualClock: true, get: () => snapshot(original),
    remote: () => [nav('nav1')], prompt(p) {
      if (p.Target === 'OSD' && p['Option.1'] === '30% Complete') return blocked.promise;
      return saved;
    } });
  await lab.confirm('Split');
  const [timer] = lab.intervals;
  lab.elapse(24000);
  const pending = timer.fn();
  assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], '30% Complete');
  const pause = lab.tick(240000);
  await flush();
  assert.equal(lab.calls('Prompt.Clear').length, 0);
  assert.equal(lab.intervals.has(timer), false);
  assert.deepEqual([...lab.intervals].map(t => t.ms), [30000]);
  blocked.resolve(saved);
  await Promise.all([pending, pause]);
  await timer.fn();
  assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], 'Check Again');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.calls('Prompt.Display').some(([p]) => p['Option.1'] === '100% Complete'), false);
});

test('a Primary call event during confirmation vetoes a stale idle reading', async () => {
  const lab = runtime({ state: 'Combined Node1' });
  await lab.request('Split');
  const feedback = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.calls('RemoteAccess.get').length, 0);
  await lab.respond(feedback);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('Patch').length, 0);
  assert.equal(lab.calls('RemoteAccess.get').length, 1);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
});

test('Combine stays locked after three minutes and requires the selected peripherals together', async () => {
  const connected = [nav('nav2'), mic('one')];
  const lab = runtime({ three: true, connected, get: () => snapshot(group([9, 10, 11], 100)) });
  lab.run("DWS_COMBINE_NODE2 = 'on'");
  lab.DWS.NODE2_NAV_SCHEDULER = 'scheduler2';
  await lab.confirm('Combine');
  await lab.tick(210000);
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  await lab.request('Split');
  await lab.request('Combine');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.calls('SAM.Setup').length, 0);
  assert.equal(lab.calls('TouchPanel.Configure').length, 0);
  const stale = lab.timers.values().next().value.fn;
  connected.push(nav('scheduler2', 'Scheduler'), mic('two'));
  await lab.tick();
  connected.splice(-1);
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  connected.push(mic('two'));
  await lab.tick();
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node2');
  assert.equal(lab.calls('TouchPanel.Configure').length, 0);
  assert.equal(lab.calls('SAM.Setup').length, 1);
  await lab.request('Split');
  await stale();
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  assert.equal(lab.calls('SAM.Setup').length, 1);
});

test('a failed inventory read leaves one poll scheduled and cannot release Split', async () => {
  let reads = 0;
  const lab = runtime({
    connected: () => ++reads === 2 ? Promise.reject(new Error('unavailable')) : Promise.resolve([mic('one'), nav('nav1')]),
  });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  await lab.request('Split');
  assert.equal(lab.calls('TouchPanel.Configure').length, 0);
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(lab.timers.size, 0);
});

test('Split holds the lock until the participating Node has a stable inventory', async () => {
  const devices = [nav('nav1')];
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original), remote: () => devices });
  await lab.confirm('Split');
  await lab.tick(159999);
  await lab.request('Combine');
  assert.equal(lab.phase(), 'WaitingForRestoration');
  assert.equal(lab.calls('Patch').length, 1);
  devices.push(mic('one'));
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForRestoration');
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.timers.size, 0);
});

test('Split pauses after four minutes, rechecks read-only and requires fresh evidence on Continue', async () => {
  const devices = [nav('nav1')];
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original), remote: () => devices });
  await lab.run('registerLinkLocal = () => {}; init()');
  await lab.confirm('Split');
  const peer = lab.peers.get('node1.example');
  const prompt = () => lab.calls('Prompt.Display').at(-1)[0];
  const writes = () => [lab.calls('Patch'), lab.calls('Post'), lab.calls('Macro.Save'), lab.calls('Matrix.Reset'),
    lab.calls('TouchPanel.Configure'), peer.calls('TouchPanel.Configure'), peer.calls('TouchPanels.set'),
    peer.calls('Macro.Save'), peer.calls('Matrix.Reset')].map(calls => calls.length);
  const initial = writes();
  await lab.tick(237000);
  assert.equal(lab.phase(), 'WaitingForRestoration');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.sent('ClearSplitNotice').length, 0);
  assert.equal(peer.calls('Prompt.Clear').length, 0);
  const renewal = lab.run('activeTransition.noticeTimer');
  await renewal.fn();
  await flush();
  await [...peer.intervals][0].fn();
  assert.equal(lab.sent('KeepSplitNotice').length, 1);
  assert.equal(peer.calls('Prompt.Clear').length, 0);
  assert.equal(peer.calls('Prompt.Display').length, 2);
  initial[1]++; // The notice stays live independently of read-only rechecks.
  assert.equal(lab.timers.size, 0);
  assert.match(prompt().Text, /Node 1 microphone 1 missing/);
  assert.equal(prompt()['Option.1'], 'Check Again');
  assert.equal(prompt().PeripheralId, undefined);
  const stale = prompt().FeedbackId;
  await lab.respond(stale, '2');
  await lab.request('Combine');
  await lab.request('Split');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({ WidgetId: 'dws_split', Type: 'released' });
  const reopened = prompt().FeedbackId;
  await lab.respond(stale);
  assert.equal(prompt().FeedbackId, reopened);
  await lab.respond(reopened, '1', 'remaining-controller');
  assert.notEqual(prompt().FeedbackId, reopened);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  devices.push(mic('one'));
  const check = prompt().FeedbackId;
  await Promise.all([lab.respond(check), lab.respond(check)]);
  assert.equal(lab.phase(), 'ReadyToContinue');
  assert.equal(prompt()['Option.1'], 'Continue');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  devices.pop();
  await lab.respond(prompt().FeedbackId);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  devices.push(mic('one'));
  await lab.respond(prompt().FeedbackId);
  assert.deepEqual(writes(), initial);
  await lab.respond(prompt().FeedbackId);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.sent('ClearSplitNotice').length, 1);
  assert.equal(peer.calls('Prompt.Clear').length, 1);
  assert.equal(peer.intervals.size, 0);
  await renewal.fn();
  initial[1]++; // Only completion clears the Node notice.
  initial[2] += 2; // Only Continue stages and commits the verified workspace.
  assert.deepEqual(writes(), initial);
  assert.equal((await readState(lab)).PENDING, undefined);
});

test('Split requires each device once on its own codec and both Node panel profiles', async () => {
  const connected = [mic('primary'), mic('one')];
  const first = [mic('one'), nav('nav1')];
  const second = [mic('two'), nav('nav2'), { ID: 'schedule', Status: 'Connected', Type: 'RoomScheduler' }];
  let profile = '0';
  const lab = runtime({ three: true, state: 'Combined All', get: () => snapshot([...original, ...group([9, 10, 11], 300)]),
    config: { PRIMARY_MICS: ['primary'], NODE2_NAV_SCHEDULER: 'schedule' }, connected,
    remote: index => index === 1 ? first : second,
    readXML: ({ Url }) => Url.includes('node2.') && Url.endsWith('/TouchPanels') ?
      { StatusCode: 200, Body: '<Configuration><Peripherals><Profile><TouchPanels>' + profile +
        '</TouchPanels></Profile></Peripherals></Configuration>' } : undefined });
  await lab.confirm('Split');
  const pending = () => {
    assert.equal(lab.calls('Prompt.Display').at(-1)[0].Text, 'Restoring Peripherals');
    assert.equal(lab.calls('Prompt.Display').at(-2)[0].Text, 'Restoring Peripherals');
    return lab.run('activeTransition.inventory.pending.join()');
  };
  assert.match(pending(), /Node 1 microphone 1 duplicated/);
  connected.pop();
  first.push(second.shift());
  await lab.tick();
  assert.match(pending(), /Node 2 microphone 1 on wrong codec/);
  second.push(first.pop());
  second[0].Status = 'Disconnected';
  await lab.tick();
  assert.match(pending(), /Node 2 Controller missing/);
  second[0].Status = 'Connected';
  await lab.tick();
  assert.match(pending(), /Node 2 Touch Panel requirement unverified/);
  profile = 'Minimum1';
  await lab.tick();
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.calls('TouchPanel.Configure').length, 0);
});

test('Combine does not count an unreadable Node or a microphone still connected on the Node', async () => {
  let result;
  const lab = runtime({ connected: [mic('one'), nav('nav1')], readXML: () => result });
  await lab.confirm('Combine');
  const valid = inventoryXML([]).Body;
  for (result of [{ StatusCode: 403, Body: valid }, { StatusCode: 200, Body: valid.slice(0, -9) },
    { StatusCode: 200, Body: valid + valid }, inventoryXML([{ ...mic('one'), Status: 'Unknown' }]),
    inventoryXML([{ Type: 'AudioMicrophone', Status: 'Connected' }]), inventoryXML([mic('one')])]) {
    await lab.tick();
    assert.equal(lab.phase(), 'WaitingForPeripherals');
    assert.equal(lab.calls('SAM.Setup').length, 0);
  }
  result = inventoryXML([{ Type: 'AudioMicrophone', Status: 'LostConnection' }]);
  await lab.tick();
  await lab.tick();
  assert.equal(lab.phase(), undefined);
});

test('N07 read-only Combine checks never repair either Navigator or consume a retry', async () => {
  const connected = [mic('one'), nav('nav1'), nav('booking', 'Scheduler')];
  const lab = runtime({ connected, config: { NODE1_NAV_SCHEDULER: 'booking' } });
  await lab.confirm('Combine');
  const before = lab.calls('ConnectedDevice.get').length;
  const writes = () => ['TouchPanel.Configure', 'TouchPanels.set', 'Patch', 'Post', 'Macro.Save'].map(key => lab.calls(key).length);
  const initial = writes();
  connected[1].Role = 'Scheduler';
  connected[2].Role = 'Controller';
  for (let i = 0; i < 4; i++) {
    lab.elapse(15000);
    assert.equal(await lab.run('peripherals.checkMigration(activeTransition)'), false);
  }
  assert.equal(lab.calls('ConnectedDevice.get').length, before + 4);
  assert.deepEqual(writes(), initial);
  assert.equal(lab.run('activeTransition.inventory.devices.every(device => device.attempts === 0)'), true);
  await lab.tick();
  assert.deepEqual(lab.calls('TouchPanel.Configure').map(([p]) => [p.ID, p.Mode, p.Location]), [
    ['nav1', 'Controller', 'InsideRoom'], ['booking', 'RoomScheduler', 'OutsideRoom'],
  ]);
  connected[1].Role = 'Controller';
  connected[2].Role = 'Scheduler';
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  await lab.tick();
  assert.equal(lab.phase(), undefined);
});

test('N07 final verification and Retry Controls cannot repair a late Navigator role change', async () => {
  for (const retry of [false, true]) {
    const connected = [mic('one'), nav('nav1')];
    const panel = panelRevealFailure();
    const lab = runtime({ connected, intercept(path, params, body) {
      if (retry) return panel.intercept(path, params, body);
      if (path.endsWith('Panel.Save') && params.PanelId === 'dws_controls' && body.includes('Split Rooms')) {
        connected[1].Role = 'Scheduler';
      }
    } });
    await lab.confirm('Combine');
    await lab.tick();
    if (retry) {
      assert.equal(lab.phase(), 'AwaitingControls');
      panel.active = false;
      connected[1].Role = 'Scheduler';
      await lab.respond(lab.run('activeTransition.checkId'));
    }
    assert.equal(lab.phase(), retry ? 'AwaitingControls' : 'WaitingForPeripherals');
    assert.equal(lab.calls('TouchPanel.Configure').length, 0);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 1);
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    assert.ok((await readState(lab)).PENDING);
  }
});

test('N07 a read-only observation cannot refresh the active repair budget', async () => {
  const connected = [mic('one'), nav('nav1', 'Scheduler')];
  const lab = runtime({ connected });
  await lab.confirm('Combine');
  assert.equal(lab.calls('TouchPanel.Configure').length, 1);
  connected.pop();
  assert.equal(await lab.run('peripherals.checkMigration(activeTransition)'), false);
  connected.push(nav('nav1', 'Scheduler'));
  await lab.tick();
  assert.equal(lab.calls('TouchPanel.Configure').length, 1);
  assert.equal(lab.run('activeTransition.inventory.devices[1].attempts'), 1);
});

test('N07 Retry Controls needs two fresh observations after losing a Navigator', async () => {
  const panel = panelRevealFailure();
  const connected = [mic('one'), nav('nav1')];
  let observations = [];
  const lab = runtime({ intercept: panel.intercept, connected() {
    return observations.shift() ?? connected;
  } });
  await lab.confirm('Combine');
  await lab.tick();
  panel.active = false;
  const retry = () => lab.respond(lab.run('activeTransition.checkId'));
  const missing = [mic('one')];
  const saved = lab.calls('Macro.Save').length;
  observations = [missing];
  await retry();
  assert.equal(lab.phase(), 'AwaitingControls');
  observations = [connected, missing];
  await retry();
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.equal(lab.calls('Macro.Save').length, saved);
  observations = [connected, connected];
  await retry();
  assert.equal(observations.length, 0);
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('TouchPanel.Configure').length, 0);
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 1);
});

test('Combine retries a failed role change with a cooldown and requires fresh role evidence', async () => {
  const connected = [mic('one'), nav('nav1', 'Scheduler'), nav('fixed')];
  const lab = runtime({ connected, configure: timeout });
  await lab.confirm('Combine');
  const configure = () => lab.calls('TouchPanel.Configure');
  assert.equal(configure().length, 1);
  assert.equal(configure()[0][0].ID, 'nav1');
  assert.equal(configure()[0][0].Mode, 'Controller');
  await lab.tick();
  assert.equal(configure().length, 1);
  for (let i = 0; i < 4; i++) await lab.tick(15000);
  assert.equal(configure().length, 3);
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  connected[1].Role = 'Controller';
  await lab.tick();
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(configure().length, 3);
});

test('Combine shows codec validation on the controller and display until progress changes', async () => {
  const connected = [mic('one')];
  const lab = runtime({ connected, manualClock: true, intercept(path) {
    if (path.endsWith('Panel.Save') && lab.phase() === 'Completing') connected.pop();
  } });
  await lab.confirm('Combine');
  const prompt = () => lab.calls('Prompt.Display').at(-1)[0];
  const display = () => lab.calls('Prompt.Display').at(-2)[0];
  assert.equal(display().Text, 'Migrating Peripherals');
  connected.push(nav('nav1'));
  await lab.tick();
  assert.equal(display().Target, 'OSD');
  assert.equal(display().Text, 'Validating Codec State');
  assert.equal(prompt().Text, display().Text);
  assert.equal(display()['Option.1'], '90% Complete');
  assert.equal(prompt()['Option.1'], undefined);
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  assert.equal(display().Text, 'Migrating Peripherals');
  assert.equal(prompt().Text, display().Text);
  lab.dispose();
});

test('Combine requires both parallel activity responses after staging controls', async () => {
  for (const path of [callPath, sharingPath]) {
    const blocked = deferred();
    const lab = runtime({ connected: [mic('one'), nav('nav1')], activity({ Url }) {
      if (lab.run('activeTransition.controlsStaged') && Url.endsWith(path)) return blocked.promise;
      return idle(0, 'Off', '', Url);
    } });
    await lab.confirm('Combine');
    const before = lab.activityReads().length;
    const finishing = lab.tick();
    await flush();
    assert.deepEqual(lab.activityReads().slice(before).map(([p]) => p.Url), activityUrls(1));
    assert.equal(lab.phase(), 'CheckingNodes');
    blocked.resolve({ StatusCode: 503 });
    await finishing;
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], 'Check Again');
  }
});

test('Combine rechecks after audio setup before releasing the operation', async () => {
  const connected = [mic('one'), nav('nav1')];
  let first = true;
  const lab = runtime({ connected, setup() {
    if (first) {
      first = false;
      connected.shift();
      throw new Error('microphone unavailable');
    }
  } });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  connected.push(mic('one'));
  await lab.tick();
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('Patch').length, 1);
});

test('invalid peripheral identities block the switch change', async () => {
  for (const options of [{ config: { NODE1_NAV_CONTROL: '' } }, { config: { PRIMARY_MICS: ['one'] } },
    { config: { NODE1_MICS: ['one', 'ONE'] } }]) {
    const lab = runtime(options);
    await lab.confirm('Combine');
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.phase(), undefined);
  }
});

test('local alternate experience keeps its input labels, output group and Controller on the Node', async () => {
  const lab = runtime({ connected: [mic('one')] });
  Object.assign(lab.DWS, { OS_MODE: 'MTR', NODE1_ALIAS: 'East', COMBINED_BANNER: true });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.calls('LocalOutput.AddConnector')[0][0].OutputId, 905);
  assert.equal(lab.calls('Connector.2.Name.set')[0][0], 'East Audience');
  assert.equal(lab.calls('Graphics.Text.Display').length, 0);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(lab.phase(), undefined);
});

test('Room Controls retries on the original Navigator when the first close has no feedback', async () => {
  let attempts = 0;
  const lab = runtime({ manualClock: true, primary: () => '1', intercept(path) {
    if (path.endsWith('Panel.Close') && ++attempts === 1) return saved;
  } });
  const pending = lab.confirm('Combine');
  await lab.advance(399);
  assert.equal(lab.activityReads().length, 0);
  assert.equal(attempts, 1);
  await lab.advance(1);
  await pending;
  assert.equal(attempts, 2);
  assert.deepEqual({ ...lab.calls('Panel.Close')[1][0] }, { PeripheralId: 'controller' });
  assert.equal(lab.timers.size, 0);
});

test('an intentionally hidden or unreadable menu is never exposed by confirmation or startup', async () => {
  for (const get of [() => 'Hidden', () => 'unknown', timeout]) {
    const lab = runtime({ primary: () => '0', activity: () => idle(1), intercept(path) {
      if (path === menuVisibility + '.get') return get();
    } });
    await lab.run('registerLinkLocal = () => {}; init()');
    await lab.confirm('Combine');
    assert.equal(lab.calls('Panel.Close').length, 1);
    assert.equal(lab.calls(menuVisibility + '.set').length, 0);
    assert.equal(lab.panels.has(menuMarker), false);
  }
});

test('lost hide response and rejected restore are recovered before releasing Room Controls', async () => {
  let visibility = 'Auto', restores = 0;
  const lab = runtime({ primary: () => '1', intercept(path, value) {
    if (path === menuVisibility + '.get') return visibility;
    if (path === menuVisibility + '.set') {
      if (value === 'Auto' && ++restores === 1) return { status: 'Error' };
      visibility = value;
      return timeout();
    }
  } });
  await lab.confirm('Combine');
  assert.deepEqual(lab.calls(menuVisibility + '.set').flat(), ['Hidden', 'Auto', 'Auto']);
  assert.equal(visibility, 'Auto');
  assert.equal(lab.panels.has(menuMarker), false);
  assert.doesNotMatch(lab.warnings.join(), /sensitive/);
});

test('Primary startup repairs an interrupted menu restoration only with a verified marker', async () => {
  let visibility = 'Auto';
  const intercept = (path, value) => {
    if (path === menuVisibility + '.get') return visibility;
    if (path === menuVisibility + '.set') {
      if (value === 'Auto' && !restarted) return { status: 'Error' };
      visibility = value;
      return saved;
    }
    if (path === 'Status.UserInterface.SettingsMenu.Visibility.get') return 'Hidden';
  };
  let restarted = false;
  const first = runtime({ primary: () => '1', intercept });
  await first.confirm('Combine');
  assert.equal(visibility, 'Hidden');
  assert.match(first.errors.join(), /restore UserInterface SettingsMenu/);
  restarted = true;
  const next = runtime({ intercept });
  next.panels.set(menuMarker, first.panels.get(menuMarker));
  await next.run('registerLinkLocal = () => {}; init()');
  assert.equal(visibility, 'Auto');
  assert.equal(next.panels.has(menuMarker), false);
  assert.deepEqual(next.calls(menuVisibility + '.set').flat(), ['Auto']);
});

test('Room Controls uses the response Controller when the widget event has no peripheral ID', async () => {
  const lab = runtime({ primary: () => '1' });
  await lab.run("workspace.requestTransition('Combine')");
  await lab.respond(lab.calls('Prompt.Display')[0][0].FeedbackId, '1', 'navigator');
  assert.equal(lab.calls('Panel.Close')[0][0].PeripheralId, 'navigator');
});

test('Room Controls close failures still require readiness checks without exposing device errors', async () => {
  for (const fail of [timeout, async () => timeout(), () => ({ status: 'Error', message: 'sensitive' })]) {
    const lab = runtime({
      intercept(path) { if (path.endsWith('Panel.Close')) return fail(); },
      primary: () => '1',
    });
    await lab.confirm('Combine');
    assert.match(lab.warnings.join(), /Could not close Room Controls/);
    assert.doesNotMatch(lab.warnings.join(), /sensitive/);
    assert.equal(lab.calls('Alert.Display').at(-1)[0].Title, 'Selected Workspace(s) in Use');
    assert.equal(lab.sent('Prepare').length, 0);
    assert.equal(lab.phase(), undefined);
  }
});

test('progress display and cleanup failures cannot interrupt a verified transition', async () => {
  const error = () => ({ status: 'Error', message: 'sensitive' });
  for (const [fault, fail] of [
    ['Prompt.Display', error], ['Prompt.Display', async () => timeout()],
    ['Prompt.Clear', error], ['Prompt.Clear', timeout],
  ]) {
    const split = fault === 'Prompt.Clear';
    const lab = runtime({
      state: split ? 'Combined Node1' : 'Split', get: () => snapshot(split ? original : target),
      connected: split ? [] : [mic('one'), nav('nav1')],
      intercept(path, p) {
        if (split && path.endsWith('Prompt.Display') && p.Text === 'Operation Completed Successfully') return error();
        if (path.endsWith(fault) && (split || p.Title === 'Combining Rooms')) return fail();
      },
    });
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    assert.equal((await readState(lab)).STATE, split ? 'Split' : 'Combined Node1');
    assert.equal((await readState(lab)).PENDING, undefined);
    assert.ok(lab.calls('Prompt.Display').some(([p]) => p.Target === 'OSD'));
    assert.match(lab.warnings.join(), /workspace progress/);
    if (split) assert.match(lab.warnings.join(), /Could not clear workspace progress/);
    assert.doesNotMatch(lab.warnings.join(), /sensitive/);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 1);
  }
});

test('failed prompt or SAM setup cannot report success', async () => {
  for (const fault of [{ prompt: timeout }, { setup: timeout }]) {
    const lab = runtime({ connected: [mic('one'), nav('nav1')], ...fault });
    await lab.confirm('Combine');
    if (lab.timers.size) await lab.tick();
    assert.equal(lab.phase(), fault.setup ? 'AwaitingNodeCheck' : undefined);
    assert.equal(lab.timers.size, 0);
    assert.equal(lab.calls('Prompt.Display').some(([p]) => p.Text === 'Operation Completed Successfully'), false);
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});


test('Combine keeps ownership through audio setup before allowing Split', async () => {
  const audio = deferred();
  const connected = [nav('nav1'), mic('one')];
  const lab = runtime({ connected, setup: () => audio.promise });
  await lab.confirm('Combine');
  const completing = lab.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.phase(), 'ConfiguringAudio');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  const reads = lab.calls('HttpClient.Get').length;
  await lab.request('Split');
  assert.equal(lab.calls('HttpClient.Get').length, reads);
  assert.equal(lab.timers.size, 0);
  audio.resolve();
  await completing;
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(lab.phase(), undefined);
  await lab.request('Split');
  assert.equal(lab.phase(), 'AwaitingConfirmation');
});

function control(lab, id) {
  return lab.run('ui.callControlId(' + JSON.stringify(id) + ')');
}

const microphoneButtons = [
  { group: 'audience', name: 'dws_audience', input: 'Ethernet' },
  { group: 'presenter', name: 'dws_wireless', input: 'USBInterface' },
];

function holdPanelCommand(operation, prefix) {
  const gate = deferred();
  gate.intercept = (path, params) => {
    if (gate.held || !path.endsWith(operation) || !params.PanelId.startsWith(prefix)) return;
    gate.held = true;
    return gate.promise;
  };
  return gate;
}

async function releasePanelInventory(lab, inventory) {
  inventory.resolve(await lab.run("xapi.Command.UserInterface.Extensions.List({ActivityType:'Custom'})"));
}

// Complete other concurrent panel commands before delaying this pair's inventory read.
function holdMicrophoneReveal(name, rejected = 0) {
  const prefix = name + '_enabled_';
  const update = holdPanelCommand('Panel.Update', prefix);
  let inventory, nextRead;
  const reveal = {
    attempts: 0, failedReads: 0,
    afterPanelUpdate: update.intercept,
    intercept(path, params) {
      if (path.endsWith('Panel.Update') && params.PanelId.startsWith(prefix) && params.Location === 'CallControls') {
        reveal.attempts++;
        if (reveal.attempts <= rejected) return { status: 'Error' };
      }
      if (!path.endsWith('Extensions.List')) return;
      if (reveal.failedReads) {
        reveal.failedReads--;
        return timeout();
      }
      if (nextRead) {
        const read = nextRead;
        nextRead = undefined;
        read.held = true;
        return read.promise;
      }
    },
    holdNextRead() {
      nextRead = deferred();
      return nextRead;
    },
    async holdRead(lab) {
      await flush();
      assert.ok(update.held, name);
      inventory = reveal.holdNextRead();
      update.resolve(saved);
      await flush();
      assert.ok(inventory.held);
      assert.deepEqual(Array.from(lab.run('[...callSetup.pendingPairs.keys()]')), [name]);
    },
    release: lab => releasePanelInventory(lab, inventory),
    failRead(retries) {
      reveal.failedReads = retries;
      inventory.resolve({ status: 'Error' });
    },
  };
  return reveal;
}

async function visibleMicrophoneButtons(lab, name) {
  return Array.from(lab.panels.values())
    .filter(panel => panel.PanelId.startsWith(name) && panel.Location === 'CallControls')
    .map(panel => panel.PanelId);
}

function dispatchCallControl(lab, name, value) {
  if (lab.DWS.OS_MODE !== 'RoomOS') {
    return lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
      WidgetId: control(lab, 'dws_incall_' + name), Value: value, Type: 'changed', PeripheralId: 'controller',
    });
  }
  const modes = { manual: 'dws_automation_enabled', auto: 'dws_automation_disabled',
    sxs: 'dws_fixed_sxs', randp: 'dws_fixed_randp' };
  const id = name === 'camera' ? modes[value] :
    microphoneButtons.find(button => button.group === name).name + (value === 'on' ? '_disabled' : '_enabled');
  return lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, id) });
}

function defaultSpeaker() {
  return { id: '2', Input: [{ id: '416', Gain: -26 }] };
}

function changeOutputLink(outputs, path, { OutputId, InputId, InputGain }) {
  const output = outputs.find(item => Number(item.id) === OutputId);
  const links = output.Input ??= [];
  const index = links.findIndex(item => Number(item.id) === InputId);
  if (path.endsWith('.ConnectInput')) {
    if (index !== -1) throw Error('duplicate route');
    links.push({ id: String(InputId), Gain: InputGain });
  } else {
    if (index === -1) throw Error('missing route');
    if (path.endsWith('.DisconnectInput')) links.splice(index, 1);
    else links[index].Gain = InputGain;
  }
}

// Model exclusive connector ownership and take snapshots like RoomOS status reads.
async function audioRoom({ muted = [], sources = [], mic = 'USB', mode = 'On', group, gain, before, after, ...options } = {}) {
  const ethernet = Array.from({ length: 8 }, (_, i) => 'Ethernet.' + (i + 1));
  const home = { id: '1', Connector: [...ethernet, 'Microphone.1', 'USBInterface.1'] };
  home.Connector = home.Connector.filter(key => !muted.includes(key.split('.')[0]));
  const inputs = [home, ...sources];
  const speaker = { id: '2', Input: [], Connector: ['HDMI.1'] };
  const outputs = [speaker];
  const owner = key => inputs.find(input => input.Connector.includes(key))?.id;
  function addGroup(params) {
    const added = { id: '416', Name: 'DWS Reinforcement', Direct: 'On', Mute: 'Off', Connector: [], ...params };
    inputs.push(added);
    home.Connector = home.Connector.filter(key => !added.Connector.includes(key));
  }
  if (group) addGroup(group);
  if (gain !== undefined) speaker.Input.push({ id: '416', Gain: gain });
  async function audio(path, params) {
    if (before) await before(path, params);
    const input = inputs.find(item => Number(item.id) === params?.InputId);
    const key = params && params.ConnectorType + '.' + params.ConnectorId;
    switch (path) {
      case 'Status.Audio.Input.LocalInput.get': return structuredClone(inputs);
      case 'Status.Audio.Input.LocalInput.1.get': return structuredClone(home);
      case 'Status.Audio.Output.LocalOutput.get': return structuredClone(outputs);
      case 'Status.Audio.Output.LocalOutput.2.get': return structuredClone(speaker);
      case 'Command.Audio.LocalInput.Add':
        if (input || params.InputId !== 416) throw Error('invalid input');
        addGroup({ Direct: params.Direct, Name: params.Name, Mute: params.Mute });
        break;
      case 'Command.Audio.LocalInput.Update':
        if (params.Direct !== undefined) input.Direct = params.Direct;
        if (params.Mute !== undefined) input.Mute = params.Mute;
        break;
      case 'Command.Audio.LocalInput.RemoveConnector':
        if (owner(key) !== input.id) throw Error('wrong owner');
        input.Connector.splice(input.Connector.indexOf(key), 1);
        break;
      case 'Command.Audio.LocalInput.AddConnector':
        if (owner(key)) throw Error('already assigned');
        input.Connector.push(key);
        break;
      case 'Command.Audio.LocalOutput.AddConnector':
      case 'Command.Audio.LocalOutput.RemoveConnector':
        outputs.find(output => Number(output.id) === params.OutputId).Connector = path.endsWith('AddConnector') ? ['HDMI.1'] : [];
        break;
      case 'Command.Audio.LocalOutput.Add': outputs.push({ id: String(params.OutputId) }); break;
      case 'Command.Audio.LocalOutput.ConnectInput':
      case 'Command.Audio.LocalOutput.UpdateInputGain':
      case 'Command.Audio.LocalOutput.DisconnectInput':
        if (!input) throw Error('invalid input');
        changeOutputLink(outputs, path, params);
        break;
    }
    if (after) await after(path, params);
    return saved;
  }
  const lab = runtime({ audio, ...options });
  Object.assign(lab.DWS, { PRESENTER_MIC: mic, PRESENTER_USB: mic === 'USB' ? 'on' : 'off',
    PRESENTER_ANALOG: mic === 'Analog' ? 'on' : 'off', REINFORCEMENT: mode });
  lab.run('registerLinkLocal = () => {}');
  await lab.run('init()');
  const widget = (WidgetId, Value, PeripheralId = 'controller') => lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
    WidgetId: WidgetId.startsWith('dws_incall_') ? control(lab, WidgetId) : WidgetId, Value, PeripheralId, Type: Value ? 'changed' : 'released',
  });
  const callControl = (name, value) => dispatchCallControl(lab, name, value);
  const panel = enabled => lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({
    PanelId: control(lab, enabled ? 'dws_wireless_disabled' : 'dws_wireless_enabled'),
  });
  const unlock = async () => {
    await widget('dws_unlock');
    await lab.handlers['Event.UserInterface.Message.TextInput.Response.on']({
      FeedbackId: lab.calls('TextInput.Display').at(-1)[0].FeedbackId, PeripheralId: 'controller', Text: lab.DWS.UNLOCK_PIN,
    });
  };
  const saveMode = async enabled => {
    await unlock();
    await widget('dws_adv_reinforce', enabled ? 'on' : 'off');
    await widget('dws_adv_save');
  };
  return { ...lab, owner, speaker, hdmi: outputs.find(item => item.id === '905'), inputs, widget, callControl, panel, saveMode, unlock };
}

for (const [mic, connector] of [['USB', 'USBInterface.1'], ['Analog', 'Microphone.1']]) {
  test(mic + ' reinforcement survives presenter controls, call end and Split', async () => {
    for (const OS_MODE of ['RoomOS', 'MTR']) {
      const lab = await audioRoom({ config: { OS_MODE }, mic, state: 'Combined Node1', get: () => snapshot(original) });
      await lab.run("handleCallStatus('1')");
      assert.equal(lab.owner(connector), '416');
      assert.deepEqual(lab.speaker.Input, [{ id: '416', Gain: -26 }]);
      assert.deepEqual(lab.hdmi.Input, lab.speaker.Input);
      await lab.callControl('presenter', 'off');
      assert.equal(lab.owner(connector), undefined);
      await lab.callControl('presenter', 'on');
      assert.equal(lab.owner(connector), '416');
      await lab.callControl('presenter', 'off');
      await lab.run("handleCallStatus('0')");
      assert.equal(lab.owner(connector), '416');
      await lab.confirm('Split');
      assert.equal(lab.phase(), 'WaitingForRestoration');
      await lab.tick(162000);
      assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
      assert.equal(lab.owner(connector), '416');
      assert.equal(lab.calls('LocalInput.Add').length, 1);
      assert.equal(lab.calls('ConnectInput').length, 2);
      assert.deepEqual(lab.hdmi.Input, []);
      assert.deepEqual(lab.speaker.Input, [{ id: '416', Gain: -26 }]);
      assert.deepEqual(lab.errors, []);
    }
  });
}

test('fresh installations with no presenter create muted input 416 only on the Primary', async () => {
  for (const topology of ['', 'three-way']) {
    const plans = roomPlan({ ...deploymentScenario(topology), macroFiles: controlFiles }, credentials);
    for (const [index, plan] of plans.entries()) {
      const installed = new Map(plan.macros.map(file => [file.name.slice(0, -3), file.content]));
      const added = [];
      const result = await startEntry(index, installed, (path, params) => {
        if (path.endsWith('LocalInput.Add')) added.push({ ...params });
      });
      assert.ok(result.ready);
      assert.deepEqual(added, index ? [] : [{ InputId: 416, Name: 'DWS Reinforcement', Direct: 'On', Mute: 'On' }]);
    }
  }
});

test('no presenter keeps 416 empty, verifies its mute and protects foreign groups', async () => {
  const lab = await audioRoom({ mic: 'None', mode: 'Off' });
  assert.equal(lab.inputs[1].Mute, 'On');
  await lab.saveMode(true);
  assert.equal(lab.inputs[1].Mute, 'Off');
  await lab.saveMode(false);
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.equal(lab.calls('LocalInput.Add').length, 1);
  assert.deepEqual(lab.inputs[1].Connector, []);
  assert.deepEqual(lab.speaker.Input, []);
  assert.deepEqual(lab.errors, []);
  for (const options of [{ group: { Name: 'Custom' } },
    { intercept: path => path.endsWith('LocalInput.Add') ? saved : undefined }]) {
    const failed = await audioRoom({ mic: 'None', mode: 'Off', ...options });
    assert.equal(failed.calls('LocalInput.Update').length, 0);
    assert.match(failed.errors.join(), /input group 416/);
    assert.ok(!failed.logs.includes('DWS: Primary startup readiness verified.'));
  }
});

test('startup reconciles a changed source, direct mode, gain and disabled reinforcement', async () => {
  const lab = await audioRoom({ mic: 'Analog', group: { Connector: ['USBInterface.1'], Direct: 'Off' }, gain: -10 });
  assert.equal(lab.owner('USBInterface.1'), '1');
  assert.equal(lab.owner('Microphone.1'), '416');
  assert.equal(lab.inputs[1].Direct, 'On');
  assert.equal(lab.speaker.Input[0].Gain, -26);
  assert.equal(lab.calls('LocalInput.Add').length, 0);
  const off = await audioRoom({ mode: 'Off', group: { Connector: ['USBInterface.1'] }, gain: -26 });
  assert.equal(off.owner('USBInterface.1'), '1');
  assert.equal(off.inputs[1].Mute, 'On');
  assert.deepEqual(off.speaker.Input, [{ id: '416', Gain: -26 }]);
});

test('an existing reinforcement route survives Combine without duplicating connections', async () => {
  const lab = await audioRoom({
    group: { Connector: ['USBInterface.1'] }, gain: '-26', connected: [mic('one'), nav('nav1')],
  });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(lab.owner('USBInterface.1'), '416');
  assert.equal(lab.speaker.Input.length, 1);
  assert.deepEqual(lab.hdmi.Input, [{ id: '416', Gain: -26 }]);
  assert.equal(lab.calls('LocalOutput.ConnectInput').length, 1);
  assert.equal(lab.calls('LocalOutput.DisconnectInput').length, 0);
  assert.equal(lab.calls('LocalInput.RemoveConnector').length, 0);
});

test('Combine applies the gain saved in Split to 905 and preserves unrelated inputs', async () => {
  const lab = await audioRoom({ mic: 'Analog', mode: 'Off', connected: [mic('one'), nav('nav1')] });
  lab.hdmi.Input = [{ id: '7', Gain: -10 }];
  await lab.unlock();
  await lab.widget(gainWidget, 'increment');
  await lab.widget('dws_adv_save');
  assert.deepEqual(lab.hdmi.Input, [{ id: '7', Gain: -10 }]);
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.deepEqual(lab.hdmi.Input, [{ id: '7', Gain: -10 }, { id: '416', Gain: -25 }]);
  assert.equal(lab.inputs[1].Mute, 'On');
});

test('Combine requires verified gain on 905 and repairs it without reconnecting HDMI', async () => {
  const lab = await audioRoom({ connected: [mic('one'), nav('nav1')] });
  await lab.confirm('Combine');
  lab.hdmi.Input = [{ id: '416', Gain: -9 }];
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  await lab.respond(lab.run('activeTransition.checkId'));
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.deepEqual(lab.hdmi.Input, [{ id: '416', Gain: -26 }]);
  assert.equal(lab.calls('LocalOutput.AddConnector').length, 1);
  assert.equal(lab.calls('LocalOutput.UpdateInputGain').length, 1);
});

function presentationRoom({ presenter = '1', cameras = [], intercept, ...options } = {}) {
  return audioRoom({ connected: [mic('one'), nav('nav1')], ...options, intercept(path, ...args) {
    const result = intercept?.(path, ...args);
    if (result !== undefined) return result;
    if (path.endsWith('PresenterTrack.Connector.get')) return presenter;
    const match = path.match(/^Config\.Video\.Input\.Connector\.([3-5])\.InputSourceType\.get$/);
    if (match && Number(match[1]) > (options.three ? 3 : 2)) return cameras.includes(Number(match[1])) ? 'camera' : 'PC';
  } });
}

test('presentation audio follows the installed topology and Primary codec, including partial Combine', async () => {
  for (const PLATFORM of ['Room Kit EQ', 'Codec Pro', 'Codec Pro G2']) {
    for (const three of [false, true]) {
      const sources = [1, 2, 3, 4, 5].map(n => ({ id: String(70 + n), Connector: ['HDMI.' + n] }));
      sources.push({ id: '33', Connector: [{ Value: 'USBC.1' }] }, { id: '52', Connector: ['AirPlay.1'] });
      const lab = await presentationRoom({ three, sources, mic: 'None', mode: 'Off', config: { PLATFORM },
        intercept: path => path.endsWith('OptionKeys.AVIntegrator.get') ? 'True' : undefined });
      if (three) lab.run("DWS_COMBINE_NODE1 = 'on'");
      await lab.confirm('Combine');
      await lab.tick();
      assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
      const expected = [{ id: '52', Gain: 0 }];
      if (!three) expected.push({ id: '73', Gain: 0 });
      if (PLATFORM !== 'Room Kit EQ') expected.push({ id: '74', Gain: 0 }, { id: '75', Gain: 0 });
      if (PLATFORM !== 'Codec Pro') expected.push({ id: '33', Gain: 8 });
      const byId = (a, b) => Number(a.id) - Number(b.id);
      assert.deepEqual(lab.hdmi.Input.slice().sort(byId), expected.sort(byId));
      assert.deepEqual(lab.speaker.Input, []);
      assert.equal(lab.calls('LocalInput.RemoveConnector').length, 0);
      assert.deepEqual(lab.errors, []);
    }
  }
});

test('Combine excludes assigned cameras and Split removes only managed links from 905', async () => {
  let split = false;
  const sources = [
    { id: '31', Connector: ['HDMI.3'] }, { id: '41', Connector: ['HDMI.4'] },
    { id: '51', Connector: ['HDMI.5', 'AirPlay.1'] }, { id: '61', Connector: ['USBC.1'] },
    { id: '15', Connector: ['WebView.1'] },
  ];
  const lab = await presentationRoom({ sources, presenter: '3', cameras: [4], config: { PLATFORM: 'Codec Pro G2' },
    connected: () => split ? [] : [mic('one'), nav('nav1')], get: () => snapshot(split ? original : target) });
  lab.speaker.Input.push({ id: '61', Gain: -4 });
  lab.hdmi.Input = [{ id: '15', Gain: -6 }, { id: '61', Gain: 0 }];
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.deepEqual(lab.hdmi.Input, [
    { id: '15', Gain: -6 }, { id: '61', Gain: 8 }, { id: '416', Gain: -26 }, { id: '51', Gain: 0 },
  ]);
  await lab.unlock();
  await lab.widget(gainWidget, 'increment');
  await lab.widget('dws_adv_save');
  assert.deepEqual(lab.hdmi.Input.map(link => link.Gain), [-6, 8, -25, 0]);
  split = true;
  await lab.confirm('Split');
  await lab.tick(162000);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.deepEqual(lab.hdmi.Input, [{ id: '15', Gain: -6 }]);
  assert.deepEqual(lab.speaker.Input, [{ id: '416', Gain: -25 }, { id: '61', Gain: -4 }]);
  assert.deepEqual(lab.errors, []);
});

test('Combined restart restores presentation gains and repeated setup leaves correct links untouched', async () => {
  const sources = [{ id: '11', Connector: ['USBC.1'] }, { id: '12', Connector: ['AirPlay.1'] }];
  const lab = await presentationRoom({ sources, three: true, state: 'Combined All', config: { PLATFORM: 'Codec Pro G2' } });
  assert.deepEqual(lab.hdmi.Input, [{ id: '416', Gain: -26 }, { id: '11', Gain: 8 }, { id: '12', Gain: 0 }]);
  await lab.run('audio.routeHDMI(905)');
  assert.equal(lab.calls('LocalOutput.ConnectInput').length, 4);
  assert.equal(lab.calls('LocalOutput.UpdateInputGain').length, 0);
});

test('unverified presentation gain blocks Combine until Continue repairs only the affected link', async () => {
  const sources = [{ id: '11', Connector: ['USBC.1'] }, { id: '12', Connector: ['AirPlay.1'] }];
  const lab = await presentationRoom({ sources, config: { PLATFORM: 'Codec Pro G2' } });
  await lab.confirm('Combine');
  lab.hdmi.Input.find(item => item.id === '11').Gain = 0;
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  await lab.respond(lab.run('activeTransition.checkId'));
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.deepEqual(lab.calls('LocalOutput.UpdateInputGain').map(([p]) => ({ ...p })),
    [{ InputId: 11, OutputId: 905, InputGain: 8 }]);
  assert.equal(lab.calls('LocalOutput.AddConnector').length, 1);
  assert.equal(lab.calls('Patch').length, 1);
});

test('a camera assignment during Combine invalidates the earlier presentation link', async () => {
  const cameras = [];
  const sources = [{ id: '31', Connector: ['HDMI.3'] }];
  const lab = await presentationRoom({ sources, cameras });
  await lab.confirm('Combine');
  assert.ok(lab.hdmi.Input.some(item => item.id === '31'));
  cameras.push(3);
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  await lab.respond(lab.run('activeTransition.checkId'));
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.deepEqual(lab.hdmi.Input, [{ id: '416', Gain: -26 }]);
});

test('unreadable camera assignments and ignored presentation writes stop before moving HDMI', async () => {
  for (const fault of ['PresenterTrack.Connector.get', 'InputSourceType.get', 'LocalOutput.ConnectInput']) {
    const sources = [{ id: '31', Connector: ['HDMI.3'] }];
    const lab = await presentationRoom({ sources, intercept(path, params) {
      if (!path.endsWith(fault)) return;
      if (fault === 'LocalOutput.ConnectInput') return params.InputId === 31 ? saved : undefined;
      return { status: 'Error' };
    } });
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.calls('LocalOutput.RemoveConnector').length, 0);
    assert.ok(!lab.hdmi.Input?.some(item => item.id === '31'));
  }
});

test('ambiguous ownership, mixed gains or camera feeds cannot authorize presentation audio', async () => {
  for (const groups of [[['HDMI.3', 'HDMI.2']], [['AirPlay.1', 'USBC.1']], [['AirPlay.1'], ['AirPlay.1']],
    [['HDMI.3', 'Ethernet.1']], [['HDMI.3', 'HDMI.4']]]) {
    const sources = groups.map((Connector, index) => ({ id: String(30 + index), Connector }));
    const lab = await presentationRoom({ sources, cameras: [4], config: { PLATFORM: 'Codec Pro G2' } });
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.ok(!lab.calls('LocalOutput.ConnectInput').some(([p]) => p.InputId === 30));
    assert.equal(lab.calls('LocalOutput.RemoveConnector').length, 0);
  }
});

test('Advanced Settings applies immediately in Split and during a call, including while disabled', async () => {
  for (const state of ['Split', 'Combined Node1']) {
    const lab = await audioRoom({ state, mode: 'Off', primary: () => '1' });
    if (state !== 'Split') await lab.run("handleCallStatus('1')");
    await lab.saveMode(true);
    assert.equal(lab.owner('USBInterface.1'), '416');
    assert.equal(lab.inputs[1].Mute, 'Off');
    assert.match(lab.calls('Macro.Save')[0][1], /const REINFORCEMENT = "On"/);
    await lab.saveMode(false);
    assert.equal(lab.owner('USBInterface.1'), '1');
    assert.equal(lab.inputs[1].Mute, 'On');
    assert.equal(lab.speaker.Input.length, 1);
    assert.equal(lab.calls('LocalOutput.DisconnectInput').length, 0);
    if (state === 'Split') continue;
    await lab.panel(false);
    await lab.saveMode(true);
    assert.equal(lab.owner('USBInterface.1'), undefined);
    await lab.panel(true);
    assert.equal(lab.owner('USBInterface.1'), '416');
    assert.deepEqual(lab.errors, []);
  }
});

test('failed save leaves live routing unchanged and rejected moves recover the original connector', async () => {
  const unsaved = await audioRoom({ save: () => ({ status: 'Error' }) });
  await unsaved.saveMode(false);
  assert.equal(unsaved.DWS.REINFORCEMENT, 'On');
  assert.equal(unsaved.owner('USBInterface.1'), '416');
  assert.equal(unsaved.speaker.Input.length, 1);
  let fail = true;
  const lab = await audioRoom({ mode: 'Off', before(path, params) {
    if (fail && path.endsWith('LocalInput.AddConnector') && params.InputId === 416) timeout();
  } });
  await lab.saveMode(true);
  assert.equal(lab.owner('USBInterface.1'), '1');
  assert.match(lab.errors.join(), /Settings saved/);
  assert.doesNotMatch(lab.errors.join(), /sensitive/);
  fail = false;
  await lab.saveMode(true);
  assert.equal(lab.owner('USBInterface.1'), '416');
});

test('failed input status, creation or connection cannot strand the presenter or claim a foreign group', async () => {
  for (const failure of ['LocalInput.get', 'LocalInput.Add', 'LocalOutput.ConnectInput', 'LocalOutput.Add']) {
    const lab = await audioRoom({ before(path) { if (path.endsWith(failure)) timeout(); } });
    assert.equal(lab.owner('USBInterface.1'), failure === 'LocalOutput.Add' ? '416' : '1');
    assert.equal(lab.errors.length, 1);
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
  const foreign = await audioRoom({ group: { Name: 'Custom' } });
  assert.equal(foreign.calls('ConnectInput').length, 0);
  assert.equal(foreign.owner('USBInterface.1'), '1');
});

test('a pending presenter disable completes before a simultaneous reinforcement save', async () => {
  const removing = deferred();
  const lab = await audioRoom({ state: 'Combined Node1', mode: 'Off', before: path => path.endsWith('LocalInput.RemoveConnector') ? removing.promise : undefined });
  await lab.run("handleCallStatus('1')");
  const disable = lab.panel(false);
  const saving = lab.saveMode(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.calls('Macro.Save').length, 0);
  removing.resolve();
  await Promise.all([disable, saving]);
  assert.equal(lab.owner('USBInterface.1'), undefined);
  assert.equal(lab.speaker.Input.length, 1);
});

test('disabling the presenter works independently of a failed loudspeaker status read', async () => {
  let fail = false;
  const lab = await audioRoom({ state: 'Combined Node1', before(path) {
    if (fail && path.endsWith('LocalOutput.get')) timeout();
  } });
  await lab.run("handleCallStatus('1')");
  fail = true;
  await lab.panel(false);
  assert.equal(lab.owner('USBInterface.1'), undefined);
  assert.deepEqual(lab.errors, []);
});

test('a failed speaker read during reinforcement Off leaves the call microphone on input 1', async () => {
  let fail = false;
  const lab = await audioRoom({ mic: 'Analog', before(path) {
    if (fail && path.endsWith('LocalOutput.get')) timeout();
  } });
  fail = true;
  await lab.saveMode(false);
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.equal(lab.owner('Microphone.1'), '1');
  assert.match(lab.errors.join(), /Settings saved, but presenter reinforcement/);
});

test('an ignored unmute cannot move the call microphone to a muted input', async () => {
  const lab = await audioRoom({ mode: 'Off', intercept(path) {
    if (path.endsWith('LocalInput.Update')) return saved;
  } });
  await lab.saveMode(true);
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.equal(lab.owner('USBInterface.1'), '1');
  assert.match(lab.errors.join(), /Settings saved, but presenter reinforcement/);
});

test('a rejected connector command that already applied is verified without a second add', async () => {
  const lab = await audioRoom({ after(path) {
    if (path.endsWith('LocalInput.AddConnector')) timeout();
  } });
  assert.equal(lab.owner('USBInterface.1'), '416');
  assert.equal(lab.calls('LocalInput.AddConnector').length, 1);
  assert.deepEqual(lab.errors, []);
});

test('disabled reinforcement keeps the presenter on input 1 across both control paths', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    const lab = await audioRoom({ config: { OS_MODE }, state: 'Combined Node1', mode: 'Off', mic: 'Analog' });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('presenter', 'off');
    assert.equal(lab.owner('Microphone.1'), undefined);
    await lab.callControl('presenter', 'on');
    assert.equal(lab.owner('Microphone.1'), '1');
    assert.equal(lab.calls('LocalInput.Add').length, 1);
    assert.equal(lab.inputs[1].Mute, 'On');
    assert.equal(lab.calls('ConnectInput').length, 2);
  }
});

test('Ethernet presenter controls stay on input 1 with no direct speaker link', async () => {
  const device = { ...mic('Example'), ID: 'stream' };
  const lab = await audioRoom({ state: 'Combined Node1', mic: 'Example', mode: 'Off', connected: [device],
    intercept: path => path.endsWith('Ethernet.get') ? [{ StreamName: 'stream', id: '3' }] : undefined });
  await lab.run("handleCallStatus('1')");
  await lab.panel(false);
  assert.equal(lab.owner('Ethernet.3'), undefined);
  device.Status = 'LostConnection';
  await lab.panel(true);
  assert.equal(lab.owner('Ethernet.3'), undefined);
  device.Status = 'Connected';
  await lab.panel(true);
  assert.equal(lab.owner('Ethernet.3'), '1');
  assert.equal(lab.calls('Connectors.Ethernet.get').length, 1);
  assert.equal(lab.calls('LocalInput.Add').length, 1);
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.deepEqual(lab.inputs[1].Connector, []);
  assert.equal(lab.calls('ConnectInput').length, 0);
});

const gainWidget = 'dws_adv_reinforce_gain';
const displayedGain = lab => lab.calls('Widget.SetValue').filter(([p]) => p.WidgetId === gainWidget).at(-1)[0].Value;

test('Advanced Settings stages the reinforcement toggle and gain on one row until Apply Configuration', async () => {
  const lab = await audioRoom({ mode: 'Off' });
  await lab.unlock();
  const xml = lab.calls('Panel.Save').filter(([p]) => p.PanelId === 'dws_advanced').at(-1)[1];
  const row = xml.match(/<Row><Name>Presenter Reinforcement<\/Name>.*?<\/Row>/)[0];
  assert.deepEqual([...row.matchAll(/<Type>(.*?)<\/Type>/g)].map(match => match[1]), ['ToggleButton', 'Text', 'Spinner']);
  assert.match(row, /<WidgetId>dws_adv_reinforce<\/WidgetId>.*<Name>Input Gain<\/Name>.*<WidgetId>dws_adv_reinforce_gain<\/WidgetId>/);
  assert.doesNotMatch(xml, /dws_adv_edit_reinforce|Reinforcement Input Gain/);
  assert.equal(lab.status('dws_adv_reinforce'), 'off');
  await lab.widget('dws_adv_reinforce', 'on');
  await lab.widget(gainWidget, 'increment');
  assert.equal(lab.status('dws_adv_reinforce'), 'on');
  assert.equal(displayedGain(lab), '-25');
  assert.equal(lab.calls('Prompt.Display').length, 0);
  assert.equal(lab.calls('Macro.Save').length, 0);
  assert.equal(lab.DWS.REINFORCEMENT, 'Off');
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.equal(lab.speaker.Input[0].Gain, -26);
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Save').length, 1);
  assert.equal(lab.DWS.REINFORCEMENT, 'On');
  assert.equal(lab.inputs[1].Mute, 'Off');
  assert.equal(lab.speaker.Input[0].Gain, -25);
  await lab.unlock();
  assert.equal(lab.status('dws_adv_reinforce'), 'on');
  await lab.widget('dws_adv_reinforce', 'off');
  assert.equal(lab.inputs[1].Mute, 'Off');
  await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({ PageId: 'dws_adv_unlocked', PeripheralId: 'controller' });
  await lab.unlock();
  assert.equal(lab.status('dws_adv_reinforce'), 'on');
  assert.equal(lab.calls('Macro.Save').length, 1);
  lab.dispose();
});

test('only valid toggle changes from the unlocked controller can edit reinforcement', async () => {
  const lab = await audioRoom();
  await lab.unlock();
  await lab.widget('dws_adv_reinforce', 'off', 'other');
  await lab.widget('dws_adv_reinforce', 'invalid');
  await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
    WidgetId: 'dws_adv_reinforce', Type: 'released', Value: 'off', PeripheralId: 'controller',
  });
  assert.equal(lab.status('dws_adv_reinforce'), 'on');
  await lab.widget('dws_adv_edit_automode');
  await lab.respond(lab.calls('Prompt.Display').at(-1)[0].FeedbackId, '2');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.AUTOMODE_DEFAULT, 'Off');
  assert.equal(lab.DWS.REINFORCEMENT, 'On');
});

test('Advanced Settings shows the saved gain and applies a bounded 1 dB edit without reconnecting', async () => {
  const lab = await audioRoom({ config: { REINFORCEMENT_GAIN: -1 }, state: 'Combined Node1' });
  await lab.run("handleCallStatus('1')");
  await lab.unlock();
  await new Promise(resolve => setImmediate(resolve));
  const xml = lab.calls('Panel.Save').filter(([p]) => p.PanelId === 'dws_advanced').at(-1)[1];
  assert.match(xml, /<WidgetId>dws_adv_reinforce_gain<\/WidgetId><Type>Spinner<\/Type><Options>size=2;style=plusminus<\/Options>/);
  assert.equal(displayedGain(lab), '-1');
  await lab.widget(gainWidget, 'increment');
  await lab.widget(gainWidget, 'increment');
  assert.equal(displayedGain(lab), '0');
  assert.equal(lab.speaker.Input[0].Gain, -1);
  assert.equal(lab.hdmi.Input[0].Gain, -1);
  await lab.widget('dws_adv_save');
  assert.equal(lab.speaker.Input[0].Gain, 0);
  assert.deepEqual(lab.hdmi.Input, [{ id: '416', Gain: 0 }]);
  assert.equal(lab.calls('LocalOutput.UpdateInputGain').length, 2);
  assert.equal(lab.calls('LocalOutput.DisconnectInput').length, 0);
  assert.equal(lab.calls('LocalOutput.ConnectInput').length, 2);
  const source = lab.calls('Macro.Save')[0][1];
  const { default: config } = await import('data:text/javascript,' + encodeURIComponent(source));
  assert.equal(config.REINFORCEMENT_GAIN, 0);
  const restarted = await audioRoom({ config, state: 'Combined Node1' });
  assert.equal(restarted.speaker.Input[0].Gain, 0);
  assert.equal(restarted.hdmi.Input[0].Gain, 0);
});

test('an ignored gain change on 905 is reported and retried independently of output 2', async () => {
  let ignore = true;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
    if (ignore && path.endsWith('LocalOutput.UpdateInputGain') && params.OutputId === 905) return saved;
  } });
  await lab.unlock();
  await lab.widget(gainWidget, 'decrement');
  await lab.widget('dws_adv_save');
  assert.match(lab.errors.join(), /Settings saved, but presenter reinforcement/);
  assert.equal(lab.speaker.Input[0].Gain, -27);
  assert.equal(lab.hdmi.Input[0].Gain, -26);
  ignore = false;
  await lab.unlock();
  await lab.widget('dws_adv_save');
  assert.deepEqual(lab.hdmi.Input, lab.speaker.Input);
  assert.deepEqual(lab.calls('LocalOutput.UpdateInputGain').map(([p]) => p.OutputId), [2, 905, 905]);
  assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /changes have been saved/);
});

test('gain can be saved while muted and is preserved when reinforcement is enabled', async () => {
  const lab = await audioRoom({ mode: 'Off', config: { REINFORCEMENT_GAIN: -53 } });
  await lab.unlock();
  await lab.widget(gainWidget, 'decrement');
  await lab.widget(gainWidget, 'decrement');
  assert.equal(displayedGain(lab), '-54');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.REINFORCEMENT_GAIN, -54);
  assert.equal(lab.inputs[1].Mute, 'On');
  assert.equal(lab.speaker.Input[0].Gain, -54);
  await lab.saveMode(true);
  assert.equal(lab.inputs[1].Mute, 'Off');
  assert.equal(lab.speaker.Input[0].Gain, -54);
  assert.equal(lab.owner('USBInterface.1'), '416');
});

test('startup uses a saved gain for an existing route and defaults missing or invalid settings to -26', async () => {
  for (const value of [undefined, null, -55, 1, -7.5, 'bad', -20, -37]) {
    const lab = await audioRoom({
      mic: 'Analog', config: { REINFORCEMENT_GAIN: value }, group: { Connector: ['Microphone.1'] }, gain: '-9',
    });
    assert.equal(lab.speaker.Input[0].Gain, [-20, -37].includes(value) ? value : -26);
    assert.equal(lab.calls('LocalOutput.DisconnectInput').length, 0);
  }
});

test('a failed save leaves the active gain unchanged, and a failed gain update keeps the route intact', async () => {
  const unsaved = await audioRoom({ save: timeout });
  await unsaved.unlock();
  await unsaved.widget(gainWidget, 'increment');
  await unsaved.widget('dws_adv_save');
  await unsaved.panel(false);
  await unsaved.panel(true);
  assert.equal(unsaved.speaker.Input[0].Gain, -26);
  assert.equal(unsaved.calls('LocalOutput.UpdateInputGain').length, 0);
  const lab = await audioRoom({ before(path) { if (path.endsWith('UpdateInputGain')) timeout(); } });
  await lab.unlock();
  await lab.widget(gainWidget, 'decrement');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.REINFORCEMENT_GAIN, -27);
  assert.equal(lab.speaker.Input[0].Gain, -26);
  assert.match(lab.errors.join(), /Settings saved/);
});

// Protocol tests exercise the same Message.Send and status paths as the codecs.
function bothNodes(options = {}) {
  const lab = runtime({ three: true, get: () => snapshot([...target, ...group([9, 10, 11], 100)]), ...options });
  lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
  return lab;
}

test('missing or stale Node readiness cannot authorize a VLAN change', async () => {
  for (const value of ['', 'DWS4:Idle', 'DWS4:Ready:Combine:1_2_3_1:1_2', 'DWS4:Applied:Combine:1_2_3_2:1_2']) {
    const lab = bothNodes({ status: (params, current) => params.Url.includes('node2') ? value : current });
    await lab.confirm('Combine');
    assert.equal(lab.sent('Prepare').length, 2);
    assert.equal(lab.sent('Apply').length, 0);
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.calls('Macro.Save').length, 0);
    assert.equal(lab.phase(), undefined);
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Node 2/);
  }
});

test('failed Check Again and Continue prompts leave the change locked until a fresh response', async () => {
  let visible = false, fail = true;
  const lab = runtime({
    connected: [mic('one'), nav('nav1')],
    status: (_, value) => !visible && value.includes('Applied') ? value.replace(':Combine:', ':Split:') : value,
    prompt: async p => {
      if (!fail || p.Title !== 'Combine Pending') return saved;
      if (p['Option.1'] === 'Continue') return timeout();
      return { status: 'Error', message: 'sensitive' };
    },
  });
  await lab.run('registerLinkLocal = () => {}; init()');
  await lab.confirm('Combine');
  const prompt = () => lab.calls('Prompt.Display').at(-1)[0];
  const alerts = () => lab.calls('Alert.Display').filter(([p]) => p.Title === 'Workspace Change Incomplete');
  visible = true;
  for (const [option, count] of [['Check Again', 1], ['Continue', 2]]) {
    const stale = prompt().FeedbackId;
    assert.equal(prompt()['Option.1'], option);
    assert.equal(alerts().length, count);
    const reads = lab.calls('HttpClient.Get').length;
    await lab.respond(stale);
    await lab.request('Combine');
    assert.equal(lab.calls('HttpClient.Get').length, reads);
    assert.equal(prompt().FeedbackId, stale);
    fail = false;
    await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({ WidgetId: 'dws_combine', Type: 'released' });
    assert.notEqual(prompt().FeedbackId, stale);
    assert.equal(prompt()['Option.1'], option);
    fail = true;
    await lab.respond(prompt().FeedbackId);
  }
  await lab.tick();
  assert.equal((await readState(lab)).STATE, 'Combined Node1');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 1);
  assert.doesNotMatch(lab.errors.join(), /sensitive/);
});

test('a late display failure leaves the replacement Check Again prompt usable', async () => {
  const first = deferred(), pending = deferred();
  let attempts = 0;
  const lab = runtime({
    get: timeout,
    prompt(p) {
      if (p['Option.1'] === 'Check Again' && ++attempts === 1) {
        pending.resolve();
        return first.promise;
      }
      return saved;
    },
  });
  await lab.run('registerLinkLocal = () => {}; init()');
  const changing = lab.confirm('Combine');
  await pending.promise;
  await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({ WidgetId: 'dws_combine', Type: 'released' });
  const replacement = lab.calls('Prompt.Display').at(-1)[0];
  first.resolve({ status: 'Error' });
  await changing;
  assert.equal(lab.calls('Alert.Display').some(([p]) => p.Title === 'Workspace Change Incomplete'), false);
  const reads = lab.calls('Get').length;
  await lab.respond(replacement.FeedbackId);
  assert.equal(lab.calls('Get').length, reads + 1);
  assert.equal(lab.calls('Patch').length, 1);
});

test('two-Node partial completion holds ownership and Check Again never replays a write', async () => {
  let visible = false, correctVlan = true;
  const lab = bothNodes({
    connected: [mic('one'), mic('two'), nav('nav1'), nav('nav2')],
    get: () => snapshot([...target, ...group([9, 10, 11], correctVlan ? 100 : 300)]),
    status: (params, value) => !visible && params.Url.includes('node2') && value.includes('Applied')
      ? value.replace(':Combine:', ':Split:') : value,
  });
  await lab.confirm('Combine');
  const prompt = () => lab.calls('Prompt.Display').at(-1)[0];
  assert.match(prompt().Text, /Node 1 Applied, Node 2 Unconfirmed/);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  await lab.request('Combine');
  await lab.request('Split');
  const first = prompt().FeedbackId;
  await lab.respond(first, '1', 'other');
  assert.equal(prompt().FeedbackId, first);
  visible = true;
  correctVlan = false;
  await lab.respond(first);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  correctVlan = true;
  await lab.respond(prompt().FeedbackId);
  assert.equal(lab.phase(), 'ReadyToContinue');
  assert.equal((await readState(lab)).PENDING.step, 'Nodes');
  assert.equal(lab.calls('LocalOutput.RemoveConnector').length, 0);
  await lab.respond(first);
  assert.equal(lab.phase(), 'ReadyToContinue');
  const resume = prompt().FeedbackId;
  await Promise.all([lab.respond(resume), lab.respond(resume)]);
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  await lab.tick();
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined All');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 2);
  assert.equal(lab.sent('Prepare').length, 2);
  for (const codec of lab.peers.values()) assert.equal(codec.calls('Macro.Save').length, 3);
});

test('a failed Node setting or save blocks Primary persistence and reports the affected Node', async () => {
  for (const failure of ['Video.Matrix.Assign', 'Standby.Control.set', 'Macros.Macro.Save']) {
    const lab = bothNodes({ nodeOptions: host => host.startsWith('node2') ? {
      intercept(path, params) {
        if (path.endsWith(failure) && (failure !== 'Standby.Control.set' || params === 'Off')) {
          return Promise.reject(new Error('sensitive'));
        }
      },
    } : {} });
    await lab.confirm('Combine');
    const peer = lab.peers.get('node2.example');
    assert.equal(peer.run('CUR_STATE'), 'Split');
    assert.match(peer.status(), /^DWS4:Failed:/);
    assert.equal(peer.calls('Macro.Save').length, failure === 'Macros.Macro.Save' ? 1 : 2);
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.match(lab.calls('Prompt.Display').at(-1)[0].Text, /Node 2 Failed/);
    assert.equal((await readState(lab)).PENDING.step, 'Nodes');
    assert.doesNotMatch(peer.errors.join(), /sensitive/);
  }
});

test('Node consumes a single-use challenge, ignores stale commands, and waits for matrix and save', async () => {
  const matrix = deferred(), saving = deferred();
  const lab = runtime({ secondary: true, nodeConfig: { SCREENS: 'Dual Screen', NAV_CONTROL: "room's control" },
    intercept: path => path.endsWith('Video.Matrix.Assign') ? matrix.promise : undefined,
    save: (_, body) => body.includes("STATE = 'Combined'") ? saving.promise : saved });
  const prepare = 'DWS4:Prepare:Combine:10_1_5_1';
  await lab.message(prepare);
  const expired = lab.status().replace(':Ready:', ':Apply:');
  lab.elapse(91000);
  await lab.message(expired);
  await lab.message('Combine');
  await lab.message('Combine:ignored');
  await lab.message('DWS4:Prepare:Split:10_2_5_1');
  assert.equal(lab.calls('Matrix.Assign').length, 0);
  await lab.message('DWS4:Prepare:Combine:10_3_5_1');
  const apply = lab.status().replace(':Ready:', ':Apply:');
  await lab.message(prepare);
  assert.equal(lab.status().replace(':Ready:', ':Apply:'), apply);
  await lab.message(expired);
  const applying = lab.message(apply);
  await new Promise(resolve => setImmediate(resolve));
  await lab.message(apply);
  await lab.message('DWS4:Prepare:Split:10_4_5_1');
  assert.equal(lab.calls('Matrix.Assign').length, 1);
  assert.equal((await readState(lab)).STATE, 'Split');
  matrix.resolve(saved);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.calls('Matrix.Assign').length, 3);
  assert.match(lab.status(), /^DWS4:Ready:/);
  assert.equal(lab.run('CUR_STATE'), 'Split');
  saving.resolve(saved);
  await applying;
  assert.equal(lab.status(), apply.replace(':Apply:', ':Applied:'));
  await lab.message(apply);
  assert.equal(lab.calls('Macro.Save').length, 3);
  const source = lab.calls('Macro.Save')[2][1];
  const { default: nodeConfig } = await import('data:text/javascript,' + encodeURIComponent(source));
  assert.equal(nodeConfig.NAV_CONTROL, "room's control");
  assert.equal(nodeConfig.NAV_SCHEDULER, undefined);
  const restarted = runtime({ secondary: true, nodeConfig });
  await restarted.run('startup');
  assert.equal(restarted.status(), lab.status());
  assert.equal(restarted.calls('Macro.Save').length, 0);
  await restarted.message(apply);
  assert.equal(restarted.calls('Macro.Save').length, 0);
});

test('Split on Node 2 waits for the local view and save, and immediately restores an already verified Controller', async () => {
  const closing = deferred();
  const lab = runtime({ three: true, state: 'Combined Node2', get: () => snapshot(group([9, 10, 11], 300)),
    nodeOptions: () => ({ nodeConfig: { OS_MODE: 'MTR', SCREENS: 'Dual Screen' },
      intercept: path => path.endsWith('WebView.Clear') ? closing.promise : undefined }) });
  const splitting = lab.confirm('Split');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([...lab.peers.keys()], ['node2.example']);
  const peer = lab.peers.get('node2.example');
  assert.equal(peer.calls('Matrix.Reset').length, 3);
  assert.equal(peer.calls('Macro.Save').length, 0);
  assert.equal((await readState(lab)).PENDING.step, 'Nodes');
  closing.resolve(saved);
  await splitting;
  assert.equal(lab.phase(), 'WaitingForRestoration');
  assert.match(peer.status(), /^DWS4:Applied:Split:/);
  await peer.run('panelWork');
  assert.equal(peer.profile(), 'Minimum1');
  assert.equal(peer.timers.size, 0);
  await peer.message('DWS4:Prepare:Combine:11_1_5_2');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.equal(peer.profile(), '0');
});

async function splitNode(options) {
  const lab = runtime({ secondary: true, state: 'Combined', ...options });
  await lab.message('DWS4:Prepare:Split:10_1_5_1');
  await lab.message(lab.status().replace(':Ready:', ':Apply:'));
  assert.match(lab.status(), /^DWS4:Applied:Split:/);
  return lab;
}

test('Node Split OSD stays awake through display handoff and Primary completion', async () => {
  let visible;
  const complete = deferred();
  const lab = runtime({ state: 'Combined Node1', manualClock: true, get: () => snapshot(original),
    prompt: p => p['Option.1'] === '100% Complete' ? complete.promise : saved,
    nodeOptions: () => ({ intercept(path, p) {
      if (path.endsWith('Prompt.Display')) visible = p;
      if (path.endsWith('Prompt.Clear') && p.FeedbackId === visible?.FeedbackId) visible = undefined;
    } }),
  });
  await lab.confirm('Split');
  const peer = lab.peers.get('node1.example');
  const first = visible;
  const notify = peer.handlers['Status.Standby.State.on'];
  assert.equal(first.Title, 'Splitting Rooms');
  assert.equal(peer.calls('Standby.ResetHalfwakeTimer').length, 1);
  assert.equal(peer.calls('Standby.ResetTimer').length, 1);
  await notify('Halfwake');
  assert.equal(peer.calls('Standby.Deactivate').length, 1);
  // The display can lose its first prompt while RoomOS restores local outputs.
  visible = undefined;
  const [refresh] = peer.intervals;
  lab.elapse(30000);
  await refresh.fn();
  await flush();
  assert.equal(peer.calls('Standby.ResetHalfwakeTimer').length, 2);
  assert.equal(visible?.FeedbackId, first.FeedbackId);
  assert.deepEqual(visible, first);
  assert.equal(visible.Duration, 0);
  const ending = lab.tick();
  await flush();
  assert.equal(lab.calls('Prompt.Display').findLast(([p]) => p.Target === 'OSD')[0]['Option.1'], '100% Complete');
  assert.equal(visible?.FeedbackId, first.FeedbackId);
  complete.resolve(saved);
  await ending;
  await flush();
  assert.equal(visible, undefined);
  assert.equal(peer.intervals.size, 0);
  await notify('Halfwake');
  await refresh.fn();
  assert.equal(peer.calls('Standby.Deactivate').length, 1);
  assert.equal(peer.calls('Standby.ResetHalfwakeTimer').length, 2);
  assert.equal(peer.calls('Standby.ResetTimer').length, 2);
  assert.equal(peer.calls('Halfwake.Mode.set').at(-1)[0], 'Auto');
  assert.equal(visible, undefined);
});

test('Split preserves manual idle settings and restores only its own dismissed prompt', async () => {
  const peer = await splitNode({ nodeConfig: { SPLIT_SETTINGS: {
    volume: 47, standby: 'Off', halfwake: 'Manual',
    presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55,
  } } });
  const respond = peer.handlers['Event.UserInterface.Message.Prompt.Response.on'];
  const [notice] = peer.calls('Prompt.Display')[0];
  await respond({ FeedbackId: 'unrelated' });
  assert.equal(peer.calls('Prompt.Display').length, 1);
  await respond({ FeedbackId: notice.FeedbackId });
  assert.deepEqual(peer.calls('Prompt.Display')[1][0], notice);
  peer.elapse(30000);
  await [...peer.intervals][0].fn();
  await peer.message(peer.status().replace(':Applied:', ':ClearSplitNotice:'));
  await respond({ FeedbackId: notice.FeedbackId });
  assert.equal(peer.calls('Prompt.Display').length, 3);
  assert.equal(peer.calls('Standby.ResetHalfwakeTimer').length + peer.calls('Standby.ResetTimer').length, 0);
  assert.equal(peer.calls('Standby.Control.set').at(-1)[0], 'Off');
  assert.equal(peer.calls('Halfwake.Mode.set').at(-1)[0], 'Manual');
});

test('Node scopes the Split notice to a live Apply and clears it on a new Combine', async () => {
  const events = [];
  const peer = runtime({ secondary: true, state: 'Combined', intercept(path) {
    if (path.endsWith('Matrix.Reset') || path.endsWith('Prompt.Display')) events.push(path);
  } });
  await peer.message('DWS4:Prepare:Split:10_1_5_1');
  assert.equal(peer.calls('Prompt.Display').length, 0);
  const apply = peer.status().replace(':Ready:', ':Apply:');
  await peer.message(apply);
  assert.deepEqual(events, ['Command.Video.Matrix.Reset', 'Command.Video.Matrix.Reset',
    'Command.UserInterface.Message.Prompt.Display']);
  await peer.message(apply);
  await peer.message(apply.replace(':Apply:', ':ClearSplitNotice:') + '1');
  assert.equal(peer.calls('Prompt.Display').length, 1);
  assert.equal(peer.calls('Prompt.Clear').length, 0);
  await peer.message('DWS4:Prepare:Combine:11_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.equal(peer.calls('Prompt.Clear').length, 1);
  assert.match(peer.status(), /^DWS4:Applied:Combine:/);
});

test('Node OSD errors do not change Split receipts or clear another message', async () => {
  const peer = await splitNode({ intercept(path) {
    if (path.endsWith('Prompt.Display') || path.endsWith('Prompt.Clear')) return timeout();
  } });
  const receipt = peer.status();
  const clear = receipt.replace(':Applied:', ':ClearSplitNotice:');
  await peer.message(clear);
  await peer.message(clear);
  assert.equal(peer.calls('Prompt.Display').length, 1);
  assert.equal(peer.calls('Prompt.Clear').length, 3);
  assert.ok(peer.calls('Prompt.Clear').every(([p]) => p.FeedbackId === peer.calls('Prompt.Display')[0][0].FeedbackId));
  assert.equal(peer.status(), receipt);
  assert.doesNotMatch(peer.warnings.join(), /sensitive/);
});

test('a delayed Node OSD cannot hold the Split receipt or outlive its matching cleanup', async () => {
  const display = deferred();
  const peer = await splitNode({ prompt: () => display.promise });
  await [...peer.intervals][0].fn();
  assert.equal(peer.calls('Prompt.Display').length, 1);
  const clear = peer.message(peer.status().replace(':Applied:', ':ClearSplitNotice:'));
  await flush();
  assert.equal(peer.calls('Prompt.Clear').length, 0);
  display.resolve(saved);
  await clear;
  assert.equal(peer.calls('Prompt.Clear').length, 1);
  assert.equal(peer.calls('Prompt.Clear')[0][0].FeedbackId, peer.calls('Prompt.Display')[0][0].FeedbackId);
});

test('lost Node notice cleanup cannot delay completion or repeat Split', async () => {
  const cleanup = deferred();
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original),
    async transport({ message, dispatch }) {
      if (message.startsWith('DWS4:ClearSplitNotice:')) return cleanup.promise;
      await dispatch();
      return accepted;
    } });
  await lab.confirm('Split');
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  cleanup.resolve({ StatusCode: 503 });
  await flush();
  assert.match(lab.warnings.join(), /Split notice cleanup on Node 1/);
  assert.equal(lab.sent('ClearSplitNotice').length, 1);
  assert.equal(lab.sent('Apply').length, 1);
  const peer = lab.peers.get('node1.example');
  const keep = peer.status().replace(':Applied:', ':KeepSplitNotice:');
  lab.elapse(160000);
  await peer.message(keep + '1');
  lab.elapse(20000);
  await [...peer.intervals][0].fn();
  assert.equal(peer.calls('Prompt.Clear').length, 1);
  await peer.message(keep);
  assert.equal(peer.intervals.size, 0);
  await peer.handlers['Status.Standby.State.on']('Halfwake');
  assert.equal(peer.calls('Standby.Deactivate').length, 0);
});

test('Node requires Controller readback, independently of its Scheduler and Split receipt', async () => {
  const devices = [nav('other'), nav('controller', 'Scheduler')];
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller', NAV_SCHEDULER: 'booking' }, connected: devices });
  await lab.run('panelWork');
  assert.equal(lab.profile(), '0');
  const commands = () => lab.calls('TouchPanel.Configure').map(([p]) => [p.ID, p.Mode, p.Location]);
  assert.deepEqual(commands(), [['controller', 'Controller', 'InsideRoom']]);
  await lab.tick();
  assert.equal(lab.profile(), '0');
  devices[1].Role = 'Controller';
  await lab.tick();
  assert.equal(lab.profile(), 'Minimum1');
  assert.equal(lab.timers.size, 1);
  devices.push(nav('booking'));
  await lab.tick();
  assert.deepEqual(commands()[1], ['booking', 'RoomScheduler', 'OutsideRoom']);
  devices[2].Role = 'Scheduler';
  await lab.tick();
  assert.equal(lab.timers.size, 0);
  assert.equal(lab.calls('TouchPanels.set').filter(([p]) => p === 'Minimum1').length, 1);
});

test('a late Controller event restores the Node after the initial polling window', async () => {
  const devices = [];
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller' }, connected: devices });
  await lab.run('panelWork');
  await lab.tick(270000);
  assert.equal(lab.profile(), '0');
  assert.equal(lab.timers.size, 1);
  const event = lab.handlers['Status.Peripherals.ConnectedDevice.on'];
  devices.push(nav('controller'));
  event(devices[0]);
  await lab.run('panelWork');
  assert.equal(lab.profile(), 'Minimum1');
  assert.equal(lab.timers.size, 0);
  assert.equal(lab.calls('Macro.Save').length, 1);
});

test('late Controller reconnect briefly resumes fast polling while the Scheduler is missing', async () => {
  const devices = [];
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller', NAV_SCHEDULER: 'booking' }, connected: devices });
  await lab.run('panelWork');
  const nextDelay = () => Array.from(lab.timers.values(), timer => timer.ms);
  await lab.advance(270000);
  assert.deepEqual(nextDelay(), [30000]);
  devices.push(nav('controller'));
  lab.handlers['Status.Peripherals.ConnectedDevice.on'](devices[0]);
  await lab.run('panelWork');
  assert.equal(lab.profile(), 'Minimum1');
  assert.deepEqual(nextDelay(), [3000]);
  await lab.advance(42000);
  assert.deepEqual(nextDelay(), [3000]);
  await lab.advance(3000);
  assert.deepEqual(nextDelay(), [30000]);
  devices.push(nav('booking', 'Scheduler'));
  await lab.advance(30000);
  assert.deepEqual(nextDelay(), []);
});

test('a Node retries failed profile readback without assuming the write took effect', async () => {
  let attempts = 0;
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller' }, connected: [nav('controller')],
    intercept(path, value) {
      if (path.endsWith('TouchPanels.set') && value === 'Minimum1' && ++attempts === 1) return Promise.resolve(saved);
    } });
  await lab.run('panelWork');
  assert.equal(lab.profile(), '0');
  await lab.tick();
  assert.equal(lab.profile(), 'Minimum1');
  assert.equal(attempts, 2);
  assert.equal(lab.timers.size, 0);
});

test('a pending verification cannot restore Minimum1 after Combine or keep a stale timer alive', async () => {
  const inventory = deferred();
  let result = Promise.resolve([]);
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller' }, connected: () => result });
  await lab.run('panelWork');
  const stale = [...lab.timers.values()][0].fn;
  result = inventory.promise;
  const polling = lab.tick();
  await lab.message('DWS4:Prepare:Combine:11_1_5_1');
  const applying = lab.message(lab.status().replace(':Ready:', ':Apply:'));
  await new Promise(resolve => setImmediate(resolve));
  inventory.resolve([nav('controller')]);
  await Promise.all([polling, applying]);
  await stale();
  assert.equal(lab.profile(), '0');
  assert.ok(lab.calls('TouchPanels.set').every(([value]) => value === '0'));
  assert.equal(lab.timers.size, 0);
  assert.match(lab.status(), /^DWS4:Applied:Combine:/);
});

test('Split receipt does not wait for the Controller and events during a read trigger fresh verification', async () => {
  const inventory = deferred();
  let reads = 0;
  const lab = await splitNode({ nodeConfig: { NAV_CONTROL: 'controller' },
    connected: () => ++reads === 1 ? inventory.promise : Promise.resolve([nav('controller')]) });
  assert.equal(lab.profile(), '0');
  lab.handlers['Status.Peripherals.ConnectedDevice.on'](nav('controller'));
  inventory.resolve([]);
  await lab.run('panelWork');
  assert.equal(reads, 2);
  assert.equal(lab.profile(), 'Minimum1');
  assert.equal(lab.timers.size, 0);
});

test('a lost Apply response is reconciled against the Node receipt without another write', async () => {
  let lab;
  lab = runtime({ post: async (params, xml) => {
    await lab.peers.get('node1.example').message(xml.match(/<Text>([^<]+)<\/Text>/)[1]);
    timeout();
  } });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
});

test('a late receipt can be checked after closing and reopening Room Controls', async () => {
  let delayed;
  const lab = runtime({ post: (params, xml) => {
    delayed = xml.match(/<Text>([^<]+)<\/Text>/)[1];
    return { ...accepted };
  } });
  await lab.run("registerLinkLocal = () => {}; init()");
  await lab.confirm('Combine');
  const checkId = () => lab.run('activeTransition.checkId');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.delays.filter(ms => ms === 750).length, 11);
  const old = checkId();
  await lab.respond(old, '2');
  await lab.respond(old);
  assert.equal(checkId(), undefined);
  await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
    WidgetId: 'dws_combine', Type: 'released', PeripheralId: 'controller',
  });
  assert.ok(checkId());
  assert.notEqual(checkId(), old);
  await lab.peers.get('node1.example').message(delayed);
  await lab.respond(checkId());
  assert.equal(lab.phase(), 'ReadyToContinue');
  assert.equal((await readState(lab)).PENDING.step, 'Nodes');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 1);
});

test('a Primary save failure can resume after a read-only check without replaying the Node', async () => {
  let attempts = 0;
  const lab = runtime({ save: (_, body) => body.includes('"step":"Primary"') && ++attempts === 1 ? { status: 'Error' } : saved });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'ReadyToContinue');
  assert.equal(attempts, 1);
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(attempts, 2);
  assert.equal(lab.phase(), 'WaitingForPeripherals');
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.sent('Apply').length, 1);
});

test('a rejected receipt update retries only the status publication', async () => {
  let publications = 0;
  const lab = runtime({ nodeOptions: () => ({
    intercept(path, args) {
      if (path.endsWith('Widget.SetValue') && args.Value.startsWith('DWS4:Applied:') &&
          ++publications === 1) return Promise.reject(new Error('sensitive'));
    },
  }) });
  await lab.confirm('Combine');
  assert.equal(publications, 2);
  const peer = lab.peers.get('node1.example');
  assert.equal(peer.calls('Macro.Save').length, 3);
  assert.equal(peer.calls('Matrix.Assign').length, 2);
  assert.equal(lab.phase(), 'WaitingForPeripherals');
});

test('duplicate status widgets or duplicate Node addresses fail before VLAN changes', async () => {
  const lab = runtime({ status: (params, value) => value +
    '</Value></Widget><Widget><WidgetId>dws_transition_status</WidgetId><Value>' + value });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 0);
  const duplicate = bothNodes({ config: { NODE2_HOST: 'NODE1.EXAMPLE' } });
  await duplicate.confirm('Combine');
  assert.equal(duplicate.sent('Prepare').length, 0);
  assert.equal(duplicate.calls('Patch').length, 0);
});

// Each restart imports the exact generated DWS_State in a new Primary VM.
// Keep the switch readings and responding Node instances independent of that VM.
test('the Primary writes checkpoints before PATCH, Apply and local routing, then commits after verification', async () => {
  const order = [];
  const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path, params, body) {
    if (path.endsWith('Macro.Save')) order.push(body.includes('const PENDING = undefined') ? 'Commit' : body.match(/"step":"(\w+)"/)?.[1] ?? 'Commit');
    if (path.endsWith('.Patch')) order.push('PATCH');
    if (path.endsWith('.Post') && body.includes('DWS4:Apply:')) order.push('Apply');
    if (path.endsWith('LocalOutput.AddConnector')) order.push('HDMI');
  } });
  await lab.confirm('Combine');
  assert.deepEqual(order, ['Switch', 'PATCH', 'Nodes', 'Apply', 'Primary', 'HDMI']);
  for (let i = 0; i < 3; i++) {
    const { STATE, PENDING } = await readState(lab, i);
    assert.equal(STATE, 'Split');
    assert.equal(PENDING.target, 'Combined Node1');
    assert.equal(PENDING.tokens.length, 1);
    assert.ok(lab.sent('Apply')[0][1].includes(PENDING.tokens[0]));
  }
  await lab.tick();
  assert.equal(order.at(-1), 'Commit');
  const restored = await restart(lab);
  assert.equal(restored.phase(), undefined);
  assert.equal(restored.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(restored.calls('Macro.Save').length, 0);
  assert.equal(restored.calls('Patch').length, 0);
});

test('restart automatically clears a verified unchanged request without issuing a command to the switch or Node', async () => {
  const lab = runtime({ get: timeout });
  await lab.confirm('Combine');
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
  const next = await restart(lab, { get: () => snapshot(original) });
  assert.equal(next.phase(), undefined);
  assert.equal(next.calls('Patch').length, 0);
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.calls('Macro.Save').length, 1);
  assert.equal((await readState(next)).PENDING, undefined);
  assert.equal((await readState(next)).STATE, 'Split');
  assert.equal(next.calls('SAM.Setup').length, 0);
});

test('after a switch-only interruption Continue renews readiness and sends the first Apply exactly once', async () => {
  const lab = runtime({ save: (_, body) => body.includes('"step":"Nodes"') ? { status: 'Error' } : saved });
  await lab.confirm('Combine');
  assert.equal(lab.sent('Apply').length, 0);
  // The rejected save was not persisted on the Primary.
  const next = await restart(lab, { savedState: await readState(lab, 0), connected: [mic('one'), nav('nav1')] });
  assert.equal(next.phase(), 'ReadyToContinue');
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.calls('Macro.Save').length, 0);
  const id = next.run('activeTransition.checkId');
  await Promise.all([next.respond(id), next.respond(id)]);
  assert.equal(next.sent('Prepare').length, 1);
  assert.equal(next.sent('Apply').length, 1);
  assert.notEqual(next.sent('Prepare')[0][1], lab.sent('Prepare')[0][1]);
  assert.equal(next.calls('Patch').length, 0);
  await next.tick();
  assert.equal(next.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal((await readState(next)).PENDING, undefined);
});

test('restart with a possibly delivered Apply remains locked until its exact result appears', async () => {
  let delayed;
  const lab = runtime({ post: (_, body) => {
    delayed = body.match(/<Text>([^<]+)<\/Text>/)[1];
    return { ...accepted };
  } });
  await lab.confirm('Combine');
  let visible = false;
  const next = await restart(lab, {
    status: (_, value) => visible ? value : 'DWS4:Applied:Combine:42_1_1_1:56_1',
    connected: [mic('one'), nav('nav1')],
  });
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  await next.request('Split');
  await next.request('Combine');
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  await lab.peers.get('node1.example').message(delayed);
  visible = true;
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'ReadyToContinue');
  assert.equal(next.calls('Macro.Save').length, 0);
  assert.equal(next.calls('LocalOutput.AddConnector').length, 0);
  await next.respond(next.run('activeTransition.checkId'));
  await next.tick();
  assert.equal(next.phase(), undefined);
  assert.equal(next.calls('Patch').length, 0);
  assert.equal(next.calls('Post').length, 0);
  assert.equal(lab.peers.get('node1.example').calls('Macro.Save').length, 3);
});

test('restart with both Nodes applied automatically resumes only Primary work and verifies peripherals', async () => {
  const connected = [mic('one'), nav('nav1'), nav('nav2')];
  const get = () => snapshot([...target, ...group([9, 10, 11], 100)]);
  const lab = bothNodes({ get, connected });
  await lab.confirm('Combine');
  const next = await restart(lab, { get, connected, intercept(path) {
    if (path.endsWith('Output.LocalOutput.get')) return [defaultSpeaker(), { ...defaultSpeaker(), id: '905', Connector: ['HDMI.1'] }];
  } });
  assert.equal(next.phase(), 'WaitingForPeripherals');
  assert.equal(next.calls('LocalOutput.RemoveConnector').length, 0);
  assert.equal(next.calls('LocalOutput.AddConnector').length, 0);
  await next.tick(210000);
  assert.equal(next.phase(), 'WaitingForPeripherals');
  assert.equal(next.calls('Macro.Save').length, 0);
  connected.push(mic('two'));
  await next.tick();
  await next.tick();
  assert.equal(next.phase(), undefined);
  assert.equal(next.calls('Patch').length, 0);
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.calls('SAM.Setup').length, 1);
  assert.equal((await readState(next)).STATE, 'Combined All');
  assert.equal((await readState(next)).PENDING, undefined);
});

test('restart preserves elapsed Split time and ignores the independent Node', async () => {
  const get = () => snapshot(group([9, 10, 11], 300));
  const devices = [nav('nav2')];
  const lab = runtime({ state: 'Combined Node2', three: true, get, remote: () => devices });
  await lab.confirm('Split');
  const next = await restart(lab, { get, remote: () => devices, now: 237000 });
  assert.equal(next.phase(), 'WaitingForRestoration');
  await next.tick();
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('Macro.Save').length, 0);
  devices.push(mic('two'));
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'ReadyToContinue');
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), undefined);
  assert.equal((await readState(next)).STATE, 'Split');
  assertRecoveryMessages(next, (await readState(next)).LAST_PRIMARY);
  assert.equal(next.calls('Patch').length, 0);
  assert.ok(next.calls('HttpClient.Get').every(([p]) => !p.Url.includes('node1.')));
});

test('unknown VLANs, missing receipts or active rooms prevent startup routing and completion', async () => {
  const lab = runtime();
  await lab.confirm('Combine');
  for (const options of [{ get: () => snapshot(original) }, { get: timeout }, { get: () => snapshot(target.slice(1)) },
    { status: () => '' }, { primary: () => '1' }, { activity: () => idle(1) }, { presentation: timeout }]) {
    const next = await restart(lab, options);
    assert.equal(next.phase(), 'AwaitingNodeCheck');
    assert.equal(next.calls('Macro.Save').length, 0);
    assert.equal(next.calls('Patch').length, 0);
    assert.equal(next.calls('Post').length, 0);
    assert.equal(next.calls('LocalOutput.AddConnector').length, 0);
    assert.equal(next.calls('DelayMs.set').length, 0);
    assert.equal(next.calls('SAM.Setup').length, 0);
  }
});

test('invalid or mismatched recovery records stay locked without using saved hosts or port maps', async () => {
  const lab = runtime();
  await lab.confirm('Combine');
  const { STATE, PENDING } = await readState(lab);
  for (const record of [null, {}, { ...PENDING, version: 99 }, { ...PENDING, tokens: ['wrong'] },
    { ...PENDING, previous: 'Combined Node1' }, { ...PENDING, target: 'Combined All' },
    { ...PENDING, scope: { ...PENDING.scope, hosts: ['other.example'] } }]) {
    const next = await restart(lab, { savedState: { STATE, PENDING: record } });
    await next.request('Combine');
    assert.equal(next.phase(), 'InvalidRecovery');
    assert.equal(next.calls('HttpClient.Get').length, 0);
    assert.equal(next.calls('Post').length, 0);
    assert.equal(next.calls('Patch').length, 0);
    assert.equal(next.calls('Macro.Save').length, 0);
  }
});

test('a failed final save stays locked across another restart without replaying switch or Node writes', async () => {
  const connected = [mic('one'), nav('nav1')];
  const lab = runtime({ connected, save: (_, body) => body.includes("STATE = 'Combined Node1'") ? { status: 'Error' } : saved });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.calls('Prompt.Display').some(([p]) => p.Text === 'Operation Completed Successfully'), false);
  const next = await restart(lab, { connected, savedState: await readState(lab, -2) });
  assert.equal(next.phase(), 'WaitingForPeripherals');
  const again = await restart(lab, { connected, savedState: next.run('SAVED_STATE'), peers: next.peers });
  await again.tick();
  assert.equal(again.phase(), undefined);
  assert.equal((await readState(again)).STATE, 'Combined Node1');
  for (const codec of [next, again]) {
    assert.equal(codec.calls('Patch').length, 0);
    assert.equal(codec.calls('Post').length, 0);
  }
});

test('an interrupted HDMI move resumes from actual ownership and refuses an unexpected owner', async () => {
  const connected = [mic('one'), nav('nav1')];
  const lab = runtime({ connected, intercept(path) {
    if (path.endsWith('Output.LocalOutput.get')) return [{ ...defaultSpeaker(), Connector: ['HDMI.1'] }, { ...defaultSpeaker(), id: '905' }];
    if (path.endsWith('LocalOutput.AddConnector')) timeout();
  } });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.calls('LocalOutput.RemoveConnector').length, 1);
  let outputs = [defaultSpeaker(), { id: '905' }, { id: '77', Connector: ['HDMI.1'] }];
  const next = await restart(lab, { connected, intercept(path, params) {
    if (path.endsWith('Output.LocalOutput.get')) return structuredClone(outputs);
    if (path.endsWith('LocalOutput.ConnectInput')) changeOutputLink(outputs, path, params);
    if (path.endsWith('LocalOutput.AddConnector')) outputs[1].Connector = ['HDMI.1'];
  } });
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('LocalOutput.AddConnector').length, 0);
  outputs = [defaultSpeaker(), { id: '905' }];
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.calls('LocalOutput.AddConnector').length, 0);
  await next.respond(next.run('activeTransition.checkId'));
  await next.tick();
  assert.equal(next.calls('LocalOutput.RemoveConnector').length, 0);
  assert.equal(next.calls('LocalOutput.AddConnector').length, 1);
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.phase(), undefined);
});

test('a restarted Node reports its original mode before an interrupted request is cleared', async () => {
  const lab = runtime({ get: timeout });
  await lab.confirm('Combine');
  const peer = runtime({ secondary: true, state: 'Split' });
  await peer.run('startup');
  assert.equal(peer.status(), 'DWS4:Idle:Split');
  const peers = new Map([['node1.example', peer]]);
  const next = await restart(lab, { peers, get: () => snapshot(original) });
  assert.equal(next.phase(), undefined);
  assert.equal((await readState(next)).STATE, 'Split');
  assert.equal(next.calls('Post').length, 0);
});

test('a changed VLAN observation or a new call invalidates Continue before the first Apply', async () => {
  const lab = runtime({ get: timeout });
  await lab.confirm('Combine');
  let ports = target, calls = 0;
  const next = await restart(lab, { get: () => snapshot(ports), activity: () => idle(calls) });
  assert.equal(next.phase(), 'ReadyToContinue');
  const proceed = () => next.respond(next.run('activeTransition.checkId'));
  ports = original;
  await proceed();
  assert.equal(next.calls('Macro.Save').length, 0);
  ports = target;
  await proceed();
  calls = 1;
  await proceed();
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.calls('Patch').length, 0);
});

test('a restart after a long Split automatically finishes if the Controller and microphone are back', async () => {
  const get = () => snapshot(original);
  const lab = runtime({ state: 'Combined Node1', get });
  await lab.confirm('Split');
  const next = await restart(lab, { get, now: 240000 });
  await next.tick();
  assert.equal(next.phase(), undefined);
  assert.equal((await readState(next)).STATE, 'Split');
  assertRecoveryMessages(next, (await readState(next)).LAST_PRIMARY);
});

test('a long automatic recovery revalidates VLANs, receipts and availability before final commit', async () => {
  for (const fault of ['switch', 'receipt', 'call']) {
    const lab = runtime();
    await lab.confirm('Combine');
    let changed = false;
    const connected = [nav('nav1')];
    const next = await restart(lab, {
      connected,
      get: () => snapshot(changed && fault === 'switch' ? original : target),
      status: (_, value) => changed && fault === 'receipt' ? 'DWS4:Starting' : value,
      activity: () => idle(changed && fault === 'call' ? 1 : 0),
    });
    await next.tick(234000);
    assert.equal(next.phase(), 'WaitingForPeripherals');
    connected.push(mic('one'));
    await next.tick();
    changed = true;
    await next.tick();
    assert.equal(next.phase(), 'AwaitingNodeCheck');
    assert.equal(next.calls('Macro.Save').length, 0);
    assert.equal(next.calls('Patch').length, 0);
    assert.equal(next.calls('Post').length, 0);
    assert.equal(next.run('DWS_CUR_STATE'), 'Split');
  }
});

test('a call that starts during the first checkpoint prevents any VLAN or Node change', async () => {
  const writing = deferred();
  const lab = runtime({ save: (_, body) => body.includes('"step":"Switch"') ? writing.promise : saved });
  const done = lab.confirm('Combine');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.phase(), 'SavingRequest');
  await lab.run("handleCallStatus('1')");
  writing.resolve(saved);
  await done;
  assert.equal(lab.calls('Patch').length, 0);
  assert.equal(lab.sent('Apply').length, 0);
  assert.equal(lab.phase(), undefined);
  assert.equal((await readState(lab)).PENDING, undefined);
});

test('another restart during fresh preparation still requires Continue and a new exact challenge', async () => {
  const lab = runtime({ get: timeout });
  await lab.confirm('Combine');
  const next = await restart(lab, { now: 10000 });
  assert.equal(next.phase(), 'ReadyToContinue');
  // Interrupt immediately after the Node generated a new challenge.
  const peer = next.peers.get('node1.example');
  await peer.message('DWS4:Prepare:Combine:10000_3_42_1');
  const abandoned = peer.status().replace(':Ready:', ':Apply:');
  const again = await restart(lab, { now: 15000, connected: [mic('one'), nav('nav1')] });
  assert.equal(again.phase(), 'ReadyToContinue');
  assert.equal(again.calls('Post').length, 0);
  await again.respond(again.run('activeTransition.checkId'));
  assert.equal(again.sent('Prepare').length, 1);
  assert.equal(again.sent('Apply').length, 1);
  assert.ok(!again.sent('Apply')[0][1].includes(abandoned));
  assert.equal(again.calls('Patch').length, 0);
  await again.tick();
  assert.equal(again.phase(), undefined);
});

async function cameraRoom(state, three = true, widget = false) {
  const camera = { available: true, id: 4 };
  const lab = runtime({ state, three, config: { OS_MODE: widget ? 'MTR' : 'RoomOS' }, intercept(path) {
    if (path.endsWith('PresenterTrack.Availability.get')) return camera.available ? 'Available' : 'Off';
    if (path.endsWith('PresenterTrack.Connector.get')) return camera.id;
    if (path.endsWith('PresenterTrack.PresenterDetected.get')) return 'True';
  } });
  await lab.run('registerLinkLocal = () => {}; init()');
  if (state !== 'Split') await lab.run("handleCallStatus('1')");
  return Object.assign(lab, { camera,
    select: mode => dispatchCallControl(lab, 'camera', mode),
    view: () => lab.calls('SetMainVideoSource').at(-1)?.[0].ConnectorId,
  });
}

test('fixed camera controls and presenter fallbacks exclude independent Nodes', async () => {
  for (const [state, three, inputs] of [['Combined Node1', false, [1,2]], ['Combined Node1', true, [1,2]],
    ['Combined Node2', true, [1,3]], ['Combined All', true, [1,2,3]]]) {
    for (const widget of [true, false]) {
      const lab = await cameraRoom(state, three, widget);
      await lab.select('sxs');
      assert.deepEqual([...lab.view()], inputs);
      await lab.select('randp');
      assert.deepEqual([...lab.view()], [...inputs,4]);
      lab.camera.id = 2;
      await lab.select('randp');
      assert.deepEqual([...lab.view()], inputs);
      lab.camera.available = false;
      lab.run("DWS_AUTOMODE_STATE = 'On'");
      await lab.select('randp');
      assert.equal(lab.run('DWS_AUTOMODE_STATE'), 'Off');
      assert.deepEqual([...lab.view()], inputs);
      assert.equal(lab.run('DWS_PRESENTER_CAM_ID'), undefined);
    }
  }
  const split = await cameraRoom('Split');
  await split.select('sxs');
  assert.equal(split.view(), undefined);
});

test('automatic camera events respect membership, initial detection, hold time, reset and fixed mode', async () => {
  const lab = await cameraRoom('Combined Node2');
  lab.run("DWS_AUTOMODE_STATE = 'On'");
  assert.equal(lab.run('DWS_PRESENTER_DETECTED'), 'True');
  const speak = id => lab.run("handleSAMEvents({Zone:{State:'High', Label:'NODE 2 ROOM'},Assets:{Camera:{InputConnector:" + id + "}}})");
  await speak(3);
  lab.elapse(3200);
  await speak(2);
  assert.equal(lab.view(), undefined);
  await speak(3);
  assert.equal(lab.view(), 3);
  lab.run('resetCameraHistory()');
  await speak(3);
  lab.elapse(3200);
  await speak(3);
  assert.equal(lab.calls('SetMainVideoSource').length, 2);
  await lab.select('sxs');
  lab.elapse(7000);
  await speak(3);
  assert.deepEqual([...lab.view()], [1,3]);
});

test('audience and presenter toggles form independent profiles and exclude the unselected Node', async () => {
  const lab = await audioRoom({ state: 'Combined Node2', three: true, config: { PRIMARY_MICS: ['primary'] } });
  await lab.run("handleCallStatus('1')");
  const labels = () => Array.from(lab.calls('SAM.Setup').at(-1)[0].Zones, zone => zone.Label);
  await lab.panel(false);
  assert.deepEqual(labels(), ['PRIMARY ROOM', 'NODE 2 ROOM']);
  await lab.callControl('audience', 'off');
  assert.deepEqual(labels(), []);
  await lab.callControl('presenter', 'on');
  assert.deepEqual(labels(), ['PRESENTER USB']);
  await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, 'dws_audience_disabled') });
  assert.deepEqual(labels(), ['PRIMARY ROOM', 'NODE 2 ROOM', 'PRESENTER USB']);
  assert.equal(lab.owner('Ethernet.1'), '1');
  lab.DWS.PRESENTER_MIC = 'None';
  assert.equal(lab.run("buildSAMConfig(DWS_CUR_STATE, false, true).Zones.length"), 0);
  assert.equal(lab.run("buildSAMConfig('Split').Zones.length"), 0);
});

test('consecutive combined calls rebuild the full default profile and reset camera overrides', async () => {
  const lab = await audioRoom({ state: 'Combined Node1', config: { AUTOMODE_DEFAULT: 'On', PRIMARY_MICS: ['primary'] } });
  lab.run("let history = []; SAM.Start = () => history.push('start'); SAM.Stop = () => history.push('stop')");
  await lab.run("handleCallStatus('1')");
  await lab.callControl('audience', 'off');
  await lab.panel(false);
  assert.equal(lab.calls('SAM.Setup').at(-1)[0].Zones.length, 0);
  lab.run("DWS_AUTOMODE_STATE = 'Off'");
  await lab.run("Promise.all([handleCallStatus('0'), handleCallStatus('1')])");
  assert.equal(lab.run("history.join(',')"), 'start,stop,start');
  assert.equal(lab.owner('Ethernet.1'), '1');
  assert.equal(lab.owner('USBInterface.1'), '416');
  assert.equal(lab.run('DWS_AUTOMODE_STATE'), 'On');
  assert.deepEqual(Array.from(lab.calls('SAM.Setup').at(-1)[0].Zones, z => z.Label), ['PRIMARY ROOM', 'NODE 1 ROOM', 'PRESENTER USB']);
});

test('Remote Access in any session never mimics a call start or hangup, including failed reads', async () => {
  let status;
  const lab = runtime({ state: 'Combined Node1', intercept(path) {
    if (path.endsWith('RemoteAccess.get')) return typeof status === 'function' ? status() : status;
  } });
  for (status of [{ Session: [{ State: 'Idle' }, { State: 'Active' }] }, '{"Session":{"State":"Active"}}', 'invalid', timeout]) {
    await lab.run("handleCallStatus('1')");
    await lab.run("handleCallStatus('0')");
  }
  assert.equal(lab.calls('SAM.Setup').length, 0);
  assert.equal(lab.calls('SetMainVideoSource').length, 0);
  assert.equal(lab.calls('Post').length, 0);
  status = {};
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.calls('SAM.Setup').length, 1);
});

test('Node retains site settings across a Combined restart and restores them only on Split', async () => {
  const nodeConfig = { VERSION: controlFiles[0].manifest.version, REVISION: controlFiles[0].revision };
  const lab = runtime({ secondary: true, nodeConfig, intercept(path) {
    if (path.endsWith('Standby.Control.get')) return 'Off';
    if (path.endsWith('Connector.3.PresentationSelection.get')) return 'Manual';
    if (path.endsWith('Volume.get') && !path.includes('Ultrasound')) return '0';
  } });
  await lab.run('startup');
  assert.equal(lab.calls('Standby.Control.set').length, 0);
  await lab.message('DWS4:Prepare:Combine:10_1_5_1');
  await lab.message(lab.status().replace(':Ready:', ':Apply:'));
  const checkpoint = await readState(lab, 1);
  const combined = await readState(lab);
  assert.equal(checkpoint.STATE, 'Split');
  assert.deepEqual(checkpoint.SPLIT_SETTINGS, combined.SPLIT_SETTINGS);
  const restarted = runtime({ secondary: true, nodeConfig: combined });
  await restarted.message('DWS4:Prepare:Split:25_1_5_1');
  await restarted.message(restarted.status().replace(':Ready:', ':Apply:'));
  assert.equal(restarted.calls('Audio.Volume.Set').at(-1)[0].Level, 0);
  assert.equal(restarted.calls('Standby.Control.set').at(-1)[0], 'Off');
  assert.equal(restarted.calls('Halfwake.Mode.set').at(-1)[0], 'Auto');
  assert.equal(restarted.calls('Connector.3.PresentationSelection.set').at(-1)[0], 'Manual');
  assert.equal(restarted.calls('Connector.4.PresentationSelection.set').at(-1)[0], 'OnConnect');
  assert.equal(restarted.calls('MaxVolume.set').at(-1)[0], '55');
  assert.equal(restarted.calls('WebView.Display').length, 0);
  const split = await readState(restarted);
  assert.equal(split.SPLIT_SETTINGS, undefined);
  assert.equal(split.VERSION, nodeConfig.VERSION);
  assert.equal(split.REVISION, nodeConfig.REVISION);
  const interrupted = runtime({ secondary: true, nodeConfig: checkpoint,
    intercept: path => path.endsWith('Audio.Volume.get') ? '70' : undefined });
  await interrupted.run('startup');
  assert.equal(interrupted.calls('Audio.Volume.Set')[0][0].Level, 0);
  assert.equal((await readState(interrupted)).SPLIT_SETTINGS, undefined);
  for (const command of ['Group','Closeup','Standby','Awake','EndCall']) await interrupted.message(command);
  assert.equal(interrupted.calls('Standby.Activate').length, 0);
  assert.equal(interrupted.calls('BackgroundMode.Activate').length, 0);
});

test('unreadable settings prevent readiness and alternate experience displays one Combined WebView', async () => {
  const lab = runtime({ nodeOptions: () => ({ intercept(path) {
    if (path.endsWith('Standby.Control.get')) timeout();
  } }) });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 0);
  const peer = runtime({ secondary: true, nodeConfig: { OS_MODE: 'MTR' } });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.equal(peer.calls('WebView.Display').length, 1);
  await peer.message('DWS4:Prepare:Split:12_2_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.equal(peer.calls('WebView.Clear').length, 2);
  assert.equal(peer.calls('MaxVolume.set').length, 0);
});

test('camera widgets and action buttons apply the same tracking settings', async () => {
  for (const widget of [false, true]) {
    const lab = await cameraRoom('Combined Node1', true, widget);
    for (const automatic of [false, true]) {
      await lab.select(automatic ? 'auto' : 'manual');
      assert.equal(lab.view(), 1);
      assert.equal(lab.run('DWS_AUTOMODE_STATE'), automatic ? 'On' : 'Off');
      assert.equal(lab.calls('SpeakerTrack.Set').at(-1)[0].Behavior, automatic ? 'Closeup' : 'BestOverview');
      assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, automatic ? 'Persistent' : 'Off');
    }
  }
});

test('settings require a fresh PIN response and expire after five minutes of inactivity', async () => {
  const lab = await audioRoom();
  const pin = lab.handlers['Event.UserInterface.Message.TextInput.Response.on'];
  await lab.widget('dws_unlock');
  const FeedbackId = lab.calls('TextInput.Display').at(-1)[0].FeedbackId;
  await pin({ FeedbackId, Text: 'wrong', PeripheralId: 'controller' });
  await pin({ FeedbackId, Text: lab.DWS.UNLOCK_PIN, PeripheralId: 'controller' });
  await lab.respond('changeReinforce', '2');
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Save').length, 0);
  await lab.unlock();
  await lab.widget('dws_adv_save', '', 'another');
  lab.elapse(299999);
  await lab.widget('dws_adv_primary_delay', 'increment');
  lab.elapse(1000);
  await lab.widget('dws_adv_reinforce', 'off');
  assert.equal(lab.status('dws_adv_reinforce'), 'off');
  await lab.widget('dws_adv_edit_automode');
  const id = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.tick(300000);
  await lab.respond(id, '2');
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Save').length, 0);
  assert.equal(lab.DWS.PRIMARY_DELAY, 0);
  assert.equal(lab.DWS.REINFORCEMENT, 'On');
});

test('settings discard edits on close and clamp delay and thresholds before committing once', async () => {
  const lab = await audioRoom({ config: { PRIMARY_DELAY: 290, MICS_HIGH_PRI: 21, MICS_HIGH_NODE1: 100 } });
  await lab.unlock();
  await lab.widget('dws_adv_primary_delay', 'decrement');
  await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({ PageId: 'dws_adv_unlocked', PeripheralId: 'controller' });
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Save').length, 0);
  await lab.unlock();
  await lab.widget('dws_adv_primary_delay', 'increment');
  await lab.widget('dws_adv_primary_high', 'decrement');
  await lab.widget('dws_adv_node1_high', 'increment');
  await lab.widget('dws_adv_edit_automode');
  const id = lab.calls('Prompt.Display').at(-1)[0].FeedbackId;
  await lab.respond(id, '3');
  await lab.respond(id, '2');
  await lab.widget('dws_adv_save');
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Save').length, 1);
  assert.equal(lab.DWS.PRIMARY_DELAY, 290);
  assert.equal(lab.DWS.MICS_HIGH_PRI, 21);
  assert.equal(lab.DWS.MICS_HIGH_NODE1, 100);
  assert.equal(lab.DWS.AUTOMODE_DEFAULT, 'On');
});

test('failed settings save leaves thresholds and delay untouched', async () => {
  const lab = await audioRoom({ state: 'Combined Node1', save: timeout });
  const writes = lab.calls('DelayMs.set').length;
  await lab.unlock();
  await lab.widget('dws_adv_primary_delay', 'increment');
  await lab.widget('dws_adv_node1_high', 'increment');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.MICS_HIGH_NODE1, 30);
  assert.equal(lab.DWS.PRIMARY_DELAY, 0);
  assert.equal(lab.calls('DelayMs.set').length, writes);
});

test('EQ waits for the named AV Integrator option before any workspace listener starts', async () => {
  for (const value of ['True', 'False', undefined]) {
    const read = deferred();
    const lab = runtime({ config: { PLATFORM: 'Room Kit EQ' }, intercept(path) {
      if (path.endsWith('AVIntegrator.get')) return read.promise;
      if (path.endsWith('Panel.Remove')) return Promise.reject(new Error('sensitive details'));
    } });
    const starting = lab.run('registerLinkLocal = () => {}; init()');
    const listener = 'Status.SystemUnit.State.NumberOfActiveCalls.on';
    assert.equal(lab.handlers[listener], undefined);
    if (value) read.resolve(value);
    else read.reject(new Error('sensitive details'));
    await starting;
    assert.equal(!!lab.handlers[listener], value === 'True');
    assert.equal(lab.calls('Macro.Deactivate').length, value === 'True' ? 0 : 1);
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});

test('startup rejects incomplete or unsupported web installer settings', async () => {
  for (const config of [{ SWITCH_TYPE: 'C9K-12P' }, { OS_MODE: undefined }, { REINFORCEMENT: undefined },
    { SWITCH_TYPE: '8 Port' }, { OS_MODE: 'unknown' }, { NWAY: 'Four Way' },
    { MICS_HIGH_PRI: 20 }, { NODE1_HOST: 'a..b' }, { NODE1_HOST: '256.0.0.1' }, { NODE1_HOST: 'node1:8080' },
    { NODE1_HOST: 'node2.example' }, { NODE1_HOST: 'user@host' }]) {
    const bad = runtime({ config, three: true });
    await bad.run('init()');
    assert.equal(bad.calls('Macro.Deactivate').length, 1);
    assert.equal(bad.calls('HttpClient.Get').length, 0);
  }
  for (const nodeConfig of [{ SCREENS: '1' }, { SCREENS: '2' }, { SCREENS: '3' }, { OS_MODE: undefined }, { OS_MODE: 'other' }]) {
    const bad = runtime({ secondary: true, nodeConfig });
    assert.equal(await bad.run('startup'), false);
    assert.equal(bad.calls('Panel.Save').length, 0);
  }
});

test('activity accepts attributed status paths and rejects duplicate or broken status evidence', () => {
  const lab = runtime();
  const read = xml => lab.run('communication.parseActivity(' + JSON.stringify(xml) + ', ' + JSON.stringify(xml) + ')');
  const instance = '<LocalInstance item="1"><SendingMode>Off</SendingMode></LocalInstance>';
  const xml = idle(0, 'Off', '<Whiteboard><Mode>On</Mode></Whiteboard>' + instance).Body;
  assert.equal(read('<?xml version="1.0"?>\n' + xml.replace('<State>', "<State item='1'>")), 'idle');
  assert.equal(read(xml.replace('>Off</SendingMode>', '>LocalOnly</SendingMode>')), 'busy');
  for (const invalid of [xml + xml, xml + 'trailing', xml.replace('</State>', '</Other>'),
    xml.replace('</State>', '<NumberOfActiveCalls>1</NumberOfActiveCalls></State>'),
    xml.replace('</Presentation>', '<Mode>Sending</Mode></Presentation>'), xml.replace(instance, '<LocalInstance/>')]) {
    assert.equal(read(invalid), 'unknown');
  }
});

test('N08 staging and retrying Split preserve the frozen selection until completion', async () => {
  const panel = panelRevealFailure();
  const lab = runtime({ three: true, state: 'Combined All', intercept: panel.intercept,
    get: () => snapshot([...original, ...group([9, 10, 11], 300)]) });
  for (const node of [1, 2]) {
    await lab.run("handleWidget({ Type: 'changed', WidgetId: 'dws_combine_node" + node + "', Value: 'on' })");
  }
  await lab.confirm('Split');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.equal(lab.run('selectedWorkspace()'), 'Combined All');
  panel.active = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.run('selectedWorkspace()'), undefined);
  await lab.request('Combine');
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.calls('Alert.Display').at(-1)[0].Title, 'Selection Required');
});

test('N08 rendering Room Controls preserves the current selection and escapes aliases as text', async () => {
  const lab = runtime({ three: true, config: { NODE2_ALIAS: '"A" & B\u0001\'s <WidgetId>bad</WidgetId>' } });
  await lab.run("handleWidget({ Type: 'changed', WidgetId: 'dws_combine_node2', Value: 'on' })");
  await lab.run("ui.writeWorkspaceControls('Split', true)");
  const [[{ PanelId }, xml]] = lab.calls('Panel.Save');
  assert.equal(PanelId, 'dws_controls');
  assert.match(xml, /<PageId>dws_room_control<\/PageId>/);
  assert.match(xml, /&quot;A&quot; &amp; B&apos;s &lt;WidgetId&gt;bad&lt;\/WidgetId&gt;/);
  assert.equal(lab.panels.get(PanelId).Location, 'Hidden');
  assert.equal(lab.status('dws_state'), 'Split');
  assert.equal(lab.run('selectedWorkspace()'), 'Combined Node2');
});

test('N08 hidden staging rejects ambiguous panels, wrong locations and missing widgets without replaying Save', async () => {
  for (const fault of ['duplicate', 'visible', 'incomplete']) {
    const lab = runtime({ intercept(path) {
      if (!path.endsWith('Extensions.List')) return;
      const panel = structuredClone(lab.panels.get('dws_controls'));
      if (fault === 'visible') panel.Location = 'ControlPanel';
      if (fault === 'incomplete') panel.Page[0].Row[0].Widget.pop();
      return { Extensions: { Panel: fault === 'duplicate' ? [panel, panel] : [panel] } };
    } });
    await assert.rejects(lab.run("ui.writeWorkspaceControls('Split', true)"), /unconfirmed/);
    assert.equal(lab.calls('Panel.Save').length, 1);
    assert.equal(lab.calls('Extensions.List').length, 3);
    assert.equal(lab.calls('Widget.SetValue').length, 0);
  }
});

test('Room Controls escape aliases across Split and Combined panel variants', async () => {
  for (const three of [false, true]) {
    const lab = runtime({ three, config: { NODE1_ALIAS: 'R&D <West>', NODE2_ALIAS: 'A&B' } });
    for (const state of three ? ['Split', 'Combined Node1', 'Combined Node2', 'Combined All'] : ['Combined Node1']) {
      assert.equal(await lab.run("ui.createPanels('" + (state === 'Split' ? 'Split' : 'Combined') + "', '" + state + "')"), true);
      const xml = lab.calls('Panel.Save').at(-1)[1];
      if (state !== 'Combined Node2') assert.match(xml, /R&amp;D &lt;West&gt;/);
      if (three && state !== 'Combined Node1') assert.match(xml, /A&amp;B/);
      assert.doesNotMatch(xml, /R&D|<West>|A&B/);
    }
  }
});

test('a rejected Room Controls write cannot commit a completed transition', async () => {
  for (const fail of [() => ({ status: 'Error' }), timeout]) {
    const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path, params) {
      if (path.endsWith('Panel.Save') && params.PanelId === 'dws_controls') return fail();
    } });
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).STATE, 'Split');
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});

test('N06 switch reporting connects the observed chassis and repeats one heartbeat every five minutes', async () => {
  const hardware = { 'device-inventory': [{ 'part-number': 'C9200CX-8P', 'serial-number': 'SIM-SWITCH-1' }],
    'device-system-data': { 'software-version': 'Version 17.15.1' } };
  const lab = runtime({ manualClock: true, get: () => ({ StatusCode: 200,
    Body: JSON.stringify({ 'Cisco-IOS-XE-device-hardware-oper:device-hardware-data': { 'device-hardware': hardware } }) }) });
  await lab.run('registerLinkLocal()');
  const [[params]] = lab.calls('Peripherals.Connect');
  assert.equal(params.ID, 'SIM-SWITCH-1');
  assert.equal(params.HardwareInfo, 'C9200CX-8P');
  assert.equal(params.SoftwareInfo, '17.15.1');
  assert.equal(params.Type, 'ControlSystem');
  await lab.advance(299999);
  assert.equal(lab.calls('Peripherals.HeartBeat').length, 1);
  await lab.advance(1);
  const heartbeats = lab.calls('Peripherals.HeartBeat');
  assert.equal(heartbeats.length, 2);
  assert.ok(heartbeats.every(([p]) => p.ID === params.ID && p.Timeout === 330));
  assert.equal(lab.timers.size, 1);
  lab.dispose();
});

test('call cleanup restores the configured Combined banner only when enabled', async () => {
  for (const enabled of [true, false]) {
    const lab = await audioRoom({ state: 'Combined Node1', config: { COMBINED_BANNER: enabled } });
    await lab.run("handleCallStatus('1')");
    const before = lab.calls('Graphics.Text.Display').length;
    await lab.run("handleCallStatus('0')");
    assert.deepEqual(lab.calls('Graphics.Text.Display').slice(before).map(([p]) => p.Text),
      enabled ? ['This workspace is operating in combined mode.'] : []);
  }
});

test('startup handles rejected configuration, switch reporting and preview events without exposing transport details', async () => {
  const lab = runtime({ config: { COMBINED_BANNER: true }, get: timeout, intercept(path) {
    if (path.endsWith('ControlSystems.set') || path.endsWith('InputSourceType.set')) return Promise.reject(new Error('sensitive details'));
  } });
  await lab.run('init()');
  assert.equal(lab.timers.size, 1);
  await lab.tick();
  assert.equal(lab.calls('Get').length, 2);
  assert.equal(lab.timers.size, 1);
  const preview = lab.handlers['Event.PresentationPreviewStopped.on'];
  await preview();
  assert.equal(lab.calls('Graphics.Text.Display').length, 0);
  lab.run("DWS_CUR_STATE = 'Combined Node1'");
  await preview();
  assert.equal(lab.calls('Graphics.Text.Display').length, 1);
  assert.doesNotMatch(lab.errors.join(), /sensitive/);
});

test('an explicit Primary input rejection blocks completion even when the command resolves', async () => {
  const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path) {
    if (path.endsWith('InputSourceType.set')) return { status: 'Error' };
  } });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).STATE, 'Split');
});

test('N09 camera isolation stays live while real SAM resolves a Combine profile', async () => {
  for (const three of [false, true]) {
    const streams = deferred();
    let source = '1', available = true;
    const lab = runtime({ three, realSAM: true, connected: [nav('nav1'), mic('one')],
      intercept(path, params) {
        if (path.endsWith('Connectors.Ethernet.get')) return streams.promise;
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) source = simulatedSource(params);
        if (path.endsWith('PresenterTrack.Availability.get')) return available ? 'Available' : 'Off';
        if (path.endsWith('PresenterTrack.Connector.get')) return '4';
        if (path.endsWith('PresenterDetected.get')) return 'True';
      },
    });
    await lab.run('registerLinkLocal = () => {}; init()');
    if (three) lab.run("DWS_COMBINE_NODE1 = 'on'");
    await lab.confirm('Combine');
    const completing = lab.tick();
    await flush();
    assert.equal(lab.phase(), 'ConfiguringAudio');
    const change = lab.handlers['Status.Video.Input.MainVideoSource.on'];
    source = three ? '3' : '2';
    await change(source);
    assert.equal(source, '1');
    source = '4';
    await change(source);
    assert.equal(source, '4');
    available = false;
    await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Off');
    assert.equal(source, '1');
    assert.equal(lab.phase(), 'ConfiguringAudio');
    streams.resolve([{ id: '5', StreamName: 'one' }]);
    await completing;
    assert.equal(lab.phase(), undefined);
    assert.equal((await readState(lab)).STATE, 'Combined Node1');
    assert.deepEqual(Array.from(lab.run('SAM.List()'), zone => zone.Label), ['NODE 1 ROOM', 'PRESENTER USB']);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 1);
  }
});

for (const connectors of [[5], [5, 4]]) {
  test('N09 real SAM retires delayed and queued presenter activity after 4 to ' + connectors.join(' to '), async () => {
    const tracking = deferred();
    let connector = 4, hold = false;
    const lab = await ethernetCall([mic('one'), mic('pres')], path => {
      if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
      if (path.endsWith('PresenterTrack.PresenterDetected.get')) return 'True';
      if (path.endsWith('PresenterTrack.Connector.get')) return connector;
      if (hold && path.endsWith('PresenterTrack.Set')) return tracking.promise;
    });
    const speak = async () => {
      for (let i = 0; i < 4; i++) {
        lab.handlers['Event.Audio.Input.Connectors.Ethernet.on']({ id: 4, SubId: [{ id: '1', VuMeter: 70 }] });
      }
      await flush();
    };
    await speak();
    lab.elapse(3200);
    hold = true;
    await speak();
    assert.equal(lab.calls('PresenterTrack.Set').length, 2);
    // Queue a second observation behind the command that is already in flight.
    lab.elapse(3200);
    await speak();
    for (const id of connectors) {
      connector = id;
      await lab.handlers['Config.Cameras.PresenterTrack.Connector.on'](connector);
    }
    tracking.resolve(saved);
    await flush();
    assert.equal(lab.calls('SetMainVideoSource').length, 0);
    assert.equal(lab.calls('PresenterTrack.Set').length, 2);
    lab.elapse(3200);
    await speak();
    assert.deepEqual(lab.calls('SetMainVideoSource').map(([p]) => p.ConnectorId), [connector]);
    await lab.run("handleCallStatus('0')");
  });
}

test('N09 a delayed real SAM rebuild cannot carry queued mute or activity into the next call', async () => {
  const started = deferred(), release = deferred();
  let pause = false;
  const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, connected: [mic('one')],
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '5', StreamName: 'one' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (pause && path.endsWith('VuMeter.Start')) {
        pause = false;
        started.resolve();
        return release.promise;
      }
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  const call = lab.handlers['Status.SystemUnit.State.NumberOfActiveCalls.on'];
  const ethernet = 'Event.Audio.Input.Connectors.Ethernet.on';
  await call('1');
  const stale = lab.run('monitoringHandler');
  pause = true;
  const disable = lab.panel(false);
  await started.promise;
  const mute = lab.callControl('audience', 'off');
  const end = call('0'), next = call('1');
  release.resolve(saved);
  await Promise.all([disable, mute, end, next]);
  assert.equal(lab.calls('LocalInput.RemoveConnector').some(([p]) => p.ConnectorType === 'Ethernet'), false);
  assert.equal(lab.owner('USBInterface.1'), '416');
  assert.deepEqual(Array.from(lab.run('SAM.List()'), zone => zone.Label), ['NODE 1 ROOM', 'PRESENTER USB']);
  assert.equal(lab.listenerCount(ethernet), 1);
  const writes = recordSourceWrites(lab);
  for (let i = 0; i < 2; i++) {
    lab.elapse(4000);
    await stale({ Zone: { State: 'High', Label: 'NODE 1 ROOM' }, Assets: { Camera: { InputConnector: 2 } } });
  }
  assert.equal(writes().length, 0);
  await call('0');
  assert.equal(lab.listenerCount(ethernet), 0);
  assert.equal(lab.calls('VuMeter.Start').length, lab.calls('VuMeter.Stop').length);
  assert.deepEqual(lab.errors, []);
});

test('Core and the real SAM module follow active meters through toggles, hangup and another call', async () => {
  const lab = await audioRoom({
    state: 'Combined Node2', three: true, realSAM: true, connected: [{ ...mic('two'), ID: 'stream' }],
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '6', StreamName: 'stream' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
      if (path.endsWith('PresenterDetected.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  const speak = async presenter => {
    const type = presenter ? 'USBMicrophone' : 'Ethernet';
    const emit = lab.handlers['Event.Audio.Input.Connectors.' + type + '.on'];
    for (let i = 0; i < 4; i++) emit(presenter ? { id: 1, VuMeter: 50 } : { id: 6, SubId: [{ id: '1', VuMeter: 50 }] });
    await new Promise(resolve => setImmediate(resolve));
  };
  const view = () => lab.calls('SetMainVideoSource').at(-1)?.[0].ConnectorId;
  await lab.run("handleCallStatus('1')");
  assert.deepEqual(lab.calls('VuMeter.Start').map(([p]) => [p.ConnectorType, p.ConnectorId]), [['Ethernet', 6], ['USBMicrophone', 1]]);
  await speak(true);
  lab.elapse(3200);
  await speak(true);
  assert.equal(view(), 4);
  lab.elapse(3200);
  await speak(false);
  assert.deepEqual(Array.from(view()), [4, 3]);
  lab.elapse(5999);
  await speak(true);
  assert.deepEqual(Array.from(view()), [4, 3]);
  lab.elapse(1);
  await speak(true);
  assert.equal(view(), 4);
  await lab.callControl('audience', 'off');
  await lab.panel(false);
  assert.equal(lab.run('SAM.List().length'), 0);
  assert.equal(lab.calls('VuMeter.Start').length, lab.calls('VuMeter.Stop').length);
  await lab.run("handleCallStatus('0')");
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.run('SAM.List().length'), 2);
  await lab.run("handleCallStatus('0')");
  assert.equal(lab.calls('VuMeter.Start').length, lab.calls('VuMeter.Stop').length);
  assert.deepEqual(lab.errors, []);
});

test('both control paths report only verified microphone routing, including partial ownership', async () => {
  for (const widget of [false, true]) {
    const lab = await audioRoom({ config: { OS_MODE: widget ? 'MTR' : 'RoomOS' }, state: 'Combined Node1' });
    await lab.run("handleCallStatus('1')");
    const toggle = (audience, enabled) => lab.callControl(audience ? 'audience' : 'presenter', enabled ? 'on' : 'off');
    for (const audience of [false, true]) {
      for (const presenter of [false, true]) {
        await toggle(true, audience);
        await toggle(false, presenter);
        assert.equal(lab.run('audienceEnabled'), audience);
        assert.equal(lab.run('presenterEnabled'), presenter);
        assert.equal(lab.owner('Ethernet.1'), audience ? '1' : undefined);
        assert.equal(lab.owner('USBInterface.1'), presenter ? '416' : undefined);
      }
    }
    lab.inputs[0].Connector.splice(lab.inputs[0].Connector.indexOf('Ethernet.1'), 1);
    lab.inputs.push({ id: '75', Connector: ['Ethernet.1'] });
    await toggle(true, false);
    assert.equal(lab.run('audienceEnabled'), undefined);
    assert.match(lab.errors.join(), /routing unknown/);
    if (widget) assert.equal(lab.calls('Widget.UnsetValue').at(-1)[0].WidgetId, control(lab, 'dws_incall_audience'));
    else assert.ok(lab.calls('Panel.Update').slice(-2).every(([p]) => p.Location === 'Hidden'));
  }
});

test('lost audience acknowledgements and a later failure restore only changed connectors', async () => {
  let fail = true;
  const lab = await audioRoom({ state: 'Combined Node1',
    before(path, params) {
      if (fail && path.endsWith('RemoveConnector') && params.ConnectorId === 4) timeout();
    },
    after(path, params) {
      if (path.endsWith('Connector') && params.ConnectorType === 'Ethernet' && params.ConnectorId === 2) timeout();
    },
  });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('audience', 'off');
  assert.equal(lab.run('audienceEnabled'), true);
  assert.deepEqual(lab.calls('LocalInput.AddConnector').filter(([p]) => p.ConnectorType === 'Ethernet').map(([p]) => p.ConnectorId), [3, 2, 1]);
  fail = false;
  await lab.callControl('audience', 'off');
  assert.equal(lab.run('audienceEnabled'), false);
  assert.equal(lab.owner('Ethernet.2'), undefined);
  assert.equal(lab.owner('USBInterface.1'), '416');
});

test('active-call restart preserves each disconnected group until the next call', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    for (const muted of [['USBInterface'], ['Ethernet'], ['USBInterface', 'Ethernet']]) {
      const lab = await audioRoom({ state: 'Combined Node1', primary: () => '1', config: { OS_MODE }, muted });
      assert.equal(lab.calls('LocalInput.AddConnector').length, 0);
      for (const { group, name, input } of microphoneButtons) {
        const on = !muted.includes(input);
        assert.equal(lab.run(group + 'Enabled'), on);
        if (OS_MODE === 'MTR') {
          assert.equal(lab.calls('Widget.SetValue').find(([p]) => p.WidgetId === control(lab, 'dws_incall_' + group))[0].Value, on ? 'on' : 'off');
        } else {
          const id = control(lab, name + (on ? '_enabled' : '_disabled'));
          assert.deepEqual(await visibleMicrophoneButtons(lab, name), [id]);
        }
      }
      await lab.run("handleCallStatus('0')");
      await lab.run("handleCallStatus('1')");
      assert.equal(lab.owner('USBInterface.1'), '416');
      assert.equal(lab.owner('Ethernet.1'), '1');
    }
  }
});

test('queued and late microphone events cannot change connectors after hangup or Split', async () => {
  const lab = await audioRoom({ state: 'Combined Node1', get: () => snapshot(original) });
  await lab.run("handleCallStatus('1')");
  lab.run('let releaseAudio; queueAudio(() => new Promise(resolve => { releaseAudio = resolve; }))');
  await Promise.resolve();
  const queued = [lab.panel(false), lab.callControl('audience', 'off')];
  const ended = lab.run("handleCallStatus('0')");
  lab.run('releaseAudio()');
  await Promise.all([...queued, ended]);
  await lab.panel(false);
  await lab.callControl('audience', 'off');
  await lab.confirm('Split');
  await lab.tick();
  await lab.run("handleCallStatus('1')");
  await lab.panel(false);
  await lab.callControl('audience', 'off');
  assert.equal(lab.calls('LocalInput.RemoveConnector').length, 1); // Initial reinforcement move only.
  assert.equal(lab.owner('USBInterface.1'), '416');
});

test('a call or local sharing before a retry prevents a second PATCH on either transition', async () => {
  for (const action of ['Combine', 'Split']) {
    for (const room of ['Primary', 'Node']) {
      let busy = false;
      const lab = runtime({ state: action === 'Combine' ? 'Split' : 'Combined Node1',
        primary: () => busy && room === 'Primary' ? '1' : '0',
        activity: () => idle(0, busy && room === 'Node' ? 'Sending' : 'Off'),
        patch() { busy = true; timeout(); },
        get: () => snapshot(action === 'Combine' ? original : target),
      });
      await lab.confirm(action);
      assert.equal(lab.calls('Patch').length, 1);
      assert.equal(lab.activityReads().length, 6);
      assert.equal(lab.sent('Apply').length, 0);
      assert.equal(lab.phase(), 'AwaitingNodeCheck');
    }
  }
});

test('final completion rejects stale switch, Node, activity or peripheral evidence after panel writes', async () => {
  for (const lost of ['vlan', 'receipt', 'idle', 'role']) {
    let finishing = false;
    const lab = runtime({
      connected: () => [mic('one'), nav('nav1', finishing && lost === 'role' ? 'Scheduler' : 'Controller')],
      intercept(path) { if (path.endsWith('Panel.Save')) finishing = true; },
      get: () => snapshot(finishing && lost === 'vlan' ? original : target),
      status: (_, value) => finishing && lost === 'receipt' ? 'DWS4:Idle:Combined' : value,
      activity: () => idle(finishing && lost === 'idle' ? 1 : 0),
    });
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    assert.equal(lab.sent('Apply').length, 1);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.calls('TouchPanel.Configure').length, 0);
  }
});

test('Primary routing drift blocks completion and Continue repairs only the Primary', async () => {
  for (const suffix of ['LocalOutput.get', 'DelayMs.get', 'InputSourceType.get', 'LocalInput.get']) {
    let bad = true;
    const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path) {
      if (bad && path.endsWith(suffix) && lab.phase() === 'VerifyingPrimary') return [];
    } });
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    bad = false;
    await lab.respond(lab.run('activeTransition.checkId'));
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 1);
  }
});

test('corrupt Node snapshots fail before startup overrides or readiness', async () => {
  const valid = { volume: 30, standby: 'On', halfwake: 'Auto', presentation: { 3: 'Desktop', 4: 'AutoShare' }, ultrasound: 90 };
  for (const STATE of ['Split', 'Combined']) {
    for (const invalid of [null, { volume: ' ' }, { volume: '1e1' }, { halfwake: 'On' }, { standby: 'Auto' },
      { presentation: { 3: 'Manual', 4: 'bad' } }, { presentation: { 4: 'Manual' } }, { ultrasound: 91 }]) {
      const lab = runtime({ secondary: true, nodeConfig: { STATE, SPLIT_SETTINGS: invalid && { ...valid, ...invalid } } });
      assert.equal(await lab.run('startup'), false);
      assert.equal(lab.calls('set').length, 0);
      assert.equal(lab.calls('Panel.Save').length, 0);
      assert.equal(lab.calls('Macro.Save').length, 0);
    }
  }
  const lab = runtime({ nodeOptions: () => ({ intercept(path) {
    if (path.endsWith('Halfwake.Mode.get')) return 'On';
  } }) });
  await lab.confirm('Combine');
  assert.equal(lab.calls('Patch').length, 0);
});

test('Split logs a missing stationary presenter and shows success only with verified Primary audience routing', async () => {
  for (const unsafe of [false, true]) {
    const lab = await audioRoom({ state: 'Combined Node1', mic: 'stationary', config: { PRIMARY_MICS: ['home'] },
      connected: [mic('home')], get: () => snapshot(original),
      intercept(path) { if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'home' }]; },
    });
    if (unsafe) lab.inputs[0].Connector.splice(1, 1);
    await lab.confirm('Split');
    await lab.tick();
    assert.equal(lab.run('DWS_CUR_STATE'), unsafe ? 'Combined Node1' : 'Split');
    if (unsafe) assert.equal(lab.phase(), 'AwaitingNodeCheck');
    else assert.match(lab.warnings.join(), /Split completed without the stationary presenter microphone/);
    const success = lab.calls('Prompt.Display').filter(([p]) => p.Text === 'Operation Completed Successfully');
    assert.deepEqual(success.map(([p]) => p.Target), unsafe ? [] : ['OSD', 'Controller']);
    assert.equal(lab.calls('LocalInput.AddConnector').length, 0);
  }
});

test('a valid profile after initial Setup failure starts real monitoring in the same call', async () => {
  let available = false;
  const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, connected: [mic('one')],
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return available ? [{ id: '5', StreamName: 'one' }] : [];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.calls('VuMeter.Start').length, 0);
  available = true;
  await lab.panel(false);
  assert.deepEqual(lab.calls('VuMeter.Start').map(([p]) => p.ConnectorId), [5]);
  assert.equal(lab.run('typeof monitoringHandler'), 'function');
  await lab.run("handleCallStatus('0')");
  assert.equal(lab.calls('VuMeter.Stop').length, 1);
  assert.equal(lab.run('monitoringHandler'), undefined);
});

test('Remote Access retries transient reads without needing another call event', async () => {
  for (const active of [true, false]) {
    let reads = 0;
    const lab = runtime({ state: 'Combined Node1', intercept(path) {
      if (!path.endsWith('RemoteAccess.get')) return;
      if (++reads === 1) timeout();
      return { Session: [{ State: active ? 'Active' : 'Ended' }] };
    } });
    await lab.run("handleCallStatus('1')");
    assert.equal(reads, 2);
    assert.equal(lab.run('callActive'), !active);
    assert.equal(lab.calls('SAM.Setup').length, active ? 0 : 1);
    assert.doesNotMatch(lab.errors.join(), /sensitive/);
  }
});

test('hangup invalidates an in-flight Remote Access read and callbacks from the previous call', async () => {
  const delayed = deferred();
  let first = true;
  const lab = runtime({ state: 'Combined Node1', intercept(path) {
    if (path.endsWith('RemoteAccess.get') && first) return delayed.promise;
  } });
  const started = lab.run("handleCallStatus('1')");
  await new Promise(resolve => setImmediate(resolve));
  const ended = lab.run("handleCallStatus('0')");
  delayed.resolve({});
  await Promise.all([started, ended]);
  assert.equal(lab.calls('SAM.Setup').length, 0);
  first = false;
  await lab.run("handleCallStatus('1')");
  const stale = lab.run('monitoringHandler');
  await lab.run("handleCallStatus('0')");
  await lab.run("handleCallStatus('1')");
  const speak = () => stale({ Zone: { State: 'High' }, Assets: { Camera: { InputConnector: 2 } } });
  await speak();
  lab.elapse(4000);
  await speak();
  assert.equal(lab.calls('SetMainVideoSource').length, 1);
  assert.equal(lab.run('DWS_HOLD_TIME'), undefined);
});

test('rejected source and tracking changes restore the last camera mode on both control paths', async () => {
  for (const widget of [true, false]) {
    for (const command of ['SetMainVideoSource', 'SpeakerTrack.Set']) {
      let reject = false;
      const lab = runtime({ state: 'Combined Node1', intercept(path) {
        if (reject && path.endsWith(command)) { reject = false; return { status: 'Error' }; }
      } });
      await lab.run("registerLinkLocal = () => {}; init()");
      await lab.run("handleCallStatus('1')");
      reject = true;
      await lab.run("selectCameraMode('sxs', " + (widget ? "{WidgetId:'dws_incall_camera'}" : "{PanelId:'dws_fixed_sxs'}") + ")");
      assert.equal(lab.run('DWS_AUTOMODE_STATE'), 'On');
      assert.equal(lab.run('cameraMode'), 'auto');
      if (widget) assert.equal(lab.calls('Widget.SetValue').at(-1)[0].Value, 'auto');
      else assert.equal(lab.calls('Panel.Update').at(-1)[0].Location, 'CallControls');
      if (command === 'SpeakerTrack.Set') assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
    }
  }
});

test('native manual selection excludes the independent Node and ignores stale input events', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    for (const [state, allowed, excluded] of [['Combined Node1', 2, 3], ['Combined Node2', 3, 2]]) {
      let current = allowed;
      const lab = runtime({ state, three: true, config: { OS_MODE }, intercept(path, params) {
        if (path.endsWith('SetMainVideoSource')) current = simulatedSource(params);
        if (path.endsWith('MainVideoSource.get')) return String(current);
      } });
      await lab.run('registerLinkLocal = () => {}; init()');
      const select = lab.handlers['Status.Video.Input.MainVideoSource.on'];
      await select(allowed);
      await select(excluded);
      assert.equal(lab.calls('SetMainVideoSource').length, 0);
      current = excluded;
      await select(excluded);
      assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
      await lab.run("handleCallStatus('1')");
      await lab.run("selectCameraMode('sxs', { WidgetId: 'dws_incall_camera' })");
      current = excluded;
      await select(excluded);
      assert.deepEqual([...lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId], [1, allowed]);
    }
  }
});

test('Advanced Settings keeps anonymous and identified sessions separate throughout the interaction', async () => {
  for (const [owner, other] of [[undefined, 'second'], ['first', undefined]]) {
    const lab = await audioRoom();
    const click = (WidgetId, PeripheralId, Value) =>
      lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({ WidgetId, PeripheralId, Value, Type: 'released' });
    await click('dws_unlock', owner);
    const reply = PeripheralId => lab.handlers['Event.UserInterface.Message.TextInput.Response.on']({
      FeedbackId: lab.calls('TextInput.Display').at(-1)[0].FeedbackId, Text: lab.DWS.UNLOCK_PIN, PeripheralId,
    });
    await reply(other);
    assert.equal(lab.run('settingsSession.draft'), undefined);
    await reply(owner);
    await click('dws_adv_primary_delay', other, 'increment');
    await click('dws_adv_save', other);
    await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({ PageId: 'dws_adv_unlocked', PeripheralId: other });
    assert.equal(lab.calls('Macro.Save').length, 0);
    await click('dws_adv_primary_delay', owner, 'increment');
    await click('dws_adv_save', owner);
    assert.equal(lab.DWS.PRIMARY_DELAY, 1);
    assert.equal(lab.calls('Macro.Save').length, 1);
  }
});

test('Room Controls require panel contents and Split status readback before completion', async () => {
  for (const failed of ['Extensions.List', 'Widget.get']) {
    const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original), intercept(path) {
      if (path.endsWith(failed)) return { Panel: [{ PanelId: 'dws_controls', Location: 'ControlPanel' }] };
    } });
    await lab.confirm('Split');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.calls(failed).length, failed === 'Extensions.List' ? 6 : 3);
    assert.equal(lab.calls('Panel.Save').length, 2);
    assert.match(lab.calls('Panel.Save').at(-1)[1], /dws_recheck/);
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
  }
});

test('Advanced Settings round-trips installer fields and aliases across repeated saves', async () => {
  const config = { NODE1_PRESENTER: 'East', NODE2_PRESENTER: undefined, NODE1_ALIAS: 'West "A"\nRoom',
    EXTRA: { values: [false, 0, 'saved'] } };
  const lab = await audioRoom({ config });
  for (const enabled of [false, true]) {
    await lab.saveMode(enabled);
    const source = lab.calls('Macro.Save').at(-1)[1];
    const { default: result } = await import('data:text/javascript,' + encodeURIComponent(source));
    assert.equal(result.NODE1_PRESENTER, 'East');
    assert.ok('NODE2_PRESENTER' in result);
    assert.equal(result.NODE1_ALIAS, config.NODE1_ALIAS);
    assert.deepEqual(result.EXTRA, config.EXTRA);
    assert.equal(result.REINFORCEMENT, enabled ? 'On' : 'Off');
  }
});

test('an unchanged save retries failed delay and monitoring once without repeating successful work', async () => {
  let failing = false;
  const lab = await audioRoom({ state: 'Combined Node1', setup() { if (failing) timeout(); },
    intercept(path) { if (failing && path.endsWith('DelayMs.set')) return { status: 'Error' }; } });
  await lab.run("handleCallStatus('1')");
  await lab.unlock();
  await lab.widget('dws_adv_primary_delay', 'increment');
  await lab.widget('dws_adv_primary_high', 'increment');
  failing = true;
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.PRIMARY_DELAY, 1);
  assert.equal(lab.DWS.MICS_HIGH_PRI, 31);
  const writes = () => [lab.calls('DelayMs.set').length, lab.calls('SAM.Setup').length];
  const [delay, setup] = writes();
  failing = false;
  await lab.unlock();
  await lab.widget('dws_adv_save');
  assert.deepEqual(writes(), [delay + 10, setup + 1]);
  await lab.unlock();
  await lab.widget('dws_adv_save');
  assert.deepEqual(writes(), [delay + 10, setup + 1]);
});

test('failed microphone widget readback does not leave disabled sources in the monitoring profile', async () => {
  let fail = false;
  const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE: 'MTR' }, intercept(path) {
    if (fail && path.endsWith('Widget.get')) return [];
  } });
  await lab.run("handleCallStatus('1')");
  fail = true;
  await lab.callControl('audience', 'off');
  assert.deepEqual(Array.from(lab.calls('SAM.Setup').at(-1)[0].Zones, z => z.Label), ['PRESENTER USB']);
  assert.match(lab.errors.join(), /microphone controls/);
});

test('call cleanup restores the Primary camera even when Room Controls readback fails', async () => {
  let fail = false;
  const lab = runtime({ state: 'Combined Node1', intercept(path) {
    if (fail && path.endsWith('Extensions.List')) return {};
  } });
  await lab.run("registerLinkLocal = () => {}; init()");
  await lab.run("handleCallStatus('1')");
  fail = true;
  await lab.run("handleCallStatus('0')");
  assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
  assert.equal(lab.run('callActive'), false);
  assert.equal(lab.run('pendingCalls'), 0);
});

test('UI dispatch ignores malformed selection values and unrelated widgets', async () => {
  const lab = await audioRoom({ three: true });
  await lab.widget('dws_combine_node1', 'on');
  await lab.widget('dws_combine_node1', 'invalid');
  await lab.widget('unrelated', 'on');
  assert.equal(lab.run('selectedWorkspace()'), 'Combined Node1');
  assert.equal(lab.calls('Patch').length, 0);
});

test('N07 unverified checkpoints cannot authorize a switch write or Node Apply', async () => {
  for (const fault of ['missing', 'duplicate', 'wrong name', 'active', 'changed', 'rejected', 'error']) {
    for (const checkpoint of [1, 2]) {
      let body, reads = 0;
      const lab = runtime({ intercept(path, params, source) {
        if (path.endsWith('Macro.Save')) body = source;
        if (!path.endsWith('Macro.Get') || ++reads !== checkpoint) return;
        const record = { Name: 'DWS_State', Active: false, Content: body };
        if (fault === 'missing') return { Macro: [] };
        if (fault === 'duplicate') return { Macro: [record, record] };
        if (fault === 'wrong name') record.Name = 'DWS_Config';
        if (fault === 'active') record.Active = 'True';
        if (fault === 'changed') record.Content += ' ';
        if (fault === 'rejected') return Promise.reject(Error('unavailable'));
        return { status: fault === 'error' ? 'Error' : 'OK', Macro: record };
      } });
      await lab.confirm('Combine');
      assert.equal(reads, checkpoint);
      assert.equal(lab.calls('Macro.Save').length, checkpoint);
      assert.equal(lab.calls('Patch').length, checkpoint - 1);
      assert.equal(lab.sent('Apply').length, 0);
      assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
    }
  }
});

test('N07 invalid settings and recovery records are rejected before Save', async () => {
  const lab = runtime();
  for (const value of ['PRIMARY_DELAY: 291', 'MICS_HIGH_NODE1: 20', 'REINFORCEMENT_GAIN: -55', 'REINFORCEMENT: null']) {
    assert.equal(await lab.run('storage.saveConfiguration({ ...DWS, ' + value + ' })'), false);
  }
  for (const args of ["'Combined Node2'", "'Split', { step: 'Switch' }", "'Split', undefined, {}"]) {
    assert.equal((await lab.run('storage.setPrimaryState(' + args + ')')).ok, false);
  }
  assert.equal(lab.calls('Macro.Save').length, 0);
});

test('N07 unconfirmed settings remain unapplied', async () => {
  const lab = await audioRoom({ intercept(path) {
    if (path.endsWith('Macro.Get')) return { Macro: [] };
  } });
  await lab.unlock();
  await lab.widget(gainWidget, 'decrement');
  await lab.widget('dws_adv_save');
  assert.equal(lab.calls('Macro.Get').length, 1);
  assert.equal(lab.DWS.REINFORCEMENT_GAIN, -26);
});

test('N07 saved installation fields and settings survive a fresh Primary startup', async () => {
  for (const scenario of ['', 'three-way']) {
    const reviewed = { ...deploymentScenario(scenario), macroFiles: controlFiles };
    reviewed.settings.nodes[0].alias = 'Room "A"\\\n& café';
    const [primary] = roomPlan(reviewed, credentials);
    const files = new Map(primary.macros.map(file => [file.name.slice(0, -3), file.content]));
    const original = (await import('data:text/javascript,' + encodeURIComponent(files.get('DWS_Config')))).default;
    const lab = runtime({ config: original });
    const draft = { MICS_HIGH_PRI: 30, MICS_HIGH_NODE2: 30, REINFORCEMENT: original.REINFORCEMENT,
      PRIMARY_DELAY: 37, REINFORCEMENT_GAIN: -54, MICS_HIGH_NODE1: 99, AUTOMODE_DEFAULT: 'On' };
    assert.equal(await lab.run('storage.saveConfiguration(' + JSON.stringify(draft) + ')'), true);
    assert.equal(lab.DWS.PRIMARY_DELAY, 0);
    const [[{ Name }, source]] = lab.calls('Macro.Save');
    assert.equal(Name, 'DWS_Config');
    files.set(Name, source);
    assert.ok((await startEntry(0, files)).ready);
    const reloaded = (await import('data:text/javascript,' + encodeURIComponent(source))).default;
    assert.deepEqual(reloaded, { ...original, ...draft });
  }
});

test('generating state and configuration sources performs no device writes or live edits', async () => {
  const lab = runtime();
  const draft = lab.run('storage.configurationSource({ ...DWS, PRIMARY_DELAY: 37, REINFORCEMENT_GAIN: -26 })');
  const state = lab.run("storage.stateSource('Split', { step: 'Switch' })");
  const load = async text => (await import('data:text/javascript,' + encodeURIComponent(text))).default;
  assert.equal((await load(draft)).PRIMARY_DELAY, 37);
  assert.deepEqual(await load(state), { STATE: 'Split', PENDING: { step: 'Switch' } });
  assert.equal(lab.DWS.PRIMARY_DELAY, 0);
  assert.equal(lab.calls('Macro.Save').length, 0);
});

test('malformed input records cannot prove a mute or authorize a connector move', async () => {
  let inventory;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
    if (path.endsWith('LocalInput.get')) return inventory;
  } });
  await lab.run("handleCallStatus('1')");
  const writes = lab.calls('LocalInput.RemoveConnector').length;
  for (inventory of [[{ id: '1', Connector: [{}] }], [{ id: 1, Connector: null }], [{ id: 1 }, { id: '1' }]]) {
    await lab.callControl('audience', 'off');
    assert.equal(lab.run('audienceEnabled'), undefined);
    assert.equal(lab.calls('LocalInput.RemoveConnector').length, writes);
  }
  inventory = [{ id: '1', Connector: [{ Value: 'USBInterface.1' }] }];
  assert.equal(await lab.run('microphoneState(false)'), true);
});

test('malformed connector names cannot confirm Off or initiate a group change', async () => {
  let bad;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
    if (bad && path.endsWith('LocalInput.get')) return [{ id: '1', Connector: bad }];
  } });
  await lab.run("handleCallStatus('1')");
  const before = lab.calls('LocalInput.RemoveConnector').length;
  for (bad of [['Ethernet.1 '], ['ethernet.1'], ['Ethernet.01'], ['Ethernet.1', 'Ethernet.1'], [{ Value: 'USBInterface.1 ' }]]) {
    await lab.callControl('audience', 'off');
    assert.equal(lab.run('audienceEnabled'), undefined);
    assert.equal(lab.calls('LocalInput.RemoveConnector').length, before);
    assert.match(lab.errors.at(-1), /routing unknown/);
  }
});

test('unmute repairs both RoomOS labels after either visibility update repeatedly fails', async () => {
  for (const suffix of ['enabled', 'disabled']) {
    let reject = false;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path, p) {
      if (reject && path.endsWith('Panel.Update') && p.PanelId === control(lab, 'dws_wireless_' + suffix)) return { status: 'Error' };
    } });
    await lab.run("handleCallStatus('1')");
    await lab.panel(false);
    reject = true;
    await lab.panel(true);
    const panels = [...lab.panels.values()];
    assert.equal(lab.owner('USBInterface.1'), '416');
    assert.equal(panels.find(p => p.PanelId === control(lab, 'dws_wireless_disabled')).Location, 'Hidden');
    assert.equal(panels.find(p => p.PanelId === control(lab, 'dws_wireless_enabled')).Location, 'CallControls');
    assert.deepEqual(lab.errors, []);
  }
});

test('audience controls use the fixed presenter reservation through presenter link loss', async () => {
  const presenter = { ...mic('stationary'), ID: 'fixed' };
  const lab = await audioRoom({ state: 'Combined Node1', mic: 'stationary', connected: [presenter],
    intercept: path => path.endsWith('Connectors.Ethernet.get') ? [{ id: '3', StreamName: 'fixed' }] : undefined });
  await lab.run("handleCallStatus('1')");
  presenter.Status = 'LostConnection';
  await lab.callControl('audience', 'off');
  assert.equal(lab.owner('Ethernet.1'), undefined);
  assert.equal(lab.owner('Ethernet.3'), '1');
  assert.equal(lab.run('audienceEnabled'), false);
  await lab.callControl('audience', 'on');
  assert.equal(lab.owner('Ethernet.1'), '1');
  assert.equal(lab.calls('LocalInput.RemoveConnector').some(([p]) => p.ConnectorId === 3), false);
  assert.equal(lab.calls('Connectors.Ethernet.get').length, 1);
});

test('hangup cancels microphone writes waiting for input inventory', async () => {
  const hold = deferred();
  let delay = false;
  const lab = await audioRoom({ state: 'Combined Node1', before(path) {
    if (delay && path.endsWith('LocalInput.get')) {
      delay = false;
      return hold.promise;
    }
  } });
  await lab.run("handleCallStatus('1')");
  delay = true;
  const action = lab.callControl('audience', 'off');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delay, false);
  const end = lab.run("handleCallStatus('0')");
  hold.resolve();
  await Promise.all([action, end]);
  assert.equal(lab.calls('LocalInput.RemoveConnector').filter(([p]) => p.ConnectorType === 'Ethernet').length, 0);
});

test('startup remembers hangup even when the next call starts before panels finish', async () => {
  for (const immediate of [false, true]) {
    const hold = deferred();
    let first = true;
    const lab = runtime({ state: 'Combined Node1', primary: () => 1, intercept(path) {
      if (first && path.endsWith('DelayMs.set')) {
        first = false;
        return hold.promise;
      }
    } });
    lab.run('registerLinkLocal = () => {}');
    await lab.run('routeAudience(false)');
    await lab.run('routePresenter(false)');
    const startup = lab.run('init()');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(first, false);
    lab.run("handleCallStatus('0')");
    if (immediate) lab.run("handleCallStatus('1')");
    hold.resolve(saved);
    await startup;
    if (!immediate) await lab.run("handleCallStatus('1')");
    assert.equal(lab.run('preserveCallRouting'), false);
    assert.equal(lab.run('callActive && audienceEnabled && presenterEnabled'), true);
  }
});

test('stale and unscoped panel and widget events cannot control a later call', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE } });
    await lab.run("handleCallStatus('1')");
    const suffix = lab.run('callSuffix');
    const ids = lab.calls('Panel.Save').map(([p]) => p.PanelId).filter(id => id.endsWith(suffix));
    assert.equal(ids.length, OS_MODE === 'RoomOS' ? 8 : 1);
    await lab.run("handleCallStatus('0')");
    await lab.run("handleCallStatus('1')");
    assert.notEqual(lab.run('callSuffix'), suffix);
    assert.ok(ids.every(id => lab.calls('Panel.Remove').some(([p]) => p.PanelId === id)));
    const writes = lab.calls('SetMainVideoSource').length;
    for (const stale of [suffix, '']) {
      for (const id of ['dws_fixed_sxs', 'dws_wireless_enabled', 'dws_audience_enabled', 'dws_automation_enabled']) {
        await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: id + stale });
      }
      for (const id of ['audience', 'presenter', 'camera']) {
        await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
          WidgetId: 'dws_incall_' + id + stale, Type: 'changed', Value: id === 'camera' ? 'sxs' : 'off',
        });
      }
    }
    assert.equal(lab.calls('SetMainVideoSource').length, writes);
    assert.equal(lab.run('audienceEnabled && presenterEnabled'), true);
  }
});

test('startup and call entry check inherited camera sources without waiting for an event', async () => {
  for (const initial of ['2', 'Composed', '3', '4']) {
    let chosen = initial;
    const lab = runtime({ three: true, state: 'Combined Node2', primary: () => 1, intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) return chosen;
      if (path.endsWith('SetMainVideoSource')) chosen = String(params.ConnectorId);
    } });
    await lab.run('registerLinkLocal = () => {}; init()');
    assert.equal(chosen, ['2', 'Composed'].includes(initial) ? '1' : initial);
    await lab.run("handleCallStatus('0')");
    chosen = '2';
    await lab.run("handleCallStatus('1')");
    assert.equal(chosen, '1');
  }
});

test('partial Combine corrects an independent source and rejects later camera drift until Continue', async () => {
  let chosen = '3';
  const lab = runtime({ three: true, connected: [mic('one'), nav('nav1')], intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) return chosen;
    if (path.endsWith('SetMainVideoSource')) chosen = String(params.ConnectorId);
  } });
  lab.run("DWS_COMBINE_NODE1 = 'on'");
  await lab.confirm('Combine');
  assert.equal(chosen, '1');
  chosen = '3';
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(chosen, '3');
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(chosen, '1');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
  assert.equal(lab.sent('Apply').length, 1);
});

test('activity during PATCH stops Apply and preserves an unsent checkpoint for fresh readiness', async () => {
  let busy = false;
  const lab = runtime({ patch() { busy = true; return { StatusCode: 204 }; }, activity: () => idle(busy ? 1 : 0) });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
  assert.equal(lab.sent('Apply').length, 0);
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.sent('Prepare').length, 1);
  assert.equal(lab.sent('Apply').length, 0);
  busy = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.sent('Prepare').length, 2);
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal(lab.calls('Patch').length, 1);
});

test('a busy Node consumes Apply and remains locked alongside a completed Node', async () => {
  for (const kind of ['call', 'sharing']) {
    let busy = true;
    const lab = bothNodes({ nodeOptions: host => host.startsWith('node2') ? {
      primary: () => busy && kind === 'call' ? '1' : '0',
      presentation: () => ({ Mode: 'Off', LocalInstance: [{ SendingMode: busy && kind === 'sharing' ? 'LocalRemote' : 'Off' }] }),
    } : {} });
    await lab.confirm('Combine');
    const peer = lab.peers.get('node2.example');
    assert.match(peer.status(), /^DWS4:Busy:Combine:/);
    assert.equal(peer.calls('Macro.Save').length, 0);
    assert.equal((await readState(lab)).PENDING.step, 'Nodes');
    busy = false;
    await peer.message(peer.status().replace(':Busy:', ':Apply:'));
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.match(lab.calls('Prompt.Display').at(-1)[0].Text, /Node 1 Applied, Node 2 Busy/);
    assert.equal(peer.run('CUR_STATE'), 'Split');
    assert.equal(lab.sent('Apply').length, 2);
    assert.equal(lab.sent('Prepare').length, 2);
    assert.equal(lab.calls('Patch').length, 1);
  }
});

test('Split still checks Node activity twice before changing routing without a separate alert', async () => {
  let checks;
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original),
    post() { checks = 0; return accepted; },
    nodeOptions: () => ({ primary: () => checks !== undefined && ++checks >= 2 ? '1' : '0' }) });
  await lab.confirm('Split');
  const peer = lab.peers.get('node1.example');
  assert.match(peer.status(), /^DWS4:Busy:Split:/);
  assert.equal(peer.calls('Prompt.Display').length, 0);
  assert.equal(peer.run('CUR_STATE'), 'Combined');
  assert.equal(peer.calls('Macro.Save').length, 0);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
});

test('an unset widget requires a readable inventory before absence proves success', async () => {
  for (const records of [{ status: 'Error' }, null, {}, [{ WidgetId: 'x', Value: false }], [null]]) {
    const lab = runtime({ intercept(path) { if (path.endsWith('Widget.get')) return records; } });
    await assert.rejects(lab.run("ui.setWidget({ WidgetId: 'x' })"), /unconfirmed/);
    assert.equal(lab.calls('Widget.get').length, 3);
    assert.equal(lab.calls('Widget.UnsetValue').length, 1);
  }
  for (const records of [[], { WidgetId: 'x' }, [{ WidgetId: 'y', Value: 'on' }]]) {
    const lab = runtime({ intercept(path) { if (path.endsWith('Widget.get')) return records; } });
    await lab.run("ui.setWidget({ WidgetId: 'x' })");
  }
});

test('failed state persistence replaces staged controls with Check Again for either direction', async () => {
  for (const action of ['Combine', 'Split']) {
    const splitting = action === 'Split';
    const state = splitting ? 'Combined Node1' : 'Split';
    const lab = runtime({ state, connected: splitting ? [] : [mic('one'), nav('nav1')],
      get: () => snapshot(splitting ? original : target),
      save: (_, body) => body.includes('"finalizing":true') ? { status: 'Error' } : saved });
    await lab.confirm(action);
    await lab.tick();
    assert.equal(lab.run('DWS_CUR_STATE'), state);
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.match(lab.calls('Panel.Save')[0][1], /<Location>Hidden/);
    assert.match(lab.calls('Panel.Save').at(-1)[1], /dws_recheck/);
    assert.equal(lab.calls('Panel.Update').length, 0);
  }
});

test('a failed reveal repairs Room Controls without repeating a completed transition', async () => {
  const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path) {
    if (path.endsWith('Panel.Update')) return { status: 'Error' };
  } });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), undefined);
  assert.equal((await readState(lab)).STATE, 'Combined Node1');
  assert.match(lab.calls('Panel.Save').at(-1)[1], /<Location>ControlPanel/);
  assert.equal(lab.sent('Apply').length, 1);
});

test('disabled or unverified groups cannot move the camera through stale SAM callbacks', async () => {
  const lab = await cameraRoom('Combined Node1');
  const emit = lab.run('monitoringHandler');
  for (const state of ['false', 'undefined']) {
    lab.run('presenterEnabled = audienceEnabled = ' + state);
    for (let i = 0; i < 2; i++) {
      await emit({ Zone: { State: 'High', Label: 'PRESENTER USB' } });
      await emit({ Zone: { State: 'High', Label: 'NODE 1 ROOM' }, Assets: { Camera: { InputConnector: 2 } } });
      lab.elapse(4000);
    }
  }
  assert.equal(lab.run('DWS_HOLD_TIME'), undefined);
  assert.equal(lab.calls('SetMainVideoSource').length, 0);
});

test('a returning microphone resumes only the current profile after a failed live replacement', async () => {
  const devices = [mic('one')];
  const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, connected: devices,
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'one' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  devices[0].Status = 'LostConnection';
  const event = 'Status.Peripherals.ConnectedDevice.on';
  lab.handlers[event](devices[0]);
  await lab.panel(false);
  assert.equal(lab.run('monitoringPending'), true);
  assert.equal(lab.calls('VuMeter.Stop').length, 2);
  const retry = lab.handlers[event];
  await retry(mic('unrelated'));
  assert.equal(lab.calls('VuMeter.Start').length, 2);
  devices[0].Status = 'Connected';
  await retry(devices[0]);
  assert.equal(lab.run('monitoringPending'), false);
  assert.deepEqual(lab.calls('VuMeter.Start').map(([p]) => p.ConnectorType), ['Ethernet', 'USBMicrophone', 'Ethernet']);
  await lab.run("handleCallStatus('0')");
  await retry(devices[0]);
  assert.equal(lab.calls('VuMeter.Start').length, 3);
});

test('presenter and remaining audience checks reject duplicate or malformed Ethernet identities', async () => {
  const device = { ...mic('primary'), ID: 'fixed' };
  const stream = { id: '2', StreamName: 'fixed' };
  for (const [devices, streams] of [
    [[device, device], [stream]], [[device], [stream, { ...stream, id: '3' }]],
    [[device], [stream, { ...stream, StreamName: 'other' }]], [[device], [{ ...stream, id: '02' }]],
  ]) {
    const lab = runtime({ connected: devices, config: { PRESENTER_MIC: 'primary', PRIMARY_MICS: ['primary'] },
      intercept(path) { if (path.endsWith('Connectors.Ethernet.get')) return streams; } });
    await assert.rejects(lab.run('ethernetPresenter()'));
    lab.DWS.PRESENTER_MIC = 'missing';
    await assert.rejects(lab.run('verifyRemainingAudience()'));
  }
});

test('microphone requests require a named group, boolean selection and known control origin', async () => {
  const lab = await audioRoom({ state: 'Combined Node1' });
  await lab.run("handleCallStatus('1')");
  const changes = lab.calls('LocalInput.RemoveConnector').length;
  for (const invalid of [{ group: 'other' }, { enabled: 'off' }, { origin: 'other' }]) {
    const request = { group: 'audience', enabled: false, origin: 'panel', ...invalid };
    await lab.run('setMicrophone(' + JSON.stringify(request) + ')');
  }
  assert.equal(lab.calls('LocalInput.RemoveConnector').length, changes);
  assert.equal(lab.run('audienceEnabled && presenterEnabled'), true);
});

test('hangup removes the current call controls when the extension list is unavailable', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    let offline = false;
    const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE }, intercept(path) {
      if (offline && path.endsWith('Extensions.List')) return { status: 'Error' };
    } });
    await lab.run("handleCallStatus('1')");
    const suffix = lab.run('callSuffix');
    const panels = lab.calls('Panel.Save').filter(([p]) => p.PanelId.endsWith(suffix));
    assert.equal(panels.length, OS_MODE === 'RoomOS' ? 8 : 1);
    for (const [, xml] of panels) {
      for (const [, id] of xml.matchAll(/<WidgetId>([^<]+)/g)) assert.ok(id.endsWith(suffix));
    }
    offline = true;
    await lab.run("handleCallStatus('0')");
    assert.deepEqual(lab.calls('Panel.Remove').map(([p]) => p.PanelId).sort(), panels.map(([p]) => p.PanelId).sort());
  }
});

test('a late composition during final audio or camera readback invalidates partial Combine', async () => {
  for (const suffix of ['LocalInput.get', 'MainVideoSource.get']) {
    let change = true;
    const lab = runtime({ three: true, connected: [mic('one'), nav('nav1')], intercept(path) {
      if (change && path.endsWith(suffix) && lab.phase() === 'VerifyingPrimary') {
        change = false;
        lab.handlers['Status.Video.Input.MainVideoSource.on']('Composed');
      }
    } });
    await lab.run('registerLinkLocal = () => {}; init()');
    lab.run("DWS_COMBINE_NODE1 = 'on'");
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    await lab.respond(lab.run('activeTransition.checkId'));
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal((await readState(lab)).STATE, 'Combined Node1');
    assert.equal(lab.sent('Apply').length, 1);
  }
});

test('activity during Apply or the Primary checkpoint prevents Primary routing until idle Continue', async () => {
  for (const when of ['Apply', 'checkpoint', 'progress']) {
    let busy = false, first = true;
    const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original),
      post() { busy = when === 'Apply'; return accepted; },
      save(_, body) { if (when === 'checkpoint' && body.includes('"step":"Primary"')) busy = true; return saved; },
      intercept(path, p) {
        if (first && when === 'progress' && path.endsWith('Prompt.Display') && p.Text === 'Setting Audio and Video Configuration') {
          busy = true;
          first = false;
        }
      },
      presentation: () => ({ Mode: 'Off', LocalInstance: [{ SendingMode: busy ? 'LocalOnly' : 'Off' }] }),
    });
    await lab.confirm('Split');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    for (const path of ['SetMainVideoSource', 'DelayMs.set', 'LocalOutput.AddConnector']) {
      assert.equal(lab.calls(path).length, 0);
    }
    busy = false;
    await lab.respond(lab.run('activeTransition.checkId'));
    await lab.respond(lab.run('activeTransition.checkId'));
    await lab.tick();
    assert.equal((await readState(lab)).STATE, 'Split');
    assert.equal(lab.sent('Apply').length, 1);
    assert.equal(lab.calls('Patch').length, 1);
  }
});

test('paused Split keeps only the Primary and verified presenter accessible during a call', async () => {
  let source = '1', available = true;
  const lab = runtime({ three: true, state: 'Combined Node1', get: () => snapshot(original), remote: () => [],
    intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) source = String(params.ConnectorId);
      if (path.endsWith('PresenterTrack.Availability.get')) return available ? 'Available' : 'Off';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
    } });
  await lab.run('registerLinkLocal = () => {}; init()');
  await lab.confirm('Split');
  await lab.tick(241000);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  for (const value of ['2', '3', '5', 'Composed', '4']) {
    source = value;
    await lab.handlers['Status.Video.Input.MainVideoSource.on'](source);
    assert.equal(source, value === '4' ? '4' : '1');
  }
  available = false;
  await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Off');
  assert.equal(source, '1');
  source = '2';
  await lab.run("handleCallStatus('1')");
  assert.equal(source, '1');
  const changes = lab.calls('SetMainVideoSource').length;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.calls('SetMainVideoSource').length, changes);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(lab.sent('Apply').length, 1);
});

test('a Busy receipt does not defer camera isolation on Primary restart', async () => {
  const lab = runtime({ three: true, nodeOptions: () => ({ primary: () => 1 }) });
  lab.run("DWS_COMBINE_NODE1 = 'on'");
  await lab.confirm('Combine');
  let source = '3';
  const next = await restart(lab, { three: true, primary: () => 1, intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) source = String(params.ConnectorId);
  } });
  assert.equal(source, '1');
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('Post').length, 0);
  assert.equal(next.calls('Patch').length, 0);
});

test('Busy after the snapshot never restores obsolete settings and survives Node restart', async () => {
  let busy = false;
  const peer = runtime({ secondary: true, primary: () => busy ? 1 : 0, save() { busy = true; return saved; } });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.match(peer.status(), /^DWS4:Busy:/);
  const nodeConfig = await readState(peer);
  assert.equal(nodeConfig.SPLIT_SETTINGS, undefined);
  const next = runtime({ secondary: true, nodeConfig, primary: () => busy ? 1 : 0 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(next.calls('Matrix.Reset').length, 0);
  busy = false;
  await next.tick();
  await next.run('startup');
  assert.equal(next.status(), peer.status());
  assert.equal(next.calls('Audio.Volume.Set').length, 0);
  assert.equal(next.calls('Connector.3.PresentationSelection.set').length, 0);
});

test('interrupted Node recovery waits through unreadable status, calls and sharing before automatic restoration', async () => {
  const peer = runtime({ secondary: true });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  const nodeConfig = await readState(peer, 1);
  let activity = 'unknown';
  const next = runtime({ secondary: true, nodeConfig,
    intercept: path => path.endsWith('Audio.Volume.get') ? '70' : undefined,
    primary: () => activity === 'unknown' ? timeout() : activity === 'call' ? 1 : 0,
    presentation: () => ({ Mode: activity === 'share' ? 'Sending' : 'Off' }),
  });
  for (const state of ['call', 'share', 'idle']) {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(next.calls('set').length, 0);
    assert.equal(next.calls('Audio.Volume.Set').length, 0);
    assert.equal(next.calls('Macro.Save').length, 0);
    activity = state;
    await next.tick();
  }
  await next.run('startup');
  assert.equal(next.calls('Audio.Volume.Set').length, 1);
  assert.equal((await readState(next)).SPLIT_SETTINGS, undefined);
});

test('a return during SAM inventory and lagging stream status recover with bounded retries', async () => {
  const devices = [mic('one')];
  const hold = deferred();
  let delayed = false;
  let ready = true;
  const stream = [{ id: '2', StreamName: 'one' }];
  const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, connected: () => structuredClone(devices),
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return delayed ? hold.promise : ready ? stream : [];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  const event = 'Status.Peripherals.ConnectedDevice.on';
  devices[0].Status = 'LostConnection';
  lab.handlers[event](devices[0]);
  delayed = true;
  const change = lab.panel(false);
  await new Promise(resolve => setImmediate(resolve));
  devices[0].Status = 'Connected';
  const retry = lab.handlers[event](devices[0]);
  ready = delayed = false;
  hold.resolve(stream);
  await Promise.all([change, retry]);
  assert.equal(lab.run('monitoringPending'), true);
  ready = true;
  await lab.tick();
  assert.equal(lab.run('monitoringPending'), false);
  assert.equal(lab.calls('VuMeter.Start').length, 3);
  assert.equal(lab.timers.size, 0);
});

test('monitoring retries stop after three polls and are cancelled on hangup', async () => {
  const lab = await audioRoom({ state: 'Combined Node1', setup: timeout });
  await lab.run("handleCallStatus('1')");
  for (let i = 0; i < 3; i++) await lab.tick();
  assert.equal(lab.timers.size, 0);
  assert.equal(lab.calls('SAM.Setup').length, 4);
  await lab.panel(false);
  assert.equal(lab.timers.size, 1);
  await lab.run("handleCallStatus('0')");
  assert.equal(lab.timers.size, 0);
});

test('missing fixed presenter at call entry preserves audience monitoring until its return', async () => {
  const devices = [mic('one'), mic('pres')];
  const lab = await audioRoom({ state: 'Combined Node1', mic: 'pres', realSAM: true, connected: devices,
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'one' }, { id: '4', StreamName: 'pres' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  await lab.run("handleCallStatus('0')");
  devices[1].Status = 'LostConnection';
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.run('monitoringStarted && !monitoringPending'), true);
  assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM']);
  devices[1].Status = 'Connected';
  await lab.tick();
  assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM', 'PRESENTER ETHERNET']);
  assert.equal(lab.timers.size, 0);
});

test('reinforcement reads back ignored writes before moving the presenter or reporting success', async () => {
  for (const command of ['ConnectInput', 'UpdateInputGain', 'Mute', 'LocalInput.Update']) {
    let ignore = false;
    const lab = await audioRoom({ mode: command === 'ConnectInput' ? 'Off' : 'On', intercept(path) {
      if (ignore && path.endsWith(command === 'Mute' ? 'LocalInput.Update' : command)) return saved;
    } });
    if (command === 'ConnectInput') lab.speaker.Input = [];
    if (command === 'LocalInput.Update') lab.inputs[1].Direct = 'Off';
    ignore = true;
    if (command === 'UpdateInputGain') {
      await lab.unlock();
      await lab.widget(gainWidget, 'increment');
      await lab.widget('dws_adv_save');
      assert.equal(lab.speaker.Input[0].Gain, -26);
    } else await lab.saveMode(command !== 'Mute');
    if (command === 'ConnectInput') assert.equal(lab.owner('USBInterface.1'), '1');
    assert.match(lab.errors.join(), /Settings saved, but presenter reinforcement/);
    assert.doesNotMatch(lab.calls('Alert.Display').at(-1)[0].Text, /changes have been saved/);
    ignore = false;
    await lab.unlock();
    await lab.widget('dws_adv_save');
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /changes have been saved/);
    assert.equal(lab.owner('USBInterface.1'), command === 'Mute' ? '1' : '416');
  }
});

test('call restoration reports unknown audience ownership on both control paths and excludes the zone', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE } });
    lab.inputs[0].Connector.splice(1, 1);
    lab.inputs.push({ id: '75', Connector: ['Ethernet.2'] });
    await lab.run("handleCallStatus('1')");
    assert.equal(lab.run('audienceEnabled'), undefined);
    assert.equal(lab.owner('Ethernet.2'), '75');
    assert.deepEqual(Array.from(lab.calls('SAM.Setup').at(-1)[0].Zones, z => z.Label), ['PRESENTER USB']);
    assert.match(lab.errors.join(), /routing unknown/);
    if (OS_MODE === 'RoomOS') {
      const buttons = [...lab.panels.values()].filter(p => p.PanelId.startsWith('dws_audience_'));
      assert.equal(buttons.length, 2);
      assert.ok(buttons.every(p => p.Location === 'Hidden'));
    } else assert.ok(lab.calls('Widget.UnsetValue').some(([p]) => p.WidgetId === control(lab, 'dws_incall_audience')));
    await lab.run("handleCallStatus('0')");
    assert.equal(lab.run('audienceEnabled'), undefined);
  }
});

test('delayed camera visibility retries cannot modify another call or a newer selection', async () => {
  for (const hangup of [true, false]) {
    const hold = deferred();
    let delay = true;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
      if (delay && path.endsWith('Panel.Update') && params.PanelId.startsWith('dws_automation_')) {
        delay = false;
        return hold.promise;
      }
    } });
    await lab.run("handleCallStatus('1')");
    const old = lab.run("selectCameraMode('sxs', { PanelId: 'fixed' })");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(delay, false);
    if (hangup) {
      await lab.run("handleCallStatus('0')");
      await lab.run("handleCallStatus('1')");
    } else await lab.run("selectCameraMode('auto', { PanelId: 'auto' })");
    const writes = lab.calls('Panel.Update').length;
    hold.resolve({ status: 'Error' });
    await old;
    assert.equal(lab.calls('Panel.Update').length, writes);
    const buttons = [...lab.panels.values()];
    assert.equal(buttons.find(p => p.PanelId === control(lab, 'dws_automation_enabled')).Location, 'CallControls');
    assert.equal(lab.run('cameraMode'), 'auto');
  }
});

test('rapid spinner events retain the full draft and obsolete feedback cannot lock a later session', async () => {
  const hold = deferred();
  let delay = false;
  const lab = await audioRoom({ intercept(path) {
    if (delay && path.endsWith('Widget.get')) { delay = false; return hold.promise; }
  } });
  const increment = () => lab.widget('dws_adv_primary_delay', 'increment');
  await lab.unlock();
  await Promise.all([increment(), increment(), lab.widget(gainWidget, 'decrement')]);
  assert.equal(lab.run('settingsSession.draft.PRIMARY_DELAY'), 2);
  assert.equal(displayedGain(lab), '-27');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.PRIMARY_DELAY, 2);
  assert.equal(lab.DWS.REINFORCEMENT_GAIN, -27);
  await lab.unlock();
  delay = true;
  const previous = increment();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delay, false);
  await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({ PageId: 'dws_adv_unlocked', PeripheralId: 'controller' });
  await lab.unlock();
  hold.resolve([]);
  await previous;
  assert.equal(lab.run('settingsSession.draft.PRIMARY_DELAY'), 2);
});

test('Primary, Node and remote XML agree on the same availability evidence', async () => {
  for (const [calls, mode, local, expected] of [
    [0, 'Off', [], 'idle'], ['0', 'Off', ['Off', 'Off'], 'idle'], [1, 'Off', [], 'busy'],
    [0, 'Sending', [], 'busy'], [0, 'Off', ['Off', 'LocalOnly'], 'busy'],
    [0, 'Off', ['LocalRemote'], 'busy'], ['', 'Off', [], 'unknown'],
    ['invalid', 'Off', [], 'unknown'], [0, '', [], 'unknown'], [0, 'Off', [''], 'unknown'],
  ]) {
    const instances = local.map(SendingMode => ({ SendingMode }));
    const options = { primary: () => calls, presentation: () => ({ Mode: mode, LocalInstance: instances }) };
    const primary = runtime(options);
    const node = runtime({ ...options, secondary: true });
    const xml = idle(calls, mode, local.map(value =>
      '<LocalInstance><SendingMode>' + value + '</SendingMode></LocalInstance>').join('')).Body;
    assert.equal(await primary.run('localActivity()'), expected);
    assert.equal(await node.run('localActivity()'), expected);
    assert.equal(primary.run('communication.parseActivity(' + JSON.stringify(xml) + ', ' + JSON.stringify(xml) + ')'), expected);
  }
  for (const secondary of [false, true]) {
    const lab = runtime({ secondary, presentation: timeout });
    assert.equal(await lab.run('localActivity()'), 'unknown');
  }
});

test('Core and SAM cannot select a disconnected speaker from a silent neighbor in the same zone', async () => {
  const devices = [mic('one'), mic('second')];
  const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, connected: devices,
    config: { NODE1_MICS: ['one', 'second'] },
    intercept(path) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'one' }, { id: '3', StreamName: 'second' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  const sample = async (id, VuMeter) => {
    for (let i = 0; i < 4; i++) {
      lab.handlers['Event.Audio.Input.Connectors.Ethernet.on']({ id, SubId: [{ id: '1', VuMeter }] });
    }
    await new Promise(resolve => setImmediate(resolve));
  };
  await sample(2, 70);
  devices[0].Status = 'LostConnection';
  lab.handlers['Status.Peripherals.ConnectedDevice.on'](devices[0]);
  lab.elapse(3300);
  await sample(3, 0);
  assert.equal(lab.calls('SetMainVideoSource').length, 0);
  await sample(3, 70);
  assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 2);
  await lab.run("handleCallStatus('0')");
  assert.equal(lab.timers.size, 0);
});

test('a failed pending camera correction blocks switch delivery across both topologies', async () => {
  for (const three of [false, true]) {
    const lab = runtime({ three, intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return '2';
      if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
    } });
    if (three) lab.run("DWS_COMBINE_NODE2 = 'on'");
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.sent('Apply').length, 0);
    assert.equal(lab.calls('SetMainVideoSource').length, 3);
    assert.equal((await readState(lab)).PENDING.step, 'Switch');
  }
});


test('Continue cannot renew readiness while the pending camera remains unverified after restart', async () => {
  const lab = runtime({ get: timeout });
  await lab.confirm('Combine');
  let source = '2';
  const next = await restart(lab, { get: () => snapshot(target), intercept(path) {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
  } });
  assert.equal(next.phase(), 'ReadyToContinue');
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('Post').length, 0);
  const writes = next.calls('SetMainVideoSource').length;
  source = '1';
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.calls('SetMainVideoSource').length, writes);
  assert.equal(next.phase(), 'ReadyToContinue');
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.sent('Apply').length, 1);
  assert.equal(next.calls('Patch').length, 0);
});


test('first presenter connection after call entry recovers verified audience routing without changing mute', async () => {
  for (const muted of [false, true]) {
    const devices = [mic('one')];
    const lab = await audioRoom({ state: 'Combined Node1', mic: 'pres', realSAM: true, connected: devices,
      intercept(path) {
        if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'one' }, { id: '4', StreamName: 'pres' }];
        if (path.endsWith('Activity.get')) return 'True';
        if (path.includes('.VuMeter.')) return saved;
      },
    });
    if (muted) lab.inputs[0].Connector = ['Ethernet.4'];
    await lab.run("handleCallStatus('1')");
    assert.equal(lab.run('audienceEnabled'), undefined);
    devices.push(mic('pres'));
    await lab.tick();
    assert.equal(lab.run('audienceEnabled'), !muted);
    const zones = Array.from(lab.run('SAM.List()'), z => z.Label);
    assert.deepEqual(zones, muted ? ['PRESENTER ETHERNET'] : ['NODE 1 ROOM', 'PRESENTER ETHERNET']);
    assert.equal(lab.calls('LocalInput.AddConnector').length, 0);
    assert.equal(lab.timers.size, 0);
  }
});


test('simultaneous subscribers receive the same event and can unsubscribe independently', async () => {
  const lab = runtime();
  const path = 'Status.Peripherals.ConnectedDevice.on';
  lab.run(`const seen = [];
    const first = xapi.Status.Peripherals.ConnectedDevice.on(() => seen.push(1));
    const second = xapi.Status.Peripherals.ConnectedDevice.on(() => seen.push(2));`);
  assert.equal(lab.listenerCount(path), 2);
  await lab.handlers[path](mic('one'));
  lab.run('first()');
  await lab.handlers[path](mic('one'));
  lab.run('second()');
  assert.deepEqual([...lab.run('seen')], [1, 2, 2]);
  assert.equal(lab.listenerCount(path), 0);
  assert.equal(lab.handlers[path], undefined);
});


test('manual time orders simultaneous deadlines, nested retries and cancellation', async () => {
  const lab = runtime({ manualClock: true });
  lab.run(`const times = [];
    setTimeout(() => times.push(Date.now()), 3000);
    const cancelled = setTimeout(() => times.push('cancelled'), 500);
    setTimeout(async () => {
      times.push(Date.now());
      await Promise.resolve();
      clearTimeout(cancelled);
      setTimeout(() => times.push(Date.now()), 150);
    }, 150);
    setTimeout(() => times.push('same'), 150);`);
  await lab.advance(149);
  assert.deepEqual([...lab.run('times')], []);
  await lab.advance(2851);
  assert.deepEqual([...lab.run('times')], [150, 'same', 300, 3000]);
  assert.equal(lab.timers.size, 0);
});


test('a delayed source read enforces committed membership after panel reveal', async () => {
  for (const split of [false, true]) {
    const read = deferred();
    let source = '1', guard, delay = false;
    const lab = runtime({ three: true, state: split ? 'Combined Node1' : 'Split',
      connected: split ? [] : [mic('one'), nav('nav1')], get: () => snapshot(split ? original : target),
      intercept(path, params) {
        if (path.endsWith('Panel.Update') && params.Location === 'ControlPanel') {
          source = split ? '2' : '3';
          delay = true;
          guard = lab.run('guardManualSource(' + source + ')');
        }
        if (path.endsWith('MainVideoSource.get')) {
          if (!delay) return source;
          delay = false;
          return read.promise;
        }
        if (path.endsWith('SetMainVideoSource')) source = String(params.ConnectorId);
      },
    });
    lab.run("DWS_COMBINE_NODE1 = 'on'");
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    assert.equal(lab.phase(), undefined);
    assert.ok(guard);
    assert.equal(source, '1');
    read.resolve(split ? '2' : '3');
    await guard;
    assert.equal(source, '1');
  }
});


test('a failed camera correction during availability or between PATCH attempts stops delivery', async () => {
  for (const retry of [false, true]) {
    let source = '1';
    const drift = () => {
      source = '2';
      lab.run("guardManualSource('2')");
    };
    const lab = runtime({
      activity() {
        if (!retry && lab.phase() === 'Revalidating') drift();
        return idle();
      },
      patch: timeout,
      get() { drift(); return snapshot(original); },
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.calls('Patch').length, retry ? 1 : 0);
    assert.equal(lab.sent('Apply').length, 0);
  }
});


test('pending Combine excludes a destination Node source until persistence completes', async () => {
  for (const when of ['delivery', 'verification', 'save']) {
    let source = '1';
    const lab = runtime({ connected: [mic('one'), nav('nav1')],
      save(_, body) {
        if (when === 'save' && lab.phase() === 'Completing') {
          source = '2';
          lab.run("guardManualSource('2')");
        }
        return saved;
      },
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) {
          if ((when === 'delivery' && lab.phase() === 'CheckingNodes') ||
              (when === 'verification' && lab.phase() === 'VerifyingPrimary')) source = '2';
          return source;
        }
        if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    await lab.confirm('Combine');
    if (when !== 'delivery') await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.sent('Apply').length, when === 'delivery' ? 0 : 1);
    assert.equal((await readState(lab)).PENDING.step, when === 'delivery' ? 'Switch' : 'Primary');
  }
});


test('late sharing or Node activity during final inventory blocks persistence until idle Continue', async () => {
  for (const node of [true, false]) {
    let busy = false, first = true;
    const lab = runtime({ connected: [mic('one'), nav('nav1')],
      activity: () => idle(node && busy ? 1 : 0),
      presentation: () => ({ Mode: !node && busy ? 'Sending' : 'Off' }),
      readXML(params) {
        if (first && lab.phase() === 'CheckingNodes' && params.Url.endsWith('/Status/Peripherals')) {
          busy = true;
          first = false;
        }
      },
    });
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal((await readState(lab)).PENDING.step, 'Primary');
    busy = false;
    await lab.respond(lab.run('activeTransition.checkId'));
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal((await readState(lab)).STATE, 'Combined Node1');
    assert.equal(lab.sent('Apply').length, 1);
  }
});


test('Split restores the latest settings when a user changes them between Prepare and Apply', async () => {
  let changed = false;
  const peer = runtime({ secondary: true, intercept(path) {
    if (!changed) return;
    if (path.endsWith('Audio.Volume.get')) return '24';
    if (path.endsWith('Standby.Control.get')) return 'Off';
    if (path.endsWith('Halfwake.Mode.get')) return 'Manual';
    if (path.endsWith('Connector.4.PresentationSelection.get')) return 'Desktop';
    if (path.endsWith('Ultrasound.MaxVolume.get')) return '46';
  } });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  changed = true;
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  await peer.message('DWS4:Prepare:Split:11_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.match(peer.status(), /^DWS4:Applied:Split/);
  assert.equal(peer.calls('Audio.Volume.Set').at(-1)[0].Level, 24);
  assert.equal(peer.calls('Standby.Control.set').at(-1)[0], 'Off');
  assert.equal(peer.calls('Halfwake.Mode.set').at(-1)[0], 'Manual');
  assert.equal(peer.calls('Connector.4.PresentationSelection.set').at(-1)[0], 'Desktop');
  assert.equal(peer.calls('Ultrasound.MaxVolume.set').at(-1)[0], '46');
});


async function ethernetCall(devices, intercept) {
  const lab = await audioRoom({ state: 'Combined Node1', mic: 'pres', realSAM: true, connected: devices,
    intercept(path, params) {
      if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '2', StreamName: 'one' }, { id: '4', StreamName: 'pres' }];
      if (path.endsWith('Activity.get')) return 'True';
      if (path.includes('.VuMeter.')) return saved;
      return intercept?.(path, params);
    },
  });
  await lab.run("handleCallStatus('1')");
  return lab;
}

test('audience monitoring survives a profile rebuild after mid-call presenter loss', async () => {
  for (const settings of [true, false]) {
    const devices = [mic('one'), mic('pres')];
    const lab = await ethernetCall(devices);
    const path = 'Status.Peripherals.ConnectedDevice.on';
    devices[1].Status = 'LostConnection';
    await lab.handlers[path](devices[1]);
    if (settings) {
      await lab.unlock();
      await lab.widget('dws_adv_node1_high', 'increment');
      await lab.widget('dws_adv_save');
    } else {
      await lab.callControl('audience', 'off');
      await lab.callControl('audience', 'on');
    }
    for (let i = 0; i < 3; i++) await lab.tick();
    assert.equal(lab.run('monitoringPending'), false);
    assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM']);
    assert.equal(lab.listenerCount(path), 2);
    devices[1].Status = 'Connected';
    await lab.handlers[path](devices[1]);
    assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM', 'PRESENTER ETHERNET']);
    assert.equal(lab.listenerCount(path), 1);
    await lab.run("handleCallStatus('0')");
    assert.equal(lab.listenerCount(path), 0);
  }
});


test('first presenter return retries an independent audience read without unmuting either group', async () => {
  const devices = [mic('one')];
  let reads = 0;
  const lab = await ethernetCall(devices, path => {
    if (devices.length === 2 && path.endsWith('LocalInput.get') && ++reads === 2) return timeout();
  });
  devices.push(mic('pres'));
  await lab.tick();
  assert.equal(lab.run('audienceEnabled'), undefined);
  assert.equal(lab.run('presenterEnabled'), true);
  assert.equal(lab.timers.size, 1);
  await lab.tick();
  assert.equal(lab.run('audienceEnabled'), true);
  assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM', 'PRESENTER ETHERNET']);
  assert.equal(lab.timers.size, 0);
  assert.equal(lab.calls('LocalInput.AddConnector').length, 0);
});


test('presenter loss while tracking is in flight invalidates the pending camera selection', async () => {
  const devices = [mic('one'), mic('pres')];
  const tracking = deferred();
  let delay = false;
  const lab = await ethernetCall(devices, path => {
    if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
    if (path.endsWith('PresenterTrack.PresenterDetected.get')) return 'True';
    if (path.endsWith('PresenterTrack.Connector.get')) return '4';
    if (delay && path.endsWith('PresenterTrack.Set')) return tracking.promise;
  });
  const speak = async () => {
    for (let i = 0; i < 4; i++) {
      lab.handlers['Event.Audio.Input.Connectors.Ethernet.on']({ id: 4, SubId: [{ id: '1', VuMeter: 70 }] });
    }
    await new Promise(resolve => setImmediate(resolve));
  };
  await speak();
  lab.elapse(3500);
  delay = true;
  await speak();
  assert.equal(lab.calls('PresenterTrack.Set').length, 2);
  devices[1].Status = 'LostConnection';
  await lab.handlers['Status.Peripherals.ConnectedDevice.on'](devices[1]);
  tracking.resolve(saved);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lab.calls('SetMainVideoSource').length, 0);
});


test('live and transition reinforcement checks both reject duplicate speaker outputs', async () => {
  let duplicated = false;
  const lab = await audioRoom({ intercept(path) {
    if (duplicated && path.endsWith('LocalOutput.get')) return [lab.speaker, { id: '2', Input: [] }];
  } });
  duplicated = true;
  await assert.rejects(lab.run('verifyReinforcement(true, true)'), /unconfirmed/);
  assert.equal(await lab.run('verifyMicrophoneRouting({}, false, ' +
    JSON.stringify([lab.speaker, { id: '2', Input: [] }]) + ')'), false);
  assert.equal(await lab.run('verifyMicrophoneRouting({}, false, ' + JSON.stringify([lab.speaker]) + ')'), false);
  assert.equal(await lab.run('verifyMicrophoneRouting({}, true, ' + JSON.stringify([lab.speaker, lab.hdmi]) + ')'), true);
});


test('an acknowledged but ignored output delay remains pending until an unchanged save verifies it', async () => {
  for (const PLATFORM of ['Codec Pro', 'Codec Pro G2', 'Room Kit EQ']) {
    let ignore = false;
    const lab = await audioRoom({ state: 'Combined Node1', config: { PLATFORM }, intercept(path) {
      if (path.endsWith('OptionKeys.AVIntegrator.get')) return 'True';
      if (ignore && path.endsWith('USBInterface.1.Delay.DelayMs.set')) return saved;
    } });
    ignore = true;
    await lab.unlock();
    await lab.widget('dws_adv_primary_delay', 'increment');
    await lab.widget('dws_adv_save');
    assert.equal(lab.DWS.PRIMARY_DELAY, 1);
    assert.equal(lab.run('delayPending'), true);
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /delay could not be applied/);
    ignore = false;
    await lab.unlock();
    await lab.widget('dws_adv_save');
    assert.equal(lab.run('delayPending'), false);
    assert.equal(await lab.run('delayVerified(1)'), true);
  }
});


test('N08 a successful late Advanced Settings read cannot paint a closed session over a new draft', async () => {
  const old = deferred();
  let held;
  const lab = await audioRoom({ intercept(path) {
    if (path.endsWith('Extensions.List') && held === null) {
      held = structuredClone(lab.panels.get('dws_advanced'));
      return old.promise;
    }
  } });
  held = null;
  const first = lab.unlock();
  await flush();
  assert.equal(held.PanelId, 'dws_advanced');
  await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({
    PageId: 'dws_adv_unlocked', PeripheralId: 'controller',
  });
  await lab.unlock();
  await lab.widget('dws_adv_primary_delay', 'increment');
  const writes = lab.calls('Widget.SetValue').length;
  old.resolve({ Extensions: { Panel: [held] } });
  await first;
  assert.equal(lab.calls('Widget.SetValue').length, writes);
  assert.equal(lab.status('dws_adv_primary_delay'), '1');
  await lab.widget('dws_adv_save');
  assert.equal(lab.DWS.PRIMARY_DELAY, 1);
});

test('delayed PIN, panel and prompt failures cannot retire a newer settings session', async () => {
  for (const suffix of ['TextInput.Display', 'Panel.Save', 'Prompt.Display']) {
    const old = deferred();
    let delayed = false;
    const lab = await audioRoom({ intercept(path) {
      if (delayed && path.endsWith(suffix)) {
        delayed = false;
        return old.promise;
      }
    } });
    if (suffix === 'Prompt.Display') await lab.unlock();
    delayed = true;
    const previous = suffix === 'TextInput.Display' ? lab.widget('dws_unlock') :
      suffix === 'Panel.Save' ? lab.unlock() : lab.widget('dws_adv_edit_automode');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(delayed, false);
    await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({
      PageId: 'dws_adv_unlocked', PeripheralId: 'controller',
    });
    await lab.unlock();
    await lab.widget('dws_adv_primary_delay', 'increment');
    old.reject(new Error('delayed rejection'));
    await previous;
    assert.equal(lab.run('settingsSession.draft.PRIMARY_DELAY'), 1);
    await lab.widget('dws_adv_save');
    assert.equal(lab.DWS.PRIMARY_DELAY, 1);
  }
});


test('a capture-only Node restart never applies the unused settings or accepts replay', async () => {
  const peer = runtime({ secondary: true });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  const apply = peer.status().replace(':Ready:', ':Apply:');
  await peer.message(apply);
  const captured = await readState(peer, 0);
  const armed = await readState(peer, 1);
  assert.equal(captured.CAPTURED_OPERATION, apply.slice('DWS4:Apply:'.length));
  assert.equal(armed.CAPTURED_OPERATION, undefined);
  assert.deepEqual(armed.SPLIT_SETTINGS, captured.SPLIT_SETTINGS);
  const next = runtime({ secondary: true, nodeConfig: captured });
  await next.run('startup');
  await next.message(apply);
  assert.equal(next.status(), apply.replace(':Apply:', ':Failed:'));
  assert.equal(next.calls('Audio.Volume.Set').length, 0);
  assert.equal(next.calls('Matrix.Reset').length, 0);
  assert.equal(next.calls('set').length, 0);
});


test('failed Busy cleanup reports Failed and the last durable capture cannot restore obsolete settings', async () => {
  let busy = false;
  const peer = runtime({ secondary: true, primary: () => busy ? 1 : 0,
    save() {
      if (busy) return { status: 'Error' };
      busy = true;
      return saved;
    },
  });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  const apply = peer.status().replace(':Ready:', ':Apply:');
  await peer.message(apply);
  assert.equal(peer.status(), apply.replace(':Apply:', ':Failed:'));
  assert.equal(peer.calls('Audio.Volume.Set').length, 0);
  const next = runtime({ secondary: true, nodeConfig: await readState(peer, 0) });
  await next.run('startup');
  assert.equal(next.status(), peer.status());
  assert.equal(next.calls('Audio.Volume.Set').length, 0);
  assert.equal(next.calls('set').length, 0);
});

test('a failed override authorization never reaches routing or claims Apply', async () => {
  let saves = 0;
  const peer = runtime({ secondary: true, save: () => ++saves === 2 ? { status: 'Error' } : saved });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  const apply = peer.status().replace(':Ready:', ':Apply:');
  await peer.message(apply);
  assert.equal(peer.status(), apply.replace(':Apply:', ':Failed:'));
  assert.equal(peer.calls('Audio.Volume.Set').length, 0);
  assert.equal(peer.calls('Matrix.Assign').length, 0);
});


test('tracking silently retries only the failed Node and preserves the Primary view', async () => {
  for (const widget of [true, false]) {
    let reject = false;
    const lab = await audioRoom({ config: { OS_MODE: widget ? 'MTR' : 'RoomOS' }, three: true, manualClock: true, state: 'Combined All', intercept(path, params) {
      if (reject && path.endsWith('HttpClient.Post') && params.Url.includes('node2.')) return { StatusCode: 503 };
    } });
    await lab.run("handleCallStatus('1')");
    reject = true;
    await lab.callControl('camera', 'sxs');
    const targets = () => lab.calls('Post').filter(([, xml]) => xml.includes(':Group</Text>'))
      .map(([params]) => new URL(params.Url).hostname);
    await lab.advance(499);
    assert.deepEqual(targets(), ['node1.example', 'node2.example']);
    reject = false;
    await lab.advance(1);
    await lab.advance(2000);
    assert.deepEqual(targets(), ['node1.example', 'node2.example', 'node2.example']);
    assert.equal(lab.run('cameraMode'), 'sxs');
    assert.equal(lab.calls('SetMainVideoSource').length, 1);
    assert.deepEqual([...lab.calls('SetMainVideoSource')[0][0].ConnectorId], [1, 2, 3]);
    assert.equal(lab.calls('Alert.Display').some(([alert]) => alert.Title === 'Camera Mode'), false);
    assert.equal(lab.timers.size, 0);
  }
});

test('persistent tracking failures stop after three attempts without a user alert', async () => {
  const lab = await audioRoom({ manualClock: true, state: 'Combined Node1', intercept(path) {
    if (path.endsWith('HttpClient.Post')) return { StatusCode: 200, Body: '<MessageSendResult status="Error"/>' };
  } });
  await lab.run("handleCallStatus('1')");
  await lab.advance(1499);
  assert.equal(lab.calls('Post').length, 2);
  await lab.advance(1);
  await lab.advance(5000);
  assert.equal(lab.calls('Post').length, 3);
  assert.ok(lab.calls('Post').every(([, xml]) => xml.includes(':Closeup</Text>')));
  assert.equal(lab.timers.size, 0);
  assert.equal(lab.calls('Alert.Display').some(([alert]) => alert.Title === 'Camera Mode'), false);
  assert.match(lab.errors.join(), /Closeup to Node 1/);
});

test('a newer mode or hangup cancels pending and in-flight tracking retries', async () => {
  for (const hangup of [false, true]) {
    const delayed = deferred();
    let count = 0;
    const lab = await audioRoom({ manualClock: true, state: 'Combined Node1', intercept(path) {
      if (!path.endsWith('HttpClient.Post')) return;
      if (++count === 1) return { StatusCode: 503 };
      if (count === 2 && hangup) return delayed.promise;
    } });
    await lab.run("handleCallStatus('1')");
    assert.equal(lab.timers.size, 1);
    if (hangup) {
      await lab.advance(500);
      await lab.run("handleCallStatus('0')");
      delayed.resolve({ StatusCode: 503 });
    } else {
      await lab.callControl('camera', 'sxs');
    }
    await lab.advance(5000);
    assert.equal(lab.calls('Post').length, hangup ? 3 : 2);
    assert.ok(lab.calls('Post').at(-1)[1].includes(hangup ? ':EndCall</Text>' : ':Group</Text>'));
    assert.equal(lab.timers.size, 0);
  }
});

test('camera failure during the actual PATCH retry delay allows only read-only recovery', async () => {
  for (const three of [false, true]) {
    let source = '1';
    const lab = runtime({ three, manualClock: true, patch: timeout, get: () => snapshot(original),
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    await lab.run('registerLinkLocal = () => {}; init()');
    if (three) lab.run("DWS_COMBINE_NODE1 = 'on'");
    const work = lab.confirm('Combine');
    await lab.advance(499);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.calls('Get').length, 0);
    source = three ? '3' : '2';
    await lab.handlers['Status.Video.Input.MainVideoSource.on'](source);
    await lab.advance(1);
    await work;
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    const writes = lab.calls('SetMainVideoSource').length;
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.calls('SetMainVideoSource').length, writes);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 0);
  }
});

test('Three-Way restart preserves a failed capture alongside an applied Node without redelivery', async () => {
  let busy = false;
  const lab = bothNodes({ nodeOptions: host => host.startsWith('node2') ? {
    primary: () => busy ? 1 : 0,
    save() {
      if (busy) return { status: 'Error' };
      busy = true;
      return saved;
    },
  } : {} });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.match(lab.calls('Prompt.Display').at(-1)[0].Text, /Node 1 Applied, Node 2 Failed/);
  const nodeConfig = await readState(lab.peers.get('node2.example'), 0);
  const peer = runtime({ secondary: true, nodeConfig });
  await peer.run('startup');
  lab.peers.set('node2.example', peer);
  const next = await restart(lab, { three: true, get: () => snapshot([...target, ...group([9, 10, 11], 100)]) });
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.match(next.calls('Prompt.Display').at(-1)[0].Text, /Node 1 Applied, Node 2 Failed/);
  assert.equal(peer.calls('Audio.Volume.Set').length, 0);
  assert.equal(next.calls('Patch').length, 0);
  assert.equal(next.calls('Post').length, 0);
});


test('a Node silently retries only the failed local tracking step after message delivery', async () => {
  for (const step of ['SpeakerTrack.Set', 'BackgroundMode.Activate']) {
    let reject = false;
    const peer = runtime({ secondary: true, manualClock: true, state: 'Combined', intercept(path) {
      if (reject && path.endsWith(step)) return { status: 'Error' };
    } });
    await peer.run('startup');
    const initial = peer.calls('SpeakerTrack.Set').length;
    reject = true;
    await sendNodeControl(peer, 'Track:1:1:Group');
    await peer.advance(500);
    reject = false;
    await peer.advance(1000);
    const selections = peer.calls('SpeakerTrack.Set').slice(initial);
    assert.equal(selections.length, step === 'SpeakerTrack.Set' ? 3 : 1);
    assert.ok(selections.every(([params]) => params.Behavior === 'BestOverview'));
    assert.equal(peer.calls('BackgroundMode.Activate').length, step === 'BackgroundMode.Activate' ? 3 : 1);
    assert.equal(peer.calls('Alert.Display').length, 0);
    assert.equal(peer.timers.size, 0);
  }
});

test('local tracking retries stop on a newer mode, EndCall, Split or exhaustion', async () => {
  for (const stop of ['Closeup', 'EndCall', 'Split', 'exhaust']) {
    const peer = runtime({ secondary: true, manualClock: true, state: 'Combined', intercept(path, params) {
      if (path.endsWith('SpeakerTrack.Set') && params.Behavior === 'BestOverview') return timeout();
    } });
    await sendNodeControl(peer, 'Track:1:1:Group');
    assert.equal(peer.timers.size, 1);
    if (stop === 'Split') {
      await peer.message('DWS4:Prepare:Split:10_1_5_1');
      await peer.message(peer.status().replace(':Ready:', ':Apply:'));
      assert.match(peer.status(), /^DWS4:Applied:Split/);
    } else if (stop !== 'exhaust') await sendNodeControl(peer, 'Track:1:2:' + stop);
    await peer.advance(5000);
    const attempts = peer.calls('SpeakerTrack.Set').filter(([params]) => params.Behavior === 'BestOverview');
    assert.equal(attempts.length, stop === 'exhaust' ? 3 : 1);
    assert.equal(peer.calls('BackgroundMode.Activate').length, stop === 'Closeup' ? 1 : 0);
    if (stop === 'exhaust') assert.match(peer.errors.join(), /tracking after retries/);
  }
});

test('transport can acknowledge delivery before Node execution and delay a receipt independently', async () => {
  let deliver;
  const save = deferred();
  const lab = runtime({ transport({ dispatch }) { deliver = dispatch; return accepted; },
    nodeOptions: () => ({ save: () => save.promise }) });
  const key = 'Combine:0_1_1_1';
  assert.ok((await lab.run("communication.sendMessage(1, 'DWS4:Prepare:" + key + "')")).ok);
  assert.equal(lab.peers.size, 0);
  await deliver();
  const peer = lab.peers.get('node1.example');
  const ready = peer.status();
  assert.match(ready, /^DWS4:Ready:/);
  assert.ok((await lab.run("communication.sendMessage(1, '" + ready.replace('Ready', 'Apply') + "')")).ok);
  const pending = deliver();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(peer.calls('Macro.Save').length, 1);
  assert.equal(peer.status(), ready);
  save.resolve(saved);
  await pending;
  assert.equal(peer.status(), ready.replace('Ready', 'Applied'));
});

test('shared deadlines expire a Node offer while the switch response is delayed', async () => {
  const waiting = deferred();
  const lab = runtime({ manualClock: true, patch: () => waiting.promise });
  const work = lab.confirm('Combine');
  await lab.advance(91000);
  const peer = lab.peers.get('node1.example');
  assert.equal(peer.run('Date.now()'), 91000);
  waiting.resolve({ StatusCode: 204 });
  await lab.advance(9000);
  await work;
  assert.equal(peer.calls('Matrix.Assign').length, 0);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
});

test('automatic retries run after earlier long timers across codecs', async () => {
  const lab = runtime();
  await lab.run("communication.sendMessage(1, 'DWS4:Prepare:Combine:0_1_1_1')");
  const peer = lab.peers.get('node1.example');
  lab.run('let late; setTimeout(() => late = Date.now(), 3000)');
  lab.elapse(2900);
  await peer.run('new Promise(resolve => setTimeout(resolve, 150))');
  assert.equal(lab.run('late'), 3000);
  assert.equal(lab.run('Date.now()'), 3050);
});

test('a stale post-save camera check cannot commit an independent source', async () => {
  const saving = deferred(), check = deferred();
  let source = '1', delay = false;
  const lab = runtime({ three: true, connected: [mic('one'), nav('nav1')],
    save(_, body) {
      if (body.includes("const STATE = 'Combined Node1'")) return saving.promise;
      return saved;
    },
    intercept(path) {
      if (path.endsWith('MainVideoSource.get')) {
        if (!delay) return source;
        delay = false;
        return check.promise;
      }
      if (path.endsWith('SetMainVideoSource')) {
        if (source === '3') return { status: 'Error' };
        source = '1';
      }
    },
  });
  lab.run("DWS_COMBINE_NODE1 = 'on'");
  await lab.confirm('Combine');
  const done = lab.tick();
  await flush();
  source = '2';
  await lab.run("guardManualSource('2')");
  assert.equal(source, '1');
  delay = true;
  saving.resolve(saved);
  await flush();
  assert.equal(delay, false);
  source = '3';
  await lab.run("guardManualSource('3')");
  check.resolve('1');
  await done;
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.ok(!lab.calls('Prompt.Display').some(([p]) => /successfully/i.test(p.Text)));
});

test('manual source correction requires readback and warns only on persistent isolation failure', async () => {
  for (const recover of [true, false]) {
    let source = '3', writes = 0;
    const lab = runtime({ state: 'Combined Node1', three: true, intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource') && ++writes === 2 && recover) source = '1';
    } });
    await lab.run("guardManualSource('3')");
    assert.equal(writes, recover ? 2 : 3);
    assert.equal(lab.calls('Alert.Display').length, recover ? 0 : 1);
    if (!recover) assert.equal(lab.calls('Alert.Display')[0][0].Duration, 0);
  }
});

test('a delayed camera read cannot authorize Apply after a newer source or activity change', async () => {
  for (const change of ['camera', 'presentation']) {
    const read = deferred();
    let source = '1', hold = true, sharing = false;
    const lab = runtime({ presentation: () => ({ Mode: sharing ? 'Sending' : 'Off' }),
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) {
          if (hold && lab.phase() === 'CheckingNodes') {
            hold = false;
            return read.promise;
          }
          return source;
        }
        if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    const work = lab.confirm('Combine');
    await flush();
    assert.equal(hold, false);
    if (change === 'camera') {
      source = '2';
      await lab.run("guardManualSource('2')");
    } else sharing = true;
    read.resolve('1');
    await work;
    assert.equal(lab.sent('Apply').length, 0);
    assert.equal((await readState(lab)).PENDING.step, 'Switch');
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
  }
});

test('each Apply retry checks camera, Primary and all participating Nodes without replaying a peer', async () => {
  for (const block of ['camera', 'call', 'node', 'none']) {
    let source = '1', busy = false, attempts = 0;
    const lab = runtime({ three: true, manualClock: true,
      get: () => snapshot([...target, ...group([9, 10, 11], 100)]),
      activity: params => idle(busy && block === 'node' && params.Url.includes('node2') ? 1 : 0),
      post(params) {
        if (params.Url.includes('node1') && ++attempts <= 2) return { StatusCode: attempts === 1 ? 503 : 429 };
        return accepted;
      },
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
    const work = lab.confirm('Combine');
    await lab.advance(499);
    assert.equal(attempts, 1);
    if (block === 'call') await lab.run("handleCallStatus('1')");
    await lab.advance(1000);
    if (block === 'camera') source = '3';
    busy = true;
    await lab.advance(1);
    await work;
    assert.equal(attempts, block === 'call' ? 1 : block === 'none' ? 3 : 2);
    assert.equal(lab.sent('Apply').length, attempts + 1);
    assert.equal((await readState(lab)).PENDING.step, block === 'none' ? 'Primary' : 'Nodes');
    if (block !== 'none') {
      await lab.respond(lab.run('activeTransition.checkId'));
      assert.equal(lab.phase(), 'AwaitingNodeCheck');
      assert.equal(lab.sent('Apply').length, attempts + 1);
    }
  }
});

test('late tracking delivery cannot override a newer selection, hangup or next call', async () => {
  for (const change of ['mode', 'hangup', 'next']) {
    let delayed, attempts = 0;
    const lab = await audioRoom({ manualClock: true, state: 'Combined Node1',
      transport({ message, dispatch }) {
        if (message.endsWith(':Group')) {
          if (++attempts === 1) return { StatusCode: 503 };
          delayed = dispatch;
        } else return dispatch().then(() => accepted);
        return accepted;
      },
    });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'sxs');
    await lab.advance(500);
    assert.equal(attempts, 2);
    if (change === 'mode') await lab.callControl('camera', 'auto');
    else await lab.run("handleCallStatus('0')");
    const peer = lab.peers.get('node1.example');
    if (change === 'next') {
      await lab.run("handleCallStatus('1')");
      assert.equal(peer.calls('BackgroundMode.Activate').length, 2);
    }
    const count = peer.calls('SpeakerTrack.Set').length;
    await delayed();
    assert.equal(peer.calls('SpeakerTrack.Set').length, count);
    assert.equal(peer.calls('BackgroundMode.Activate').length, change === 'hangup' ? 1 : 2);
  }
});

test('duplicate, malformed and post-EndCall tracking commands have no device effects', async () => {
  const peer = runtime({ secondary: true, state: 'Combined' });
  await sendNodeControl(peer, 'Track:3:2:Group');
  await sendNodeControl(peer, 'Track:3:2:Group');
  await sendNodeControl(peer, 'Track:3:1:Closeup');
  await sendNodeControl(peer, 'Track:3:3:EndCall');
  await sendNodeControl(peer, 'Track:3:4:Closeup');
  await sendNodeControl(peer, 'Track:4:0:Group');
  await sendNodeControl(peer, 'Track:4:1:Group:extra');
  await peer.message('Group');
  assert.equal(peer.calls('BackgroundMode.Activate').length, 1);
  assert.equal(peer.calls('BackgroundMode.Deactivate').length, 1);
});

test('Node drains an in-flight background activation before hangup, newer tracking or Split', async () => {
  for (const change of ['EndCall', 'Closeup', 'Split']) {
    const activation = deferred();
    let active = false, first = true;
    const peer = runtime({ state: 'Combined', secondary: true, intercept(path) {
      if (path.endsWith('BackgroundMode.Activate')) {
        if (first) {
          first = false;
          return activation.promise.then(() => { active = true; return saved; });
        }
        active = true;
      }
      if (path.endsWith('BackgroundMode.Deactivate')) active = false;
    } });
    const old = sendNodeControl(peer, 'Track:1:1:Group');
    await flush();
    assert.equal(first, false);
    if (change === 'Split') await peer.message('DWS4:Prepare:Split:10_1_5_1');
    const newer = change === 'Split' ? peer.message(peer.status().replace(':Ready:', ':Apply:')) :
      sendNodeControl(peer, 'Track:1:2:' + change);
    await flush();
    assert.equal(peer.calls('BackgroundMode.Deactivate').length, 0);
    assert.equal(peer.calls('SpeakerTrack.Set').at(-1)[0].Behavior, 'BestOverview');
    activation.resolve();
    await Promise.all([old, newer]);
    assert.equal(active, change === 'Closeup');
    if (change === 'Closeup') assert.equal(peer.calls('SpeakerTrack.Set').at(-1)[0].Behavior, 'Closeup');
    if (change === 'Split') assert.match(peer.status(), /^DWS4:Applied:Split/);
  }
});

test('a failed local hangup retries silently and yields to a new call', async () => {
  const peer = runtime({ state: 'Combined', secondary: true, manualClock: true, intercept(path) {
    if (path.endsWith('BackgroundMode.Deactivate')) return { status: 'Error' };
  } });
  await sendNodeControl(peer, 'Track:1:2:EndCall');
  await peer.advance(500);
  await sendNodeControl(peer, 'Track:2:1:Group');
  await peer.advance(1000);
  assert.equal(peer.calls('BackgroundMode.Deactivate').length, 2);
  assert.equal(peer.calls('BackgroundMode.Activate').length, 1);
  assert.equal(peer.calls('Alert.Display').length, 0);
});

test('audience still drives the camera when presenter stream or meter recovery exhausts retries', async () => {
  for (const failure of ['stream', 'start']) {
    const devices = [mic('one'), mic('pres')];
    let reject = false;
    const lab = await audioRoom({ state: 'Combined Node1', mic: 'pres', realSAM: true, connected: devices,
      intercept(path, params) {
        if (path.endsWith('Connectors.Ethernet.get')) {
          const streams = [{ id: '2', StreamName: 'one' }];
          if (!reject || failure !== 'stream') streams.push({ id: '4', StreamName: 'pres' });
          return streams;
        }
        if (path.endsWith('Activity.get')) return 'True';
        if (reject && failure === 'start' && path.endsWith('VuMeter.Start') && params.ConnectorId === 4) return { status: 'Error' };
        if (path.includes('.VuMeter.')) return saved;
      },
    });
    await lab.run("handleCallStatus('1')");
    const event = 'Status.Peripherals.ConnectedDevice.on';
    devices[1].Status = 'LostConnection';
    await lab.handlers[event](devices[1]);
    await lab.unlock();
    await lab.widget('dws_adv_node1_high', 'increment');
    await lab.widget('dws_adv_save');
    const stops = lab.calls('VuMeter.Stop').length;
    reject = true;
    devices[1].Status = 'Connected';
    await lab.handlers[event](devices[1]);
    await lab.advance(10000);
    if (failure === 'stream') assert.equal(lab.calls('VuMeter.Stop').length, stops);
    assert.equal(lab.timers.size, 0);
    assert.equal(lab.run('monitoringPending'), false);
    assert.deepEqual(Array.from(lab.run('SAM.List()'), z => z.Label), ['NODE 1 ROOM']);
    lab.run('DWS_HOLD_TIME = 0');
    for (let i = 0; i < 4; i++) lab.handlers['Event.Audio.Input.Connectors.Ethernet.on']({
      id: '2', SubId: [{ id: '1', VuMeter: 80 }],
    });
    await flush();
    assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 2);
    reject = false;
    await lab.handlers[event](devices[1]);
    assert.equal(lab.run('SAM.List().length'), 2);
    await lab.run("handleCallStatus('0')");
    assert.equal(lab.listenerCount(event), 0);
  }
});

test('an issued settings write finishes before the next session paints shared widget IDs', async () => {
  const delay = deferred();
  let displayed;
  const lab = await audioRoom({ intercept(path, params) {
    if (path.endsWith('Widget.SetValue') && params.WidgetId === 'dws_adv_primary_delay') {
      if (params.Value === '1') return delay.promise.then(() => { displayed = '1'; return saved; });
      displayed = params.Value;
    }
  } });
  await lab.unlock();
  const old = lab.widget('dws_adv_primary_delay', 'increment');
  await flush();
  await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({
    PageId: 'dws_adv_unlocked', PeripheralId: 'controller',
  });
  const next = lab.unlock();
  await flush();
  assert.equal(lab.run('settingsSession.draft.PRIMARY_DELAY'), 0);
  delay.resolve();
  await Promise.all([old, next]);
  assert.equal(displayed, '0');
  await lab.widget('dws_adv_save');
  assert.equal(String(lab.DWS.PRIMARY_DELAY), displayed);
});

test('restart after failed Busy discard preserves live settings and restores only matching overrides', async () => {
  let saves = 0;
  const peer = runtime({ secondary: true, primary: () => saves >= 2 ? 1 : 0,
    save: () => ++saves === 3 ? { status: 'Error' } : saved });
  await peer.message('DWS4:Prepare:Combine:10_1_5_1');
  await peer.message(peer.status().replace(':Ready:', ':Apply:'));
  assert.match(peer.status(), /^DWS4:Failed:/);
  assert.equal(peer.calls('Audio.Volume.Set').length, 0);
  const nodeConfig = await readState(peer, 1);
  for (const partial of [true, false]) {
    const next = runtime({ secondary: true, nodeConfig, intercept(path) {
      if (path.endsWith('Audio.Volume.get')) return '21';
      if (path.endsWith('Connector.3.PresentationSelection.get')) return 'Desktop';
      if (path.endsWith('Connector.4.PresentationSelection.get')) return partial ? 'Manual' : 'AutoShare';
      if (path.endsWith('Standby.Control.get')) return partial ? 'Off' : 'On';
      if (path.endsWith('Halfwake.Mode.get')) return partial ? 'Auto' : 'Manual';
      if (path.endsWith('Ultrasound.MaxVolume.get')) return partial ? 0 : 23;
    } });
    assert.equal(await next.run('startup'), true);
    assert.equal(next.calls('Audio.Volume.Set').length, 0);
    assert.equal(next.calls('Connector.3.PresentationSelection.set').length, 0);
    assert.deepEqual(next.calls('Connector.4.PresentationSelection.set').flat(), partial ? ['OnConnect'] : []);
    assert.deepEqual(next.calls('Standby.Control.set').flat(), partial ? ['On'] : []);
    assert.deepEqual(next.calls('Halfwake.Mode.set').flat(), partial ? [] : ['Auto']);
    assert.deepEqual(next.calls('Ultrasound.MaxVolume.set').flat(), partial ? ['55'] : []);
    assert.equal((await readState(next)).SPLIT_SETTINGS, undefined);
  }
});

test('unreadable live settings leave the interrupted snapshot available for another restart', async () => {
  const nodeConfig = { SPLIT_SETTINGS: { volume: 47, standby: 'On', halfwake: 'Auto',
    presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55 } };
  for (const suffix of ['Audio.Volume.get', 'Standby.Control.get', 'Halfwake.Mode.get',
    'Connector.4.PresentationSelection.get', 'Ultrasound.MaxVolume.get']) {
    const peer = runtime({ secondary: true, nodeConfig, intercept: path => path.endsWith(suffix) ? '' : undefined });
    assert.equal(await peer.run('startup'), false);
    assert.equal(peer.calls('Macro.Save').length, 0);
    assert.equal(peer.status(), 'DWS4:Starting');
  }
});

test('failed isolation while revealing controls keeps the Primary pending and suppresses success', async () => {
  let source = '1';
  const lab = runtime({ three: true, connected: [mic('one'), nav('nav1')], intercept(path) {
    if (path.endsWith('Panel.Update')) {
      source = '3';
      lab.run("guardManualSource('3')");
    }
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
  } });
  lab.run("DWS_COMBINE_NODE1 = 'on'");
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.match(lab.calls('Panel.Save').at(-1)[1], /dws_recheck/);
  assert.ok(!lab.calls('Prompt.Display').some(([params]) => /successfully/i.test(params.Text)));
});

test('restart after partial Apply and blocked retry never repeats Node or switch writes', async () => {
  for (const split of [false, true]) {
    const get = () => snapshot([...(split ? original : target), ...group([9, 10, 11], split ? 300 : 100)]);
    const lab = runtime({ three: true, state: split ? 'Combined All' : 'Split', manualClock: true, get,
      post: params => params.Url.includes('node2.') ? { StatusCode: 503 } : accepted });
    lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
    const work = lab.confirm(split ? 'Split' : 'Combine');
    await lab.advance(499);
    await lab.run("handleCallStatus('1')");
    await lab.advance(1);
    await work;
    assert.equal(lab.sent('Apply').length, 2);
    assert.equal((await readState(lab)).PENDING.step, 'Nodes');
    const next = await restart(lab, { get });
    assert.equal(next.phase(), 'AwaitingNodeCheck');
    await next.respond(next.run('activeTransition.checkId'));
    assert.equal(next.phase(), 'AwaitingNodeCheck');
    assert.deepEqual([...next.run('activeTransition.tickets.map(t => t.result)')], ['Applied', 'Unconfirmed']);
    for (const command of ['Post', 'Patch', 'Macro.Save']) assert.equal(next.calls(command).length, 0);
  }
});

test('mode changes cannot retire isolation while an independent camera is still selected', async () => {
  let source = '1';
  const lab = await audioRoom({ state: 'Combined Node1', three: true, manualClock: true,
    intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) return saved;
    },
  });
  await lab.run("handleCallStatus('1')");
  source = '3';
  const repair = lab.handlers['Status.Video.Input.MainVideoSource.on']('3');
  await lab.advance(149);
  await lab.callControl('camera', 'manual');
  await lab.advance(301);
  await repair;
  assert.notEqual(lab.run('cameraMode'), 'manual');
  assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode' && p.Duration === 0));
});

test('Split hangup and the next call check isolation even without new source events', async () => {
  let source = '1', blocked = true;
  const lab = runtime({ manualClock: true, intercept(path) {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource') && !blocked) source = '1';
  } });
  await lab.run('registerLinkLocal = () => {}; init()');
  await lab.run("handleCallStatus('1')");
  source = '2';
  const pending = lab.handlers['Status.Video.Input.MainVideoSource.on']('2');
  await lab.advance(149);
  await lab.run("handleCallStatus('0')");
  await lab.advance(1000);
  await pending;
  assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode' && p.Duration === 0));
  blocked = false;
  await lab.run("handleCallStatus('1')");
  assert.equal(source, '1');
});

test('fixed selection and manual repair fall back to Manual only on verified input 1', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    for (const repair of [true, false]) {
      let source = '1', fail = !repair;
      const lab = await audioRoom({ state: 'Combined Node1', three: true, config: { OS_MODE },
        intercept(path) {
          if (path.endsWith('SetMainVideoSource')) source = fail ? '1' : 'Composed';
          if (path.endsWith('MainVideoSource.get')) return source;
        },
      });
      await lab.run("handleCallStatus('1')");
      await lab.callControl('camera', 'sxs');
      if (repair) {
        assert.equal(lab.run('cameraMode'), 'sxs');
        source = '3';
        fail = true;
        await lab.handlers['Status.Video.Input.MainVideoSource.on']('3');
      }
      assert.equal(lab.run('cameraMode'), 'manual');
      assert.equal(lab.run('DWS_AUTOMODE_STATE'), 'Off');
      assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Manual mode on input 1/);
      if (OS_MODE === 'MTR') assert.equal(lab.calls('Widget.SetValue').at(-1)[0].Value, 'manual');
    }
  }
});

test('a rejected fixed correction tries input 1 before declaring isolation unavailable', async () => {
  let source = '1', fail = false;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) {
      if (fail && Array.isArray(params.ConnectorId)) return { status: 'Error' };
      source = simulatedSource(params);
    }
  } });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', 'sxs');
  fail = true;
  source = '3';
  await lab.run("guardManualSource('3')");
  assert.equal(source, '1');
  assert.equal(lab.run('cameraMode'), 'manual');
  assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Manual mode/);
});

test('the staged target survives failed checkpoint repair with the exact Primary receipts', async () => {
  for (const split of [true, false]) {
    let source = '1', revealing = false;
    const connected = split ? [] : [mic('one'), nav('nav1')];
    const get = () => snapshot(split ? original : target);
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', three: true, connected, get,
      save: () => revealing ? { status: 'Error' } : saved,
      intercept(path) {
        if (path.endsWith('Panel.Update')) {
          revealing = true;
          source = '3';
          lab.run("guardManualSource('3')");
        }
        if (path.endsWith('MainVideoSource.get')) return source;
        if (revealing && path.endsWith('SetMainVideoSource')) return { status: 'Error' };
      },
    });
    lab.run("DWS_COMBINE_NODE1 = 'on'");
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    const durable = await readState(lab, -2);
    assert.equal(durable.PENDING.finalizing, true);
    assert.equal(durable.PENDING.target, durable.STATE);
    assert.deepEqual(durable.PENDING.tokens, (await readState(lab, 2)).PENDING.tokens);
    const next = await restart(lab, { savedState: durable, state: durable.STATE, connected, get });
    await next.tick();
    assert.equal(next.phase(), undefined);
    assert.equal(next.calls('Patch').length, 0);
    assertRecoveryMessages(next, durable.PENDING);
    assert.equal((await readState(next)).PENDING, undefined);
    assert.deepEqual((await readState(next)).LAST_PRIMARY, durable.PENDING);
  }
});

test('a rejected completion save leaves the staged target recoverable without replay', async () => {
  const connected = [mic('one'), nav('nav1')];
  const lab = runtime({ connected,
    save: (_, body) => body.includes('const PENDING = undefined') ? { status: 'Error' } : saved });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.match(lab.calls('Panel.Save').at(-1)[1], /dws_recheck/);
  const durable = await readState(lab, -2);
  assert.equal(durable.PENDING.finalizing, true);
  const next = await restart(lab, { savedState: durable, connected });
  await next.tick();
  assert.equal(next.phase(), undefined);
  assert.equal(next.calls('Patch').length + next.calls('Post').length, 0);
});

test('startup and call entry use input 1 and never change outgoing video mute', async () => {
  for (const startup of [true, false]) {
    for (const blocked of [true, false]) {
      let source = startup ? '3' : '1', calls = startup ? 1 : 0;
      const lab = runtime({ state: 'Combined Node1', three: true, primary: () => calls, intercept(path) {
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) {
          if (!blocked) source = '1';
          return { status: 'Error' };
        }
      } });
      await lab.run('registerLinkLocal = () => {}; init()');
      if (!startup) {
        calls = 1;
        source = '3';
        await lab.run("handleCallStatus('1')");
      }
      assert.equal(lab.calls('SetMainVideoSource').length, blocked ? 3 : 1);
      assert.equal(lab.calls('MainVideo.Mute').length, 0);
      assert.equal(lab.run('callActive'), !blocked);
      if (blocked) {
        assert.equal(lab.calls('SAM.Setup').length, 0);
        assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Primary camera unconfirmed/);
        source = '1';
        await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
        assert.equal(lab.run('callActive'), true);
      }
      assert.equal(lab.calls('MainVideo.Unmute').length, 0);
    }
  }
});

test('a late camera failure and lost repair save retain recovery on restart from the completed record', async () => {
  let source = '1', committed = false;
  const intercept = path => {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
  };
  const lab = runtime({ three: true, connected: [mic('one'), nav('nav1')], intercept,
    save(_, body) {
      if (committed) return { status: 'Error' };
      if (body.includes('LAST_PRIMARY')) {
        committed = true;
        source = '3';
        lab.run("guardManualSource('3')");
      }
      return saved;
    },
  });
  lab.run("DWS_COMBINE_NODE1 = 'on'");
  await lab.confirm('Combine');
  await lab.tick();
  const durable = await readState(lab, -2);
  assert.equal(durable.PENDING, undefined);
  const next = await restart(lab, { savedState: durable, state: durable.STATE, primary: () => 1, intercept });
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  assert.equal(next.calls('MainVideo.Mute').length, 0);
  assert.equal(next.calls('SAM.Setup').length + next.calls('Post').length + next.calls('Patch').length, 0);
});

test('presentation events invalidate parallel activity evidence before initial and retried Apply', async () => {
  for (const retry of [false, true]) {
    const remote = deferred();
    const lab = runtime({ manualClock: true,
      activity: () => lab.phase() === (retry ? 'ConfiguringNodes' : 'CheckingNodes') ? remote.promise : idle(),
      post: () => ({ StatusCode: 503 }),
    });
    await lab.run('registerLinkLocal = () => {}; init()');
    const work = lab.confirm('Combine');
    await lab.advance(retry ? 500 : 0);
    const path = retry ? 'Event.PresentationPreviewStarted.on' : 'Status.Conference.Presentation.on';
    await lab.handlers[path]({ Mode: 'Sending' });
    remote.resolve(idle());
    await work;
    assert.equal(lab.phase(), 'AwaitingNodeCheck');
    assert.equal(lab.sent('Apply').length, retry ? 1 : 0);
    assert.equal((await readState(lab)).PENDING.step, retry ? 'Nodes' : 'Switch');
  }
});

test('a fresh local read catches sharing without events after the last remote response', async () => {
  for (const retry of [false, true]) {
    for (const mode of ['Sending', 'unknown']) {
      let busy = false;
      const remote = deferred();
      const lab = runtime({ manualClock: true,
        presentation: () => !busy ? { Mode: 'Off' } : mode === 'unknown' ? timeout() : { Mode: mode },
        activity: () => lab.phase() === (retry ? 'ConfiguringNodes' : 'CheckingNodes') ? remote.promise : idle(),
        post: () => ({ StatusCode: 429 }),
      });
      const work = lab.confirm('Combine');
      await lab.advance(retry ? 500 : 0);
      busy = true;
      remote.resolve(idle());
      await work;
      assert.equal(lab.phase(), 'AwaitingNodeCheck');
      assert.equal(lab.sent('Apply').length, retry ? 1 : 0);
      assert.equal((await readState(lab)).PENDING.step, retry ? 'Nodes' : 'Switch');
      assert.equal(lab.peers.get('node1.example').calls('Matrix.Assign').length, 0);
    }
  }
});

test('Node recovery discards delayed live settings and resumes remaining work only after idle', async () => {
  for (const suffix of ['Audio.Volume.get', 'Standby.Control.get', 'Matrix.Reset']) {
    const read = deferred();
    let busy = false, first = true;
    const nodeConfig = { SPLIT_SETTINGS: { volume: 47, standby: 'On', halfwake: 'Auto',
      presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55 } };
    const peer = runtime({ secondary: true, nodeConfig, manualClock: true,
      primary: () => busy && suffix === 'Audio.Volume.get' ? 1 : 0,
      presentation: () => ({ Mode: busy && suffix !== 'Audio.Volume.get' ? 'Sending' : 'Off' }),
      intercept(path) {
        if (first && path.endsWith(suffix)) {
          first = false;
          return read.promise;
        }
        if (path.endsWith('Audio.Volume.get')) return '21';
      },
    });
    await peer.advance(0);
    assert.equal(first, false);
    busy = true;
    read.resolve(suffix === 'Matrix.Reset' ? saved : suffix === 'Standby.Control.get' ? 'Off' : 70);
    await peer.advance(6000);
    assert.equal(peer.calls('Macro.Save').length, 0);
    assert.equal(peer.status(), 'DWS4:Starting');
    assert.equal(peer.calls('Matrix.Reset').length, suffix === 'Audio.Volume.get' ? 0 : suffix === 'Matrix.Reset' ? 1 : 2);
    busy = false;
    await peer.advance(3000);
    assert.equal(await peer.run('startup'), true);
    assert.equal(peer.calls('Audio.Volume.Set').length + peer.calls('Standby.Control.set').length, 0);
    assert.equal(peer.calls('Matrix.Reset').length, 2);
    assert.equal(peer.calls('Macro.Save').length, 1);
  }
});

test('EndCall retries only failed Nodes with the same sequence and cannot close a later call', async () => {
  for (const outcome of ['success', 'exhausted', 'newCall']) {
    const attempts = [];
    let delayed;
    const lab = await audioRoom({ state: 'Combined All', three: true, manualClock: true,
      transport({ params, message, dispatch }) {
        if (params.Url.includes('node2')) {
          if (message.endsWith(':Group')) {
            delayed = dispatch;
            return accepted;
          }
          if (message.endsWith(':EndCall')) {
            attempts.push(message);
            if (outcome !== 'success' || attempts.length === 1) return { StatusCode: 503 };
          }
        }
        return dispatch().then(() => accepted);
      },
    });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'sxs');
    await lab.run("handleCallStatus('0')");
    await lab.advance(499);
    assert.equal(attempts.length, 1);
    if (outcome === 'newCall') await lab.run("handleCallStatus('1')");
    await lab.advance(3000);
    assert.equal(new Set(attempts).size, 1);
    assert.equal(attempts.length, outcome === 'newCall' ? 1 : outcome === 'success' ? 2 : 3);
    assert.equal(lab.peers.get('node1.example').calls('BackgroundMode.Deactivate').length, 1);
    const peer = lab.peers.get('node2.example');
    if (outcome !== 'exhausted') {
      const writes = peer.calls('SpeakerTrack.Set').length;
      await delayed();
      assert.equal(peer.calls('SpeakerTrack.Set').length, writes);
    }
    assert.equal(peer.calls('BackgroundMode.Deactivate').length, outcome === 'success' ? 1 : 0);
    assert.ok(!lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
  }
});

test('startup hangup closes tracking with a valid call ID even before any selections', async () => {
  for (const muted of [false, true]) {
    const pending = deferred();
    let first = true;
    const lab = runtime({ state: 'Combined Node1', now: 23456, primary: () => 1, intercept(path) {
      if (first && path.endsWith('DelayMs.set')) {
        first = false;
        return pending.promise;
      }
    } });
    if (muted) await lab.run('routeAudience(false)');
    const init = lab.run('registerLinkLocal = () => {}; init()');
    await flush();
    lab.run("handleCallStatus('0')");
    pending.resolve(saved);
    await init;
    const peer = lab.peers.get('node1.example');
    assert.equal(peer.calls('BackgroundMode.Deactivate').length, 1);
    assert.equal(peer.run('lastTracking.closed'), true);
    const previous = peer.run('lastTracking.call');
    assert.ok(previous > 0);
    await lab.run("handleCallStatus('1')");
    assert.ok(peer.run('lastTracking.call') > previous);
    assert.equal(peer.run('lastTracking.closed'), false);
  }
});

test('Save freezes the draft and waits for feedback, abandoning failed or closed sessions', async () => {
  for (const failure of ['write', 'read', 'close', 'none']) {
    const pending = deferred();
    let hold = false, bad = false;
    const lab = await audioRoom({ intercept(path, params) {
      if (hold && path.endsWith('Widget.SetValue') && params.WidgetId === 'dws_adv_primary_delay') {
        hold = false;
        return pending.promise;
      }
      if (bad && path.endsWith('Widget.get')) return [];
    } });
    await lab.unlock();
    hold = failure === 'write';
    const edit = lab.widget('dws_adv_primary_delay', 'increment');
    if (failure === 'read') {
      await edit;
      bad = true;
    }
    const save = lab.widget('dws_adv_save');
    const extra = lab.widget('dws_adv_primary_delay', 'increment');
    if (failure === 'close') await lab.handlers['Event.UserInterface.Extensions.Event.PageClosed.on']({
      PageId: 'dws_adv_unlocked', PeripheralId: 'controller',
    });
    if (failure === 'write') {
      await flush();
      assert.equal(lab.calls('Macro.Save').length, 0);
      pending.resolve({ status: 'Error' });
    }
    await Promise.all([save, edit, extra]);
    assert.equal(lab.calls('Macro.Save').length, failure === 'none' ? 1 : 0);
    assert.equal(lab.DWS.PRIMARY_DELAY, failure === 'none' ? 1 : 0);
    assert.equal(lab.run('settingsSession'), undefined);
  }
});

test('Apply reports sanitized rejection categories, operation and Node without transport data', async () => {
  for (const [post, category, attempts] of [
    [timeout, 'no response', 1],
    [() => ({ StatusCode: 200, Body: 'sensitive' }), 'HTTP 200', 1],
    [() => ({ StatusCode: 503, Body: 'sensitive' }), 'HTTP 503', 3],
  ]) {
    const lab = runtime({ post, config: { MACRO_LOGIN: 'private-authorization' } });
    await lab.confirm('Combine');
    const id = lab.run('activeTransition.request.id');
    const logs = lab.errors.filter(line => line.includes('Combine ' + id + ' Apply to Node 1'));
    assert.equal(logs.length, attempts);
    assert.ok(logs.at(-1).includes('attempt ' + attempts + ': ' + category));
    assert.doesNotMatch(lab.errors.join(), /private-authorization|sensitive|node1.example|DWS4:Apply/);
  }
});

test('partial Combine recovery verifies camera isolation before resuming an active workspace', async () => {
  for (const node of [1, 2]) {
    const sourceId = node === 1 ? '3' : '2';
    let source = sourceId, calls = 1;
    const connected = [mic(node === 1 ? 'one' : 'two'), nav('nav' + node)];
    const get = () => snapshot(node === 1 ? target : group([9, 10, 11], 100));
    const lab = runtime({ three: true, connected, get });
    lab.run("DWS_COMBINE_NODE" + node + " = 'on'");
    await lab.confirm('Combine');
    await lab.tick();
    const next = await restart(lab, { connected, get, primary: () => calls, intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
    } });
    assert.equal(next.phase(), 'AwaitingNodeCheck');
    assert.ok(next.calls('Alert.Display').some(([p]) => p.Text.includes('camera unconfirmed')));
    assert.equal(next.calls('SAM.Setup').length, 0);
    source = '1';
    calls = 0;
    await next.run("handleCallStatus('0')");
    await next.respond(next.run('activeTransition.checkId'));
    assert.equal(next.phase(), 'ReadyToContinue');
    assert.equal(next.calls('Macro.Save').length, 0);
    await next.respond(next.run('activeTransition.checkId'));
    await next.tick();
    assert.equal(next.phase(), undefined);
    assert.equal(next.run('DWS_CUR_STATE'), 'Combined Node' + node);
    assert.equal(next.calls('Post').length + next.calls('Patch').length + next.calls('MainVideo.Unmute').length, 0);
  }
});

test('an idle transition following blocked sharing renews readiness only for a proven unsent Apply', async () => {
  let sharing = false, first = true;
  const lab = runtime({ connected: [mic('one'), nav('nav1')],
    activity() {
      if (first && lab.phase() === 'CheckingNodes') {
        sharing = true;
        first = false;
      }
      return idle();
    },
    presentation: () => ({ Mode: sharing ? 'Sending' : 'Off' }),
  });
  await lab.confirm('Combine');
  assert.equal(lab.sent('Apply').length, 0);
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
  sharing = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.sent('Prepare').length, 1);
  await lab.respond(lab.run('activeTransition.checkId'));
  await lab.tick();
  assert.equal(lab.sent('Prepare').length, 2);
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal(lab.run('DWS_CUR_STATE'), 'Combined Node1');
});

test('call entry isolates an independent source even if Remote Access blocks automation', async () => {
  for (const blocked of [true, false]) {
    let source = '1';
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('RemoteAccess.get')) return timeout();
      if (path.endsWith('SetMainVideoSource')) {
        if (!blocked) source = '1';
        return saved;
      }
    } });
    source = '3';
    await lab.run("handleCallStatus('1')");
    assert.equal(lab.calls('SetMainVideoSource').length, blocked ? 3 : 1);
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
    assert.equal(lab.run('callActive'), false);
    assert.equal(lab.calls('RemoteAccess.get').length, blocked ? 0 : 3);
    assert.equal(lab.calls('SAM.Setup').length, 0);
  }
});

async function interruptCameraVerification(startup, point) {
  const delayed = deferred();
  let source = startup ? '3' : '1', calls = startup ? 1 : 0, waiting = false;
  const lab = runtime({ state: 'Combined Node1', three: true, primary: () => calls, intercept(path, params) {
    if (path.endsWith('Alert.Display') && params.Title === 'Camera Mode') {
      if (point === 'warning') return delayed.promise;
      waiting = true;
    }
    if (path.endsWith('SetMainVideoSource')) return saved;
    if (path.endsWith('MainVideoSource.get')) {
      if (waiting) { waiting = false; return delayed.promise; }
      return source;
    }
  } });
  let work = lab.run('registerLinkLocal = () => {}; init()');
  if (!startup) {
    await work;
    calls = 1;
    source = '3';
    work = lab.run("handleCallStatus('1')");
  }
  await flush();
  assert.equal(lab.calls('MainVideo.Mute').length, 0);
  assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
  source = '1';
  await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
  return { lab, work, delayed };
}

test('input 1 returning during a warning resumes startup and call entry without changing mute', async () => {
  for (const startup of [true, false]) {
    const { lab, work, delayed: warning } = await interruptCameraVerification(startup, 'warning');
    warning.resolve(saved);
    await work;
    assert.equal(lab.run('cameraPause'), undefined);
    assert.equal(lab.run('callActive'), true);
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.calls('MainVideo.Unmute').length, 0);
  }
});

test('workspace confirmation takes over an interrupted correction and cancellation rechecks it', async () => {
  for (const cancel of ['No', 'timeout']) {
    let source = '1', writes = 0;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, manualClock: true, intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) {
        if (++writes > 1) source = '1';
        return saved;
      }
    } });
    source = '3';
    const guard = lab.handlers['Status.Video.Input.MainVideoSource.on']('3');
    await lab.advance(149);
    await lab.request('Split');
    assert.equal(source, '1');
    await lab.advance(1);
    await guard;
    source = '3';
    if (cancel === 'No') await lab.respond(lab.run('activeTransition.request.feedbackId'), '2');
    else await lab.advance(60000);
    await flush();
    assert.equal(source, '1');
    assert.equal(lab.phase(), undefined);
    assert.equal(lab.calls('Patch').length + lab.calls('Post').length, 0);
  }
});

test('fixed correction reconciles input 1 after lost acknowledgement or readback', async () => {
  for (const failure of ['command', 'read', 'fallback']) {
    let source = '1', repair = false, lost = false;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) {
        if (lost) { lost = false; return timeout(); }
        return source;
      }
      if (path.endsWith('SetMainVideoSource')) {
        if (!repair) source = 'Composed';
        else {
          if (failure !== 'fallback' || params.ConnectorId === 1) source = '1';
          if (failure !== 'read') return { status: 'Error' };
          lost = true;
        }
      }
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'sxs');
    source = '3';
    repair = true;
    await lab.run("guardManualSource('3')");
    assert.equal(source, '1');
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Manual mode on input 1/);
  }
});

test('Rooms and Presenter repair clears Persistent tracking before advertising Manual', async () => {
  for (const rejected of [false, true]) {
    let source = '1', repair = false;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
      if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) source = repair ? '1' : 'Composed';
      if (repair && rejected && path.endsWith('PresenterTrack.Set')) return { status: 'Error' };
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'randp');
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Persistent');
    source = '3';
    repair = true;
    await lab.run("guardManualSource('3')");
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
    assert.equal(lab.run('cameraMode'), rejected ? undefined : 'manual');
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, rejected ? /tracking unconfirmed/ : /Manual mode/);
  }
});

test('failed reveal and replacement retain the staged target and Node receipts across restart', async () => {
  for (const split of [false, true]) {
    const connected = split ? [] : [mic('one'), nav('nav1')];
    const get = () => snapshot(split ? original : target);
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', connected, get,
      intercept: panelRevealFailure({ blockRecovery: true }).intercept });
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    assert.ok(lab.phase());
    assert.ok(!lab.calls('Prompt.Display').some(([p]) => /successfully/i.test(p.Text)));
    const durable = await readState(lab);
    assert.equal(durable.PENDING.finalizing, true);
    assert.equal(durable.STATE, durable.PENDING.target);
    const next = await restart(lab, { state: durable.STATE, savedState: durable, connected, get });
    await next.tick();
    assert.equal(next.phase(), undefined);
    assert.deepEqual((await readState(next)).LAST_PRIMARY.tokens, durable.PENDING.tokens);
    assert.equal(next.calls('Patch').length, 0);
    assertRecoveryMessages(next, durable.PENDING);
  }
});

test('Retry Controls repairs only the panel and rejects stale or duplicate responses', async () => {
  for (const split of [true, false]) {
    const panel = panelRevealFailure({ blockRecovery: true });
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', connected: split ? [] : [mic('one'), nav('nav1')],
      get: () => snapshot(split ? original : target), intercept: panel.intercept,
    });
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    const counts = () => ['Patch', 'Post', 'SAM.Setup', 'SetMainVideoSource', 'LocalOutput.Add'].map(key => lab.calls(key).length);
    const before = counts();
    assert.equal(lab.phase(), 'AwaitingControls');
    const id = lab.run('activeTransition.checkId');
    assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], 'Retry Controls');
    if (!split) {
      await lab.respond(id, '1', 'other');
      assert.equal(lab.run('activeTransition.checkId'), id);
    }
    await lab.respond(id);
    panel.active = false;
    await lab.respond(id);
    assert.equal(lab.phase(), 'AwaitingControls');
    const next = lab.run('activeTransition.checkId');
    await Promise.all([lab.respond(next), lab.respond(next)]);
    assert.equal(lab.phase(), undefined);
    assert.equal((await readState(lab)).PENDING, undefined);
    if (split) {
      assert.equal(lab.sent('ClearSplitNotice').length, 1);
      before[1]++;
    }
    assert.deepEqual(counts(), before);
    assert.deepEqual(lab.calls('Prompt.Display').filter(([p]) => /successfully/i.test(p.Text)).map(([p]) => p.Target), ['OSD', 'Controller']);
  }
});

test('Node retries interrupted rejected reads after idle and blocks unreadable idle settings', async () => {
  for (const activity of ['call', 'sharing', 'unknown', 'idle']) {
    const read = deferred();
    const suffix = activity === 'sharing' ? 'Standby.Control.get' : 'Audio.Volume.get';
    let busy = false, first = true;
    const nodeConfig = { SPLIT_SETTINGS: { volume: 47, standby: 'On', halfwake: 'Auto',
      presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55 } };
    const peer = runtime({ secondary: true, nodeConfig, manualClock: true,
      primary: () => busy && activity === 'call' ? 1 : 0,
      presentation: () => busy && activity === 'unknown' ? timeout() :
        { Mode: busy && activity === 'sharing' ? 'Sending' : 'Off' },
      intercept(path) {
        if (first && path.endsWith(suffix)) {
          first = false;
          return read.promise;
        }
        if (path.endsWith('Audio.Volume.get')) return '21';
        if (path.endsWith('Standby.Control.get')) return 'On';
      },
    });
    await peer.advance(0);
    assert.equal(first, false);
    busy = true;
    read.reject(Error('interrupted'));
    await peer.advance(6000);
    assert.equal(peer.calls('Macro.Save').length, 0);
    assert.equal(peer.calls(suffix).length, 1);
    busy = false;
    await peer.advance(3000);
    assert.equal(await peer.run('startup'), activity !== 'idle');
    assert.equal(peer.calls(suffix).length, activity === 'idle' ? 1 : 2);
    assert.equal(peer.calls('Audio.Volume.Set').length + peer.calls('Standby.Control.set').length, 0);
    assert.equal(peer.calls('Macro.Save').length, activity === 'idle' ? 0 : 1);
  }
});

test('a new call retires EndCall retries before Remote Access verification completes', async () => {
  const remote = deferred();
  let delay = false, attempts = 0;
  const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
    intercept(path) { if (delay && path.endsWith('RemoteAccess.get')) return remote.promise; },
    transport({ message, dispatch }) {
      if (message.endsWith(':EndCall')) {
        attempts++;
        return { StatusCode: 503 };
      }
      return dispatch().then(() => accepted);
    },
  });
  await lab.run("handleCallStatus('1')");
  await lab.run("handleCallStatus('0')");
  delay = true;
  const start = lab.run("handleCallStatus('1')");
  await lab.advance(3000);
  assert.equal(attempts, 1);
  assert.equal(lab.run('callActive'), false);
  remote.resolve({});
  await start;
  assert.equal(lab.run('callActive'), true);
});

test('a deferred EndCall resumes only for a cancelled Split without an intervening call', async () => {
  for (const outcome of ['cancel', 'timeout', 'newCall', 'split']) {
    const attempts = [];
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
      get: () => snapshot(original),
      transport({ message, dispatch }) {
        if (message.endsWith(':EndCall')) {
          attempts.push(message);
          if (attempts.length === 1) return { StatusCode: 503 };
        }
        return dispatch().then(() => accepted);
      },
    });
    await lab.run("handleCallStatus('1')");
    await lab.run("handleCallStatus('0')");
    await lab.request('Split');
    await lab.advance(1500);
    assert.equal(attempts.length, 1);
    if (outcome === 'newCall') await lab.run("handleCallStatus('1')");
    if (outcome === 'timeout') await lab.advance(60000);
    else await lab.respond(lab.run('activeTransition.request.feedbackId'), outcome === 'split' ? '1' : '2');
    await lab.advance(4000);
    assert.equal(lab.phase(), undefined);
    assert.equal(attempts.length, outcome === 'cancel' || outcome === 'timeout' ? 2 : 1);
    assert.equal(new Set(attempts).size, 1);
  }
});

test('partial combinations correct the excluded camera even during active Remote Access', async () => {
  for (const [state, excluded] of [['Combined Node1', '3'], ['Combined Node2', '2'], ['Split', '2']]) {
    let source = '1';
    const lab = await audioRoom({ state, three: true, intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) source = simulatedSource(params);
      if (path.endsWith('RemoteAccess.get')) return { Session: [{ State: 'Active' }] };
    } });
    source = excluded;
    await lab.run("handleCallStatus('1')");
    assert.equal(source, '1');
    assert.equal(lab.run('callActive'), false);
    assert.equal(lab.calls('MainVideo.Mute').length + lab.calls('Post').length + lab.calls('SAM.Setup').length, 0);
  }
});

test('Retry Controls stays locked across lost evidence, a busy room and a dismissed prompt', async () => {
  const panel = panelRevealFailure();
  let available = true, busy = false;
  const lab = runtime({ connected: [mic('one'), nav('nav1')], get: () => snapshot(available ? target : original),
    primary: () => busy ? 1 : 0, intercept: panel.intercept,
  });
  await lab.confirm('Combine');
  await lab.tick();
  assert.equal(lab.phase(), 'AwaitingControls');
  const receipt = (await readState(lab)).PENDING;
  const writes = () => ['Post','Patch','SAM.Setup','Macro.Save'].map(key => lab.calls(key).length);
  const before = writes();
  panel.active = false;
  available = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'AwaitingControls');
  available = true;
  busy = true;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'AwaitingControls');
  const dismissed = lab.run('activeTransition.checkId');
  const clear = lab.handlers['Event.UserInterface.Message.Prompt.Cleared.on'];
  await clear({ FeedbackId: dismissed });
  busy = false;
  await lab.respond(dismissed);
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.equal(lab.run('activeTransition.checkId'), undefined);
  await lab.run("handleWidget({ WidgetId: 'dws_recheck', Type: 'released' })");
  await clear({ FeedbackId: dismissed });
  await lab.respond(dismissed);
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.deepEqual(writes(), before);
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), undefined);
  assert.deepEqual((await readState(lab)).LAST_PRIMARY, receipt);
  assert.deepEqual(writes().slice(0, 3), before.slice(0, 3));
});

test('camera changes during Remote Access verification block setup until isolated', async () => {
  for (const active of [false, true]) {
    const remote = deferred();
    let source = '1';
    const lab = await audioRoom({ state: 'Combined Node1', three: true, primary: () => 0, intercept(path) {
      if (path.endsWith('RemoteAccess.get')) return remote.promise;
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) return saved;
    } });
    const work = lab.run("handleCallStatus('1')");
    await flush();
    assert.equal(lab.calls('RemoteAccess.get').length, 1);
    source = '3';
    remote.resolve({ Session: [{ State: active ? 'Active' : 'Ended' }] });
    await work;
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
    assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
    assert.equal(lab.calls('SAM.Setup').length, 0);
    assert.equal(lab.run('callActive'), false);
    assert.equal(lab.run('cameraPause'), 'call');
  }
});

test('input 1 events invalidate a stale negative or rejected final source read', async () => {
  for (const startup of [false, true]) {
    const { lab, work, delayed: last } = await interruptCameraVerification(startup, 'read');
    if (startup) last.reject(Error('late failure'));
    else last.resolve('3');
    await work;
    assert.equal(lab.run('callActive'), true);
    assert.equal(lab.run('cameraPause'), undefined);
    assert.equal(lab.calls('MainVideo.Unmute').length, 0);
  }
});

test('call setup pauses after monitoring and resumes without repeating completed work', async () => {
  for (const hangup of [true, false]) {
    let source = '1', calls = 0;
    const monitor = deferred();
    const lab = await audioRoom({ state: 'Combined Node1', three: true, primary: () => calls, setup: () => monitor.promise,
      intercept(path) {
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) return saved;
      },
    });
    calls = 1;
    const start = lab.run("handleCallStatus('1')");
    await flush();
    assert.equal(lab.calls('SAM.Setup').length, 1);
    source = '3';
    monitor.resolve();
    await start;
    assert.equal(lab.run('cameraPause'), 'setup');
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
    assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
    assert.equal(lab.calls('Post').length, 0);
    source = '1';
    if (hangup) {
      calls = 0;
      await lab.run("handleCallStatus('0')");
    }
    await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
    assert.equal(lab.run('cameraPause'), undefined);
    assert.equal(lab.run('callSetup'), undefined);
    assert.equal(lab.run('callActive'), !hangup);
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.calls('MainVideo.Unmute').length, 0);
    assert.equal(lab.calls('Post').some(([, xml]) => xml.includes(':Closeup')), !hangup);
  }
});

test('final fixed fallback retries reads and accepts late verified input 1 only for the owning mode', async () => {
  for (const retry of ['read', 'event', 'superseded']) {
    let source = '1', repair = false, unavailable = 0;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) {
        if (unavailable > 0) { unavailable--; return timeout(); }
        return source;
      }
      if (path.endsWith('SetMainVideoSource')) {
        if (repair && Array.isArray(params.ConnectorId)) return { status: 'Error' };
        if (repair) unavailable = retry === 'read' ? 1 : 3;
        source = simulatedSource(params);
      }
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'sxs');
    source = '3';
    repair = true;
    await lab.run("guardManualSource('3')");
    assert.equal(lab.calls('SetMainVideoSource').filter(([p]) => p.ConnectorId === 1).length, 1);
    repair = false;
    if (retry === 'superseded') await lab.callControl('camera', 'auto');
    await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
    assert.equal(lab.run('cameraMode'), retry === 'superseded' ? 'auto' : 'manual');
    assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('Manual mode')).length,
      retry === 'superseded' ? 0 : 1);
  }
});

test('Manual fallback retains Presenter Track cleanup responsibility after discovery is lost', async () => {
  for (const rejected of [true, false]) {
    let source = '1', connected = true, fail = rejected;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
      if (path.endsWith('PresenterTrack.Availability.get')) return connected ? 'Available' : 'Unavailable';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) source = connected ? simulatedSource(params) : '1';
      if (path.endsWith('PresenterTrack.Set') && !connected && fail) return { status: 'Error' };
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'randp');
    connected = false;
    await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Unavailable');
    source = '3';
    await lab.run("guardManualSource('3')");
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
    assert.equal(lab.run('cameraMode'), rejected ? undefined : 'manual');
    assert.equal(lab.run('presenterMayTrack'), rejected);
    fail = false;
    await lab.run("handleCallStatus('0')");
    assert.equal(lab.run('presenterMayTrack'), false);
  }
});

test('new activity during staged persistence or control reveal retains the verified target', async () => {
  for (const point of ['staging', 'reveal', 'retry', 'noEvent']) {
    const panel = panelRevealFailure();
    panel.active = point === 'retry';
    let busy = false, armed = !panel.active;
    const lab = runtime({ connected: [mic('one'), nav('nav1')],
      presentation: () => ({ Mode: busy ? 'Sending' : 'Off' }),
      save(_, body) {
        if (point === 'staging' && body.includes('"finalizing":true') && armed) {
          armed = false;
          lab.run('noteActivity()');
        }
        return saved;
      },
      intercept(path, params, xml) {
        const failure = panel.intercept(path, params, xml);
        if (failure) return failure;
        if (armed && panel.revealed && (path.endsWith('Panel.Update') || path.endsWith('Panel.Save'))) {
          armed = false;
          busy = true;
          if (point !== 'noEvent') lab.run('noteActivity()');
        }
      },
    });
    await lab.confirm('Combine');
    await lab.tick();
    if (panel.active) {
      panel.active = false;
      armed = true;
      await lab.respond(lab.run('activeTransition.checkId'));
    }
    assert.equal(lab.phase(), 'AwaitingControls');
    assert.equal((await readState(lab)).PENDING.finalizing, true);
    assert.equal(lab.calls('Prompt.Display').some(([p]) => /successfully/i.test(p.Text)), false);
    busy = false;
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.phase(), undefined);
    assert.equal(lab.calls('SAM.Setup').length, 1);
  }
});

test('activity during the completion save restores the staged checkpoint before retry', async () => {
  for (const event of [true, false]) {
    let armed = true, calls = 0;
    const lab = runtime({ connected: [mic('one'), nav('nav1')], primary: () => calls,
      save(_, body) {
        if (armed && body.includes('LAST_PRIMARY')) {
          armed = false;
          calls = 1;
          if (event) lab.run("handleCallStatus('1')");
        }
        return saved;
      },
    });
    await lab.confirm('Combine');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingControls');
    assert.deepEqual((await readState(lab)).PENDING, (await readState(lab, -2)).LAST_PRIMARY);
    assert.equal(lab.calls('Prompt.Display').some(([p]) => /successfully/i.test(p.Text)), false);
    calls = 0;
    if (event) await lab.run("handleCallStatus('0')");
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.phase(), undefined);
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.sent('Apply').length, 1);
  }
});

test('failed final persistence after Retry Controls never repeats Combine configuration', async () => {
  const panel = panelRevealFailure();
  let rejectSave = true;
  const lab = runtime({ connected: [mic('one'), nav('nav1')],
    save: (_, body) => rejectSave && body.includes('LAST_PRIMARY') ? { status: 'Error' } : saved,
    intercept: panel.intercept,
  });
  await lab.confirm('Combine');
  await lab.tick();
  const receipt = (await readState(lab)).PENDING;
  panel.active = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], 'Retry Controls');
  rejectSave = false;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), undefined);
  assert.deepEqual((await readState(lab)).LAST_PRIMARY, receipt);
  for (const key of ['Patch','SAM.Setup']) assert.equal(lab.calls(key).length, 1);
  assert.equal(lab.sent('Apply').length, 1);
});

test('idle Node recovery diagnostics identify the setting without exposing its response', async () => {
  for (const setting of ['Audio.Volume', 'Connector.3.PresentationSelection', 'Standby.Control',
    'Standby.Halfwake.Mode', 'Audio.Ultrasound.MaxVolume']) {
    const nodeConfig = { SPLIT_SETTINGS: { volume: 47, standby: 'On', halfwake: 'Auto',
      presentation: { 3: 'OnConnect', 4: 'OnConnect' }, ultrasound: 55 } };
    const peer = runtime({ secondary: true, nodeConfig, intercept(path) {
      if (path.endsWith(setting + '.get')) return timeout();
    } });
    assert.equal(await peer.run('startup'), false);
    assert.ok(peer.errors.some(line => line.includes(setting)));
    assert.doesNotMatch(peer.errors.join(), /sensitive|47|55|OnConnect/);
    assert.equal(peer.calls('Macro.Save').length, 0);
  }
});

test('outgoing video mute belongs to the user during calls, hangup and workspace recovery', async () => {
  let source = '1', allow = true;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) return source;
    if (path.endsWith('SetMainVideoSource')) {
      if (allow) source = simulatedSource(params);
      return saved;
    }
  } });
  await lab.run("handleCallStatus('1')");
  source = '3';
  await lab.handlers['Status.Video.Input.MainVideoSource.on'](source);
  assert.equal(source, '1');
  allow = false;
  source = '3';
  await lab.handlers['Status.Video.Input.MainVideoSource.on'](source);
  await lab.run("handleCallStatus('0')");
  await lab.request('Split');
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.calls('MainVideo.Mute').length + lab.calls('MainVideo.Unmute').length, 0);
  assert.ok(lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
});

test('delayed Remote Access cannot bypass input 1 correction in Split or either partial combination', async () => {
  for (const [state, sourceId] of [['Split','2'], ['Combined Node1','3'], ['Combined Node2','2']]) {
    const remote = deferred();
    let source = '1', allow = false;
    const lab = await audioRoom({ state, three: true, intercept(path, params) {
      if (path.endsWith('RemoteAccess.get')) return remote.promise;
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) {
        if (allow) source = simulatedSource(params);
        return saved;
      }
    } });
    const work = lab.run("handleCallStatus('1')");
    await flush();
    source = sourceId;
    await lab.handlers['Status.Video.Input.MainVideoSource.on'](source);
    assert.equal(lab.calls('SAM.Setup').length, 0);
    allow = true;
    remote.resolve({});
    await work;
    assert.equal(source, '1');
    assert.equal(lab.run('callActive'), true);
    assert.equal(lab.calls('MainVideo.Mute').length + lab.calls('MainVideo.Unmute').length, 0);
    assert.equal(lab.calls('SAM.Setup').length, state === 'Split' ? 0 : 1);
  }
});

test('Split repair interrupted by a call retains the checkpoint without replaying Apply', async () => {
  const panel = panelRevealFailure();
  let armed = false;
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original),
    intercept(path, params, xml) {
      if (armed && path.endsWith('Panel.Save') && params.PanelId === 'dws_controls') {
        armed = false;
        lab.run("handleCallStatus('1')");
      }
      return panel.intercept(path, params, xml);
    },
  });
  await lab.confirm('Split');
  await lab.tick();
  panel.active = false;
  armed = true;
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'AwaitingControls');
  assert.equal((await readState(lab)).PENDING.target, 'Split');
  await lab.run("handleCallStatus('0')");
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), undefined);
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal(lab.calls('Patch').length, 1);
  assert.equal((await readState(lab)).STATE, 'Split');
});

test('independent camera events force input 1 even when source reads fail', async () => {
  for (const mode of ['auto', 'manual', 'sxs']) {
    let unavailable = false;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
      if (unavailable && path.endsWith('MainVideoSource.get')) return timeout();
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', mode);
    const sourceWrites = recordSourceWrites(lab);
    unavailable = true;
    await lab.handlers['Status.Video.Input.MainVideoSource.on']('3');
    const attempts = sourceWrites();
    assert.ok(attempts.length > 0 && attempts.length <= 3);
    assert.ok(attempts.every(([p]) => p.ConnectorId === 1));
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
    assert.equal(lab.calls('Alert.Display').at(-1)[0].Duration, 0);
  }
});

test('a Composed result cannot confirm Rooms and Presenter after losing its presenter', async () => {
  for (const scenario of ['before', 'during', 'rediscovered', 'same connector notification']) {
    let source = '1', presenter = true, correcting = false;
    const composed = deferred();
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
      if (path.endsWith('PresenterTrack.Availability.get')) return presenter ? 'Available' : 'Unavailable';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
      if (path.endsWith('SetMainVideoSource')) {
        source = simulatedSource(params);
        if (correcting && scenario !== 'before' && source === 'Composed') return composed.promise;
      }
      if (path.endsWith('MainVideoSource.get')) return source;
    } });
    await lab.run("handleCallStatus('1')");
    await lab.callControl('camera', 'randp');
    const lose = async () => {
      presenter = false;
      await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Unavailable');
    };
    if (scenario === 'before') await lose();
    source = '3';
    correcting = true;
    const work = lab.handlers['Status.Video.Input.MainVideoSource.on']('3');
    await flush();
    if (scenario === 'during' || scenario === 'rediscovered') await lose();
    if (scenario === 'rediscovered') {
      presenter = true;
      await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Available');
    }
    if (scenario === 'same connector notification') await lab.handlers['Config.Cameras.PresenterTrack.Connector.on']('4');
    composed.resolve(saved);
    await work;
    assert.equal(source, '1');
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
  }
});

// A successful command need not change the reported source immediately.
function heldCameraSource() {
  const camera = {
    source: '1',
    intercept(path) {
      if (path.endsWith('MainVideoSource.get')) return camera.source;
      if (path.endsWith('SetMainVideoSource')) return saved;
    },
  };
  return camera;
}

test('a delayed camera resume cannot release automation or restore a pause after hangup', async () => {
  for (const duringSetup of [true, false]) {
    const count = deferred();
    const camera = heldCameraSource();
    let hold = false;
    const lab = await audioRoom({ state: 'Combined Node1', three: true,
      primary: () => hold ? count.promise : 0,
      setup() { if (duringSetup) camera.source = '3'; },
      intercept: camera.intercept,
    });
    if (!duringSetup) camera.source = '3';
    await lab.run("handleCallStatus('1')");
    camera.source = '1';
    hold = true;
    const resuming = lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
    await flush();
    assert.equal(lab.run('cameraPause'), duringSetup ? 'setup' : 'call');
    assert.equal(lab.run('currentCall(callGeneration)'), false);
    hold = false;
    await lab.run("handleCallStatus('0')");
    count.reject(Error('stale'));
    await resuming;
    assert.equal(lab.run('cameraPause'), undefined);
    await lab.request('Split');
    assert.equal(lab.phase(), 'AwaitingConfirmation');
  }
});

test('in-call selections wait for final setup and never transfer to another call', async () => {
  for (const hangup of [false, true]) {
    const clear = deferred();
    let hold = false;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
      if (hold && path.endsWith('Graphics.Clear')) return clear.promise;
    } });
    hold = true;
    const work = lab.run("handleCallStatus('1')");
    await flush();
    await lab.callControl('camera', 'manual');
    await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, 'dws_fixed_sxs') });
    assert.equal(lab.calls('SetMainVideoSource').length, 0);
    const end = hangup && lab.run("handleCallStatus('0')");
    hold = false;
    clear.resolve(saved);
    await Promise.all([work, end]);
    if (hangup) await lab.run("handleCallStatus('1')");
    assert.equal(lab.run('cameraMode'), hangup ? 'auto' : 'sxs');
    assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), hangup ? '1' : 'Composed');
  }
});

async function interruptAutomationPanel(pauses, failures) {
  const camera = heldCameraSource();
  let attempts = 0, calls = 0;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, primary: () => calls,
    intercept(path, params) {
      if (path.endsWith('Panel.Save') && params.PanelId.startsWith('dws_automation_enabled_c')) {
        attempts++;
        if (attempts <= pauses) camera.source = '3';
        if (attempts <= failures) return { status: 'Error' };
      }
      return camera.intercept(path);
    },
  });
  calls = 1;
  await lab.run("handleCallStatus('1')");
  for (let i = 0; i < pauses; i++) {
    assert.equal(lab.run('cameraPause'), 'setup');
    camera.source = '1';
    await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
  }
  return { lab, attempts };
}

test('a failed in-call panel remains unfinished across camera recovery without repeating monitoring', async () => {
  for (const permanent of [false, true]) {
    const { lab, attempts } = await interruptAutomationPanel(permanent ? 0 : 1, permanent ? 3 : 1);
    assert.equal(lab.run('callSetup'), undefined);
    if (permanent) assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /in-call controls/);
    assert.equal(attempts, permanent ? 3 : 2);
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.calls('Post').length, 1);
  }
});

function interruptCompletion(point) {
  let armed = true;
  const interruption = {
    busy: false,
    intercept(path) {
      if (armed && point === 'reveal' && path.endsWith('Panel.Update')) interruption.busy = true;
    },
    save(_, body) {
      if (armed && ((point === 'save' && body.includes('LAST_PRIMARY')) ||
          (point === 'staging' && body.includes('"finalizing":true')))) interruption.busy = true;
      return saved;
    },
    async resume(lab) {
      armed = interruption.busy = false;
      await lab.respond(lab.run('activeTransition.checkId'));
    },
  };
  return interruption;
}

test('participating Nodes must remain idle across staging, reveal and final persistence', async () => {
  for (const point of ['staging', 'reveal', 'save']) {
    for (const split of [true, false]) {
      const interruption = interruptCompletion(point);
      const lab = runtime({ state: split ? 'Combined Node1' : 'Split',
        connected: split ? [] : [mic('one'), nav('nav1')], get: () => snapshot(split ? original : target),
        activity: () => interruption.busy && point === 'reveal' ? timeout() : idle(interruption.busy ? 1 : 0),
        intercept: interruption.intercept, save: interruption.save,
      });
      await lab.confirm(split ? 'Split' : 'Combine');
      await lab.tick();
      assert.equal(lab.phase(), 'AwaitingControls');
      assert.equal((await readState(lab)).PENDING.finalizing, true);
      assert.ok(!lab.calls('Prompt.Display').some(([p]) => /successfully/i.test(p.Text)));
      await interruption.resume(lab);
      assert.equal(lab.phase(), undefined);
      assert.equal(lab.sent('Apply').length, 1);
      assert.equal(lab.calls('SAM.Setup').length, split ? 0 : 1);
    }
  }
});

test('a late Retry Controls display rejection cannot invalidate the newer prompt', async () => {
  const panel = panelRevealFailure();
  const old = deferred();
  let first;
  const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path, params, xml) {
    if (!first && path.endsWith('Prompt.Display') && params['Option.1'] === 'Retry Controls') {
      first = params.FeedbackId;
      return old.promise;
    }
    return panel.intercept(path, params, xml);
  } });
  await lab.confirm('Combine');
  const reveal = lab.tick();
  await flush();
  await lab.run("handleWidget({ WidgetId: 'dws_recheck', Type: 'released' })");
  const latest = lab.run('activeTransition.checkId');
  assert.notEqual(latest, first);
  old.reject(Error('expired'));
  await reveal;
  assert.equal(lab.run('activeTransition.checkId'), latest);
  panel.active = false;
  await lab.respond(latest);
  assert.equal(lab.phase(), undefined);
});

test('loss of both recovery surfaces retries only the pending button until user authorization', async () => {
  for (const dismiss of [true, false]) {
    const panel = panelRevealFailure({ blockRecovery: true });
    let reject = !dismiss;
    const lab = runtime({ connected: [mic('one'), nav('nav1')], intercept(path, params, xml) {
      if (reject && path.endsWith('Prompt.Display') && params['Option.1'] === 'Retry Controls') return { status: 'Error' };
      return panel.intercept(path, params, xml);
    } });
    await lab.confirm('Combine');
    await lab.tick();
    const previous = lab.run('activeTransition.checkId');
    if (dismiss) await lab.handlers['Event.UserInterface.Message.Prompt.Cleared.on']({ FeedbackId: previous });
    const writes = lab.calls('Macro.Save').length;
    panel.active = reject = false;
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingControls');
    assert.match(lab.calls('Panel.Save').at(-1)[1], /Retry Controls/);
    assert.equal(lab.calls('Macro.Save').length, writes);
    assert.equal(lab.run('activeTransition.checkId'), undefined);
    await lab.run("handleWidget({ WidgetId: 'dws_recheck', Type: 'released' })");
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.phase(), undefined);
    assert.equal(lab.sent('Apply').length, 1);
  }
});

test('Three-Way completion waits for both Nodes and retains their exact receipts', async () => {
  for (const node of [1, 2]) {
    const interruption = interruptCompletion('save');
    const lab = runtime({ state: 'Combined All', three: true,
      get: () => snapshot([...original, ...group([9, 10, 11], 300)]),
      activity: params => idle(0, interruption.busy && params.Url.includes('node' + node + '.') ? 'Sending' : 'Off'),
      save: interruption.save,
    });
    await lab.confirm('Split');
    await lab.tick();
    assert.equal(lab.phase(), 'AwaitingControls');
    const receipt = (await readState(lab)).PENDING;
    assert.equal(receipt.tokens.length, 2);
    await interruption.resume(lab);
    assert.deepEqual((await readState(lab)).LAST_PRIMARY, receipt);
    assert.equal(lab.calls('Patch').length, 1);
    assert.equal(lab.sent('Apply').length, 2);
    assert.equal(lab.phase(), undefined);
  }
});

test('transient rejected setup commands retry only the unfinished action', async () => {
  for (const command of ['Panel.Update', 'Graphics.Clear', 'SpeakerTrack.Set']) {
    let active = false, attempts = 0;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
      if (command === 'Panel.Update' && params?.PanelId !== 'dws_controls') return;
      if (active && path.endsWith(command) && ++attempts === 1) return timeout();
    } });
    active = true;
    await lab.run("handleCallStatus('1')");
    assert.equal(attempts, 2);
    assert.equal(lab.run('callSetup'), undefined);
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.calls('Post').length, 1);
    await lab.callControl('camera', 'sxs');
    assert.equal(lab.run('cameraMode'), 'sxs');
  }
});

test('camera pauses do not reset the attempt count of an unfinished panel write', async () => {
  const { lab, attempts } = await interruptAutomationPanel(2, 3);
  assert.equal(attempts, 3);
  assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('in-call controls')).length, 1);
  assert.equal(lab.calls('SAM.Setup').length, 1);
});

async function verifyNodeOneVoiceSwitching(lab) {
  const speak = lab.run('monitoringHandler');
  const event = { Zone: { State: 'High', Label: 'NODE 1 ROOM' }, Assets: { Camera: { InputConnector: 2 } } };
  await speak(event);
  lab.elapse(4000);
  await speak(event);
  assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 2);
}

test('exhausted UI work releases automation and waits for a new call before retrying', async () => {
  for (const command of ['Panel.Save', 'Panel.Update', 'Graphics.Clear']) {
    let fail = true, attempts = 0;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
      if (!path.endsWith(command)) return;
      if (command === 'Panel.Save' && !params.PanelId.startsWith('dws_fixed_sxs_c')) return;
      if (command === 'Panel.Update' && params.Location !== 'Hidden') return;
      attempts++;
      if (fail) return { status: 'Error' };
    } });
    await lab.run("handleCallStatus('1')");
    assert.equal(attempts, 3);
    assert.equal(lab.run('callSetup'), undefined);
    fail = false;
    await lab.run("handleCallStatus('1')");
    await lab.advance(30000);
    assert.equal(attempts, 3);
    await verifyNodeOneVoiceSwitching(lab);
    await lab.callControl('camera', 'manual');
    assert.equal(lab.run('cameraMode'), 'manual');
    await lab.run("handleCallStatus('0')");
    const before = attempts;
    await lab.run("handleCallStatus('1')");
    assert.equal(attempts, before + 1);
    assert.equal(lab.run('callSetup'), undefined);
  }
});

test('a missing control does not skip later controls or repeat successful panel writes', async () => {
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
    if (path.endsWith('Panel.Save') && params.PanelId.startsWith('dws_audience_disabled_c')) return timeout();
  } });
  await lab.run("handleCallStatus('1')");
  const saves = id => lab.calls('Panel.Save').filter(([p]) => p.PanelId === control(lab, id)).length;
  assert.equal(saves('dws_audience_disabled'), 3);
  assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), []);
  await lab.callControl('audience', 'off');
  assert.equal(lab.run('audienceEnabled'), true);
  for (const id of ['dws_automation_enabled', 'dws_audience_enabled', 'dws_fixed_randp', 'dws_fixed_sxs']) {
    assert.equal(saves(id), 1);
  }
  await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, 'dws_fixed_sxs') });
  assert.equal(lab.run('cameraMode'), 'sxs');
  assert.equal(saves('dws_audience_disabled'), 3);
});

test('presenter loss and return during selection or tracking invalidate the requested composition', async () => {
  for (const delay of ['SetMainVideoSource', 'PresenterTrack.Set']) {
    let available = true, armed = false, source = '1';
    const wait = deferred();
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
      if (path.endsWith('PresenterTrack.Availability.get')) return available ? 'Available' : 'Unavailable';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
      if (path.endsWith('SetMainVideoSource')) source = simulatedSource(params);
      if (path.endsWith('MainVideoSource.get')) return source;
      if (armed && path.endsWith(delay)) { armed = false; return wait.promise; }
    } });
    await lab.run("handleCallStatus('1')");
    armed = true;
    const select = lab.callControl('camera', 'randp');
    await flush();
    assert.equal(armed, false);
    for (available of [false, true]) {
      await lab.handlers['Status.Cameras.PresenterTrack.Availability.on'](available ? 'Available' : 'Unavailable');
    }
    wait.resolve(saved);
    await select;
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.equal(source, '1');
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
  }
});

test('the owning call keeps only the latest choice across a camera pause', async () => {
  for (const hangup of [true, false]) {
    let source = '1', calls = 0, delay = true;
    const clear = deferred();
    const lab = await audioRoom({ state: 'Combined Node1', three: true, primary: () => calls,
      intercept(path, params) {
        if (path.endsWith('Graphics.Clear') && delay) return clear.promise;
        if (path.endsWith('MainVideoSource.get')) return source;
        if (path.endsWith('SetMainVideoSource')) {
          if (!delay) source = simulatedSource(params);
          return saved;
        }
      },
    });
    calls = 1;
    const work = lab.run("handleCallStatus('1')");
    await flush();
    await lab.callControl('camera', 'manual');
    source = '3';
    clear.resolve(saved);
    await work;
    assert.equal(lab.run('cameraPause'), 'setup');
    const writes = lab.calls('SetMainVideoSource').length;
    await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, 'dws_fixed_sxs') });
    await lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
      Type: 'changed', WidgetId: 'dws_incall_camera_stale', Value: 'auto',
    });
    assert.equal(lab.run('callSetup.selection.mode'), 'sxs');
    assert.equal(lab.calls('SetMainVideoSource').length, writes);
    delay = false;
    source = '1';
    if (hangup) {
      calls = 0;
      await lab.run("handleCallStatus('0')");
    }
    await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
    assert.equal(lab.run('callSetup'), undefined);
    assert.equal(source, hangup ? '1' : 'Composed');
    assert.equal(lab.run('cameraMode'), hangup ? 'auto' : 'sxs');
  }
});

test('a deferred selection survives exhausted panel saves and a separate banner retry', async () => {
  for (const three of [false, true]) {
    const gate = deferred();
    let saves = 0, clears = 0, armed = false;
    const lab = await audioRoom({ state: 'Combined Node1', three, intercept(path, params) {
      if (!armed) return;
      if (path.endsWith('Panel.Save') && params.PanelId.startsWith('dws_fixed_randp_c')) {
        saves++;
        return { status: 'Error' };
      }
      if (path.endsWith('Graphics.Clear') && ++clears === 1) return gate.promise;
    } });
    armed = true;
    const work = lab.run("handleCallStatus('1')");
    for (let i = 0; i < 5 && !clears; i++) await flush();
    assert.equal(clears, 1);
    await lab.callControl('camera', 'sxs');
    assert.equal(lab.calls('SetMainVideoSource').length, 0);
    gate.resolve({ status: 'Error' });
    await work;
    assert.equal(saves, 3);
    assert.equal(clears, 2);
    assert.equal(lab.run('cameraMode'), 'sxs');
    assert.equal(lab.calls('SAM.Setup').length, 1);
    assert.equal(lab.calls('Post').length, 2);
  }
});

test('an unverified automation button stays inactive until the next call', async () => {
  let fail = true;
  const id = 'dws_automation_disabled';
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
    if (fail && path.endsWith('Panel.Save') && params.PanelId.startsWith(id + '_c')) return timeout();
  } });
  const click = panel => lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({ PanelId: control(lab, panel) });
  await lab.run("handleCallStatus('1')");
  fail = false;
  await click('dws_fixed_sxs');
  await click(id);
  assert.equal(lab.run('cameraMode'), 'sxs');
  assert.equal(lab.calls('Panel.Update').filter(([p]) => p.PanelId === control(lab, id)).length, 0);
  await lab.run("handleCallStatus('0')");
  await lab.run("handleCallStatus('1')");
  await click('dws_fixed_sxs');
  await click(id);
  assert.equal(lab.run('cameraMode'), 'auto');
});

test('presenter discovery changes invalidate only choices queued before the change', async () => {
  for (const reselect of [false, true]) {
    const clear = deferred();
    let hold = false, available = true;
    const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
      if (hold && path.endsWith('Graphics.Clear')) return clear.promise;
      if (path.endsWith('PresenterTrack.Availability.get')) return available ? 'Available' : 'Unavailable';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
    } });
    hold = true;
    const work = lab.run("handleCallStatus('1')");
    await flush();
    await lab.callControl('camera', 'randp');
    for (available of [false, true]) {
      await lab.handlers['Status.Cameras.PresenterTrack.Availability.on'](available ? 'Available' : 'Unavailable');
    }
    if (reselect) await lab.callControl('camera', 'randp');
    assert.equal(lab.calls('SetMainVideoSource').length, 0);
    clear.resolve(saved);
    await work;
    assert.equal(lab.run('cameraMode'), reselect ? 'randp' : 'manual');
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, reselect ? 'Persistent' : 'Off');
    assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), reselect ? 'Composed' : '1');
  }
});

async function delayedSourceCorrection(initialView, report = '3') {
  const read = deferred();
  let hold = false, connector = '4', tracking;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
    if (tracking && path.endsWith('PresenterTrack.Set')) return tracking.promise;
    if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
    if (path.endsWith('PresenterTrack.Connector.get')) return connector;
    if (hold && path.endsWith('MainVideoSource.get')) { hold = false; return read.promise; }
  } });
  await lab.run("handleCallStatus('1')");
  if (initialView) await lab.callControl('camera', initialView);
  hold = true;
  const repair = lab.handlers['Status.Video.Input.MainVideoSource.on'](report);
  await flush();
  assert.equal(hold, false);
  return {
    lab,
    notify(id) {
      connector = id;
      return lab.handlers['Config.Cameras.PresenterTrack.Connector.on'](id);
    },
    holdTracking() {
      tracking = deferred();
      return () => tracking.resolve(saved);
    },
    async finish(observed = '3') {
      const sourceWrites = recordSourceWrites(lab);
      read.resolve(observed);
      await repair;
      return sourceWrites();
    },
  };
}

test('a delayed independent source read cannot invalidate a newer presenter selection', async () => {
  const { lab, notify, finish } = await delayedSourceCorrection('randp');
  await notify('4');
  await lab.callControl('camera', 'randp');
  assert.deepEqual(await finish(), []);
  assert.equal(lab.run('cameraMode'), 'randp');
  assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Persistent');
  assert.deepEqual([...lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId], [1, 2, 4]);
});

test('a delayed correction cannot adopt a presenter moved after a new selection', async () => {
  const { lab, notify, finish } = await delayedSourceCorrection();
  await lab.callControl('camera', 'randp');
  await notify('5');
  await finish();
  assert.equal(lab.run('cameraMode'), 'manual');
  assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
  assert.ok(!lab.calls('SetMainVideoSource').some(([p]) => [].concat(p.ConnectorId).includes(5)));
  assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
});

test('an active Rooms and Presenter view falls back when its camera disappears or moves', async () => {
  for (const moved of [false, true]) {
    const lab = await cameraRoom('Combined Node1');
    await lab.select('randp');
    const connector = lab.handlers['Config.Cameras.PresenterTrack.Connector.on'];
    await connector('4');
    assert.equal(lab.run('cameraMode'), 'randp');
    if (moved) {
      lab.camera.id = 5;
      await connector('5');
    } else {
      lab.camera.available = false;
      await lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Unavailable');
    }
    assert.equal(lab.view(), 1);
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
    assert.match(lab.calls('Alert.Display').at(-1)[0].Text, /Manual mode/);
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
  }
});

async function delayedFixedRollback(previous) {
  const presenter = { available: true };
  const gate = deferred();
  let armed = false;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
    if (path.endsWith('PresenterTrack.Availability.get')) return presenter.available ? 'Available' : 'Unavailable';
    if (path.endsWith('PresenterTrack.Connector.get')) return '4';
    if (!armed || !path.endsWith('SetMainVideoSource')) return;
    if (params.ConnectorId === 1) return { status: 'Error' };
    armed = false;
    return gate.promise;
  } });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', previous);
  armed = true;
  const selection = lab.callControl('camera', 'manual');
  await flush();
  assert.equal(armed, false);
  return { lab, presenter, gate, selection };
}

test('a same-connector notification or rediscovery invalidates a pending fixed rollback', async () => {
  for (const scenario of ['same connector notification', 'rediscovery']) {
    const { lab, presenter, gate, selection } = await delayedFixedRollback('randp');
    if (scenario === 'same connector notification') {
      await lab.handlers['Config.Cameras.PresenterTrack.Connector.on']('4');
    } else {
      for (const available of [false, true]) {
        presenter.available = available;
        await lab.handlers['Status.Cameras.PresenterTrack.Availability.on'](available ? 'Available' : 'Unavailable');
      }
    }
    gate.resolve(saved);
    await selection;
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
    assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
  }
});

test('call setup retries failed discovery reads and accepts verified presenter absence', async () => {
  for (const fault of ['Availability', 'Connector', 'PresenterDetected', 'absent', 'persistent']) {
    let armed = false, attempts = 0;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
      if (!armed) return;
      if (path.endsWith('PresenterTrack.Availability.get')) {
        attempts++;
        if (fault === 'absent') return 'Unavailable';
        if (fault === 'persistent' || (fault === 'Availability' && attempts === 1)) return timeout();
        return 'Available';
      }
      if (path.endsWith('PresenterTrack.Connector.get')) return fault === 'Connector' && attempts === 1 ? { status: 'Error' } : '4';
      if (path.endsWith('PresenterTrack.PresenterDetected.get')) return fault === 'PresenterDetected' && attempts === 1 ? timeout() : 'True';
    } });
    armed = true;
    await lab.run("handleCallStatus('1')");
    const found = fault !== 'absent' && fault !== 'persistent';
    assert.equal(attempts, found ? 2 : fault === 'absent' ? 1 : 3);
    assert.equal(lab.run('DWS_PRESENTER_CAM_ID'), found ? 4 : undefined);
    assert.equal(lab.calls('PresenterTrack.Set').some(([p]) => p.Mode === 'Persistent'), found);
    assert.equal(lab.calls('Alert.Display').some(([p]) => p.Text.includes('presenter discovery')), fault === 'persistent');
    assert.equal(lab.calls('SAM.Setup').length, 1);
  }
});

test('exhausted Primary tracking warns once and preserves voice switching in the selected mode', async () => {
  let armed = false, attempts = 0;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
    if (armed && path.endsWith('SpeakerTrack.Set')) {
      attempts++;
      return { status: 'Error' };
    }
  } });
  armed = true;
  await lab.run("handleCallStatus('1')");
  await lab.run("handleCallStatus('1')");
  assert.equal(attempts, 3);
  assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('camera tracking')).length, 1);
  assert.equal(lab.run('cameraMode'), 'auto');
  await verifyNodeOneVoiceSwitching(lab);
  armed = false;
  await lab.callControl('camera', 'manual');
  assert.equal(lab.run('cameraMode'), 'manual');
});

test('a saved button with failed readback is removed without disturbing verified controls', async () => {
  let reads = 0;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
    if (path.endsWith('Panel.Save') && params.PanelId.startsWith('dws_automation_enabled_c')) reads = 3;
    if (path.endsWith('Extensions.List') && reads > 0) {
      reads--;
      return timeout();
    }
  } });
  await lab.run("handleCallStatus('1')");
  const panels = [...lab.panels.values()];
  assert.equal(panels.some(p => p.PanelId === control(lab, 'dws_automation_enabled')), false);
  assert.equal(panels.some(p => p.PanelId === control(lab, 'dws_fixed_sxs')), true);
  assert.equal(lab.calls('Panel.Remove').filter(([p]) => p.PanelId === control(lab, 'dws_automation_enabled')).length, 1);
  await verifyNodeOneVoiceSwitching(lab);
});

test('a control cannot queue a choice while its first installation is unverified', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    for (const { failedReads, expectedSaves, expectedReads, expectedMode } of [
      { failedReads: 1, expectedSaves: 1, expectedReads: 2, expectedMode: 'manual' },
      { failedReads: 3, expectedSaves: 2, expectedReads: 4, expectedMode: 'manual' },
      { failedReads: 9, expectedSaves: 3, expectedReads: 9, expectedMode: 'auto' },
    ]) {
      const gate = deferred();
      const id = OS_MODE === 'RoomOS' ? 'dws_automation_enabled' : 'dws_incall';
      let waiting = false, reads = 0, saves = 0;
      const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE }, intercept(path, params) {
        if (path.endsWith('Panel.Save')) {
          waiting = params.PanelId.startsWith(id + '_c');
          if (waiting) saves++;
        }
        if (path.endsWith('Panel.Remove') || path.endsWith('Panel.Update')) waiting = false;
        if (waiting && path.endsWith('Extensions.List')) {
          if (++reads === 1) return gate.promise;
          if (reads <= failedReads) return timeout();
          waiting = false;
        }
      } });
      const work = lab.run("handleCallStatus('1')");
      await flush();
      assert.equal(reads, 1);
      const click = () => lab.callControl('camera', 'manual');
      await click();
      assert.equal(lab.run('callSetup.selection'), undefined);
      gate.resolve({ status: 'Error' });
      await work;
      assert.equal(saves, expectedSaves);
      assert.equal(reads, expectedReads);
      assert.equal(lab.run('cameraMode'), 'auto');
      await click();
      assert.equal(lab.run('cameraMode'), expectedMode);
    }
  }
});

test('a current call suffix cannot authorize a control from a different panel layout', async () => {
  for (const OS_MODE of ['RoomOS', 'MTR']) {
    const lab = await audioRoom({ state: 'Combined Node1', config: { OS_MODE } });
    await lab.run("handleCallStatus('1')");
    if (OS_MODE === 'RoomOS') await lab.widget('dws_incall_camera', 'manual');
    else await lab.handlers['Event.UserInterface.Extensions.Panel.Clicked.on']({
      PanelId: control(lab, 'dws_automation_enabled'),
    });
    assert.equal(lab.run('cameraMode'), 'auto');
    await lab.callControl('camera', 'manual');
    assert.equal(lab.run('cameraMode'), 'manual');
  }
});

test('overlapping notifications for the same verified presenter preserve the active composition', async () => {
  const lab = await cameraRoom('Combined Node1');
  await lab.select('randp');
  const connector = lab.handlers['Config.Cameras.PresenterTrack.Connector.on'];
  const before = lab.calls('SetMainVideoSource').length;
  await Promise.all([connector('4'), connector('4')]);
  assert.equal(lab.calls('SetMainVideoSource').length, before);
  assert.equal(lab.run('cameraMode'), 'randp');
  assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Persistent');
});

test('superseded setup discovery requires verified replacement evidence or another attempt', async () => {
  for (const replacement of ['Available', 'Unavailable', 'rejected', 'pending', 'malformed']) {
    const first = deferred(), next = deferred();
    let armed = false, attempts = 0;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
      if (path.endsWith('PresenterTrack.Connector.get')) {
        return replacement === 'malformed' && attempts === 2 ? ['4'] : '4';
      }
      if (!armed || !path.endsWith('PresenterTrack.Availability.get')) return;
      attempts++;
      if (attempts === 1) return first.promise;
      if (attempts === 2) return next.promise;
      return 'Available';
    } });
    armed = true;
    const setup = lab.run("handleCallStatus('1')");
    await flush();
    const event = lab.handlers['Status.Cameras.PresenterTrack.Availability.on']('Available');
    if (replacement !== 'pending') {
      if (replacement === 'rejected') next.reject(Error('replacement failed'));
      else next.resolve(replacement === 'malformed' ? 'Available' : replacement);
      await event;
    }
    first.reject(Error('setup failed'));
    await setup;
    next.resolve('Unavailable');
    await event;
    assert.equal(attempts, ['pending', 'rejected', 'malformed'].includes(replacement) ? 3 : 2);
    assert.equal(lab.run('DWS_PRESENTER_CAM_ID'), replacement === 'Unavailable' ? undefined : 4);
    assert.equal(lab.calls('SAM.Setup').length, 1);
  }
});

test('incomplete discovery responses cannot establish presenter absence during setup', async () => {
  for (const { field, response } of [
    { field: 'Availability', response: {} },
    { field: 'Connector', response: {} },
    { field: 'PresenterDetected', response: {} },
    { field: 'Connector', response: ['4'] },
  ]) {
    let armed = false, attempts = 0;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path) {
      if (!armed) return;
      if (path.endsWith('PresenterTrack.Availability.get')) attempts++;
      if (path.endsWith('PresenterTrack.' + field + '.get')) return response;
      if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
      if (path.endsWith('PresenterTrack.Connector.get')) return '4';
    } });
    armed = true;
    await lab.run("handleCallStatus('1')");
    assert.equal(attempts, 3);
    assert.equal(lab.run('DWS_PRESENTER_CAM_ID'), undefined);
    assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('presenter discovery')).length, 1);
    assert.equal(lab.calls('SAM.Setup').length, 1);
  }
});

test('rejected fixed rollback verifies input 1 and Manual tracking before advertising recovery', async () => {
  for (const previous of ['sxs', 'randp']) {
    for (const fault of ['source', 'tracking', 'persistent tracking']) {
      let armed = false, tracking = 0, restoring = false;
      const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
        if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
        if (path.endsWith('PresenterTrack.Connector.get')) return '4';
        if (!armed) return;
        if (path.endsWith('SetMainVideoSource') && Array.isArray(params.ConnectorId)) {
          restoring = true;
          if (fault === 'source') return { status: 'Error' };
        }
        if (path.endsWith('SpeakerTrack.Set')) {
          if (++tracking === 1 || fault === 'persistent tracking' || (fault === 'tracking' && tracking === 2)) {
            return { status: 'Error' };
          }
        }
      } });
      await lab.run("handleCallStatus('1')");
      await lab.callControl('camera', previous);
      armed = true;
      await lab.callControl('camera', 'manual');
      assert.ok(restoring);
      assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), '1');
      assert.equal(lab.run('cameraMode'), fault === 'persistent tracking' ? undefined : 'manual');
      assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Off');
      assert.match(lab.calls('Alert.Display').at(-1)[0].Text,
        fault === 'persistent tracking' ? /tracking unconfirmed/ : /Manual mode/);
      assert.equal(lab.calls('MainVideo.Mute').length, 0);
    }
  }
});

test('a superseded rollback cannot force input 1 after a later selection or hangup', async () => {
  for (const hangup of [true, false]) {
    const { lab, gate, selection } = await delayedFixedRollback('sxs');
    if (hangup) await lab.run("handleCallStatus('0')");
    else await lab.callControl('camera', 'sxs');
    const writes = lab.calls('SetMainVideoSource').length;
    gate.reject(Error('stale rollback'));
    await selection;
    assert.equal(lab.calls('SetMainVideoSource').length, writes);
    assert.equal(lab.run('cameraMode'), hangup ? 'auto' : 'sxs');
    assert.ok(!lab.calls('Alert.Display').some(([p]) => p.Title === 'Camera Mode'));
  }
});

test('camera connector evidence must be one scalar ID', () => {
  const lab = runtime({ state: 'Combined Node1', three: true });
  const valid = lab.run('value => validCameraSource(value, DWS_CUR_STATE)');
  for (const value of [[1], ['2'], [4], { id: 1 }, true, '01', '1 ', 'Composed']) {
    assert.equal(valid(value), false);
  }
  for (const value of [1, '1', 2, '2', 4, '4']) assert.equal(valid(value), true);
});

test('malformed input 1 readback cannot confirm fallback or a pending camera', async () => {
  let blocked = false;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path) {
    if (!blocked) return;
    if (path.endsWith('MainVideoSource.get')) return [1];
    if (path.endsWith('SetMainVideoSource')) return { status: 'Error' };
  } });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', 'sxs');
  blocked = true;
  await lab.callControl('camera', 'manual');
  assert.equal(lab.run('pendingCameraAllowed([1])'), false);
  assert.equal(lab.run('cameraMode'), undefined);
  assert.equal(lab.calls('Alert.Display').at(-1)[0].Duration, 0);
  blocked = false;
  await lab.run('xapi.Command.Video.Input.SetMainVideoSource({ ConnectorId: 1 })');
  await lab.handlers['Status.Video.Input.MainVideoSource.on']([1]);
  assert.equal(lab.run('cameraMode'), undefined);
  await lab.handlers['Status.Video.Input.MainVideoSource.on']('1');
  assert.equal(lab.run('cameraMode'), 'manual');
});

async function holdManualRecovery({ delayedPath, observedInput, failTracking }) {
  const gate = deferred();
  const camera = { source: '1', blockFixed: false };
  let recovering = false, held = false;
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
    if (path.endsWith('SetMainVideoSource')) {
      if (camera.blockFixed && Array.isArray(params.ConnectorId) && !observedInput) return { status: 'Error' };
      camera.source = camera.blockFixed && observedInput ? observedInput : simulatedSource(params);
      if (camera.blockFixed) recovering = true;
    }
    if (recovering && failTracking && path.endsWith('SpeakerTrack.Set')) return timeout();
    if (recovering && !held && path.endsWith(delayedPath)) {
      held = true;
      return gate.promise;
    }
    if (path.endsWith('MainVideoSource.get')) return camera.source;
  } });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', 'sxs');
  camera.source = '3';
  camera.blockFixed = true;
  const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
  const first = input('3');
  for (let i = 0; i < 8 && !held; i++) await flush();
  assert.ok(held, delayedPath);
  return { lab, camera, input, gate, first };
}

test('a second independent input event retains Manual recovery through source and tracking delays', async () => {
  for (const delay of [
    { delayedPath: 'SetMainVideoSource', result: saved },
    { delayedPath: 'MainVideoSource.get', result: '1' },
    { delayedPath: 'SpeakerTrack.Set', result: saved },
    { delayedPath: 'SpeakerTrack.Set', result: saved, observedInput: '1' },
  ]) {
    const { lab, camera, input, gate, first } = await holdManualRecovery(delay);
    camera.source = '3';
    const second = input('3');
    gate.resolve(delay.result);
    await Promise.all([first, second]);
    assert.equal(camera.source, '1');
    assert.equal(lab.run('cameraMode'), 'manual');
    assert.equal(lab.run('pendingFallback'), undefined);
    assert.equal(lab.calls('Post').filter(([, body]) => body.includes(':Group</Text>')).length, 2);
    assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('Manual mode')).length, 1);
  }
});

test('malformed source events recheck isolation in Split and both partial combinations', async () => {
  for (const [state, three, independent, permitted] of [
    ['Split', false, 2, 1], ['Split', true, 3, 1],
    ['Combined Node1', true, 3, 2], ['Combined Node2', true, 2, 3],
  ]) {
    let source = '1';
    const lab = await audioRoom({ state, three, intercept(path, params) {
      if (path.endsWith('MainVideoSource.get')) return source;
      if (path.endsWith('SetMainVideoSource')) source = simulatedSource(params);
    } });
    const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
    const fixed = state !== 'Split';
    if (fixed) {
      await lab.run("handleCallStatus('1')");
      await lab.callControl('camera', 'sxs');
    }
    for (const event of [[String(independent)], [1], {}, undefined, null, false, 0, '']) {
      const sourceWrites = recordSourceWrites(lab);
      source = String(permitted);
      await input(event);
      assert.equal(sourceWrites().length, 0);
      source = String(independent);
      await input(event);
      const writes = sourceWrites();
      assert.equal(writes.length, 1);
      assert.deepEqual([].concat(writes[0][0].ConnectorId), fixed ? [1, permitted] : [1]);
      assert.equal(source, fixed ? 'Composed' : '1');
      await input(source);
      assert.equal(sourceWrites().length, 1);
    }
    assert.equal(lab.calls('MainVideo.Mute').length, 0);
  }
});

test('a malformed event and unavailable status still request input 1 with bounded attempts', async () => {
  let unavailable = false;
  const lab = await audioRoom({ state: 'Split', intercept(path) {
    if (unavailable && path.endsWith('MainVideoSource.get')) return timeout();
  } });
  unavailable = true;
  const sourceWrites = recordSourceWrites(lab);
  await lab.handlers['Status.Video.Input.MainVideoSource.on'](null);
  const writes = sourceWrites();
  assert.equal(writes.length, 3);
  assert.ok(writes.every(([p]) => p.ConnectorId === 1));
  assert.equal(lab.calls('Alert.Display').at(-1)[0].Duration, 0);
});

test('a missing source notification transfers its delayed check to a workspace request', async () => {
  const gate = deferred();
  let first = true, source = '2';
  const lab = runtime({ intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) {
      if (first) { first = false; return gate.promise; }
      return source;
    }
    if (path.endsWith('SetMainVideoSource')) source = simulatedSource(params);
  } });
  const pending = lab.run('guardManualSource(undefined)');
  assert.equal(first, false);
  await lab.request('Combine');
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  assert.equal(source, '1');
  gate.resolve('2');
  await pending;
  assert.equal(lab.calls('SetMainVideoSource').length, 1);
  assert.equal(lab.calls('Patch').length, 0);
  assert.equal(lab.sent('Apply').length, 0);
});

test('a delayed Manual warning cannot repeat recovery or block a fresh camera choice', async () => {
  for (const scenario of [
    { name: 'stale', source: '1', writes: 0, rejectAlert: true, mode: 'manual' },
    { name: 'drift', source: '3', writes: 1, mode: 'manual' },
    { name: 'new selection', source: '1', writes: 0, action: lab => lab.callControl('camera', 'sxs'), mode: 'sxs' },
    { name: 'hangup', source: '1', writes: 0, action: lab => lab.run("handleCallStatus('0')"), mode: 'auto', ended: true },
    { name: 'tracking failure', source: '1', writes: 0, failTracking: true, mode: undefined },
  ]) {
    const { lab, camera, input, gate, first } = await holdManualRecovery({
      delayedPath: 'Alert.Display', failTracking: scenario.failTracking,
    });
    const warnings = () => lab.calls('Alert.Display').filter(([p]) => p.Title === 'Camera Mode').length;
    assert.equal(warnings(), 1, scenario.name);
    assert.equal(lab.run('pendingFallback'), undefined);
    assert.equal(lab.run('correctingSource'), undefined);
    const writes = lab.calls('SetMainVideoSource').length;
    const tracking = lab.calls('SpeakerTrack.Set').length;
    const messages = lab.calls('Post').length;
    camera.source = scenario.source;
    await input('3');
    assert.equal(camera.source, '1');
    assert.equal(lab.calls('SetMainVideoSource').length, writes + scenario.writes, scenario.name);
    assert.equal(lab.calls('SpeakerTrack.Set').length, tracking);
    assert.equal(lab.calls('Post').length, messages);
    assert.equal(lab.run('cameraMode'), scenario.failTracking ? undefined : 'manual');
    camera.blockFixed = false;
    if (scenario.action) await scenario.action(lab);
    if (scenario.rejectAlert) gate.reject(Error('alert rejected'));
    else gate.resolve(saved);
    await first;
    await flush();
    assert.equal(warnings(), 1, scenario.name);
    assert.equal(lab.run('cameraMode'), scenario.mode, scenario.name);
    assert.equal(lab.run('callActive'), !scenario.ended, scenario.name);
  }
});

test('a malformed event during pending fallback requests input 1 again on confirmed independent drift', async () => {
  const camera = heldCameraSource();
  const lab = await audioRoom({ state: 'Combined Node2', three: true, intercept(path) {
    if (path.endsWith('MainVideoSource.get') && camera.source === 'unreadable') return timeout();
    return camera.intercept(path);
  } });
  const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
  await lab.run("handleCallStatus('1')");
  camera.source = 'Composed';
  await lab.callControl('camera', 'sxs');
  camera.source = 'unreadable';
  await input('2');
  assert.ok(lab.run('pendingFallback'));
  const before = lab.calls('SetMainVideoSource').length;
  camera.source = '2';
  await input([1]);
  assert.equal(lab.calls('SetMainVideoSource').length, before + 1);
  assert.equal(lab.calls('SetMainVideoSource').at(-1)[0].ConnectorId, 1);
  assert.equal(lab.run('cameraMode'), undefined);
  camera.source = '1';
  await input('1');
  assert.equal(lab.run('cameraMode'), 'manual');
});

async function holdFallbackInspection() {
  let source = '1', blocked = false, hold = false;
  const read = deferred();
  const lab = await audioRoom({ state: 'Combined Node1', three: true, intercept(path, params) {
    if (path.endsWith('MainVideoSource.get')) {
      if (hold) { hold = false; return read.promise; }
      return source;
    }
    if (path.endsWith('SetMainVideoSource')) {
      if (blocked) return { status: 'Error' };
      source = simulatedSource(params);
    }
  } });
  await lab.run("handleCallStatus('1')");
  const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
  async function startFallback() {
    blocked = false;
    await lab.callControl('camera', 'sxs');
    source = '3';
    blocked = true;
    await lab.callControl('camera', 'manual');
    assert.ok(lab.run('pendingFallback'));
  }
  await startFallback();
  hold = true;
  const check = input([1]);
  assert.equal(hold, false);
  return {
    lab, input, startFallback,
    allowWrites() { blocked = false; },
    setSource(value) { source = value; },
    async release() { read.resolve('3'); await check; },
  };
}

test('a delayed source inspection cannot take over a later Manual recovery', async () => {
  const inspection = await holdFallbackInspection();
  const { lab, input } = inspection;
  await inspection.startFallback();
  const owner = lab.run('pendingFallback');
  const writes = lab.calls('SetMainVideoSource').length;
  inspection.allowWrites();
  inspection.setSource('1');
  await inspection.release();
  assert.equal(lab.run('pendingFallback'), owner);
  assert.equal(lab.calls('SetMainVideoSource').length, writes);
  await input('1');
  assert.equal(lab.run('cameraMode'), 'manual');
});

test('Split takes over a pending source inspection after hangup', async () => {
  const inspection = await holdFallbackInspection();
  const { lab } = inspection;
  await lab.run("handleCallStatus('0')");
  inspection.allowWrites();
  const writes = lab.calls('SetMainVideoSource').length;
  await lab.request('Split');
  assert.equal(lab.phase(), 'AwaitingConfirmation');
  assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), '1');
  await inspection.release();
  assert.equal(lab.calls('SetMainVideoSource').length, writes + 1);
  assert.equal(lab.calls('Patch').length, 0);
});

test('a stale independent input event does not restart tracking during verified fallback', async () => {
  const { lab, input, gate, first } = await holdManualRecovery({ delayedPath: 'SpeakerTrack.Set', observedInput: '1' });
  const writes = lab.calls('SetMainVideoSource').length;
  const commands = lab.calls('SpeakerTrack.Set').length;
  await input('3');
  gate.resolve(saved);
  await first;
  assert.equal(lab.calls('SetMainVideoSource').length, writes);
  assert.equal(lab.calls('SpeakerTrack.Set').length, commands);
  assert.equal(lab.run('cameraMode'), 'manual');
});

test('ambiguous partial views require one successful reapply and an uninterrupted Composed read', async () => {
  for (const state of ['Combined Node1', 'Combined Node2']) {
    for (const mode of ['sxs', 'randp']) {
      for (const fault of ['none', 'rejection', 'timeout', 'missing acknowledgement', 'empty reply', 'read', 'malformed read', 'feedback']) {
        let armed = false, applied = false, source = '1';
        const lab = await audioRoom({ state, three: true, intercept(path, params) {
          if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
          if (path.endsWith('PresenterTrack.Connector.get')) return '4';
          if (path.endsWith('SetMainVideoSource')) {
            source = simulatedSource(params);
            applied = armed && source === 'Composed';
            if (applied && fault === 'rejection') return { status: 'Error' };
            if (applied && fault === 'timeout') return timeout();
            if (applied && fault === 'missing acknowledgement') return Promise.resolve();
            if (applied && fault === 'empty reply') return {};
            if (applied && fault === 'feedback') return input(['Composed']).then(() => saved);
          }
          if (path.endsWith('MainVideoSource.get')) {
            if (applied && fault === 'read') return timeout();
            if (applied && fault === 'malformed read') return ['Composed'];
            return source;
          }
        } });
        const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
        await lab.run("handleCallStatus('1')");
        await lab.callControl('camera', mode);
        const sourceWrites = recordSourceWrites(lab);
        armed = true;
        await input(['Composed']);
        const writes = sourceWrites();
        const audience = state === 'Combined Node1' ? [1, 2] : [1, 3];
        assert.deepEqual([...writes[0][0].ConnectorId], mode === 'randp' ? [...audience, 4] : audience);
        const restored = fault === 'none';
        assert.equal(writes.length, restored ? 1 : 2, fault);
        assert.equal(source, restored ? 'Composed' : '1', fault);
        assert.equal(lab.run('cameraMode'), restored ? mode : 'manual', fault);
        assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('Manual mode')).length, restored ? 0 : 1);
        assert.equal(lab.calls('MainVideo.Mute').length, 0);
      }
    }
  }
});

async function holdFixedRepair(state, mode, during, report = null) {
  const gate = deferred();
  const camera = { source: '1', presenter: '4' };
  let armed = false, reapplied = false, held = false;
  const lab = await audioRoom({ state, three: true, intercept(path, params) {
    if (path.endsWith('PresenterTrack.Availability.get')) return 'Available';
    if (path.endsWith('PresenterTrack.Connector.get')) return camera.presenter;
    if (path.endsWith('SetMainVideoSource')) {
      camera.source = simulatedSource(params);
      if (armed && camera.source === 'Composed') reapplied = true;
    }
    if (reapplied && !held && path.endsWith(during)) {
      held = true;
      return gate.promise;
    }
    if (path.endsWith('MainVideoSource.get')) return camera.source;
  } });
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', mode);
  const input = lab.handlers['Status.Video.Input.MainVideoSource.on'];
  const sourceWrites = recordSourceWrites(lab);
  armed = true;
  if (report) camera.source = report;
  const repair = input(report);
  await flush();
  assert.ok(held, during);
  return {
    lab, input, camera,
    sourceWrites,
    async release(reply) { gate.resolve(reply); await repair; },
  };
}

test('fixed reapply verification honors ownership and presenter changes during the final read', async () => {
  const cases = [
    { interrupt: ({ input }) => input([1]), writes: 1, source: '1', mode: 'manual' },
    { interrupt: ({ camera, lab }) => {
      camera.presenter = '5';
      return lab.handlers['Config.Cameras.PresenterTrack.Connector.on'](camera.presenter);
    }, writes: 1, source: '1', mode: 'manual' },
    { interrupt: ({ lab }) => lab.callControl('camera', 'sxs'), writes: 0, source: 'Composed', mode: 'sxs' },
    { interrupt: ({ lab }) => lab.run("handleCallStatus('0')"), writes: 0, source: '1', mode: 'auto' },
  ];
  for (const scenario of cases) {
    const check = await holdFixedRepair('Combined Node2', 'randp', 'MainVideoSource.get');
    await scenario.interrupt(check);
    const before = check.sourceWrites().length;
    await check.release('Composed');
    assert.equal(check.sourceWrites().length, before + scenario.writes);
    assert.equal(check.camera.source, scenario.source);
    assert.equal(check.lab.run('cameraMode'), scenario.mode);
    assert.equal(check.lab.run('fixedRepair'), undefined);
  }
});

test('scalar camera feedback cannot supersede a strict fixed view repair', async () => {
  const cases = [
    { during: 'SetMainVideoSource', reply: saved, keep: true },
    { during: 'SetMainVideoSource', reply: { status: 'Error' }, keep: false },
    { during: 'MainVideoSource.get', reply: 'Composed', keep: true },
    { during: 'MainVideoSource.get', reply: 'Composed', drift: true, keep: false },
    { during: 'MainVideoSource.get', reply: 'Composed', malformed: true, keep: false },
  ];
  for (const [state, independent] of [['Combined Node1', '3'], ['Combined Node2', '2']]) {
    for (const { during, reply, drift, malformed, keep } of cases) {
      const check = await holdFixedRepair(state, 'sxs', during);
      if (drift) check.camera.source = independent;
      await check.input(independent);
      if (malformed) await check.input(null);
      await check.release(reply);
      const writes = check.sourceWrites();
      assert.equal(writes.filter(([params]) => Array.isArray(params.ConnectorId)).length, 1);
      assert.equal(writes.length, keep ? 1 : 2);
      assert.equal(check.camera.source, keep ? 'Composed' : '1');
      assert.equal(check.lab.run('cameraMode'), keep ? 'sxs' : 'manual');
      assert.equal(check.lab.calls('Alert.Display').filter(([p]) => p.Text.includes('Manual mode')).length, keep ? 0 : 1);
    }
  }
});

test('a stale malformed notification cannot reapply a newer verified composition', async () => {
  for (const mode of ['sxs', 'randp']) {
    const { lab, finish } = await delayedSourceCorrection('sxs', [3]);
    await lab.callControl('camera', mode);
    assert.deepEqual(await finish('Composed'), []);
    assert.equal(lab.run('cameraMode'), mode);
  }
});

test('a delayed fallback inspection respects a fresh fixed view and still isolates live drift', async () => {
  for (const drift of [false, true]) {
    const inspection = await holdFallbackInspection();
    const { lab } = inspection;
    inspection.allowWrites();
    await lab.callControl('camera', 'sxs');
    const writes = lab.calls('SetMainVideoSource').length;
    if (drift) inspection.setSource('3');
    await inspection.release();
    assert.equal(lab.calls('SetMainVideoSource').length, writes + Number(drift));
    assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), 'Composed');
    assert.equal(lab.run('cameraMode'), 'sxs');
  }
});

test('feedback while input 1 is switching does not issue a second command', async () => {
  const { lab, camera, input, gate, first } = await holdManualRecovery({ delayedPath: 'SetMainVideoSource' });
  const before = lab.calls('SetMainVideoSource').length;
  camera.source = 'Composed';
  await input([1]);
  camera.source = '1';
  gate.resolve(saved);
  await first;
  assert.equal(lab.calls('SetMainVideoSource').length, before);
  assert.equal(lab.run('cameraMode'), 'manual');
});

test('a late Controller without a connection event restores Minimum1 while Split remains paused', async () => {
  const devices = [mic('one')];
  const lab = runtime({ state: 'Combined Node1', get: () => snapshot(original), remote: () => devices });
  await lab.confirm('Split');
  const peer = lab.peers.get('node1.example');
  await lab.advance(243000);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal(peer.profile(), '0');
  devices.push(nav('nav1'));
  await lab.advance(30000);
  assert.equal(peer.profile(), 'Minimum1');
  assert.equal(peer.timers.size, 0);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  const writes = () => [lab.calls('Patch'), lab.calls('Post'), lab.calls('Macro.Save'),
    peer.calls('TouchPanels.set'), peer.calls('Macro.Save')].map(calls => calls.length);
  const before = writes();
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'ReadyToContinue');
  assert.deepEqual(writes(), before);
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.run('DWS_CUR_STATE'), 'Split');
  assert.equal(lab.sent('Apply').length, 1);
});

test('microphone buttons stay hidden until both saves verify and accept the first visible tap', async () => {
  for (const { group, name } of microphoneButtons) {
    const reveal = holdMicrophoneReveal(name);
    let inventory;
    const lab = await audioRoom({ state: 'Combined Node1', afterPanelUpdate: reveal.afterPanelUpdate,
      intercept(path, params) {
        if (path.endsWith('Panel.Save') && params.PanelId.startsWith(name + '_disabled_')) {
          inventory = reveal.holdNextRead();
        }
        return reveal.intercept(path, params);
      },
    });
    const setup = lab.run("handleCallStatus('1')");
    await flush();
    assert.ok(inventory.held);
    const staged = lab.calls('Panel.Save').filter(([p]) => p.PanelId.startsWith(name + '_'));
    assert.equal(staged.length, 2);
    for (const [, xml] of staged) assert.ok(xml.includes('<Location>Hidden</Location>'));
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), []);
    await lab.callControl(group, 'off');
    assert.equal(lab.run(group + 'Enabled'), true);
    await releasePanelInventory(lab, inventory);
    await reveal.holdRead(lab);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
    const tap = lab.callControl(group, 'off');
    await reveal.release(lab);
    await Promise.all([setup, tap]);
    assert.equal(lab.run(group + 'Enabled'), false);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_disabled')]);
    await lab.callControl(group, 'on');
    assert.equal(lab.run(group + 'Enabled'), true);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
  }
});

test('failed microphone reveals retry independently without reinstalling verified controls', async () => {
  for (const { group, name, input } of microphoneButtons) {
    const attempts = [];
    const lab = await audioRoom({ state: 'Combined Node1', primary: () => 1, muted: [input],
      intercept(path, params) {
        if (path.endsWith('Panel.Save') && params.PanelId.startsWith('dws_fixed_sxs_')) attempts.push('fixed');
        if (path.endsWith('Panel.Update') && params.PanelId.startsWith(name + '_disabled_')) {
          attempts.push('unmute');
          if (attempts.length === 1) return { status: 'Error' };
        }
      },
    });
    assert.deepEqual(attempts, ['unmute', 'fixed', 'unmute']);
    for (const pair of microphoneButtons) {
      assert.equal(lab.calls('Panel.Save').filter(([p]) => p.PanelId.startsWith(pair.name + '_')).length, 2);
      const id = pair.name + (pair.name === name ? '_disabled' : '_enabled');
      assert.deepEqual(await visibleMicrophoneButtons(lab, pair.name), [control(lab, id)]);
    }
    await lab.callControl(group, 'on');
    assert.equal(lab.run(group + 'Enabled'), true);
  }
});

test('two reports of the same independent source share one fixed view command', async () => {
  const check = await holdFixedRepair('Combined Node1', 'sxs', 'SetMainVideoSource', '3');
  await check.input('3');
  await check.release(saved);
  assert.equal(check.sourceWrites().length, 1);
  assert.equal(check.camera.source, 'Composed');
  assert.equal(check.lab.run('cameraMode'), 'sxs');
});

test('an earlier source read cannot replace the verified choice while tracking finishes', async () => {
  const { lab, holdTracking, finish } = await delayedSourceCorrection('sxs');
  const resume = holdTracking();
  const selection = lab.callControl('camera', 'randp');
  await flush();
  assert.equal(lab.calls('PresenterTrack.Set').at(-1)[0].Mode, 'Persistent');
  const corrections = await finish();
  resume();
  await selection;
  assert.deepEqual(corrections, []);
  assert.equal(lab.run('cameraMode'), 'randp');
  assert.equal(await lab.run('xapi.Status.Video.Input.MainVideoSource.get()'), 'Composed');
});

test('an exhausted microphone reveal disables only that pair until the next call', async () => {
  let attempts = 0;
  const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
    if (path.endsWith('Panel.Update') && params.PanelId.startsWith('dws_audience_enabled_') &&
        ++attempts <= 3) return { status: 'Error' };
  } });
  await lab.run("handleCallStatus('1')");
  assert.equal(attempts, 3);
  assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), []);
  await lab.callControl('audience', 'off');
  assert.equal(lab.run('audienceEnabled'), true);
  await lab.callControl('presenter', 'off');
  assert.equal(lab.run('presenterEnabled'), false);
  assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Text.includes('in-call controls')).length, 1);
  await lab.run("handleCallStatus('0')");
  await lab.run("handleCallStatus('1')");
  assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), [control(lab, 'dws_audience_enabled')]);
});

test('microphone reveal diagnostics distinguish update and inventory failures without raw errors', async () => {
  for (const operation of ['Panel.Update', 'List']) {
    let injected = false;
    const lab = await audioRoom({ state: 'Combined Node1', intercept(path, params) {
      if (!injected && path.endsWith('Panel.Update') && params.PanelId.startsWith('dws_audience_enabled_')) {
        injected = true;
        // An acknowledged update can leave this button hidden in the inventory.
        return operation === 'Panel.Update' ? timeout() : saved;
      }
    } });
    await lab.run("handleCallStatus('1')");
    const id = control(lab, 'dws_audience_enabled');
    const failures = lab.warnings.filter(message => message.includes(id));
    assert.equal(failures.length, 1);
    assert.ok(failures[0].includes('UserInterface.Extensions.' + operation));
    assert.match(failures[0], /CallControls/);
    assert.doesNotMatch(lab.warnings.join(), /sensitive transport details/);
    assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), [id]);
  }
});

test('a delayed microphone reveal leaves other microphone actions and fixed view panels available', async () => {
  for (const { name, group, input } of microphoneButtons) {
    const other = microphoneButtons.find(button => button.group !== group);
    const gate = holdPanelCommand('Panel.Update', other.name + '_enabled_');
    const lab = await audioRoom({ state: 'Combined Node1', intercept: gate.intercept });
    const setup = lab.run("handleCallStatus('1')");
    await flush();
    assert.ok(gate.held);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
    const mute = lab.callControl(group, 'off');
    await flush();
    assert.equal(lab.owner(input + '.1'), undefined);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_disabled')]);
    assert.equal(lab.run("ui.currentControl(ui.callControlId('dws_fixed_sxs'))"), 'dws_fixed_sxs');
    gate.resolve({ status: 'Error' });
    await Promise.all([setup, mute]);
    assert.equal(lab.run(group + 'Enabled'), false);
    assert.deepEqual(await visibleMicrophoneButtons(lab, other.name), [control(lab, other.name + '_enabled')]);
  }
});

test('verified but hidden audience controls ignore clicks before their first reveal', async () => {
  const gate = holdPanelCommand('Panel.Save', 'dws_wireless_enabled_');
  const lab = await audioRoom({ state: 'Combined Node1', intercept: gate.intercept });
  const setup = lab.run("handleCallStatus('1')");
  await flush();
  assert.ok(gate.held);
  assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), []);
  const before = lab.calls('LocalInput.RemoveConnector').length;
  await lab.callControl('audience', 'off');
  assert.equal(lab.calls('LocalInput.RemoveConnector').length, before);
  gate.resolve({ status: 'Error' });
  await setup;
  assert.deepEqual(await visibleMicrophoneButtons(lab, 'dws_audience'), [control(lab, 'dws_audience_enabled')]);
  await lab.callControl('audience', 'off');
  assert.equal(lab.run('audienceEnabled'), false);
});

test('a failed reveal followed by a delayed mute leaves only the unmute action visible', async () => {
  for (const { group, name, input } of microphoneButtons) {
    const reveal = holdMicrophoneReveal(name);
    const routing = deferred();
    let muting = false;
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
      afterPanelUpdate: reveal.afterPanelUpdate, intercept: reveal.intercept,
      before(path, params) {
        if (muting && path.endsWith('LocalInput.RemoveConnector') && params.ConnectorType === input) {
          muting = false;
          return routing.promise;
        }
      },
    });
    const setup = lab.run("handleCallStatus('1')");
    await reveal.holdRead(lab);
    muting = true;
    const tap = lab.callControl(group, 'off');
    await flush();
    assert.equal(muting, false);
    reveal.failRead(2);
    await lab.advance(300);
    assert.equal(reveal.failedReads, 0);
    routing.resolve();
    await tap;
    await lab.advance(1000);
    await setup;
    assert.equal(lab.run(group + 'Enabled'), false);
    assert.equal(lab.owner(input + '.1'), undefined);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_disabled')]);
  }
});

test('a completed mute supersedes the first and last reveal readback without disabling unmute', async () => {
  for (const { group, name, input } of microphoneButtons) {
    for (const rejected of [0, 2]) {
      const reveal = holdMicrophoneReveal(name, rejected);
      const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
        afterPanelUpdate: reveal.afterPanelUpdate, intercept: reveal.intercept });
      const setup = lab.run("handleCallStatus('1')");
      if (rejected) await lab.advance(1500);
      await reveal.holdRead(lab);
      await lab.callControl(group, 'off');
      assert.equal(lab.owner(input + '.1'), undefined);
      await reveal.release(lab);
      await lab.advance(300);
      assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_disabled')]);
      await lab.callControl(group, 'on');
      assert.equal(lab.run(group + 'Enabled'), true);
      await lab.advance(2000);
      await setup;
      assert.equal(reveal.attempts, rejected + 2);
      assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
      assert.equal(lab.warnings.filter(w => w.includes('Extensions.List') && w.includes(name)).length, 0);
      assert.ok(!lab.errors.some(message => message.includes('in-call controls')));
    }
  }
});

test('hangup retires a delayed microphone read without touching the next call', async () => {
  for (const { group, name } of microphoneButtons) {
    const reveal = holdMicrophoneReveal(name);
    const lab = await audioRoom({ state: 'Combined Node1', afterPanelUpdate: reveal.afterPanelUpdate,
      intercept: reveal.intercept });
    const setup = lab.run("handleCallStatus('1')");
    await reveal.holdRead(lab);
    await lab.callControl(group, 'off');
    const oldSuffix = lab.run('callSuffix');
    const before = lab.calls('Panel.Update').length;
    const end = lab.run("handleCallStatus('0')");
    const next = lab.run("handleCallStatus('1')");
    await reveal.release(lab);
    await Promise.all([setup, end, next]);
    assert.ok(!lab.calls('Panel.Update').slice(before).some(([p]) => p.PanelId.endsWith(oldSuffix)));
    assert.equal(lab.run(group + 'Enabled'), true);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
  }
});

test('a retry verifies the stale action is hidden before showing its partner', async () => {
  for (const { name } of microphoneButtons) {
    const changes = [];
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true, intercept(path, params) {
      if (!path.endsWith('Panel.Update') || !params.PanelId.startsWith(name + '_')) return;
      if (params.PanelId.startsWith(name + '_enabled_')) {
        changes.push('reveal');
        if (changes.length === 1) return { status: 'Error' };
      } else if (params.Location === 'Hidden') {
        changes.push('hide');
        // The first hide is acknowledged without actually moving the button.
        if (changes.length === 2) return saved;
      }
    } });
    const setup = lab.run("handleCallStatus('1')");
    await flush();
    const stale = control(lab, name + '_disabled');
    await lab.run(`xapi.Command.UserInterface.Extensions.Panel.Update({PanelId:'${stale}', Location:'CallControls'})`);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [stale]);
    await lab.advance(3000);
    await setup;
    assert.deepEqual(changes, ['reveal', 'hide', 'hide', 'reveal']);
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
  }
});

test('a verified mute and unmute survive a failed read on the last reveal', async () => {
  for (const { group, name } of microphoneButtons) {
    const reveal = holdMicrophoneReveal(name, 2);
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
      afterPanelUpdate: reveal.afterPanelUpdate, intercept: reveal.intercept });
    const setup = lab.run("handleCallStatus('1')");
    await lab.advance(1500);
    await reveal.holdRead(lab);
    await lab.callControl(group, 'off');
    await lab.callControl(group, 'on');
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
    reveal.failRead(2);
    await lab.advance(1500);
    await setup;
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
    assert.ok(!lab.errors.some(message => message.includes('in-call controls')));
    await lab.callControl(group, 'off');
    assert.equal(lab.run(group + 'Enabled'), false);
  }
});

test('a delayed microphone inventory check leaves both groups responsive to later taps', async () => {
  for (const { group, name } of microphoneButtons) {
    const other = microphoneButtons.find(button => button.group !== group);
    const reveal = holdMicrophoneReveal(name);
    const lab = await audioRoom({ state: 'Combined Node1', afterPanelUpdate: reveal.afterPanelUpdate,
      intercept: reveal.intercept });
    const setup = lab.run("handleCallStatus('1')");
    await reveal.holdRead(lab);
    await lab.callControl(group, 'off');
    await reveal.release(lab);
    const check = reveal.holdNextRead();
    await flush();
    assert.ok(check.held);
    const mute = lab.callControl(other.group, 'off');
    const unmute = lab.callControl(group, 'on');
    await flush();
    assert.equal(lab.owner(other.input + '.1'), undefined);
    assert.equal(lab.run(group + 'Enabled'), true);
    const updates = lab.calls('Panel.Update').length;
    check.resolve({ status: 'Error' });
    await Promise.all([mute, unmute, setup]);
    assert.ok(!lab.calls('Panel.Update').slice(updates).some(([p]) => p.PanelId.startsWith(name + '_')));
    assert.deepEqual(await visibleMicrophoneButtons(lab, name), [control(lab, name + '_enabled')]);
    assert.deepEqual(await visibleMicrophoneButtons(lab, other.name), [control(lab, other.name + '_disabled')]);
  }
});

test('unknown uptime starts the Primary once after the normal reboot delay', async () => {
  const listener = 'Status.SystemUnit.State.NumberOfActiveCalls.on';
  for (const uptime of [timeout, () => Promise.reject(Error('private uptime failure')), { status: 'Error' },
    '', null, -1, '99', 100, '101']) {
    const lab = runtime({ manualClock: true, boot: true, intercept(path) {
      if (path.endsWith('SystemUnit.Uptime.get')) return typeof uptime === 'function' ? uptime() : uptime;
      if (path.endsWith('Message.Alert.Display')) return timeout();
    } });
    await lab.evaluation;
    await lab.advance(59999);
    const delayed = uptime !== 100 && uptime !== '101';
    assert.equal(lab.listenerCount(listener), delayed ? 0 : 1);
    await lab.advance(1);
    assert.equal(lab.listenerCount(listener), 1);
    assert.equal(lab.listenerCount('Status.Standby.State.on'), 1);
    assert.equal(lab.calls('Alert.Display').filter(([p]) => p.Title === 'Initializing Divisible Workspace').length, delayed ? 1 : 0);
    assert.equal(lab.warnings.some(w => w.includes('uptime')), delayed && uptime !== '99');
    assert.doesNotMatch([...lab.warnings, ...lab.errors].join(), /private|sensitive/);
  }
});

test('an explicit Remote Access error or invalid session cannot authorize call automation', async () => {
  for (const status of [{ status: 'Error' }, '{"status":"Error"}', { Session: 0 }, { Session: null },
    { Session: false }, { Session: '' }, { Session: { State: 'unknown' } }]) {
    const lab = runtime({ state: 'Combined Node1', intercept(path) {
      if (path.endsWith('RemoteAccess.get')) return status;
    } });
    await lab.run("handleCallStatus('1')");
    assert.equal(lab.calls('SAM.Setup').length, 0);
    assert.equal(lab.calls('RemoteAccess.get').length, 3);
    assert.ok(lab.warnings.some(message => message.includes('Remote Access')));
  }
});

test('a WebView notification cannot bypass idle recovery or replay the startup display', async () => {
  let busy = true;
  const peer = runtime({ secondary: true, state: 'Combined', nodeConfig: { OS_MODE: 'MTR' },
    manualClock: true, primary: () => busy ? 1 : 0 });
  const view = peer.handlers['Status.UserInterface.WebView.on'];
  await flush();
  const hidden = { id: '1', URL: 'data:text/html,', Status: 'NotVisible' };
  await view(hidden);
  assert.equal(peer.calls('WebView.Display').length, 0);
  busy = false;
  await peer.advance(3000);
  assert.equal(peer.calls('WebView.Display').length, 1);
  await view({ ...hidden, Status: 'Visible' });
  await view({ id: '1', Status: 'NotVisible' });
  assert.equal(peer.calls('WebView.Display').length, 2);
});

test('ambiguous or malformed Node receipts cannot authorize a switch write', async () => {
  const other = '<Widget><WidgetId>dws_transition_status</WidgetId><Value>DWS4:Starting';
  for (const extra of [
    '</Value></Widget></Extensions><Extensions>' + other,
    '</Value></Widget></Extensions></UserInterface></Status><Status><UserInterface><Extensions>' + other,
    '</Value></Widget><Widget><WidgetId>other</WidgetId><WidgetId>dws_transition_status</WidgetId><Value>DWS4:Starting',
    '</Value></Widget></Extensions></UserInterface><UserInterface><Extensions>' + other,
    '</Value></Widget><Widget><Value><Other></Broken>',
  ]) {
    const lab = runtime({ status: (_, value) => value + extra });
    await lab.confirm('Combine');
    assert.equal(lab.calls('Patch').length, 0);
    assert.equal(lab.sent('Apply').length, 0);
  }
});

test('malformed peripheral and profile evidence cannot complete a workspace change', async () => {
  for (const split of [false, true]) {
    let malformed = true;
    const lab = runtime({ state: split ? 'Combined Node1' : 'Split', connected: split ? [] : [mic('one'), nav('nav1')],
      get: () => snapshot(split ? original : target),
      readXML({ Url }) {
        if (!malformed) return;
        if (split && Url.endsWith('/TouchPanels')) {
          return { StatusCode: 200, Body: '<Configuration><Other><TouchPanels>Minimum1</TouchPanels></Other></Configuration>' };
        }
        if (!split) return { StatusCode: 200, Body: inventoryXML([]).Body + '<Status/>' };
      },
    });
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.tick();
    assert.equal(lab.phase(), split ? 'WaitingForRestoration' : 'WaitingForPeripherals');
    malformed = false;
    await lab.tick();
    await lab.tick();
    assert.equal(lab.phase(), undefined);
    assert.equal((await readState(lab)).STATE, split ? 'Split' : 'Combined Node1');
  }
});

test('an awake Primary wakes only participating Nodes on startup and after a cancelled Split', async () => {
  for (const state of ['Combined Node1', 'Combined Node2', 'Combined All']) {
    let current = 'Off';
    const lab = await audioRoom({ three: true, state, intercept(path) {
      if (path === 'Status.Standby.State.get') return current;
    } });
    await flush();
    const expected = state === 'Combined All' ? ['node1.example', 'node2.example'] :
      [state === 'Combined Node1' ? 'node1.example' : 'node2.example'];
    assert.deepEqual([...lab.peers.keys()].sort(), expected);
    for (const peer of lab.peers.values()) assert.equal(peer.calls('Standby.Deactivate').length, 1);
    const notify = lab.handlers['Status.Standby.State.on'];
    current = 'Standby';
    await notify(current);
    await lab.request('Split');
    current = 'Off';
    await notify(current);
    await lab.respond(lab.run('activeTransition.request.feedbackId'), '2');
    await flush();
    for (const peer of lab.peers.values()) {
      assert.equal(peer.calls('Standby.Activate').length, 1);
      assert.equal(peer.calls('Standby.Deactivate').length, 2);
    }
  }
});

test('a Combined Node wakes after independent standby while the Primary is awake', async () => {
  const peer = runtime({ secondary: true, state: 'Combined' });
  await peer.run('startup');
  await sendNodeControl(peer, 'Standby:1:Awake');
  const before = peer.calls('Standby.Deactivate').length;
  assert.equal(peer.listenerCount('Status.Standby.State.on'), 1);
  await peer.handlers['Status.Standby.State.on']('Standby');
  await flush();
  assert.equal(peer.calls('Standby.Deactivate').length, before + 1);
});

test('Node standby follows the current Primary session only while Combined', async () => {
  const peer = runtime({ secondary: true, intercept(path) {
    if (path === 'Status.Standby.State.get') return 'Standby';
  } });
  await peer.run('startup');
  const notify = peer.handlers['Status.Standby.State.on'];
  const apply = async action => {
    await peer.message('DWS4:Prepare:' + action + ':30_1_5_1');
    await peer.message(peer.status().replace(':Ready:', ':Apply:'));
    assert.ok(peer.status().startsWith('DWS4:Applied:' + action));
  };
  await notify('Standby');
  assert.equal(peer.calls('Standby.Deactivate').length, 0);
  await apply('Combine');
  assert.equal(peer.calls('Standby.Deactivate').length, 1);
  await sendNodeControl(peer, 'Standby:1:Standby');
  await notify('EnteringStandby');
  await notify('Standby');
  assert.equal(peer.calls('Standby.Deactivate').length, 1);
  await sendNodeControl(peer, 'Standby:2:Halfwake');
  await notify('Standby');
  assert.equal(peer.calls('Standby.Halfwake').length, 2);
  await sendNodeControl(peer, 'Standby:3:Awake');
  await notify('Halfwake');
  assert.equal(peer.calls('Standby.Deactivate').length, 3);
  await apply('Split');
  assert.equal(peer.calls('Standby.Deactivate').length, 4);
  await peer.message(peer.status().replace(':Applied:', ':ClearSplitNotice:'));
  await notify('Standby');
  assert.equal(peer.calls('Standby.Deactivate').length, 4);
  assert.equal(peer.calls('Standby.Control.set').at(-1)[0], 'On');
});

test('wake recovery targets only a sleeping participant and retires a stale read on Primary standby', async () => {
  let current = 'Standby';
  let drop = true;
  const held = deferred();
  const status = state => ({ StatusCode: 200, Body: '<Status><Standby><State>' + state + '</State></Standby></Status>' });
  let observed = status('Standby');
  const lab = await audioRoom({ three: true, state: 'Combined All',
    intercept(path, params) {
      if (path === 'Status.Standby.State.get') return current;
      if (path.endsWith('HttpClient.Get') && params.Url.endsWith('location=Status/Standby')) {
        return params.Url.includes('node1') ? observed : status('Off');
      }
    },
    async transport({ params, message, dispatch }) {
      if (drop && params.Url.includes('node1') && message.endsWith(':Awake')) return timeout();
      await dispatch();
      return accepted;
    },
  });
  await flush();
  const notify = lab.handlers['Status.Standby.State.on'];
  const [monitor] = lab.intervals;
  await monitor.fn();
  const reads = () => lab.calls('HttpClient.Get').filter(([p]) => p.Url.endsWith('location=Status/Standby'));
  assert.equal(reads().length, 0);
  current = 'Off';
  await notify(current);
  const wakes = node => lab.peers.get('node' + node + '.example').calls('Standby.Deactivate').length;
  assert.deepEqual([wakes(1), wakes(2)], [0, 1]);
  drop = false;
  await monitor.fn();
  assert.deepEqual([wakes(1), wakes(2)], [1, 1]);
  observed = status('Standby</State><State>Off');
  await monitor.fn();
  assert.deepEqual([wakes(1), wakes(2)], [1, 1]);
  observed = held.promise;
  const checking = monitor.fn();
  await flush();
  await monitor.fn();
  assert.equal(reads().length, 6);
  current = 'Standby';
  await notify(current);
  held.resolve(status('Standby'));
  await checking;
  assert.deepEqual([wakes(1), wakes(2)], [1, 1]);
});

test('standby and tracking messages only belong to the Combined Node session that issued their ID', async () => {
  const held = [];
  const lab = await audioRoom({ state: 'Combined Node1', transport({ message }) {
    held.push(message);
    return accepted;
  } });
  await lab.handlers['Status.Standby.State.on']('Standby');
  await lab.run("handleCallStatus('1')");
  await lab.callControl('camera', 'sxs');
  assert.equal(held.length, 3);
  const peer = lab.peers.get('node1.example');
  await peer.run('startup');
  const restart = runtime({ secondary: true, state: 'Combined' });
  await restart.run('startup');
  for (const action of ['Split', 'Combine']) {
    await peer.message('DWS4:Prepare:' + action + ':30_1_5_1');
    await peer.message(peer.status().replace(':Ready:', ':Apply:'));
    assert.ok(peer.status().startsWith('DWS4:Applied:' + action));
  }
  for (const codec of [peer, restart]) {
    const before = codec.calls('SpeakerTrack.Set').length;
    for (const message of [...held, 'Standby', 'DWS4:Track:30:2:Group']) await codec.message(message);
    assert.equal(codec.calls('Standby.Activate').length, 0);
    assert.equal(codec.calls('SpeakerTrack.Set').length, before);
    lab.peers.set('node1.example', codec);
    await lab.handlers['Status.Standby.State.on']('Standby');
    await codec.message(held.at(-1));
    assert.equal(codec.calls('Standby.Activate').length, 1);
  }
});

test('participating Nodes ignore reversed, duplicate and malformed standby updates', async () => {
  for (const state of ['Combined Node1', 'Combined Node2', 'Combined All']) {
    const messages = [];
    const lab = await audioRoom({ state, three: true, transport({ message, dispatch }) {
      messages.push({ message, dispatch });
      return accepted;
    } });
    const notify = lab.handlers['Status.Standby.State.on'];
    const expected = state === 'Combined All' ? ['node1.example', 'node2.example'] :
      [state === 'Combined Node1' ? 'node1.example' : 'node2.example'];
    await notify('EnteringStandby');
    assert.equal(messages.length, 0);
    for (const value of ['Standby', 'Halfwake', 'Off']) await notify(value);
    assert.deepEqual([...lab.peers.keys()].sort(), expected);
    assert.equal(messages.length, 3 * expected.length);
    for (const { dispatch } of messages.reverse()) {
      await dispatch();
      await dispatch();
    }
    for (const peer of lab.peers.values()) {
      assert.equal(peer.calls('Standby.Activate').length, 0);
      assert.equal(peer.calls('Standby.Halfwake').length, 0);
      assert.equal(peer.calls('Standby.Deactivate').length, 1);
      for (const invalid of ['Standby', 'Standby:0:Standby', 'Standby:9999999999999999:Standby', 'Standby:5:Awake:more']) {
        await sendNodeControl(peer, invalid);
      }
      assert.equal(peer.calls('Standby.Activate').length, 0);
    }
    messages.length = 0;
    for (const value of ['Halfwake', 'Standby']) {
      await notify(value);
      for (const { dispatch } of messages.splice(0)) await dispatch();
    }
    for (const peer of lab.peers.values()) {
      assert.equal(peer.calls('Standby.Halfwake').length, 1);
      assert.equal(peer.calls('Standby.Activate').length, 1);
      assert.equal(peer.calls('Macro.Save').length, 0);
    }
  }
});

test('a late standby session read cannot deliver after a newer event or a completed Split', async () => {
  for (const split of [false, true]) {
    const read = deferred();
    let hold = true;
    const lab = await audioRoom({ state: 'Combined Node1', get: () => snapshot(original),
      intercept(path, params) {
        if (hold && path.endsWith('HttpClient.Get') && params.Url.endsWith('/Extensions/Widget')) {
          hold = false;
          return read.promise;
        }
      },
    });
    const notify = lab.handlers['Status.Standby.State.on'];
    const old = notify('Standby');
    await flush();
    assert.equal(hold, false);
    if (split) {
      await lab.confirm('Split');
      await lab.tick();
      assert.equal(lab.phase(), undefined);
    } else await notify('Off');
    const before = lab.calls('Post').length;
    read.resolve({ StatusCode: 200, Body: '<Status><UserInterface><Extensions><Widget>' +
      '<WidgetId>dws_control_session</WidgetId><Value>10_2</Value></Widget></Extensions></UserInterface></Status>' });
    await old;
    assert.equal(lab.calls('Post').length, before);
    assert.equal(lab.peers.get('node1.example').calls('Standby.Deactivate').length, split ? 0 : 1);
  }
});

test('Node drains issued standby work before a newer command or Split and retires queued work', async () => {
  for (const next of ['Awake', 'Split', 'failure']) {
    const sleep = deferred();
    const peer = runtime({ state: 'Combined', secondary: true, intercept(path) {
      if (path.endsWith('Standby.Activate')) return sleep.promise;
    } });
    const first = sendNodeControl(peer, 'Standby:1:Standby');
    await flush();
    assert.equal(peer.calls('Standby.Activate').length, 1);
    const waiting = sendNodeControl(peer, 'Standby:2:Halfwake');
    await flush();
    if (next === 'Split') await peer.message('DWS4:Prepare:Split:10_1_5_1');
    const change = next === 'Split' ? peer.message(peer.status().replace(':Ready:', ':Apply:')) :
      sendNodeControl(peer, 'Standby:3:Awake');
    await flush();
    assert.equal(peer.calls('Standby.Halfwake').length, 0);
    assert.equal(peer.calls('Standby.Deactivate').length, 0);
    assert.equal(peer.calls('Matrix.Reset').length, 0);
    if (next === 'failure') sleep.reject(Error('private standby failure'));
    else sleep.resolve(saved);
    await Promise.all([first, waiting, change]);
    assert.equal(peer.calls('Standby.Halfwake').length, 0);
    assert.equal(peer.calls('Standby.Deactivate').length, next === 'Split' ? 0 : 1);
    if (next === 'Split') {
      assert.match(peer.status(), /^DWS4:Applied:Split:/);
      await sendNodeControl(peer, 'Standby:4:Standby');
      assert.equal(peer.calls('Standby.Activate').length, 1);
    }
    if (next === 'failure') {
      assert.match(peer.errors.join(), /standby/i);
      assert.doesNotMatch(peer.errors.join(), /private/);
    }
  }
});

test('an EndCall session read interrupted by Split resumes only after cancellation in the same call history', async () => {
  for (const outcome of ['cancel', 'newCall', 'split']) {
    const delayed = deferred();
    let reads = 0;
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true, get: () => snapshot(original),
      intercept(path, params) {
        if (path.endsWith('HttpClient.Get') && params.Url.endsWith('/Extensions/Widget')) {
          if (++reads === 2) return { StatusCode: 503 };
          if (reads === 3) return delayed.promise;
        }
      },
    });
    await lab.run("handleCallStatus('1')");
    await lab.run("handleCallStatus('0')");
    await lab.advance(500);
    assert.equal(reads, 3);
    await lab.request('Split');
    const peer = lab.peers.get('node1.example');
    const session = peer.status('dws_control_session');
    delayed.resolve({ StatusCode: 200, Body: '<Status><UserInterface><Extensions><Widget>' +
      '<WidgetId>dws_control_session</WidgetId><Value>' + session + '</Value></Widget></Extensions></UserInterface></Status>' });
    await flush();
    const cleanups = () => lab.calls('Post').filter(([, body]) => body.includes(':EndCall</Text>'));
    assert.equal(cleanups().length, 0);
    if (outcome === 'newCall') await lab.run("handleCallStatus('1')");
    await lab.respond(lab.run('activeTransition.request.feedbackId'), outcome === 'split' ? '1' : '2');
    await lab.advance(4000);
    assert.equal(lab.phase(), undefined);
    assert.equal(cleanups().length, outcome === 'cancel' ? 1 : 0);
  }
});

test('Combine verifies the control session before switching and Combined startup retries the same publication', async () => {
  for (const invisible of [false, true]) {
    const lab = runtime({ nodeOptions: () => ({ intercept(path, params) {
      if (path.endsWith('Widget.SetValue') && params.WidgetId === 'dws_control_session') {
        return invisible ? saved : { status: 'Error' };
      }
    } }) });
    await lab.confirm('Combine');
    assert.equal(lab.calls('Patch').length, 0);
    const peer = lab.peers.get('node1.example');
    assert.equal(peer.calls('Matrix.Assign').length, 0);
    assert.equal(peer.calls('Macro.Save').length, 0);
  }
  const token = 'Combine:10_1_5_1:20_2';
  const writes = [];
  const restarted = runtime({ secondary: true, state: 'Combined', nodeConfig: { LAST_OPERATION: token },
    intercept(path, params) {
      if (path.endsWith('Widget.SetValue') && params.WidgetId === 'dws_control_session') {
        writes.push(params.Value);
        if (writes.length < 3) return timeout();
      }
    },
  });
  await restarted.run('startup');
  assert.equal(writes.length, 3);
  assert.equal(new Set(writes).size, 1);
  assert.equal(restarted.status(), 'DWS4:Applied:' + token);
  assert.equal(restarted.calls('Macro.Save').length, 0);
});

test('a temporary session read failure cannot lose Awake or cause a standby POST replay', async () => {
  for (const fault of ['retry', 'persistent', 'lostReply', 'superseded']) {
    let reads = 0, failing = false;
    const lab = await audioRoom({ state: 'Combined Node1', manualClock: true,
      intercept(path, params) {
        if (failing && path.endsWith('HttpClient.Get') && params.Url.endsWith('/Extensions/Widget')) {
          if (++reads === 1 || fault === 'persistent') return { StatusCode: 503 };
        }
      },
      async transport({ dispatch }) {
        await dispatch();
        return failing && fault === 'lostReply' ? timeout() : accepted;
      },
    });
    const notify = lab.handlers['Status.Standby.State.on'];
    await notify('Standby');
    failing = true;
    const awake = notify('Off');
    await lab.advance(250);
    if (fault === 'superseded') await notify('Halfwake');
    await lab.advance(3000);
    await awake;
    const peer = lab.peers.get('node1.example');
    const expected = fault === 'persistent' || fault === 'superseded' ? 0 : 1;
    assert.equal(peer.calls('Standby.Deactivate').length, expected);
    assert.equal(lab.calls('Post').filter(([, body]) => body.includes(':Awake</Text>')).length, expected);
    assert.equal(reads, fault === 'persistent' ? 3 : 2);
    assert.equal(peer.calls('Standby.Halfwake').length, fault === 'superseded' ? 1 : 0);
  }
});

test('a restarted Primary wakes a Combined Node without rewriting its control session', async () => {
  const first = await audioRoom({ now: 5000, state: 'Combined Node1' });
  await first.handlers['Status.Standby.State.on']('Standby');
  await flush();
  const peer = first.peers.get('node1.example');
  assert.equal(peer.calls('Standby.Activate').length, 1);
  const original = first.calls('Post').at(-1)[1].match(/<Text>([^<]+)<\/Text>/)[1];
  first.dispose();
  await first.advance(1000);
  const next = await audioRoom({ state: 'Combined Node1', peers: first.peers });
  await next.handlers['Status.Standby.State.on']('Off');
  await flush();
  assert.equal(peer.calls('Standby.Deactivate').length, 1);
  await peer.message(original);
  assert.equal(peer.calls('Standby.Activate').length, 1);
  await next.run("handleCallStatus('1')");
  assert.equal(peer.calls('BackgroundMode.Activate').length, 1);
  const sessions = peer.calls('Widget.SetValue').filter(([params]) => params.WidgetId === 'dws_control_session');
  assert.equal(sessions.length, 1);
  assert.equal(peer.calls('Macro.Save').length, 0);
});

for (const three of [false, true]) {
  test('N01 successful Combine in ' + (three ? 'Three-Way' : 'Two-Way'), async t => {
    const lab = runtime({ three, manualClock: true,
      connected: three ? [mic('one'), nav('nav1'), mic('two'), nav('nav2')] : [mic('one'), nav('nav1')],
      get: () => snapshot(three ? [...target, ...group([9, 10, 11], 100)] : target),
    });
    if (three) lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
    await lab.confirm('Combine');
    await lab.advance(3000);
    assert.equal((await readState(lab)).STATE, three ? 'Combined All' : 'Combined Node1');
    const inventory = lab.calls('HttpClient.Get').filter(([p]) => p.Url.endsWith('/Status/Peripherals'));
    assert.equal(lab.calls('HttpClient.Get').filter(([p]) => p.Url.endsWith('location=Status')).length, 0);
    assert.equal(lab.activityReads().length, three ? 36 : 18);
    t.diagnostic('Scoped Node activity reads ' + lab.activityReads().length + ', Node inventory reads ' + inventory.length);
  });
}

test('N01 ten minutes of Combine with a missing Node 1 microphone', async t => {
  const lab = runtime({ manualClock: true, connected: [nav('nav1')] });
  await lab.confirm('Combine');
  await lab.advance(600_000);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).STATE, 'Split');
  t.diagnostic('Primary inventory reads ' + lab.calls('ConnectedDevice.get').length);
});

test('N01 Combined Node1 call setup with USB presenter', async t => {
  const lab = await audioRoom({ state: 'Combined Node1', manualClock: true });
  const saves = lab.calls('Panel.Save').length, lists = lab.calls('Extensions.List').length;
  await lab.run("handleCallStatus('1')");
  assert.equal(lab.run('callActive'), true);
  t.diagnostic('Panel saves ' + (lab.calls('Panel.Save').length - saves) +
    ', extension lists ' + (lab.calls('Extensions.List').length - lists));
});

for (const condition of ['healthy', 'route lost', 'disconnected', 'meter retries exhausted']) {
  test('N11 repeated audience On with real SAM, ' + condition, async t => {
    const device = mic('one');
    let rejectStart = false, rejected = 0;
    const lab = await audioRoom({ state: 'Combined Node1', realSAM: true, manualClock: true, connected: [device],
      intercept(path, params) {
        if (path.endsWith('Connectors.Ethernet.get')) return [{ id: '5', StreamName: 'one' }];
        if (path.endsWith('Activity.get')) return 'True';
        if (rejectStart && path.endsWith('VuMeter.Start') && params.ConnectorType === 'Ethernet') {
          rejected++;
          return { status: 'Error' };
        }
        if (path.includes('.VuMeter.')) return saved;
      },
    });
    await lab.run("handleCallStatus('1')");
    const ethernet = 'Event.Audio.Input.Connectors.Ethernet.on';
    const usb = 'Event.Audio.Input.Connectors.USBMicrophone.on';
    const peripheral = 'Status.Peripherals.ConnectedDevice.on';
    const report = status => {
      device.Status = status;
      return lab.handlers[peripheral](device);
    };
    const speak = async () => {
      for (let i = 0; i < 4; i++) lab.handlers[ethernet]({ id: 5, SubId: [{ id: '1', VuMeter: 70 }] });
      await flush();
      lab.elapse(3200);
    };
    if (condition === 'route lost') {
      lab.inputs[0].Connector = lab.inputs[0].Connector.filter(key => key !== 'Ethernet.5');
    } else if (condition === 'disconnected') {
      await report('LostConnection');
    } else if (condition === 'meter retries exhausted') {
      await report('LostConnection');
      rejectStart = true;
      await report('Connected');
      await lab.advance(9000);
      assert.equal(rejected, 4);
      rejectStart = false;
      await speak();
      await speak();
      assert.equal(lab.calls('SetMainVideoSource').length, 0);
    }

    assert.equal(lab.run('audienceEnabled'), true);
    // Report command counts without requiring future versions to repeat redundant work.
    const commands = ['LocalInput.get', 'LocalInput.AddConnector', 'LocalInput.RemoveConnector',
      'Panel.Update', 'Extensions.List', 'Connectors.Ethernet.get', 'ConnectedDevice.get', 'VuMeter.Stop', 'VuMeter.Start'];
    const before = commands.map(path => lab.calls(path).length);
    await lab.callControl('audience', 'on');
    t.diagnostic(commands.map((path, i) => path + ' ' + (lab.calls(path).length - before[i])).join(', '));
    if (condition === 'disconnected') {
      t.diagnostic('USB listeners before reconnect ' + lab.listenerCount(usb));
      await report('Connected');
    }
    assert.equal(lab.owner('Ethernet.5'), '1');
    assert.equal(lab.owner('USBInterface.1'), '416');
    assert.equal(lab.listenerCount(ethernet), 1);
    assert.equal(lab.listenerCount(usb), 1);
    assert.deepEqual(Array.from(lab.run('SAM.List()'), zone => zone.Label), ['NODE 1 ROOM', 'PRESENTER USB']);
    await speak();
    await speak();
    assert.equal(lab.calls('SetMainVideoSource').at(-1)?.[0].ConnectorId, 2);
    await lab.run("handleCallStatus('0')");
    assert.equal(lab.listenerCount(ethernet), 0);
    assert.equal(lab.listenerCount(usb), 0);
    assert.equal(lab.listenerCount(peripheral), 0);
    assert.equal(lab.calls('VuMeter.Start').length, lab.calls('VuMeter.Stop').length);
  });
}

// Drive the full Primary entry through its registered handlers. Keep Node VMs
// alive while replacing the Primary with each durable recovery record.
for (const [three, combined, nodes] of [
  [false, 'Combined Node1', [1]], [true, 'Combined Node1', [1]],
  [true, 'Combined Node2', [2]], [true, 'Combined All', [1, 2]],
]) {
  test('N10 restart after Switch with expired challenges, ' + (three ? 'Three-Way ' : 'Two-Way ') + combined, async () => {
    for (const split of [false, true]) {
      const get = () => snapshot(nodes.flatMap(node => group(node === 1 ? [5, 6, 7] : [9, 10, 11], split ? 100 + node * 100 : 100)));
      const connected = split ? [] : nodes.flatMap(node => [mic(node === 1 ? 'one' : 'two'), nav('nav' + node)]);
      const lab = runtime({ three, get, state: split ? combined : 'Split',
        save: (_, source) => source.includes('"step":"Nodes"') ? { status: 'Error' } : saved });
      if (three) for (const node of nodes) {
        lab.run("handleWidget({ Type: 'changed', WidgetId: 'dws_combine_node" + node + "', Value: 'on' })");
      }
      await lab.confirm(split ? 'Split' : 'Combine');
      assert.equal(lab.calls('Patch').length, 1);
      assert.equal(lab.sent('Apply').length, 0);
      const savedState = await readState(lab, 0);
      assert.equal(savedState.PENDING.step, 'Switch');
      await lab.advance(90001);
      const next = await restart(lab, { three, get, connected, savedState });
      assert.equal(next.phase(), 'ReadyToContinue');
      assert.equal(next.calls('Post').length, 0);
      await next.respond(next.run('activeTransition.checkId'));
      await next.tick();
      assert.equal(next.calls('Patch').length, 0);
      assert.equal(next.sent('Prepare').length, nodes.length);
      assert.equal(next.sent('Apply').length, nodes.length);
      const completed = await readState(next);
      assert.equal(completed.STATE, split ? 'Split' : combined);
      assert.equal(completed.PENDING, undefined);
      assert.ok(completed.LAST_PRIMARY.tokens.every(token => !savedState.PENDING.tokens.includes(token)));
    }
  });

  test('N10 cancellation and restart through Combine and Split, ' + (three ? 'Three-Way ' : 'Two-Way ') + combined, async () => {
    const peers = new Map();
    const hosts = nodes.map(node => 'node' + node + '.example');
    const devices = nodes.flatMap(node => [mic(node === 1 ? 'one' : 'two'), nav('nav' + node)]);
    let joined = false;
    const ports = () => nodes.flatMap(node => group(node === 1 ? [5, 6, 7] : [9, 10, 11], joined ? 100 : 100 + node * 100));
    async function boot(savedState) {
      const lab = runtime({
        boot: true, three, peers, savedState, manualClock: true, config: { COMBINED_BANNER: true },
        intercept(path) { if (path.endsWith('Uptime.get')) return 100; },
        connected: () => joined ? devices : [],
        get: () => snapshot(ports()),
        patch: () => { joined = !joined; return { StatusCode: 204 }; },
      });
      await lab.evaluation;
      await lab.advance(0);
      assert.equal(lab.listenerCount('Event.UserInterface.Extensions.Widget.Action.on'), 1);
      assert.equal(lab.listenerCount('Event.UserInterface.Message.Prompt.Response.on'), 1);
      return lab;
    }

    let lab = await boot({ STATE: 'Split' });
    const widget = (WidgetId, Value) => lab.handlers['Event.UserInterface.Extensions.Widget.Action.on']({
      WidgetId, Value, PeripheralId: 'controller', Type: Value ? 'changed' : 'released',
    });
    if (three) for (const node of nodes) await widget('dws_combine_node' + node, 'on');
    for (const action of ['Combine', 'Split']) {
      const target = action === 'Combine' ? combined : 'Split';
      const ask = async () => {
        await widget('dws_' + action.toLowerCase());
        const [prompt] = lab.calls('Prompt.Display').at(-1);
        assert.equal(prompt.Title, 'Confirm ' + action + ' Room Request');
        return prompt.FeedbackId;
      };
      const cancelled = await ask();
      await lab.respond(cancelled, '2');
      const expired = await ask();
      await lab.advance(60000);
      const current = await ask();
      await lab.respond(cancelled);
      await lab.respond(expired);
      for (const command of ['Post', 'Patch', 'Macro.Save']) assert.equal(lab.calls(command).length, 0);
      await lab.respond(current);
      await lab.advance(3000);
      assert.equal(lab.calls('Patch').length, 1);
      const changed = JSON.parse(lab.calls('Patch')[0][1])[interfaces];
      assert.deepEqual(changed.map(port => port.name), ports().map(([id]) => '1/0/' + id));
      for (const verb of ['Prepare', 'Apply']) {
        assert.deepEqual(lab.sent(verb).map(([p]) => new URL(p.Url).hostname), hosts);
      }
      assert.deepEqual(lab.sent('ClearSplitNotice').map(([p]) => new URL(p.Url).hostname),
        action === 'Split' ? hosts : []);
      for (const peer of peers.values()) {
        assert.equal(peer.calls('Prompt.Display').length, action === 'Split' ? 1 : 0);
        assert.equal(peer.calls('Prompt.Clear').length, action === 'Split' ? 1 : 0);
      }
      assert.deepEqual([...peers.keys()], hosts);
      assert.equal((await readState(lab)).STATE, target);
      assert.equal((await readState(lab)).PENDING, undefined);
      const banner = 'This workspace is operating in combined mode.';
      assert.deepEqual(lab.calls('Graphics.Text.Display').map(([p]) => p.Text), joined ? [banner] : [banner, banner]);
      if (action === 'Split') assert.ok(lab.calls('Graphics.Clear').length);
      lab.dispose();

      for (const [index, step] of [[1, 'Nodes'], [2, 'Primary'], [3, 'Primary']]) {
        const record = await readState(lab, index);
        assert.equal(record.PENDING.step, step);
        assert.equal(record.PENDING.finalizing === true, index === 3);
        const next = await boot(record);
        await next.advance(3000);
        assert.equal(next.calls('Patch').length, 0);
        assertRecoveryMessages(next, record.PENDING);
        const completed = await readState(next);
        assert.equal(completed.STATE, target);
        assert.equal(completed.PENDING, undefined);
        assert.deepEqual(completed.LAST_PRIMARY.tokens, record.PENDING.tokens);
        next.dispose();
      }
      lab = await boot(await readState(lab));
      assert.deepEqual(lab.calls('Graphics.Text.Display').map(([p]) => p.Text), joined ? [banner] : []);
      if (joined) {
        await lab.handlers['Event.PresentationPreviewStopped.on']();
        assert.deepEqual(lab.calls('Graphics.Text.Display').map(([p]) => p.Text), [banner, banner]);
      }
      assert.equal(lab.panels.get('dws_controls').Location, 'ControlPanel');
      assert.deepEqual([...peers.keys()], hosts);
    }
  });
}

test('Node state rewrites retain the installation fingerprint with and without a movable scheduler', async () => {
  for (const scenario of ['', 'three-way', 'mtr']) {
    const room = deploymentScenario(scenario);
    if (scenario === 'three-way') {
      room.settings.nodes[0].scheduler = 'Movable';
      room.nodeChecks[0].observed.peripherals.push({ type: 'RoomScheduler', id: 'booking', serial: 'BOOKING' });
    }
    const source = roomPlan(room, credentials)[1].macros.find(file => file.name === 'DWS_State.js').content;
    const nodeConfig = (await import('data:text/javascript,' + encodeURIComponent(source))).default;
    const fingerprint = text => generatedFingerprint('DWS_State', { active: false, source: text });
    const expected = await fingerprint(source);
    assert.ok(expected);
    const lab = runtime({ secondary: true, nodeConfig });
    await lab.run('startup');
    await lab.run("setSecondaryState('Split', 'Split:1_1_1_1:1_1')");
    assert.equal(await fingerprint(lab.calls('Macro.Save').at(-1)[1]), expected);
    lab.dispose();
  }
});

// Reproduce the observed uplink layout without device identifiers. Each
// accessory has its own MAC even when several share one Catalyst access port.
function migrationRoom({ split = false, overlap = true, three = false, fault, delayed = false, retained = false } = {}) {
  const mac = n => '02:00:00:00:00:' + String(n).padStart(2, '0');
  const ip = n => '169.254.1.' + n;
  const events = [], offline = new Set();
  let changed = false;
  const nodes = three ? [1, 2] : [1];
  const ports = node => node === 1 ? [5, 6, 7] : [9, 10, 11];
  const camera = { Type: 'Camera', Status: 'Connected' };
  const speaker = { Type: 'AudioLoudspeaker', Status: 'Connected' };
  const fixed = [
    [0, 0, 1, 43, nav(mac(1))], [0, 0, 2, 45, camera],
    [0, 1, 3, 41, mic('fixed')], [0, 0, 4, 44, camera],
    [1, 0, 5, 42, camera],
  ];
  const movers = [
    [1, 6, 11, 41, speaker], [1, 6, 12, 44, mic('one')],
    [1, 6, 13, 43, speaker], [1, 7, 14, 45, nav(mac(14))],
    [1, 6, 15, 48, speaker],
  ];
  if (three) {
    // On Split, this stationary Node 2 address overlaps only a Node 1 mover.
    fixed.push([2, 0, 6, split ? 71 : 42, camera]);
    movers.push([2, 10, 21, 49, mic('two')], [2, 11, 22, 50, nav(mac(22))],
      [2, 11, 23, 48, nav(mac(23), 'Scheduler')]);
  }
  function entries(room) {
    const items = fixed.filter(([owner]) => room === owner);
    for (const [node, port, id, host, device] of movers) {
      if ((!retained && offline.has(mac(id))) || room !== (split !== changed ? 0 : node)) continue;
      let address = overlap ? split ? (id === 14 ? 42 : id + 60) : host : id + 60;
      if (changed && fault !== 'duplicate') address = id + 100;
      if (offline.has(mac(id))) {
        if (fault === 'changed-address') address = id + 150;
        items.push([node, fault === 'changed-port' ? 5 : port, id, address,
          { ...device, Status: split ? 'Disconnected' : 'LostConnection',
            SerialNumber: fault === 'changed-serial' ? 'replacement' : device.SerialNumber }]);
        continue;
      }
      items.push([node, fault === 'direct' && id === 14 ? 0 : port, id, address, device]);
    }
    return items;
  }
  const devices = room => entries(room).map(([, , id, address, device]) => ({
    ...device, ID: fault === 'missing-id' && id === 11 ? '' : mac(id),
    NetworkAddress: ip(address), SerialNumber: device.SerialNumber || 'S' + id,
  }));
  function topology(room) {
    const links = [{ id: '1', Address: { IPv4: ip(254) }, DeviceType: 'Switch', DiscoveryProtocol: 'CDP' }];
    for (const [, port, id, address] of entries(room)) {
      links.push({ id: String(links.length + 1), DeviceType: 'Peripheral', ChassisId: mac(id).toUpperCase(),
        Address: { IPv4: ip(fault === 'mismatch' && id === 13 ? 99 : address) },
        DiscoveryProtocol: port ? 'Internal' : 'LLDP',
        Uplink: port ? { ConnectedVia: '1', PortId: 'GigabitEthernet1/0/' + port } : undefined });
    }
    return links;
  }
  const intercept = room => (path, params) => {
    if (path.endsWith('InternalNetwork.Device.get')) return topology(room);
    if (!path.endsWith('Peripherals.Boot')) return;
    events.push([room, params.ID]);
    if (fault === 'refused') return { status: 'Error' };
    if (fault === 'timeout') throw Error('delivery unknown');
    if (fault !== 'present') offline.add(params.ID);
    return saved;
  };
  const common = { NAV_MANAGEMENT: 'ConditionalBoot' };
  const options = {
    three, state: split ? (three ? 'Combined All' : 'Combined Node1') : 'Split',
    config: { ...common, PRIMARY_MICS: ['fixed'], NODE1_NAV_CONTROL: mac(14), NODE1_NAV_CONTROL_SERIAL: 'S14',
      NODE2_NAV_CONTROL: mac(22), NODE2_NAV_CONTROL_SERIAL: 'S22',
      NODE2_NAV_SCHEDULER: mac(23), NODE2_NAV_SCHEDULER_SERIAL: 'S23' },
    connected: () => Promise.resolve(devices(0)), intercept: intercept(0),
    remote: devices,
    readXML({ Url }) {
      const room = Url.includes('node2.') ? 2 : 1;
      if (Url.endsWith('/Status/Peripherals')) return inventoryXML(devices(room), false);
      if (!Url.endsWith('/Status/InternalNetwork')) return;
      if (fault === 'unavailable') return { StatusCode: 503 };
      const xml = topology(room).map(link => '<Device item="' + link.id + '"><DeviceType>' + link.DeviceType +
        '</DeviceType><DiscoveryProtocol>' + link.DiscoveryProtocol + '</DiscoveryProtocol>' +
        '<Address><IPv4>' + link.Address.IPv4 + '</IPv4></Address>' +
        (link.ChassisId ? '<ChassisId>' + link.ChassisId + '</ChassisId>' : '') +
        (link.Uplink ? '<Uplink><ConnectedVia>1</ConnectedVia><PortId>' + link.Uplink.PortId + '</PortId></Uplink>' : '') +
        '</Device>').join('');
      return { StatusCode: 200, Body: '<Status><InternalNetwork>' + xml + '</InternalNetwork></Status>' };
    },
    nodeOptions(host) {
      const node = host.startsWith('node2') ? 2 : 1;
      return { intercept: intercept(node), nodeConfig: { ...common, BOOT_PORTS: ports(node).join(','),
        NAV_CONTROL_SERIAL: node === 1 ? 'S14' : 'S22', NAV_SCHEDULER_SERIAL: node === 2 ? 'S23' : undefined } };
    },
    get() {
      if (fault === 'rejoined' && offline.size) offline.clear();
      return snapshot(nodes.flatMap(node => group(ports(node), split !== changed ? 100 : 100 + 100 * node)));
    },
    patch() {
      events.push('switch');
      if (fault === 'expired') lab.elapse(90001);
      changed = true;
      offline.clear();
      if (delayed) offline.add(mac(15));
      return { StatusCode: 204 };
    },
  };
  const lab = runtime(options);
  if (three) lab.run("DWS_COMBINE_NODE1 = DWS_COMBINE_NODE2 = 'on'");
  return { lab, events, mac, options, reconnect: () => offline.clear() };
}

for (const split of [false, true]) {
  for (const overlap of [false, true]) {
    const action = split ? 'Split' : 'Combine';
    test(action + ' verifies live uplinks and ' + (overlap ? 'boots only individual conflicts' : 'skips Boot'), async () => {
      const { lab, events, mac } = migrationRoom({ split, overlap });
      await lab.confirm(action);
      await lab.advance(5000);
      const expected = !overlap ? [] : split ? [[0, mac(14)]] : [11, 12, 13, 14].map(id => [1, mac(id)]);
      assert.deepEqual(events, [...expected, 'switch'], JSON.stringify([lab.errors, lab.phase()]));
      assert.equal((await readState(lab)).STATE, split ? 'Split' : 'Combined Node1');
      const prompts = lab.calls('Prompt.Display').slice(1).map(([p]) => p);
      const osd = prompts.filter(p => p.Target === 'OSD').map(p => parseInt(p['Option.1']));
      assert.deepEqual(prompts.filter(p => p.Text === 'Initializing Peripheral Migration').map(p => p.Target),
        overlap ? ['OSD', 'Controller'] : []);
      assert.deepEqual(osd, [0, 5, 10, 15, 20, ...(overlap ? [25] : []), 90, 92, 94, 96, 98, 99, 100]);
      assert.ok(prompts.filter(p => p.Target === 'Controller').every(p => !p['Option.1']));
      for (const codec of [lab, ...lab.peers.values()]) {
        assert.equal(codec.calls('DeviceManagement.Enable').length, 0);
        assert.ok(codec.calls('HttpClient.Post').every(([, body]) => !/FactoryReset|Purge|UserManagement|UnPair/.test(body)));
      }
      lab.dispose();
    });
  }
}

test('Combine and Split proceed when disconnected peripherals still have their original network links', async () => {
  for (const split of [false, true]) {
    const { lab, events, mac } = migrationRoom({ split, retained: true });
    await lab.confirm(split ? 'Split' : 'Combine');
    await lab.advance(5000);
    const expected = split ? [[0, mac(14)]] : [11, 12, 13, 14].map(id => [1, mac(id)]);
    assert.deepEqual(events, [...expected, 'switch'], JSON.stringify(lab.errors));
    assert.equal((await readState(lab)).STATE, split ? 'Split' : 'Combined Node1');
    lab.dispose();
  }
});

test('changed or reconnected peripherals with retained links block switching', async () => {
  for (const fault of ['changed-port', 'changed-address', 'changed-serial', 'rejoined']) {
    const { lab } = migrationRoom({ fault, retained: true });
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck', fault);
    assert.equal(lab.sent('Boot').length, 1);
    assert.equal(lab.calls('Patch').length, 0);
    lab.dispose();
  }
});

test('Three-Way Combine detects mover-to-mover conflicts including the shared-port Scheduler', async () => {
  const { lab, events, mac } = migrationRoom({ three: true });
  await lab.confirm('Combine');
  await lab.advance(5000);
  assert.deepEqual(events, [...[11, 12, 13, 14, 15].map(id => [1, mac(id)]), [2, mac(23)], 'switch']);
  assert.equal((await readState(lab)).STATE, 'Combined All');
});

test('missing, contradictory and directly wired assignments prevent Boot and switching', async () => {
  for (const fault of ['direct', 'missing-id', 'mismatch', 'unavailable']) {
    const { lab, events } = migrationRoom({ fault });
    await lab.confirm('Combine');
    assert.deepEqual(events, []);
    assert.equal(lab.calls('Macro.Save').length, 0);
    assert.equal(lab.phase(), undefined);
  }
});

test('uncertain Boot or continued presence holds before PATCH and Check Again cannot replay it', async () => {
  for (const fault of ['refused', 'timeout', 'present', 'rejoined']) {
    const { lab, events } = migrationRoom({ fault });
    await lab.confirm('Combine');
    assert.equal(lab.phase(), 'AwaitingNodeCheck', fault);
    assert.equal((await readState(lab)).PENDING.step, 'Switch');
    const message = lab.sent('Boot')[0][1].match(/<Text>([^<]+)<\/Text>/)[1];
    await lab.peers.get('node1.example').message(message);
    await lab.respond(lab.run('activeTransition.checkId'));
    assert.equal(lab.sent('Boot').length, 1);
    assert.equal(events.length, fault === 'timeout' ? 1 : 4);
    assert.equal(lab.calls('Patch').length, 0);
  }
});

test('duplicate destination addresses prevent completion even after roles are correct', async () => {
  const { lab } = migrationRoom({ fault: 'duplicate' });
  await lab.confirm('Combine');
  await lab.tick(270000);
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Primary');
  assert.ok(!lab.calls('Prompt.Display').some(([p]) => p['Option.1'] === '100% Complete'));
});

test('restart retains the Boot profile and a missing shared speaker without repeating Boot or PATCH', async () => {
  const { lab, events, options, reconnect } = migrationRoom({ delayed: true });
  await lab.confirm('Combine');
  const next = await restart(lab, { ...options, now: 266000 });
  assert.equal(next.phase(), 'WaitingForPeripherals');
  await next.tick(4000);
  assert.equal(next.phase(), 'AwaitingNodeCheck');
  reconnect();
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal(next.phase(), 'ReadyToContinue');
  await next.respond(next.run('activeTransition.checkId'));
  assert.equal((await readState(next)).STATE, 'Combined Node1');
  assert.equal(events.length, 5);
  assert.equal(next.calls('Patch').length, 0);
  assert.equal(next.sent('Boot').length, 0);
});

test('Three-Way Split checks only the home VLAN of each mover', async () => {
  const { lab, events, mac } = migrationRoom({ three: true, split: true });
  await lab.confirm('Split');
  await lab.advance(5000);
  assert.deepEqual(events, [[0, mac(14)], 'switch']);
  assert.equal((await readState(lab)).STATE, 'Split');
});

test('all four accessory budgets hold at 89 and use separate recovery deadlines', async () => {
  for (const split of [false, true]) {
    for (const overlap of [false, true]) {
      const { lab } = migrationRoom({ split, overlap, delayed: true });
      await lab.confirm(split ? 'Split' : 'Combine');
      const timer = [...lab.intervals].find(timer => timer.ms === 1000);
      const budget = 135000 + (split ? 20000 : 0) + (overlap ? 20000 : 0);
      lab.elapse(budget);
      await timer.fn();
      assert.equal(lab.calls('Prompt.Display').at(-1)[0]['Option.1'], '89% Complete');
      await lab.tick((overlap ? 270000 : 240000) - budget - 1000);
      assert.equal(lab.phase(), split ? 'WaitingForRestoration' : 'WaitingForPeripherals');
      await lab.tick(1000);
      assert.equal(lab.phase(), 'AwaitingNodeCheck');
      assert.ok(lab.calls('Prompt.Display').every(([p]) => p.Target !== 'OSD' || parseInt(p['Option.1']) <= 89));
      lab.dispose();
    }
  }
});

test('an expired Node offer after switching renews on Continue without a second Boot or PATCH', async () => {
  const { lab, events } = migrationRoom({ fault: 'expired' });
  await lab.confirm('Combine');
  assert.equal(lab.phase(), 'AwaitingNodeCheck');
  assert.equal((await readState(lab)).PENDING.step, 'Switch');
  assert.equal(lab.sent('Apply').length, 0);
  await lab.respond(lab.run('activeTransition.checkId'));
  assert.equal(lab.phase(), 'ReadyToContinue');
  await lab.respond(lab.run('activeTransition.checkId'));
  await lab.advance(5000);
  assert.equal(lab.sent('Prepare').length, 2);
  assert.equal(lab.sent('Apply').length, 1);
  assert.equal(events.length, 5);
  assert.equal((await readState(lab)).STATE, 'Combined Node1');
});
