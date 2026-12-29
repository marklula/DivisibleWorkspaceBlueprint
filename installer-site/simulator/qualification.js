import { roomPlan } from '../src/plan.js';
import { codecCredentials, deploymentScenario, switchCredentials } from './scenario.js';
import { peripheralStatusNames } from '../src/webex/peripheral-status.js';

// Scripted post-activation responses. No device connections or Deployment writes.
export function qualificationScenario(threeWay = false, macroFiles) {
  const room = deploymentScenario(threeWay ? 'three-way' : '');
  if (macroFiles) room.macroFiles = macroFiles;
  const plans = roomPlan(room, { nodes: codecCredentials, switch: switchCredentials, pin: '1234' });
  return [room.target, ...room.settings.nodes].map(({ serial }, index) => {
    const codec = index ? room.nodeChecks[index - 1].observed : room.primary;
    const entry = index ? 'DWS_Node' : 'DWS_Core';
    const deviceId = 'sim-' + index;
    const macros = plans[index].macros;
    const records = macros.map(({ name, active }) => ({ Name: name.slice(0, -3), Active: active ? 'True' : 'False' }));
    records.sort((left, right) => Number(right.Active === 'True') - Number(left.Active === 'True') ||
      Number(right.Name === 'DWS_State') - Number(left.Name === 'DWS_State'));
    return {
      macros, macroFiles: room.macroFiles,
      role: index ? 'Node ' + index : 'Primary', serial, deviceId,
      status: {
        SystemUnit: {
          Hardware: { Module: { SerialNumber: serial } }, ProductPlatform: codec.platform,
          Software: { Version: codec.roomOs }, PrimaryPlatformExperience: 'RoomOS',
          State: { NumberOfActiveCalls: '0' },
        },
        Peripherals: { ConnectedDevice: codec.peripherals.map(device => ({
          Type: device.type, Role: device.role, SerialNumber: device.serial, ID: device.id, Status: 'Connected',
        })) },
        Cameras: { Camera: [{ Connected: 'True', SerialNumber: 'CAM-' + serial }],
          PresenterTrack: { Availability: 'Available', PresenterDetected: 'False' } },
        Conference: { Presentation: { Mode: 'Off', LocalInstance: [] } },
        Video: { Output: { Connector: [{ id: '1', Connected: 'True' }] } },
        Audio: { Output: { LocalOutput: [{ id: '2', Connector: [{ id: '1' }], Input: [{ id: '1' }] }] } },
        UserInterface: { Extensions: { Widget: [{ WidgetId: 'dws_state', Value: 'Split' }, { WidgetId: 'dws_combine' }] } },
      },
      settings: {
        'Standby.Control': 'On', 'Cameras.PresenterTrack.Connector': '2',
        'Video.Input.Connector[2].CameraControl.Mode': 'On',
        ...Object.fromEntries(['ARC[1]', 'HDMI[2]', 'HDMI[3]', 'Line[1]', 'Line[2]', 'USBInterface[1]']
          .map(output => ['Audio.Output.' + output + '.Delay.DelayMs', '0'])),
      },
      commands: {
        'Macros.Runtime.Status': { RuntimeStatus: 'Running' },
        'Macros.Macro.Get': { Macro: records },
        'Macros.Log.Get': { Line: (index
          ? ['DWS: Starting up as Node.', 'DWS: Node startup readiness verified.']
          : ['DWS: Starting up as Primary Node.', 'DWS: Primary startup readiness verified.']
        ).map((Message, Offset) => ({ Offset, Message, Source: entry })) },
      },
      saved: 'Split',
    };
  });
}

function command(device, name, args) {
  if (name === 'Macros.Macro.Get' && args?.Content === 'True') {
    const file = device.macros.find(file => file.name === args.Name + '.js');
    if (!file) return { status: 'OK' };
    const Content = args.Name === 'DWS_State' ? file.content.replace('STATE: "Split"', 'STATE: "' + device.saved + '"') : file.content;
    return { Macro: { Name: args.Name, Active: file.active, Content } };
  }
  if (!Object.hasOwn(device.commands, name)) throw new Error('Unknown simulated command');
  return device.commands[name];
}

export function simulatedLocal(device) {
  return {
    status: { get: path => path.split(' ').reduce((value, key) => value?.[key], device.status) },
    config: { get: path => device.settings[path.replace(/ (\d+)/g, '[$1]').replaceAll(' ', '.')] },
    command: (name, args) => command(device, name.replaceAll(' ', '.'), args),
  };
}

export function simulatedWebex(device, url, options) {
  const body = options.body && JSON.parse(options.body);
  const deviceId = body?.deviceId ?? url.searchParams.get('deviceId');
  if (deviceId !== device.deviceId) return new Response(null, { status: 404 });
  if (url.pathname === '/v1/xapi/schema') {
    const names = url.searchParams.getAll('command').filter(name => Object.hasOwn(device.commands, name));
    return Response.json([{ deviceId, commands: Object.fromEntries(names.map(name => [name, {}])) }]);
  }
  if (url.pathname.startsWith('/v1/xapi/command/')) {
    const name = url.pathname.split('/').at(-1);
    if (!Object.hasOwn(device.commands, name)) return new Response(null, { status: 404 });
    return Response.json({ deviceId, result: command(device, name, body.arguments) });
  }
  if (url.pathname === '/v1/deviceConfigurations') {
    const key = url.searchParams.get('key');
    return Response.json({ deviceId, items: { [key]: { value: device.settings[key] } } });
  }
  const names = url.searchParams.getAll('name');
  if (names.length > 1 && names.join() === peripheralStatusNames.join()) {
    const { Peripherals, Cameras } = device.status;
    return Response.json({ deviceId, result: { Peripherals, Cameras } });
  }
  const path = names[0].split('[*]')[0].split('.');
  const value = path.reduce((branch, key) => branch?.[key], device.status);
  return Response.json({ deviceId, result: path.reduceRight((branch, key) => ({ [key]: branch }), value) });
}
