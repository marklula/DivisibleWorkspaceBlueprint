import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../macros/DWS_Audio.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace('export { SAM };', '({ SAM, runtime });');
const zone = (Type, connector, options = {}) => ({
  Label: Type, MicrophoneAssignment: { Type, Connectors: [connector] }, ...options,
});
const usb = zone('USBInterface', { Id: 1 }, { Independent_Rate: 200 });
const ethernet = zone('Ethernet', { Serial: 'mic', SubId: [1], Id: 9 });
const config = (...Zones) => ({ Settings: { Sample: { Size: 1 } }, Zones });
function monitor() {
  const handlers = new Map(), errors = [], calls = [];
  const hardware = {
    voice: 'True', streams: [{ id: '2', StreamName: 'stream' }],
    devices: [{ Type: 'AudioMicrophone', SerialNumber: 'mic', ID: 'stream', Status: 'Connected' }],
  };
  function path(name) {
    return new Proxy(() => {}, {
      get: (_, key) => path(name + '.' + key),
      apply(_, self, [arg]) {
        if (name.endsWith('.on')) {
          assert.ok(!handlers.has(name));
          handlers.set(name, arg);
          return () => handlers.delete(name);
        }
        if (name.endsWith('.Activity.get')) return hardware.voice;
        if (name.endsWith('.Ethernet.get')) return hardware.streams;
        if (name.endsWith('.ConnectedDevice.get')) return hardware.devices;
        calls.push([name.split('.').at(-1), arg.ConnectorType, arg.IntervalMs]);
        return hardware.command?.(name, arg) ?? { status: 'OK' };
      },
    });
  }
  const timers = new Set();
  const { SAM, runtime } = runInNewContext(source, {
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    xapi: path(''), console: { debug() {}, error: (...args) => errors.push(args.join(' ')) },
  });
  const emit = (suffix, event) => [...handlers].find(([key]) => key.endsWith(suffix + '.on'))[1](event);
  return { SAM, runtime, hardware, handlers, calls, errors, emit, timers };
}

test('SAM serializes simultaneous lifecycle calls and clears subscriptions and voice state', async () => {
  const { SAM, handlers, calls, runtime } = monitor();
  await Promise.all([SAM.Setup(config(usb)), SAM.Start(() => {}), SAM.Stop()]);
  assert.deepEqual(calls, [['Start', 'USBMicrophone', 200], ['Stop', 'USBMicrophone', undefined]]);
  assert.equal(handlers.size, 0);
  assert.equal(runtime.monitoring, false);
  assert.equal(SAM.Status.VoiceActivity, false);
});

test('partial startup rolls back the active meter and a failed Stop is retried', async () => {
  const { SAM, hardware, calls, handlers } = monitor();
  await SAM.Setup(config(usb, ethernet));
  hardware.command = name => { if (calls.length === 2 && name.endsWith('Start')) throw Error('reject'); };
  await assert.rejects(SAM.Start(() => {}));
  assert.deepEqual(calls.map(c => c[0]), ['Start', 'Start', 'Stop', 'Stop']);
  assert.equal(handlers.size, 0);
  await SAM.Start(() => {});
  hardware.command = () => ({ status: 'Error' });
  await assert.rejects(SAM.Stop());
  hardware.command = undefined;
  await SAM.Stop();
  assert.equal(handlers.size, 0);
});

test('SAM uses the installed Ethernet connector across monitoring sessions and reconnects', async () => {
  const { SAM, hardware, handlers, emit, runtime, calls } = monitor();
  const samples = [];
  const listen = event => samples.push(event.Connector.Id);
  await SAM.Setup(config(ethernet, usb));
  await SAM.Start(listen);
  const speak = () => emit('Connectors.Ethernet', { id: 2, SubId: [{ id: '1', VuMeter: 50 }] });
  speak();
  await Promise.resolve();
  assert.ok(![...handlers.keys()].some(name => name.endsWith('StreamName.on')));
  emit('ConnectedDevice', hardware.devices[0]);
  emit('ConnectedDevice', { ...hardware.devices[0], SerialNumber: 'unrelated' });
  await runtime.operation;
  assert.equal(calls.length, 2);
  emit('ConnectedDevice', { ...hardware.devices[0], Status: 'LostConnection' });
  speak();
  await Promise.resolve();
  assert.deepEqual(samples, [2]);
  emit('ConnectedDevice', hardware.devices[0]);
  await runtime.operation;
  assert.deepEqual(calls.slice(2), [['Stop', 'Ethernet', undefined], ['Start', 'Ethernet', 500]]);
  speak();
  await SAM.Stop();
  await SAM.Start(listen);
  speak();
  await SAM.Stop();
  assert.deepEqual(samples, [2, 2, 2]);
  assert.equal(handlers.size, 0);
});

