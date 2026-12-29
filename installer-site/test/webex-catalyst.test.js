import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';

import { validationTemplate } from '../scripts/runtime-inputs.mjs';
import { localWebex } from '../server/webex-local.mjs';
import { catalystReadPaths, catalystRestconfBase } from '../src/catalyst.js';
import { validateWebexCatalyst, validationSource } from '../src/webex/validation.js';
import { simulatedCodecs } from './fixtures/simulated-codec.js';
import { validationRuntime } from './fixtures/validation-runtime.js';

const id = 'fixture-primary';
const credentials = { username: 'fixture-admin', password: 'fixture-password' };
const room = { topology: 'two-way', switchModel: 'C9200CX-8P' };

test('executes only Catalyst reads on the Primary during validation and removes the helper and results', async () => {
  const simulated = await simulatedCodecs({ room, primary: {}, nodeChecks: [] })({ serial: 'SIM-PRIMARY' }, 0);
  const paths = [];
  const api = validationRuntime(async (sender, method, args) => {
    assert.equal(sender, id);
    assert.equal(method, 'Get');
    assert.equal(args.AllowInsecureHTTPS, 'True');
    assert.equal(args.ResultBody, 'PlainText');
    assert.equal(args.Header[1], 'Authorization: Basic ' + btoa(credentials.username + ':' + credentials.password));
    const path = args.Url.slice(catalystRestconfBase.length);
    paths.push(path);
    const { status, body } = await simulated.catalystRequest('Get', path);
    return { StatusCode: status, Body: body };
  });
  const result = await validateWebexCatalyst(api, id, credentials, room);
  assert.equal(result.state, 'verified');
  assert.deepEqual(paths, catalystReadPaths);
  assert.equal(api.records.size, 0);
  assert.equal(api.events.size, 0);
  await assert.rejects(validateWebexCatalyst(api, id, credentials, room, undefined, { ...result, serial: 'changed' }), /check changed/);
  assert.equal(api.records.size, 0);
});

test('fails closed on a busy codec or failed read, without touching existing macros', async () => {
  const api = validationRuntime(() => ({ StatusCode: 401, Body: 'denied' }));
  api.records.set(id + '/Existing', { Name: 'Existing', Active: 'True', Content: 'existing' });
  assert.equal((await validateWebexCatalyst(api, id, credentials, room)).state, 'unavailable');
  assert.deepEqual([...api.records.keys()], [id + '/Existing']);
  api.calls.length = 0;
  api.status = async () => ({ SystemUnit: { State: { NumberOfActiveCalls: 1 } } });
  await assert.rejects(validateWebexCatalyst(api, id, credentials, room), /active call/);
  assert.deepEqual(api.calls, []);
});

test('cleans up independently of cancellation, upload response loss or failure to activate', async () => {
  for (const stop of ['Macros.Macro.Save', 'Macros.Macro.Activate', 'Message.Send']) {
    const api = validationRuntime(() => null);
    const controller = new AbortController();
    const command = api.command;
    api.command = async (...args) => {
      const result = await command(...args);
      if (args[1] === stop) {
        if (stop === 'Message.Send') controller.abort();
        else throw new Error('Lost response');
      }
      return result;
    };
    await assert.rejects(validateWebexCatalyst(api, id, credentials, room, controller.signal));
    assert.equal(api.records.size, 0);
    assert.equal(api.events.size, 0);
  }
});

test('retries cleanup and verifies removal even if the codec acknowledged but ignored a delete', async () => {
  const api = validationRuntime(() => null);
  const command = api.command;
  let removals = 0;
  api.command = async (...args) => {
    if (args[1] === 'Macros.Macro.Remove' && ++removals === 1) return {};
    return command(...args);
  };
  await validateWebexCatalyst(api, id, credentials, room);
  assert.equal(removals, 3);
  assert.equal(api.records.size, 0);
});

test('device expiry removes both records when the installer disappears', async () => {
  const api = validationRuntime(assert.fail);
  const name = 'DWS_Validate_' + 'a'.repeat(32);
  const source = validationSource(validationTemplate, { name, pads: [[1]], expires: Date.now() + 180000 }, [], false);
  await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, source);
  await api.command(id, 'Macros.Macro.Activate', { Name: name });
  assert.equal(api.records.size, 2);
  await api.timers.get(id)();
  assert.equal(api.records.size, 0);
  assert.equal(api.events.size, 0);
});

