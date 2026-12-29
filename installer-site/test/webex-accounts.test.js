import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

import { localWebex } from '../server/webex-local.mjs';
import { inspectAccounts, provisionAccounts, reviewAccountChanges, sharedAdminUsernames, verifyExistingAccount } from '../src/webex/accounts.js';
import { validationRuntime } from './fixtures/validation-runtime.js';

const primary = { id: 'primary', name: 'Primary' };
const node1 = { id: 'node1', name: 'Node 1' };
const node2 = { id: 'node2', name: 'Node 2' };

test('lists active accounts and requires the same active Admin username on every selected Codec', async () => {
  const users = new Map([
    [primary.id, [
      { Username: 'shared', Active: 'True', Role: ['User', 'Admin'] },
      { Username: 'second-shared', Active: true, Role: 'Admin' },
      { Username: 'disabled', Active: 'False', Role: 'Admin' },
      { Username: 'user-only', Active: true, Role: 'User' },
    ]],
    [node1.id, [
      { Username: 'shared', Active: true, Roles: { Value: 'ADMIN' } },
      { Username: 'second-shared', Active: true, Role: 'Admin' },
    ]],
    [node2.id, [
      { Username: 'shared', Active: false, Role: 'Admin' },
      { Username: 'other-admin', Active: true, Role: 'Admin' },
    ]],
  ]);
  const api = {
    async command(id, command, args) {
      assert.equal(command, 'UserManagement.User.List');
      assert.deepEqual(args, { Limit: 0 });
      return { User: users.get(id) };
    },
  };

  const twoWay = await inspectAccounts(api, [primary, node1]);
  assert.deepEqual(twoWay[0].accounts.map(({ username }) => username), ['shared', 'second-shared', 'user-only']);
  assert.deepEqual(sharedAdminUsernames(twoWay), ['second-shared', 'shared']);

  const threeWay = await inspectAccounts(api, [primary, node1, node2]);
  assert.deepEqual(threeWay[2].accounts.map(({ username }) => username), ['other-admin']);
  assert.deepEqual(sharedAdminUsernames(threeWay), []);

  users.get(node2.id)[0] = { Username: 'shared', Active: true, Role: 'User' };
  assert.deepEqual(sharedAdminUsernames(await inspectAccounts(api, [primary, node1, node2])), []);
  users.get(node2.id)[0].Role = 'Admin';
  assert.deepEqual(sharedAdminUsernames(await inspectAccounts(api, [primary, node1, node2])), ['shared']);
  users.delete(node2.id);
  const incomplete = await inspectAccounts(api, [primary, node1, node2]);
  assert.equal(incomplete[2].checked, false);
  assert.deepEqual(sharedAdminUsernames(incomplete), []);
});

function accountApi(users, { activateNew = true } = {}) {
  const writes = [];
  return {
    writes,
    async command(id, command, args) {
      const accounts = users.get(id);
      if (command === 'UserManagement.User.List') return { User: accounts };
      writes.push({ id, command, args });
      if (command === 'UserManagement.User.Add') {
        accounts.push({ Username: args.Username, Active: activateNew, Role: 'Admin' });
      }
      return {};
    },
  };
}

const credential = { username: 'installer-admin', password: 'fixture-passphrase' };
const existingAdmin = { Username: credential.username, Active: true, Role: 'Admin' };

const scope = [primary, node1, node2].map((device, i) => ({
  ...device, selectable: true, softwareExperience: 'cisco', model: 'Codec Pro G2',
  host: '192.168.1.' + (11 + i), serial: 'CODEC' + i,
}));

function validationApi(http) {
  const users = new Map(scope.map(({ id }) => [id, [existingAdmin]]));
  const runtime = validationRuntime(http);
  return {
    ...runtime, users,
    deviceDetails: async id => scope.find(device => device.id === id),
    command: (id, name, ...rest) => name === 'UserManagement.User.List'
      ? { User: users.get(id) } : runtime.command(id, name, ...rest),
  };
}

