import { readFileSync } from 'node:fs';
import { canSaveDeploymentMacro } from '../src/runtime-package.js';
import { codecMacroByteLimit } from '../src/capacity.js';
import { codecHttpSettings, createWebexApi } from '../src/webex/api.js';
import { validationCommands, validationJob, validationName, validationSource } from '../src/webex/validation.js';
import { deploymentCommands, deploymentSetting, deploymentStatus, postDeploymentStatus, postDeploymentSetting } from '../src/webex/codec.js';
import { blueprintTags } from '../src/webex/tags.js';
import { peripheralStatusNames } from '../src/webex/peripheral-status.js';
import { qualifyInstallation } from './qualification.mjs';

const installer = new URL('http://localhost:5180/');
const webex = new URL('https://webexapis.com');
const apiPrefix = '/webex/api';
const devicePath = /^\/v1\/devices\/[a-z0-9_-]+(?:%3d|=){0,2}$/i;
const organizationPath = /^\/v1\/organizations\/[a-z0-9_-]+(?:%3d|=){0,2}$/i;
const accountCommand = /^\/v1\/xapi\/command\/UserManagement\.User\.(List|Add|Passphrase\.Set)$/;
const commandPrefix = '/v1/xapi/command/';
export const validationTemplate = readFileSync(new URL('../../macros/DWS_Validation.js', import.meta.url), 'utf8');
const commands = new Set([...deploymentCommands, ...validationCommands]);
const configPath = '/v1/deviceConfigurations';

async function readWebexBody(request, maxLength) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxLength) throw new Error('Body too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function validDeviceId(id) {
  return typeof id === 'string' && devicePath.test('/v1/devices/' + encodeURIComponent(id));
}

function mediaTypeFor(method, path, search) {
  const allowed = name => commands.has(name) || name === 'Macros.Runtime.Status';
  if (method === 'GET' && (path === '/v1/devices' || (!search && devicePath.test(path)))) return '';
  if (method === 'GET' && !search && (path === '/v1/people/me' || organizationPath.test(path))) return '';
  if (search && [configPath, '/v1/xapi/status/', '/v1/xapi/schema'].includes(path)) {
    const parameters = new URLSearchParams(search);
    const ids = parameters.getAll('deviceId');
    if (ids.length !== 1 || !validDeviceId(ids[0])) return null;
    if (path === configPath) {
      if (method === 'GET' && parameters.size === 2 && (deploymentSetting(parameters.get('key')) ||
          postDeploymentSetting(parameters.get('key')))) return '';
      if (method === 'PATCH' && parameters.size === 1) return 'application/json-patch+json';
    } else if (method === 'GET' && path === '/v1/xapi/status/') {
      const names = new Set(parameters.getAll('name'));
      if (parameters.size !== names.size + 1) return null;
      if (names.size === peripheralStatusNames.length && peripheralStatusNames.every((name) => names.has(name))) return '';
      if (names.size === 1 && (deploymentStatus.includes(parameters.get('name')) ||
          postDeploymentStatus.includes(parameters.get('name')))) return '';
    } else if (method === 'GET' && path === '/v1/xapi/schema') {
      const names = new Set(parameters.getAll('command'));
      if (names.size && parameters.size === names.size + 1 &&
          [...names].every(allowed)) return '';
    }
  }
  if (!search && method === 'PATCH' && devicePath.test(path)) return 'application/json-patch+json';
  const command = path.startsWith(commandPrefix) && path.slice(commandPrefix.length);
  if (!search && method === 'POST' && (accountCommand.test(path) ||
      allowed(command))) return 'application/json';
  return null;
}

async function allowedValidation(data, authorization) {
  const { deviceId, targetIds, arguments: args, body } = data;
  if (Object.keys(data).length !== 4 || !validDeviceId(deviceId) || !Array.isArray(targetIds) ||
      targetIds.length > 2 || !targetIds.every(validDeviceId) || new Set([deviceId, ...targetIds]).size !== targetIds.length + 1 ||
      Object.keys(args).length !== 3 || args.Overwrite !== 'False' || args.Transpile !== 'False' ||
      typeof body !== 'string') return false;
  const job = validationJob(validationTemplate, body);
  if (job.name !== args.Name || job.expires < Date.now() || job.expires > Date.now() + 180000) return false;
  const api = createWebexApi({ accessToken: () => authorization.slice('Bearer '.length), clear() {} });
  const targets = await Promise.all(targetIds.map(id => api.deviceDetails(id)));
  return targets.every(device => device.selectable) &&
    body === validationSource(validationTemplate, job, targets.map(device => device.host), Boolean(job.save));
}

function allowedDeploymentCommand(command, data) {
  const { deviceId, arguments: args, body } = data;
  if (!validDeviceId(deviceId)) return false;
  if (command === 'Macros.Macro.Save') {
    return Object.keys(data).length === 3 && args && Object.keys(args).length === 3 && canSaveDeploymentMacro(args.Name) &&
      ['True', 'False'].includes(args.Overwrite) && args.Transpile === 'False' && typeof body === 'string' &&
      body.length > 0 && Buffer.byteLength(body) <= codecMacroByteLimit;
  }
  if (Object.keys(data).length !== (args === undefined ? 1 : 2) || body !== undefined) return false;
  if (command === 'Macros.Runtime.Restart' || command === 'Macros.Runtime.Status') return args == null;
  if (!args || typeof args !== 'object') return false;
  const count = Object.keys(args).length;
  if (command === 'Macros.Log.Get') return count === 1 && Number.isInteger(args.Offset) && args.Offset >= 0;
  if (command === 'Macros.Macro.Get') return (count === 1 && args.Content === 'False') ||
    (count === 2 && args.Content === 'True' && typeof args.Name === 'string' && args.Name.length > 0 && args.Name.length <= 250);
  if (command === 'Message.Send') return count === 1 && typeof args.Text === 'string' &&
    /^DWS_Validate_[a-f0-9]{32}:[012]:[a-f0-9]{2,6144}$/.test(args.Text);
  if (command === 'Macros.Macro.Remove') return count === 1 && typeof args.Name === 'string' &&
    /^DWS_Validate_[a-f0-9]{32}(?:_Result)?$/.test(args.Name);
  if (count === 1 && typeof args.Name === 'string' && validationName.test(args.Name)) return true;
  return count === 1 && ['DWS_Core', 'DWS_Node'].includes(args.Name);
}

