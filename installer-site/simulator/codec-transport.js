import { simulatedCodecs } from '../test/fixtures/simulated-codec.js';

const pathText = (path) => Array.isArray(path) ? path.join(' ') : path;
const ok = { status: 'OK' };

export function createCodecTransport(reviewed, trace, { scenario } = {}) {
  const targets = [reviewed.target, ...reviewed.settings.nodes];
  const open = simulatedCodecs(reviewed, { scenario });

  // Keep Post Deployment tied to the simulated devices that actually received the saves.
  connect.readMacros = async (index, args) => {
    const session = await open(targets[index], index);
    try {
      return await readMacros(session, args);
    } finally {
      session.close();
    }
  };
  return connect;

  async function readMacros(session, params) {
    if (params.Content === 'False') {
      return { Macro: (await session.readMacroInventory()).map(({ name, active }) => ({ Name: name, Active: active })) };
    }
    const macro = await session.readMacro(params.Name);
    return macro ? { Macro: { Name: params.Name, Active: macro.active, Content: macro.source } } : ok;
  }

  function connect(url) {
    const index = targets.findIndex(({ host }) => url === 'wss://' + host);
    if (index < 0) throw new Error('Choose one of the simulated codec addresses.');
    const target = targets[index];
    const device = { codec: index ? 'Node ' + index : 'Primary Codec', host: target.host };
    const events = new EventTarget();
    const record = (request, parameters, body, operation) => trace.record({ ...device, request, parameters, body }, operation);
    const connection = record('WebSocket open', { Url: url }, undefined, () => open(target, index));
    void connection.then(
      () => events.dispatchEvent(new Event('ready')),
      () => events.dispatchEvent(new Event('error')),
    );

    async function readStatus(path) {
      const session = await connection;
      if (path === 'SystemUnit Hardware Module SerialNumber') return session.readIdentity();
      if (path === 'SystemUnit State NumberOfActiveCalls') return session.readActiveCalls();
      if (path === 'Cameras Camera') return [{ Connected: 'True', SerialNumber: 'CAM-' + target.serial, Model: index ? 'Quad Camera' : 'Room Vision PTZ' }];
      if (path === 'Conference Presentation Mode') return 'Off';
      if (path === 'Conference Presentation LocalInstance') return [];
      if (path === 'Peripherals ConnectedDevice') {
        return { ConnectedDevice: (await session.readPeripherals()).map(({ type, name, role, model, serial, id }) =>
          ({ Type: type, Name: name, Role: role, Model: model, SerialNumber: serial, ID: id, Status: 'Connected' })) };
      }
      const observed = index ? await session.readNodeChecks() : await session.readChecks(true);
      const video = /^Video Input Connector (\d+) Connected$/.exec(path);
      if (video) return observed.videoInputs?.[Number(video[1]) - 1];
      return {
        'SystemUnit ProductPlatform': observed.platform,
        'SystemUnit PrimaryPlatformExperience': observed.experience === 'mtr' ? 'MicrosoftTeamsRooms' : 'RoomOS',
        'SystemUnit Software Version': observed.roomOs,
        'SystemUnit Software OptionKeys AVIntegrator': observed.avIntegrator,
      }[path];
    }

    async function command(name, params, body) {
      const session = await connection;
      switch (name) {
        case 'Macros Macro Get': return readMacros(session, params);
        case 'Macros Log Get':
          return { Line: (await session.readMacroLogs(params.Offset)).map(({ offset, source, message }) =>
            ({ Offset: offset, Source: source, Message: message })) };
        case 'Macros Macro Save':
          await session.saveMacro(params.Name, body, params.Overwrite === 'True');
          return ok;
        case 'Macros Macro Activate':
        case 'Macros Macro Deactivate':
          await session.setMacroActive(params.Name, name.endsWith(' Activate'));
          return ok;
        case 'Macros Runtime Status': return { RuntimeStatus: 'Running' };
        case 'Macros Runtime Restart':
          await session.restartRuntime();
          // The timeout is shown once, then the next full deployment can complete.
          if (scenario === 'node-2-startup-failed' && index === 2) open.setScenario(undefined);
          return ok;
        case 'HttpClient Get':
        case 'HttpClient Post': {
          const endpoint = new URL(params.Url);
          if (endpoint.origin !== 'https://169.254.1.254' || !endpoint.pathname.startsWith('/restconf/')) {
            throw new Error('Unexpected simulated Catalyst endpoint.');
          }
          const result = await session.catalystRequest(name.slice('HttpClient '.length), endpoint.pathname.slice('/restconf/'.length) + endpoint.search);
          return { ...ok, StatusCode: result.status, Body: result.body };
        }
        default:
          throw new Error('Unexpected simulated xAPI command: ' + name);
      }
    }

    return {
      once(name, listener) { events.addEventListener(name, listener, { once: true }); },
      on(name, listener) { events.addEventListener(name, listener); },
      removeListener(name, listener) { events.removeEventListener(name, listener); },
      close() {
        void record('WebSocket close', undefined, undefined, async () => {
          (await connection).close();
          return ok;
        }).catch(() => {});
      },
      status: { get: (path) => record('xStatus ' + pathText(path), undefined, undefined, () => readStatus(pathText(path))) },
      config: {
        get: (path) => record('xConfiguration ' + pathText(path), undefined, undefined, async () => pathText(path) === 'Standby Control' ? 'On' : (await connection).readSetting(path)),
        set: (path, value) => record('xConfiguration ' + pathText(path), { Value: value }, undefined, async () => {
          await (await connection).setSetting(path, value);
          return ok;
        }),
      },
      command: (name, params, body) => record('xCommand ' + name, params, body, () => command(name, params, body)),
    };
  };
}