test('validates each serial from the right sender and removes both temporary records', async () => {
  const calls = [];
  const token = btoa(credential.username + ':' + credential.password);
  const api = validationApi((id, method, args) => {
    const target = scope.find(device => args.Url === 'https://' + device.host + '/getxml?location=Status/SystemUnit/Hardware/Module/SerialNumber');
    calls.push([id, target.id, method, args.AllowInsecureHTTPS, args.Header[0] === 'Authorization: Basic ' + token]);
    if (target.id === node2.id) throw new Error('Unavailable');
    return { StatusCode: 200, Body: '<SerialNumber>' + target.serial + '</SerialNumber>' };
  });
  const verify = async (targets = scope) => (await verifyExistingAccount(api, targets, credential)).verified;
  assert.deepEqual(await verify(scope.slice(0, 2)), [true, true]);
  calls.length = 0;
  assert.deepEqual(await verify(), [true, true, false]);
  assert.deepEqual(calls.sort(), [
    ['node1', 'primary', 'Get', 'True', true], ['primary', 'node1', 'Get', 'True', true], ['primary', 'node2', 'Get', 'True', true],
  ]);
  assert.equal(api.records.size, 0);
  assert.equal(api.events.size, 0);
  assert.equal(JSON.stringify(api.calls).includes(token), false);
  assert.equal(JSON.stringify(api.calls).includes(credential.password), false);
  calls.length = 0;
  api.users.set(node2.id, [{ ...existingAdmin, Active: false }]);
  assert.deepEqual(await verify(), [false, false, false]);
  api.users.set(node2.id, [existingAdmin]);
  const changed = scope.map((device, i) => i ? device : { ...device, host: '192.168.1.8' });
  assert.deepEqual(await verify(changed), [false, false, false]);
  api.commandSchema = async () => ({});
  assert.deepEqual(await verify(), [false, false, false]);
  assert.deepEqual(calls, []);
});

test('enables and confirms HTTP client settings only on the Webex senders before checking credentials', async () => {
  const mode = 'HttpClient.Mode';
  const insecure = 'HttpClient.AllowInsecureHTTPS';
  const settings = {
    primary: { [mode]: 'Off', [insecure]: 'False' },
    node1: { [mode]: 'On', [insecure]: 'False' },
  };
  const writes = [];
  const reads = [];
  const checks = [];
  const api = validationApi((id, method, args) => {
    checks.push(id);
    const target = scope.find(device => args.Url.startsWith('https://' + device.host + '/'));
    return { StatusCode: 200, Body: '<SerialNumber>' + target.serial + '</SerialNumber>' };
  });
  api.configuration = async (id, key) => {
    if (key === 'Macros.Mode') return 'On';
    reads.push([id, key, settings[id][key]]);
    return settings[id][key];
  };
  api.setConfiguration = async (id, key, value) => {
    writes.push([id, key, value]);
    settings[id][key] = value;
  };
  const verify = async () => (await verifyExistingAccount(api, scope, credential)).verified;
  assert.deepEqual(await verify(), [true, true, true]);
  assert.deepEqual(writes.sort(), [['node1', insecure, 'True'], ['primary', insecure, 'True'], ['primary', mode, 'On']]);
  for (const write of writes) assert.ok(reads.some((read) => read.every((value, i) => value === write[i])));
  assert.deepEqual(await verify(), [true, true, true]);
  assert.equal(writes.length, 3);
  checks.length = 0;
  settings.node1[insecure] = 'False';
  api.setConfiguration = async () => {};
  await assert.rejects(verify, /could not confirm/i);
  assert.deepEqual(checks, []);
});

test('a successful Webex command cannot substitute for authenticated serial reads', async () => {
  const api = validationApi((source) => source === 'node1'
    ? { StatusCode: 401, Body: '<SerialNumber>CODEC0</SerialNumber>' }
    : { StatusCode: 200, Body: '<SerialNumber>WRONG</SerialNumber>' });
  assert.deepEqual((await verifyExistingAccount(api, scope, credential)).verified, [false, false, false]);
  assert.equal(api.records.size, 0);
});

