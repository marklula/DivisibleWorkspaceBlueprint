import { parse } from 'acorn';
import { readRuntime } from '../scripts/runtime-inputs.mjs';
import { runtimeSnapshot } from '../src/macro-source.js';
import { installedPackage } from '../src/installed-package.js';
import { stateRecord } from '../src/deployment-evidence.js';
import { codecModel, supportedCodecModels } from '../src/device.js';
import { createWebexApi, sameWebexTarget } from '../src/webex/api.js';
import { qualifyReadings } from '../scripts/qualify-readings.mjs';

// Only inspect literals in the installer's generated default export. Never evaluate
// a device file or send its source, host assignments or credentials to the client.
function configuration(source) {
  const { body } = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  const record = body[0]?.declaration;
  if (body.length !== 1 || body[0].type !== 'ExportDefaultDeclaration' || record.type !== 'ObjectExpression') return;
  const values = Object.create(null);
  for (const { type, kind, key, computed, value } of record.properties) {
    if (type !== 'Property' || kind !== 'init' || computed || key.type !== 'Identifier' || Object.hasOwn(values, key.name)) return;
    values[key.name] = value.type === 'Literal' ? value.value : undefined;
  }
  return values;
}

function observeGenerated(index, targets, version, revision) {
  return (name, file, readings) => {
    let fields;
    if (name === 'DWS_Config') {
      fields = configuration(file.source);
      if (!fields) return 'malformed';
      readings.roleOrder = fields.NWAY === (targets.length === 3 ? 'Three Way' : 'Two Way') &&
        targets.slice(1).every((node, i) => fields['NODE' + (i + 1) + '_HOST'] === node.host);
    } else {
      const record = stateRecord(file);
      if (!record || Boolean(index) !== Object.hasOwn(record.settings, 'VERSION')) return 'unreadable state';
      readings.state = record.state;
      if (!index) return 'observed';
      fields = record.settings;
      if (['Single Screen', 'Dual Screen'].includes(fields.SCREENS)) readings.screens = fields.SCREENS;
    }
    readings.revisionMatch = fields.VERSION === version && fields.REVISION === revision;
    readings.platformMatch = codecModel(fields.PLATFORM) === targets[index].model && fields.OS_MODE === 'RoomOS';
    return 'observed';
  };
}

function fail(status) {
  throw new Error('Cannot sample this selection.', { cause: status });
}

// The only inputs are an inventory request or the reviewed organization and ordered
// identities. Webex paths, command arguments and the package are all server-owned.
export async function qualifyInstallation(token, input, signal) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(400);
  const discover = Object.keys(input).length === 0;
  const { orgId, targets } = input;
  if (!discover && (Object.keys(input).length !== 2 || !orgId || !Array.isArray(targets) ||
      ![2, 3].includes(targets.length) || targets.some(t => !t?.id || !t.serial || Object.keys(t).length !== 2) ||
      new Set(targets.map(t => t.id)).size !== targets.length ||
      new Set(targets.map(t => t.serial)).size !== targets.length)) fail(400);

  const api = createWebexApi({ accessToken: () => token, clear() {} }, { qualification: true });
  const account = await api.accountDetails(signal);
  if (!account.orgId || !account.organization || (!discover && account.orgId !== orgId)) fail(403);
  const { devices } = await api.inventory('cisco', supportedCodecModels, signal);
  if (discover) return {
    orgId: account.orgId, organization: account.organization,
    devices: devices.map(({ id, name, serial, model }) => ({ id, name, serial, model })),
  };

  const selected = [];
  for (const { id, serial } of targets) {
    const device = devices.find(d => d.id === id && d.serial === serial);
    if (!device || !sameWebexTarget(await api.deviceDetails(id, signal), device) ||
        selected.some(other => other.host === device.host)) fail(409);
    selected.push(device);
  }
  const snapshot = await readRuntime();
  const files = runtimeSnapshot(snapshot, snapshot.revision);
  const expected = await installedPackage(files);
  const result = { revision: snapshot.revision, topology: selected.length === 2 ? 'Two-Way' : 'Three-Way',
    generatedBaseline: 'Unavailable', startup: 'Not sampled', samples: [] };
  for (const [index, device] of selected.entries()) {
    const report = await qualifyReadings({
      role: index ? 'Node ' + index : 'Primary', serial: device.serial, api, deviceId: device.id,
      installed: true, expected, signal, inspectGenerated: observeGenerated(index, selected, files[0].manifest.version, snapshot.revision),
    });
    result.samples.push(report);
    const { readings } = report;
    if (Object.values(readings).includes('authentication')) fail(401);
    if (readings.identity !== 'matched' || readings.platform !== device.model ||
        (!index && readings.roleOrder !== true) ||
        Object.values(readings).some(value => ['timeout', 'throttled'].includes(value))) break;
  }
  return result;
}