test('restarts the idle runtime once if activation alone does not start the helper', async () => {
  const api = validationRuntime(() => null, { needsRestart: true });
  const result = await validateWebexCatalyst(api, id, credentials, room);
  assert.equal(result.state, 'unavailable');
  assert.equal(api.calls.filter(({ path }) => path === 'Macros.Runtime.Restart').length, 1);
  assert.equal(api.records.size, 0);
});

test('an HTTP response arriving after cancellation cannot recreate a deleted result', async () => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  const api = validationRuntime(() => response);
  const command = api.command;
  const controller = new AbortController();
  let late;
  api.command = async (...args) => {
    if (args[1] !== 'Message.Send') return command(...args);
    late = command(...args);
    controller.abort();
    throw controller.signal.reason;
  };
  await assert.rejects(validateWebexCatalyst(api, id, credentials, room, controller.signal), { name: 'AbortError' });
  assert.equal(api.records.size, 0);
  finish({ StatusCode: 401 });
  await late;
  assert.equal(api.records.size, 0);
});

test('recovers an expired upload interrupted before activation and leaves live jobs untouched', async () => {
  const api = validationRuntime(() => null);
  const name = 'DWS_Validate_' + 'e'.repeat(32);
  for (const expired of [true, false]) {
    const job = { name, pads: [[1]], expires: Date.now() + (expired ? -1 : 180000) };
    const body = validationSource(validationTemplate, job, [], false);
    await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, body);
    const run = validateWebexCatalyst(api, id, credentials, room);
    if (expired) {
      await run;
      assert.equal(api.records.size, 0);
    } else {
      await assert.rejects(run);
      assert.equal(api.records.get(id + '/' + name).Content, body);
    }
  }
});

test('relay accepts the exact helper with inventory-bound destinations and blocks arbitrary source, commands and deletes', async (t) => {
  let relay;
  localWebex().configureServer({ middlewares: { use: (middleware) => { relay = middleware; } } });
  const target = { id: 'node1', ip: '192.168.1.2', serial: 'ABC', product: 'Codec Pro', devicePlatform: 'cisco',
    permissions: ['xapi'], connectionStatus: 'connected' };
  const forwarded = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, 'https://webexapis.com');
    if (url.pathname === '/v1/devices/node1') return Response.json(target);
    forwarded.push([url.pathname, JSON.parse(options.body)]);
    return Response.json({ result: {} });
  });
  function status(command, parameters, extra) {
    const data = { deviceId: id, arguments: parameters, ...extra };
    const request = Object.assign(Readable.from([Buffer.from(JSON.stringify(data))]), {
      url: '/webex/api/v1/xapi/command/' + command, method: 'POST',
      headers: { host: 'localhost:5180', 'sec-fetch-site': 'same-origin',
        authorization: 'Bearer fixture-token', 'content-type': 'application/json' },
    });
    return new Promise((resolve) => relay(request, { writeHead: resolve, end() {} }, assert.fail));
  }
  const name = 'DWS_Validate_' + 'a'.repeat(32);
  const args = { Name: name, Overwrite: 'False', Transpile: 'False' };
  const job = { name, pads: [[1]], expires: Date.now() + 180000 };
  const source = validationSource(validationTemplate, job, [target.ip], false);
  const save = body => status('Macros.Macro.Save', args, { body, targetIds: [target.id] });
  assert.equal(await save(source), 200);
  assert.equal(await save(source + 'other()'), 400);
  assert.equal(await save(source.replace(target.ip, '192.168.1.9')), 400);
  assert.equal(await status('Macros.Macro.Save', args, { body: validationSource(validationTemplate, job, [], false), targetIds: [] }), 200);
  assert.equal(await status('Message.Send', { Text: name + ':0:aa' }), 200);
  assert.equal(await status('Message.Send', { Text: 'Combine' }), 400);
  assert.equal(await status('Macros.Macro.Remove', { Name: name }), 200);
  assert.equal(await status('Macros.Macro.Remove', { Name: name + '_Result' }), 200);
  assert.equal(await status('Macros.Macro.Remove', { Name: 'DWS_Core' }), 400);
  assert.equal(await status('HttpClient.Get', {}), 404);
  assert.equal(await status('HttpClient.Post', {}), 404);
  const audioJob = { ...job, pads: [], manualAudio: true };
  const audio = validationSource(validationTemplate, audioJob, [], false);
  assert.equal(await status('Macros.Macro.Save', args, { body: audio, targetIds: [] }), 200);
  assert.equal(await status('Message.Send', { Text: name + ':0:01' }), 200);
  assert.equal(await save(audio), 400);
  assert.throws(() => validationSource(validationTemplate, audioJob, [], true));
  assert.equal(await status('Macros.Macro.Save', args, { body: audio.replace("set('Manual')", "set('Auto')"), targetIds: [] }), 400);
  assert.equal(forwarded.length, 7);
  assert.equal('targetIds' in forwarded[0][1], false);
});

