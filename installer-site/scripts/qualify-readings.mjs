// Lab only. Record read capability, never a Deployment or verification decision.
import { codecModel, macroDetails, macroRuntimeStatus, normalizeSerial, supportedCodecModels } from '../src/device.js';
import { logEntries, savedRoomState, startupEvidence } from '../src/deployment-evidence.js';
import { fingerprint, generatedFingerprint, matchesInventory } from '../src/installed-package.js';
import { peripheralStatusNames } from '../src/webex/peripheral-status.js';

const list = value => Array.isArray(value) ? value : value == null ? [] : [value];
const scalar = value => value?.Value ?? value;
const oneOf = (...choices) => value => choices.find(choice => choice === scalar(value));
const flag = value => [true, 'True'].includes(scalar(value)) ? true : [false, 'False'].includes(scalar(value)) ? false : undefined;
const number = value => {
  const raw = scalar(value);
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw))) {
    if (Number.isSafeInteger(Number(raw)) && Number(raw) >= 0) return Number(raw);
  }
};
const localPath = path => path.replaceAll('.', ' ').replace(/\[(\d+)\]/g, ' $1');

// Webex queries indexed status leaves. The response tree uses the unindexed branch.
const indexedStatus = new Map([
  ['Conference.Presentation.LocalInstance', ['SendingMode']],
  ['Video.Output.Connector', ['Connected']],
  ['Audio.Output.LocalOutput', ['Channels', 'Connector[*]', 'Input[*].Gain']],
  ['UserInterface.Extensions.Widget', ['WidgetId', 'Value']],
]);

// Keep the shape of an unfamiliar runtime result without copying arbitrary keys,
// device strings, log content or identifiers into the lab report.
function runtimeShape(result, depth = 0) {
  if (result == null) return 'missing';
  if (Array.isArray(result)) return ['array', result.length];
  if (typeof result !== 'object' || depth >= 3) return typeof result;
  return Object.entries(result).slice(0, 12).map(([key, value]) => ({
    field: /^(?:Macros?|Runtime|Status|State|Result|Is|Running|Started|Enabled|Active|Engine|Mode|Value|Process|Service|Execution|Version|Error|Code|Message|Id){1,5}$/i.test(key) ? key : 'other',
    type: runtimeShape(value, depth + 1),
  }));
}

function runtimeStatus(result, readings) {
  const status = macroRuntimeStatus(result);
  if (!status) {
    readings.runtimeShape = runtimeShape(result);
    return;
  }
  readings.runtimeField = status.field;
  return status.state;
}

function inventory(value) {
  if (value == null) return 'missing branch';
  const ids = new Set();
  for (const record of list(value)) {
    if (typeof record?.Type !== 'string' || !record.Type.trim() || !record.Status) return 'incomplete';
    if (record.Status !== 'Connected') return 'connection unconfirmed';
    const panel = ['TouchPanel', 'RoomScheduler'].includes(record.Type);
    if (!panel && record.Type !== 'AudioMicrophone') continue;
    if (panel && !['Controller', 'Scheduler', 'RoomScheduler'].includes(record.Role)) return 'unknown role';
    const id = panel ? record.ID : record.SerialNumber;
    if (typeof id !== 'string' || !id.trim()) return 'missing identity';
    const key = panel ? 'panel:' + id.trim().toUpperCase() : 'mic:' + normalizeSerial(id);
    if (key === 'mic:') return 'missing identity';
    if (ids.has(key)) return 'duplicate identity';
    ids.add(key);
  }
  return ids.size;
}

function controls(value) {
  const widgets = list(value?.Widget ?? value);
  const has = id => widgets.some(widget => scalar(widget?.WidgetId) === id);
  const split = widgets.some(widget => scalar(widget?.WidgetId) === 'dws_state' && scalar(widget.Value) === 'Split');
  if (split && has('dws_split')) return 'conflicting';
  if (split && has('dws_combine')) return 'Split';
  if (split) return 'Split without action';
  if (has('dws_split') && has('dws_combined_details')) return 'Combined';
}

function cameraCount(value) {
  if (value == null) return 'missing branch';
  const serials = new Set();
  for (const camera of list(value)) {
    const connected = flag(camera?.Connected);
    if (connected === undefined) return 'incomplete';
    if (!connected) continue;
    const serial = camera.SerialNumber;
    if (typeof serial !== 'string' || !normalizeSerial(serial)) return 'missing identity';
    if (serials.has(normalizeSerial(serial))) return 'duplicate identity';
    serials.add(normalizeSerial(serial));
  }
  return serials.size;
}

function failure(error) {
  if (error?.code === 3 || error?.code === -32601) return 'invalid path or method';
  if (error?.cause === 401) return 'authentication';
  if (error?.cause === 403) return 'permission';
  if (error?.cause === 429) return 'throttled';
  if (error?.name === 'TimeoutError') return 'timeout';
  if (error?.name === 'SyntaxError') return 'malformed';
  return 'unavailable';
}