test('blocks success if Webex cannot confirm cleanup on either sender', async () => {
  const api = validationApi(id => ({
    StatusCode: 200, Body: '<SerialNumber>' + (id === 'primary' ? 'CODEC1' : 'CODEC0') + '</SerialNumber>',
  }));
  const command = api.command;
  api.command = async (...args) => {
    if (args[0] === 'node1' && args[1] === 'Macros.Macro.Remove') throw new Error('Unavailable');
    return command(...args);
  };
  await assert.rejects(verifyExistingAccount(api, scope.slice(0, 2), credential), /did not confirm/);
  assert.equal(api.records.size, 2);
  assert.ok([...api.records.keys()].every(name => name.startsWith('node1/')));
});

test('creates missing accounts before updating existing Admin passwords', async () => {
  const scope = [primary, node1, node2];
  const api = accountApi(new Map([[primary.id, [existingAdmin]], [node1.id, []], [node2.id, []]]));
  const reviewed = await reviewAccountChanges(api, scope, credential.username);
  assert.deepEqual(reviewed, ['update', 'create', 'create']);
  assert.deepEqual(api.writes, []);

  const result = await provisionAccounts(api, scope, credential, reviewed);
  assert.deepEqual(result.map(({ verified }) => verified), [true, true, true]);
  assert.deepEqual(api.writes.map(({ id }) => id), [node1.id, node2.id, primary.id]);
  assert.deepEqual(api.writes[2], {
    id: primary.id,
    command: 'UserManagement.User.Passphrase.Set',
    args: { Username: credential.username, NewPassphrase: credential.password, YourPassphrase: '' },
  });
});

test('requires a new review when a matching username appears and rejects inactive or non-Admin matches', async () => {
  const scope = [primary, node1];
  const users = new Map([[primary.id, []], [node1.id, []]]);
  const api = accountApi(users);
  const reviewed = await reviewAccountChanges(api, scope, credential.username);
  users.set(node1.id, [existingAdmin]);
  await assert.rejects(provisionAccounts(api, scope, credential, reviewed), /account changes again/i);
  users.set(node1.id, [{ ...existingAdmin, Active: false }]);
  await assert.rejects(reviewAccountChanges(api, scope, credential.username), /must already be active/i);
  users.set(node1.id, [{ ...existingAdmin, Role: 'User' }]);
  await assert.rejects(reviewAccountChanges(api, scope, credential.username), /must already be active/i);
  assert.deepEqual(api.writes, []);
});

test('leaves existing passwords alone when a new Admin account could not be verified', async () => {
  const scope = [primary, node1];
  const api = accountApi(new Map([[primary.id, [existingAdmin]], [node1.id, []]]), { activateNew: false });
  const reviewed = await reviewAccountChanges(api, scope, credential.username);
  const result = await provisionAccounts(api, scope, credential, reviewed);
  assert.deepEqual(result.map(({ verified }) => verified), [false, false]);
  assert.match(result[0].message, /password update skipped/i);
  assert.deepEqual(api.writes.map(({ command }) => command), ['UserManagement.User.Add']);
});

test('the localhost relay forwards the password-set command and rejects other account changes', async (t) => {
  let relay;
  localWebex().configureServer({ middlewares: { use: (middleware) => { relay = middleware; } } });
  const prefix = '/webex/api/v1/xapi/command/UserManagement.User.';
  const body = { deviceId: primary.id, arguments: { Username: credential.username, NewPassphrase: credential.password } };
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://webexapis.com/v1/xapi/command/UserManagement.User.Passphrase.Set');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), body);
    return Response.json({ result: {} });
  });

  function status(command) {
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      url: prefix + command,
      method: 'POST',
      headers: {
        host: 'localhost:5180', 'sec-fetch-site': 'same-origin',
        authorization: 'Bearer fixture-token', 'content-type': 'application/json',
      },
    });
    return new Promise((resolve) => relay(request, { writeHead: resolve, end() {} }, assert.fail));
  }

  assert.equal(await status('Passphrase.Set'), 200);
  assert.equal(await status('Modify'), 404);
  assert.equal(upstream.mock.callCount(), 1);
});