test('publication failure after Catalyst save retries only the filtered receipt', async () => {
  const name = 'DWS_Validate_' + 'c'.repeat(32);
  let posts = 0;
  let reads = 0;
  const attempts = [0, 0, 0, 0];
  const api = validationRuntime((sender, method) => {
    if (method === 'Post') {
      posts++;
      return { StatusCode: 204 };
    }
    reads++;
    return { StatusCode: 200, Body: '{}' };
  }, { publish({ step }) {
    const attempt = ++attempts[step];
    if (step === 2 && attempt <= 3) {
      if (attempt === 2) return { status: 'Error' };
      throw new Error('private transport detail');
    }
    if (step === 3 && attempt === 1) throw new Error('private transport detail');
  } });
  const source = validationSource(validationTemplate, { name, pads: [[1], [2], [3]], expires: Date.now() + 180000 }, [], true);
  await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, source);
  await api.command(id, 'Macros.Macro.Activate', { Name: name });
  const send = step => api.command(id, 'Message.Send', { Text: name + ':' + step + ':44' });
  const record = () => JSON.parse(api.records.get(id + '/' + name + '_Result').Content.slice(3));
  await send(0);
  await send(1);
  assert.equal(record().step, 1);
  assert.equal(attempts[2], 3);
  await send(2);
  assert.equal(reads, 3);
  await send(1);
  assert.equal(record().step, 2);
  assert.deepEqual(record().results, [{ status: 204 }]);
  await send(1);
  await send(2);
  assert.equal(record().step, 3);
  assert.equal(attempts[3], 2);
  assert.equal(posts, 1);
  assert.equal(reads, 6);
  assert.equal(api.events.size, 0);
});

test('result diagnostics classify HTTP and parsing failures without including private details', async () => {
  let count = 0;
  let receipt;
  const api = validationRuntime(() => {
    if (++count === 1) return { StatusCode: 401, Body: 'private' };
    if (count === 2) throw new Error('request timed out private');
    return { StatusCode: 200, Body: 'private' };
  }, { publish(record) { receipt = record; } });
  await validateWebexCatalyst(api, id, credentials, room);
  assert.deepEqual(receipt.errors, ['authorization', 'timeout', 'malformed']);
  assert.deepEqual(receipt.results, [null, null, null]);
  assert.doesNotMatch(JSON.stringify(receipt), /private/);
});

test('Webex requests a missing save receipt once and completes readback without a second POST', async () => {
  const simulated = await simulatedCodecs({ room, primary: {}, nodeChecks: [] })({ serial: 'SIM-PRIMARY' }, 0);
  let posts = 0;
  let receipts = 0;
  const api = validationRuntime(async (sender, method, args) => {
    if (method === 'Post') {
      posts++;
      return { StatusCode: 204 };
    }
    const path = args.Url.slice(catalystRestconfBase.length);
    const { status, body } = await simulated.catalystRequest('Get', path);
    return { StatusCode: status, Body: body };
  }, { publish(record) {
    if (record.step === 2 && ++receipts <= 3) return { status: 'Error' };
  } });
  const expected = await validateWebexCatalyst(api, id, credentials, room);
  const after = await validateWebexCatalyst(api, id, credentials, room, undefined, expected);
  assert.equal(after.state, 'verified');
  assert.equal(receipts, 4);
  assert.equal(posts, 1);
  assert.equal(api.records.size, 0);
});

