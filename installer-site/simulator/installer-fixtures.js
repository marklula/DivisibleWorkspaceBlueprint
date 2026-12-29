import { presets } from './validation-room.js';
import { peripheralInventory } from '../src/device.js';
import { codecCredentials } from './scenario.js';
import { qualificationScenario } from './qualification.js';
import { validationAccess } from '../src/validation/installation.js';

export function fixtureAccess(lab) {
  const { design } = lab.run;
  const three = design.rooms.length === 3;
  const teams = design.experience === 'mtr';
  const fixtures = qualificationScenario(three);
  function codec(index) {
    const room = design.rooms[index];
    const { fault } = lab.roomState;
    if (!room || fault === 'offline') throw new Error('Simulated connection unavailable');
    const { status, settings, commands } = structuredClone(fixtures[index]);
    status.SystemUnit.Hardware.Module.SerialNumber = index === 1 && fault === 'wrong' ? 'OTHER' : room.serial;
    status.SystemUnit.PrimaryPlatformExperience = teams ? 'MicrosoftTeamsRooms' : 'RoomOS';
    status.Peripherals.ConnectedDevice = room.devices.flatMap(p => {
      if (index === 1 && fault === 'microphone' && p.type === 'Microphone') return [];
      const type = { Microphone: 'AudioMicrophone', Speaker: 'AudioSpeaker' }[p.type] || 'TouchPanel';
      return [{ Type: type, ID: p.id, SerialNumber: p.serial || p.id, Name: p.name,
        Role: index === 1 && fault === 'pairing' && p.type === 'Controller' ? 'Scheduler' : p.type,
        Status: p.type === 'Speaker' && fault === 'speaker' ? 'Disconnected' : 'Connected' }];
    });
    if (!index && fault !== 'registration') {
      status.Peripherals.ConnectedDevice.push({ Type: 'ControlSystem', SerialNumber: design.switchSerial, Status: 'Connected' });
    }
    status.Cameras.Camera = room.cameras.map(({ serial, name, model }) =>
      ({ SerialNumber: serial, Model: model || name, Connected: 'True' }));
    if (!index && fault === 'camera') status.Cameras.Camera = [];
    commands['Macros.Runtime.Status'].RuntimeStatus = index === 1 && fault === 'runtime' ? 'Stopped' : 'Running';
    return {
      status, settings,
      async command(name, args) {
        if (name === 'Macros.Macro.Get') {
          const result = await lab.roomState.readMacros(index, args);
          if (fault === 'source' && args.Name === 'DWS_Core') result.Macro.Content = 'changed';
          return result;
        }
        if (name !== 'Macros.Runtime.Status') throw new Error('Unexpected write');
        return commands[name];
      },
    };
  }
  const key = path => (Array.isArray(path) ? path.join(' ') : path).replace(/ (\d+)/g, '[$1]').replaceAll(' ', '.');
  function connect(url) {
    if (design.workflow !== 'Local') throw new Error('Cloud cannot use direct connections');
    const device = codec(design.rooms.findIndex(r => 'wss://' + r.host === url));
    return {
      once(name, listener) { if (name === 'ready') queueMicrotask(listener); },
      on() {}, removeListener() {}, close() {},
      status: { get: path => key(path).split('.').reduce((o, k) => o[k], device.status) },
      config: { get: path => device.settings[key(path)] },
      command: (name, args) => device.command(key(name), args),
    };
  }
  const index = id => design.rooms.findIndex(r => r.deviceId === id);
  const api = {
    accountDetails: async () => ({ orgId: 'simulated' }),
    deviceDetails: async id => {
      if (lab.roomState.fault === 'offline') throw new Error('Simulated connection unavailable');
      return { ...design.rooms[index(id)], id, selectable: true };
    },
    status: async id => codec(index(id)).status,
    readPeripherals: async id => peripheralInventory(codec(index(id)).status.Peripherals),
    configuration: async (id, path) => codec(index(id)).settings[path],
    command: async (id, name, args) => codec(index(id)).command(name, args),
  };
  return validationAccess(design, { api, connect, credentials: codecCredentials, token: () => true });
}

export function fixtureGuide(run, panel, readMacros) {
  const roomState = run.fixture ??= { readMacros, fault: run.design.registered ? 'healthy' : 'registration' };
  const provider = fixtureAccess({ run, roomState });
  return {
    access: {
      clear: provider.clear,
      async sample(signal, progress) {
        if (roomState.fault === 'expired') throw new Error('Simulated session expired');
        return provider.sample(signal, async (phase, results) => {
          progress(phase, results);
          await new Promise(resolve => setTimeout(resolve, 300));
        });
      },
    },
    simulation: { render, exportFailed: () => roomState.fault === 'export' },
  };

  function render(visible, change, busy) {
    panel.inert = visible && busy;
    panel.replaceChildren();
    panel.hidden = !visible;
    if (!visible) return;
    const add = (tag, text) => {
      const node = document.createElement(tag);
      node.textContent = text;
      panel.append(node);
      return node;
    };
    add('h2', 'Deployment Validation Simulator');
    const condition = add('label', 'Simulated condition');
    const select = document.createElement('select');
    for (const [value, text] of Object.entries(presets)) {
      if (value === 'speaker' && !run.design.rooms.some(r => r.devices.some(d => d.type === 'Speaker'))) continue;
      select.add(new Option(text, value, false, value === roomState.fault));
    }
    select.onchange = () => change(() => {
      roomState.fault = select.value;
    });
    condition.append(select);
    const evidence = add('details', '');
    const title = document.createElement('summary');
    title.textContent = 'Deployment evidence and inventory';
    evidence.append(title, document.createTextNode(run.design.revision + ' · ' + run.design.deployment.join(' → ')));
    for (const device of run.design.rooms) {
      const line = document.createElement('p');
      line.textContent = device.role + ' · ' + device.devices.map(item => item.id + ' (' + item.type + ')').join(', ');
      evidence.append(line);
    }
  }
}