function allowedConfigurationChange(data) {
  // At most four video output, one audio and fourteen video input settings.
  // Validation's HttpClient changes must remain separate single-key requests.
  if (!Array.isArray(data) || !data.length || data.length > 19) return false;
  const seen = new Set();
  const suffix = '/sources/configured/value';
  return data.every(patch => {
    if (patch?.op !== 'replace' || typeof patch.path !== 'string' || !patch.path.endsWith(suffix) ||
        Object.keys(patch).length !== 3 || typeof patch.value !== 'string' || patch.value.length > 128) return false;
    const key = patch.path.slice(0, -suffix.length);
    if (seen.has(key)) return false;
    seen.add(key);
    return deploymentSetting(key, true) ||
      (data.length === 1 && Object.hasOwn(codecHttpSettings, key) && codecHttpSettings[key] === patch.value);
  });
}

function reply(response, status, { body, link, retryAfter } = {}) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    ...(link && { Link: link }),
    ...(retryAfter && { 'Retry-After': retryAfter }),
  });
  response.end(body);
}

async function qualification(request, response) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket?.remoteAddress) ||
      request.headers.origin !== installer.origin) return reply(response, 403);
  if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') return reply(response, 400);
  const authorization = request.headers.authorization;
  if (typeof authorization !== 'string' || !/^Bearer [\w~+/.=-]{1,8192}$/.test(authorization)) return reply(response, 401);
  const controller = new AbortController();
  response.once('close', () => controller.abort());
  let input;
  try {
    input = await readWebexBody(request, 8192);
  } catch {
    return reply(response, 400);
  }
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
    const result = await qualifyInstallation(authorization.slice(7), input, signal);
    reply(response, 200, { body: JSON.stringify(result) });
  } catch (error) {
    reply(response, [400, 401, 403, 409, 429].includes(error.cause) ? error.cause : 502);
  }
}

async function relay(request, response, resource) {
  const path = resource.pathname.slice(apiPrefix.length);
  const mediaType = mediaTypeFor(request.method, path, resource.search);
  if (mediaType === null) return reply(response, 404);
  const authorization = request.headers.authorization;
  if (typeof authorization !== 'string' || !/^Bearer [\w~+/.=-]{1,8192}$/.test(authorization)) {
    return reply(response, 401);
  }

  const headers = { Authorization: authorization, Accept: 'application/json' };
  let body;
  if (mediaType) {
    if (request.headers['content-type'] !== mediaType) return reply(response, 415);
    try {
      const command = path.slice(commandPrefix.length);
      // A JSON Unicode escape can use six bytes for one byte of decoded macro source.
      const limit = command === 'Macros.Macro.Save' ? codecMacroByteLimit * 6 + 8192 : 8192;
      const data = await readWebexBody(request, limit);
      if (!data || typeof data !== 'object') return reply(response, 400);
      if (path === configPath) {
        if (!allowedConfigurationChange(data)) return reply(response, 400);
        body = JSON.stringify(data);
      } else if (request.method === 'PATCH') {
        const patch = Array.isArray(data) && data.length === 1 && data[0];
        const value = patch?.value;
        if (!Array.isArray(value) || !value.length) return reply(response, 400);
        if (patch.op !== 'add' || patch.path !== 'tags' || value.length > blueprintTags.length ||
            new Set(value).size !== value.length || value.some((tag) => !blueprintTags.includes(tag))) return reply(response, 400);
        body = JSON.stringify([{ op: 'add', path: 'tags', value }]);
      } else {
        if (command === 'Macros.Macro.Save' && validationName.test(data.arguments?.Name)) {
          if (!await allowedValidation(data, authorization)) return reply(response, 400);
          delete data.targetIds;
        } else if ((commands.has(command) || command === 'Macros.Runtime.Status') && !allowedDeploymentCommand(command, data)) return reply(response, 400);
        body = JSON.stringify(data);
      }
    } catch {
      return reply(response, 400);
    }
    headers['Content-Type'] = mediaType;
  }

  try {
    const destination = new URL(path + resource.search, webex);
    const upstream = await fetch(destination, {
      method: request.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (upstream.status === 429) return reply(response, 429, { retryAfter: upstream.headers.get('Retry-After') });
    if (!upstream.ok) return reply(response, upstream.status);
    reply(response, upstream.status, { body: await upstream.text(), link: upstream.headers.get('Link') });
  } catch {
    reply(response, 502);
  }
}

export function localWebex() {
  return {
    name: 'blueprint-local-webex',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        let url;
        try { url = new URL(request.url, installer); } catch { return next(); }
        const lab = request.url === '/__local/qualification';
        if (!lab && !url.pathname.startsWith(apiPrefix + '/')) return next();
        if (url.origin !== installer.origin || request.headers.host !== installer.host ||
            request.headers['sec-fetch-site'] !== 'same-origin' ||
            (request.headers.origin && request.headers.origin !== installer.origin)) return reply(response, 403);
        if (lab) return void qualification(request, response);
        void relay(request, response, url);
      });
    },
  };
}