// Use an authenticated JSXAPI connection or a direct Webex API client, never both.
// The caller owns the session and supplies a reviewed role and serial.
export async function qualifyReadings({ role, serial, xapi, api, deviceId, installed = false, offset, expected,
  signal, inspectGenerated }) {
  if (!['Primary', 'Node 1', 'Node 2'].includes(role) || typeof serial !== 'string' || !normalizeSerial(serial) ||
      Boolean(xapi) === Boolean(api) || (api && !deviceId)) throw new Error('Invalid qualification target.');
  const primary = role === 'Primary';
  const plan = expected?.roles[primary ? 'primary' : 'node'];
  if (installed && !plan) throw Error('Supply the reviewed package for installed readings.');
  const readings = {};
  const report = { role, provider: api ? 'Webex' : 'Local', sampledAt: new Date().toISOString(), readings };
  const deadline = () => signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
  let stopped = false;
  async function sample(key, operation, decode) {
    signal?.throwIfAborted();
    if (stopped) return;
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new DOMException('', 'TimeoutError')), 8000);
      });
      const result = await Promise.race([operation(), timeout]);
      readings[key] = await decode(result) ?? 'malformed';
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      readings[key] = failure(error);
      if (inspectGenerated && readings[key] === 'unavailable') {
        if (error?.cause === 'missing setting') readings[key] = 'missing setting';
        if (Number.isInteger(error?.cause) && error.cause >= 400 && error.cause < 600) {
          readings[key] = 'HTTP ' + error.cause;
        }
      }
      stopped = ['authentication', 'timeout', 'throttled'].includes(readings[key]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function status(path) {
    if (xapi) return xapi.status.get(localPath(path));
    const names = indexedStatus.get(path)?.map(field => path + '[*].' + field) ?? [path];
    const tree = await api.status(deviceId, names, deadline());
    return path.split('.').reduce((branch, key) => branch?.[key], tree);
  }
  const config = path => xapi ? xapi.config.get(localPath(path)) :
    api.configuration(deviceId, path, deadline());
  const command = (name, args) => xapi ? xapi.command(localPath(name), args) :
    api.command(deviceId, name, args, deadline());

  await sample('identity', () => status('SystemUnit.Hardware.Module.SerialNumber'), value => {
    const observed = scalar(value);
    if (typeof observed !== 'string' || !normalizeSerial(observed)) return;
    return normalizeSerial(observed) === normalizeSerial(serial) ? 'matched' : 'mismatch';
  });
  if (readings.identity !== 'matched') return report;
  await sample('platform', () => status('SystemUnit.ProductPlatform'), value =>
    oneOf(...supportedCodecModels)(codecModel(scalar(value))));
  await sample('release', () => status('SystemUnit.Software.Version'), value => {
    const version = scalar(value);
    if (typeof version === 'string' && /^(?:(?:Room ?OS|ce) *)?\d+\.\d+[.\w -]{0,64}$/i.test(version)) return version;
  });
  await sample('experience', () => status('SystemUnit.PrimaryPlatformExperience'),
    oneOf('RoomOS', 'Cisco', 'MicrosoftTeamsRooms', 'MicrosoftTeamsRoom'));
  await sample('calls', () => status('SystemUnit.State.NumberOfActiveCalls'), number);
  await sample('presentation', () => status('Conference.Presentation.Mode'), oneOf('Off', 'Sending', 'Receiving'));
  await sample('localSharing', () => status('Conference.Presentation.LocalInstance'), value => {
    if (value == null) return 'missing branch';
    const modes = list(value?.LocalInstance ?? value).map(item => oneOf('Off', 'LocalOnly', 'LocalRemote')(item?.SendingMode));
    if (value != null && modes.every(Boolean)) return modes;
  });
  await sample('displays', () => status('Video.Output.Connector'), value => {
    if (value == null) return 'missing branch';
    const outputs = list(value?.Connector ?? value).map(output => ({ id: number(output?.id), connected: flag(output?.Connected) }));
    if (outputs.length && outputs.every(output => output.id && output.connected !== undefined)) return outputs;
  });
  await sample('audio', () => status('Audio.Output.LocalOutput'), value => {
    if (value == null) return 'missing branch';
    const outputs = list(value?.LocalOutput ?? value);
    if (outputs.length && outputs.every(output => number(output?.id))) {
      return outputs.map(output => ({ id: number(output.id),
        connectors: output.Connector == null ? null : list(output.Connector).length,
        inputs: output.Input == null ? null : list(output.Input).length }));
    }
  });
  if (primary) {
    if (readings.platform === 'Codec EQ') {
      await sample('avIntegrator', () => status('SystemUnit.Software.OptionKeys.AVIntegrator'), value => flag(scalar(value)));
    }
    await sample('tracking', () => status('Cameras.PresenterTrack.Availability'), oneOf('Available', 'Unavailable', 'Off'));
    await sample('connector', () => config('Cameras.PresenterTrack.Connector'), number);
    if (readings.connector > 0) {
      await sample('cameraControl', () => config('Video.Input.Connector[' + readings.connector + '].CameraControl.Mode'),
        oneOf('On', 'Off'));
    }
    await sample('detected', () => status('Cameras.PresenterTrack.PresenterDetected'), value => flag(scalar(value)));
    const lines = { 'Codec Pro': 6, 'Codec Pro G2': 2, 'Codec EQ': 1 }[readings.platform];
    if (lines) {
      const outputs = ['ARC[1]', 'HDMI[2]', 'HDMI[3]', 'USBInterface[1]',
        ...Array.from({ length: lines }, (_, i) => 'Line[' + (i + 1) + ']')];
      for (const output of outputs) {
        await sample('delay.' + output, () => config('Audio.Output.' + output + '.Delay.DelayMs'), number);
      }
    }
  } else {
    await sample('standby', () => config('Standby.Control'), oneOf('On', 'Off'));
  }
  if (api) {
    const tree = await sample('peripherals', () => api.status(deviceId, peripheralStatusNames, deadline()),
      result => inventory(result?.Peripherals?.ConnectedDevice));
    if (tree) readings.cameras = cameraCount(tree.Cameras?.Camera);
  } else {
    await sample('peripherals', () => status('Peripherals.ConnectedDevice'), value => inventory(value?.ConnectedDevice ?? value));
    await sample('cameras', () => status('Cameras.Camera'), value => cameraCount(value?.Camera ?? value));
  }

  const runtime = 'Macros.Runtime.Status';
  if (api) {
    const names = [runtime, 'Macros.Macro.Get', 'Macros.Log.Get'];
    await sample('schema', () => api.commandSchema(deviceId, names,
      deadline()), commands => names.map(name =>
        ({ name, advertised: Object.hasOwn(commands, name) })));
  }
  await sample('runtime', () => command(runtime), result => runtimeStatus(result, readings));
  let macros;
  await sample('macros', () => command('Macros.Macro.Get', { Content: 'False' }), result => {
    const records = list(result?.Macro);
    if (!records.length && !Array.isArray(result?.Macro) && result?.status !== 'OK' &&
        !(api && result && !Object.keys(result).length)) return;
    if (records.some(record => typeof record?.Name !== 'string' || !record.Name || flag(record.Active) === undefined)) return;
    if (!installed) return records.length;
    macros = records.map(record => ({ name: record.Name, active: flag(record.Active) }));
    return matchesInventory(macros, plan) ? 'expected flags' : 'unexpected flags';
  });
  if (Number.isInteger(offset) && offset >= 0 && offset <= 65534) {
    await sample('logs', () => command('Macros.Log.Get', { Offset: offset }), result => {
      const entries = logEntries(result);
      if (entries) return installed ? startupEvidence(entries, offset, !primary).every(line => line.verified) : entries.length;
    });
  }
  if (!installed) return report;
  if (primary) await sample('controls', () => status('UserInterface.Extensions.Widget'),
    value => value == null ? 'missing branch' : controls(value));
  if (!macros) return report;
  for (const name of [...plan.modules, ...plan.generated]) {
    const matches = macros.filter(macro => macro.name === name);
    const active = name === plan.entry;
    if (matches.length !== 1 || matches[0].active !== active) continue;
    await sample(name, () => command('Macros.Macro.Get', { Name: name, Content: 'True' }), async result => {
      const file = macroDetails(result, name);
      if (file?.active !== active) return false;
      if (plan.modules.includes(name)) return await fingerprint(file.source) === expected.files[name];
      // An existing lab has no retained Deployment baseline. Report observations separately.
      if (inspectGenerated) return inspectGenerated(name, file, readings);
      const baseline = expected.generated?.[name];
      if (!baseline || await generatedFingerprint(name, file) !== baseline) return false;
      if (name === 'DWS_State') readings.state = savedRoomState(file);
      return true;
    });
  }
  const live = primary ? readings.controls : { On: 'Split', Off: 'Combined' }[readings.standby];
  const states = primary ? ['Split', 'Combined Node1', 'Combined Node2', 'Combined All'] : ['Split', 'Combined'];
  if (states.includes(readings.state) && live === 'Split without action' && readings.state !== 'Split') {
    readings.stateAgreement = false;
  } else if (states.includes(readings.state) && ['Split', 'Combined'].includes(live)) {
    readings.stateAgreement = (readings.state === 'Split') === (live === 'Split');
  }
  return report;
}
