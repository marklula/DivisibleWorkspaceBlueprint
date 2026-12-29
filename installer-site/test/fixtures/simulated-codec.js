export function simulatedCodecs(reviewed, { scenario, operations = [], startEntry } = {}) {
  const devices = [reviewed.primary, ...reviewed.nodeChecks.map(({ observed }) => observed)].map((observed, index) => ({
    observed,
    index,
    roomState: scenario === 'primary-not-split' && index === 0 ? 'Combined' : 'Split',
    macros: new Map((observed.macros ?? []).map(({ name, active }) => [name, { active, source: 'export default {};' }])),
    settings: new Map([
      ['HttpClient Mode', 'On'], ['HttpClient AllowInsecureHTTPS', 'True'], ['Macros Mode', 'On'], ['Video Input CameraConfigMode', 'Auto'],
    ]),
    running: false,
    logs: [],
  }));

  function setRoomState(device, state) {
    device.roomState = state;
    if (device.index) device.settings.set('Standby Control', state === 'Split' ? 'On' : 'Off');
  }

  const open = async (target, index) => {
    operations.push(['open', index]);
    const device = devices[index];
    if (index === 2 && scenario === 'node-2-unavailable') throw new Error('Simulated codec offline');
    const inventory = () => ({ ...device.observed,
      experience: index === 2 && scenario === 'node-2-experience' ? 'mtr' : device.observed.experience,
      activeCalls: index === 2 && scenario === 'node-2-busy' ? 1 : device.observed.activeCalls,
      macros: device.observed.macros === null ? null : [...device.macros].map(([name, { active }]) => ({ name, active })),
    });

    return {
      close() { operations.push(['close', index]); },
      async readIdentity() {
        return index === 2 && scenario === 'node-2-mismatch' ? 'WRONG-SERIAL' : target.serial;
      },
      async readChecks(threeWay = false) {
        return { ...inventory(), videoInputs: device.observed.videoInputs?.slice(0, threeWay ? 3 : 2),
          avIntegrator: device.observed.avIntegrator ?? true };
      },
      async readNodeChecks() { return inventory(); },
      async checkInstallerSoftware() { return { supported: true }; },
      async readMacroInventory() { return inventory().macros; },
      async readPeripherals() {
        const peripherals = device.observed.peripherals ?? [];
        if (index || !device.running || scenario === 'primary-no-registration') return peripherals;
        return [...peripherals, { type: 'ControlSystem', serial: 'SIM-SWITCH-1' }];
      },
      async readActiveCalls() { return inventory().activeCalls; },
      async readSwitch() {
        if (scenario === 'switch-outdated') return { state: 'failed', message: 'Simulated unsupported IOS XE release.' };
        if (scenario === 'switch-unavailable') return { state: 'unavailable', message: 'Simulated switch status unavailable.' };
        return { state: 'verified', version: '17.15' };
      },
      async saveMacro(name, source, overwrite = false) {
        operations.push(['save', index, name]);
        if (index === 2 && scenario === 'node-2-write-failed') throw new Error('Simulated Node 2 write failure');
        if (!overwrite && device.macros.has(name)) throw new Error('Macro already exists');
        device.macros.set(name, { active: false, source });
      },
      async readMacro(name) {
        operations.push(['read', index, name]);
        if (index === 2 && scenario === 'node-2-readback-failed' && name === 'DWS_State') return null;
        const macro = device.macros.get(name);
        if (name === 'DWS_State' && macro && device.running) {
          const source = macro.source.replace(/(STATE\s*:\s*)(["']).*?\2/, (_, prefix, quote) => prefix + quote + device.roomState + quote);
          return { ...macro, source };
        }
        return macro;
      },
      async readMacroLogs(offset = 0) { return device.logs.filter(({ offset: line }) => line >= offset); },
      async setMacroActive(name, active) {
        operations.push([active ? 'activate' : 'deactivate', index, name]);
        device.macros.get(name).active = active;
      },
      async setSetting(path, value) {
        const key = Array.isArray(path) ? path.join(' ') : path;
        operations.push(['set', index, key]);
        if (index === 0 && scenario === 'primary-setting-failed') throw new Error('Simulated Primary setting failure');
        device.settings.set(key, value);
      },
      async readSetting(path) {
        const key = Array.isArray(path) ? path.join(' ') : path;
        if (index === 2 && scenario === 'node-2-baseline' && key === 'Macros Mode') return 'Off';
        return device.settings.get(key);
      },
      async catalystRequest(method, path) {
        operations.push(['switch', method, path]);
        if (scenario === 'switch-unavailable') return { status: 503, body: '' };
        const version = scenario === 'switch-outdated' ? 'Version 17.14.1' : 'Version 17.15.1';
        const switchModel = reviewed.room?.switchModel ?? 'C9200CX-8P';
        const roomCount = reviewed.room?.topology === 'three-way' ? 3 : 2;
        const portCount = Number(switchModel.match(/-(\d+)P$/)?.[1] ?? 8);
        const key = path.split('?')[0];
        let body;
        if (key.includes('device-hardware-oper')) {
          body = { 'Cisco-IOS-XE-device-hardware-oper:device-hardware-data': {
            'device-hardware': { 'device-inventory': [{ 'part-number': switchModel, 'serial-number': 'SIM-SWITCH-1' }],
              'device-system-data': { 'software-version': 'Cisco IOS XE Software, ' + version } },
          } };
        } else if (key.endsWith(':native')) {
          body = { 'Cisco-IOS-XE-native:native': { hostname: 'dws-switch', interface: { Vlan: [{ name: '100', ip: { address: { primary: {
            address: '169.254.1.254', mask: '255.255.255.0',
          } } } }] } } };
        } else if (key.endsWith('/GigabitEthernet')) {
          const ports = Array.from({ length: portCount }, (_, i) => ({ name: '1/0/' + (i + 1), 'switchport-config': { switchport: {
            'Cisco-IOS-XE-switch:access': { vlan: { vlan: (Math.floor(i / (portCount / roomCount)) + 1) * 100 } },
            'Cisco-IOS-XE-switch:mode': { access: {} },
          } } }));
          body = { 'Cisco-IOS-XE-native:GigabitEthernet': ports };
        } else if (method === 'Post') return { status: 204, body: '' };
        else return { status: 404, body: '' };
        return { status: 200, body: JSON.stringify(body) };
      },
      async requestSplit() {
        operations.push(['split', index]);
        devices.forEach((room) => setRoomState(room, 'Split'));
      },
      setRoomState(state) { setRoomState(device, state); },
      async restartRuntime() {
        operations.push(['restart', index]);
        device.running = false;
        const source = index ? 'DWS_Node' : 'DWS_Core';
        if (!device.macros.get(source)?.active) throw Error('Inactive entry ' + source);
        if (startEntry) {
          const files = new Map([...device.macros].map(([name, macro]) => [name, macro.source]));
          const { logs, ready } = await startEntry(index, files);
          for (const message of logs) device.logs.push({ offset: device.logs.length, source, message });
          device.running = ready;
          return;
        }
        // Transport-only scenarios use placeholder sources. Never script a successful
        // startup for a codec missing part of its reviewed package.
        const required = reviewed.macroFiles.filter(file => file.scope === 'shared' || file.scope === (index ? 'node' : 'primary'))
          .map(file => file.name.slice(0, -3));
        required.push('DWS_State');
        if (!index) required.push('DWS_Config');
        for (const name of required) {
          if (!device.macros.get(name)?.source) throw Error('Missing module ' + name);
        }
        const start = index ? 'DWS: Starting up as Node.' : 'DWS: Starting up as Primary Node.';
        const complete = index ? 'DWS: Node startup readiness verified.' : 'DWS: Primary startup readiness verified.';
        device.logs.push({ offset: device.logs.length, source, message: start });
        if (!(index === 2 && scenario === 'node-2-startup-failed') && !(index === 0 && scenario === 'primary-startup-failed')) {
          device.running = true;
          device.logs.push({ offset: device.logs.length, source, message: complete });
        }
        if (index) {
          device.settings.set('Video Input Connector 2 Name', 'First Screen from Primary');
          device.settings.set('Standby Control', 'On');
        }
      },
      async runtimeRunning() { return device.running; },
      async readSplitWidget() { return device.roomState; },
    };
  };
  open.setRoomStates = (states) => devices.forEach((device, index) => setRoomState(device, states[index] ?? 'Split'));
  open.setScenario = (next) => { scenario = next; };
  return open;
}