test('late result saves after helper expiry or installer cancellation leave no records or listeners', async () => {
  for (const cancel of [true, false]) {
    const name = 'DWS_Validate_' + 'f'.repeat(32);
    let finish, waiting;
    const pending = new Promise(resolve => { finish = resolve; });
    const started = new Promise(resolve => { waiting = resolve; });
    let posts = 0;
    const api = validationRuntime((sender, method) => {
      if (method === 'Post') { posts++; return { StatusCode: 204 }; }
      return { StatusCode: 200, Body: '{}' };
    }, { publish(record) {
      if (record.step === 2) { waiting(); return pending; }
    } });
    const job = { name, pads: [[1], [2], [3]], expires: Date.now() + 180000 };
    await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, validationSource(validationTemplate, job, [], true));
    await api.command(id, 'Macros.Macro.Activate', { Name: name });
    const send = step => api.command(id, 'Message.Send', { Text: name + ':' + step + ':44' });
    await send(0);
    const late = send(1);
    await started;
    if (cancel) {
      await api.command(id, 'Macros.Macro.Deactivate', { Name: name });
      await api.command(id, 'Macros.Macro.Remove', { Name: name });
      await api.command(id, 'Macros.Macro.Remove', { Name: name + '_Result' });
    } else await api.timers.get(id)();
    finish();
    await late;
    assert.equal(posts, 1);
    assert.equal(api.records.size, 0);
    assert.equal(api.events.size, 0);
  }
});

test('inventory failure after a late Save cannot strand a cancelled receipt or repeat the POST', async () => {
  for (const failures of [1, 3]) {
    const name = 'DWS_Validate_' + 'a'.repeat(32);
    let posts = 0;
    let remaining = 0;
    const diagnostics = [];
    const api = validationRuntime((sender, method) => {
      if (method === 'Post') { posts++; return { StatusCode: 204 }; }
      return { StatusCode: 200, Body: '{}' };
    }, {
      log: message => diagnostics.push(message),
      warn: message => diagnostics.push(message),
      async publish(record) {
        if (record.step !== 2) return;
        await api.command(id, 'Macros.Macro.Remove', { Name: name });
        await api.command(id, 'Macros.Macro.Remove', { Name: name + '_Result' });
        remaining = failures;
      },
      inventory() {
        if (remaining-- > 0) throw Error('offline');
      },
    });
    const job = { name, pads: [[1], [2], [3]], expires: Date.now() + 180000 };
    await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, validationSource(validationTemplate, job, [], true));
    await api.command(id, 'Macros.Macro.Activate', { Name: name });
    for (const step of [0, 1]) await api.command(id, 'Message.Send', { Text: name + ':' + step + ':44' });
    assert.equal(posts, 1);
    assert.equal(api.records.size, 0);
    assert.equal(api.events.size, 0);
    assert.equal(diagnostics.length, 1);
    assert.match(diagnostics[0], failures === 1 ? /Absent/ : /inventory unconfirmed/);
    assert.doesNotMatch(diagnostics[0], /offline|DWS_Validate_/);
  }
});

test('device expiry verifies removal after ignored and rejected delete commands', async () => {
  const name = 'DWS_Validate_' + 'c'.repeat(32);
  const attempts = new Map();
  const messages = [];
  const api = validationRuntime(assert.fail, { log: message => messages.push(message), remove(key) {
    const attempt = (attempts.get(key) || 0) + 1;
    attempts.set(key, attempt);
    if (attempt === 1) return { status: 'OK' };
    if (attempt === 2) throw Error('unavailable');
  } });
  const job = { name, pads: [[1]], expires: Date.now() + 180000 };
  await api.command(id, 'Macros.Macro.Save', { Name: name }, undefined, validationSource(validationTemplate, job, [], false));
  await api.command(id, 'Macros.Macro.Activate', { Name: name });
  await api.timers.get(id)();
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Expired/);
  assert.deepEqual([...attempts], [[name + '_Result', 3], [name, 3]]);
  assert.equal(api.records.size, 0);
  assert.equal(api.events.size, 0);
});

test('N03 reserves Webex helper activation and result storage before upload', async () => {
  for (const count of [1, 10]) {
    const api = validationRuntime(assert.fail);
    for (let i = 0; i < count; i++) {
      const Name = 'Existing' + i;
      api.records.set(id + '/' + Name, { Name, Active: 'True', Content: count === 1 ? 'a'.repeat(2 * 1024 * 1024 - 20000) : 'a' });
    }
    await assert.rejects(validateWebexCatalyst(api, id, credentials, room), /10 per Codec|2 MiB/);
    assert.ok(!api.calls.some(call => call.path === 'Macros.Macro.Save'));
    assert.equal(api.records.size, count);
  }
});