test('SAM requires the configured Ethernet microphone before starting a profile', async () => {
  const { SAM, hardware, calls } = monitor();
  hardware.devices = [];
  await assert.rejects(SAM.Setup(config(ethernet)), /Unable to resolve/);
  assert.deepEqual(calls, []);
});

test('voice gating initializes on every Start and callback errors are visible and sanitized', async () => {
  const { SAM, emit, hardware, errors } = monitor();
  await SAM.Setup(config(usb));
  await SAM.Start(async () => { throw Error('sensitive'); });
  assert.equal(SAM.Status.VoiceActivity, true);
  emit('USBMicrophone', { id: 1, VuMeter: 60 });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(errors.join(), /callback failed/);
  assert.doesNotMatch(errors.join(), /sensitive/);
  await SAM.Stop();
  hardware.voice = 'False';
  await SAM.Start(() => {});
  assert.equal(SAM.Status.VoiceActivity, false);
  await SAM.Stop();
  await assert.rejects(SAM.Setup(config({ ...usb, Independent_Threshold: { High: 10, Low: 20 } })));
  await assert.rejects(SAM.Setup(config({ ...usb, Independent_Rate: 12 })));
  await assert.rejects(SAM.Setup({ ...config(usb), Settings: { Sample: { Mode: 'invalid' } } }));
});

test('a synchronous callback failure is sanitized and the next sample still reaches the consumer', async () => {
  const { SAM, emit, errors } = monitor();
  const states = [];
  await SAM.Setup(config(usb));
  await SAM.Start(event => {
    if (event.Zone.State === 'High') throw Error('sensitive');
    states.push(event.Zone.State);
  });
  emit('USBMicrophone', { id: 1, VuMeter: 60 });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(errors.join(), /callback failed/);
  assert.doesNotMatch(errors.join(), /sensitive/);
  emit('USBMicrophone', { id: 1, VuMeter: 0 });
  await Promise.resolve();
  assert.deepEqual(states, ['Low']);
  await SAM.Stop();
});

test('zone thresholds and rates override global settings and respect voice gating', async () => {
  for (const gate of ['Off', 'On']) {
    const { SAM, hardware, emit, calls } = monitor();
    hardware.voice = 'False';
    const profile = config({ ...usb, Independent_Threshold: { High: 20, Low: 10 } }, ethernet);
    profile.Settings.VoiceActivityDetection = gate;
    profile.Settings.Sample.Rate_In_Ms = 300;
    profile.Settings.GlobalThreshold = { High: 40, Low: 25 };
    const states = [];
    await SAM.Setup(profile);
    await SAM.Start(event => states.push([event.Zone.Label, event.Zone.State]));
    assert.deepEqual(calls.toSorted(), [['Start', 'Ethernet', 300], ['Start', 'USBMicrophone', 200]]);
    for (const VuMeter of [20, 15, 10, 15]) {
      emit('USBMicrophone', { id: 1, VuMeter });
      await Promise.resolve();
    }
    for (const VuMeter of [20, 37, 40, 25]) {
      emit('Connectors.Ethernet', { id: 2, SubId: [{ id: 1, VuMeter }] });
      await Promise.resolve();
    }
    const high = gate === 'Off' ? 'High' : 'Low';
    assert.deepEqual(states, [
      ['USBInterface', high], ['USBInterface', high], ['USBInterface', 'Low'], ['USBInterface', 'Low'],
      ['Ethernet', 'Low'], ['Ethernet', 'Low'], ['Ethernet', high], ['Ethernet', 'Low'],
    ]);
    await SAM.Stop();
  }
});

test('a valid profile resumes a failed Start with the same callback until explicit Stop', async () => {
  const { SAM, hardware, handlers, emit, runtime } = monitor();
  const received = [];
  await SAM.Setup(config(usb));
  hardware.command = name => { if (name.endsWith('Start')) throw Error('lost response'); };
  await assert.rejects(SAM.Start(event => received.push(event.Zone.Label)));
  hardware.command = undefined;
  await SAM.Setup(config(usb, ethernet));
  assert.equal(runtime.meters.size, 2);
  emit('USBMicrophone', { id: 1, VuMeter: 50 });
  await Promise.resolve();
  assert.deepEqual(received, ['USBInterface']);
  await SAM.Stop();
  await SAM.Setup(config(usb));
  assert.equal(runtime.meters.size, 0);
  assert.equal(handlers.size, 0);
});

test('failed profile replacement retires old meters and queued samples until a valid Setup', async () => {
  const { SAM, hardware, handlers, runtime } = monitor();
  const events = [];
  await SAM.Setup(config(usb, ethernet));
  await SAM.Start(event => events.push(event.Zone.Label));
  const previous = [...handlers].find(([path]) => path.endsWith('USBMicrophone.on'))[1];
  const devices = hardware.devices;
  hardware.devices = [];
  await assert.rejects(SAM.Setup(config(ethernet)), /Unable to resolve/);
  previous({ id: 1, VuMeter: 60 });
  await Promise.resolve();
  assert.deepEqual(events, []);
  assert.equal(runtime.meters.size, 0);
  assert.equal(handlers.size, 0);
  await assert.rejects(SAM.Start(), /before Setup/);
  hardware.devices = devices;
  await SAM.Setup(config(ethernet));
  assert.equal(runtime.monitoring, true);
  assert.equal(runtime.meters.size, 1);
  await SAM.Stop();
});

test('disconnect clears High, queued callbacks and partial windows in a shared audience zone', async () => {
  const { SAM, hardware, emit, runtime } = monitor();
  hardware.streams.push({ id: '3', StreamName: 'second' });
  hardware.devices.push({ Type: 'AudioMicrophone', SerialNumber: 'second', Status: 'Connected' });
  const audience = zone('Ethernet', { Serial: 'mic', SubId: [1] });
  audience.MicrophoneAssignment.Connectors.push({ Serial: 'second', SubId: [1] });
  const events = [];
  await SAM.Setup({ Settings: { Sample: { Size: 2 } }, Zones: [audience] });
  await SAM.Start(event => events.push(event.Zone.State));
  const sample = (id, VuMeter) => emit('Connectors.Ethernet', { id, SubId: [{ id: '1', VuMeter }] });
  sample(2, 80);
  sample(2, 80);
  sample(2, 80);
  assert.equal(SAM.List()[0].State, 'High');
  emit('ConnectedDevice', { ...hardware.devices[0], Status: 'LostConnection' });
  assert.equal(SAM.List()[0].State, 'Unset');
  sample(3, 0);
  sample(3, 0);
  await Promise.resolve();
  assert.deepEqual(events, ['Low']);
  emit('ConnectedDevice', hardware.devices[0]);
  await runtime.operation;
  sample(2, 0);
  await Promise.resolve();
  assert.deepEqual(events, ['Low']);
  sample(2, 0);
  await Promise.resolve();
  assert.deepEqual(events, ['Low', 'Low']);
  await SAM.Stop();
});


test('reconnect retries a failed meter, suppresses stale events and cancels obsolete work', async () => {
  for (const failure of ['Stop', 'Start']) {
    const { SAM, hardware, emit, timers, calls } = monitor();
    const events = [];
    const device = hardware.devices[0];
    const lose = () => emit('ConnectedDevice', { ...device, Status: 'LostConnection' });
    const sample = () => emit('Connectors.Ethernet', { id: 2, SubId: [{ id: 1, VuMeter: 50 }] });
    await SAM.Setup(config(ethernet));
    await SAM.Start(event => events.push(event.Zone.Label));
    lose();
    hardware.command = name => name.endsWith(failure) ? { status: 'Error' } : undefined;
    await emit('ConnectedDevice', device);
    for (let i = 0; i < 3; i++) {
      assert.equal(timers.size, 1);
      const [callback] = timers;
      timers.delete(callback);
      await callback();
    }
    assert.equal(timers.size, 0);
    assert.equal(calls.filter(([name]) => name === failure).length, failure === 'Start' ? 5 : 4);
    sample();
    await Promise.resolve();
    assert.deepEqual(events, []);
    hardware.command = undefined;
    await emit('ConnectedDevice', device);
    sample();
    await Promise.resolve();
    assert.deepEqual(events, ['Ethernet']);
    lose();
    hardware.command = name => name.endsWith('Start') ? { status: 'Error' } : undefined;
    await emit('ConnectedDevice', device);
    assert.equal(timers.size, 1);
    const [late] = timers;
    await SAM.Stop();
    assert.equal(timers.size, 0);
    const count = calls.length;
    await late();
    assert.equal(calls.length, count);
  }
});
