import assert from 'node:assert/strict';
import { readRuntime } from '../../server/local-installer.mjs';
import { deployRoom } from '../../src/deploy.js';
import { loadLocalMacros, loadMainMacros, runtimeSnapshot } from '../../src/macro-source.js';
import { roomPlan } from '../../src/plan.js';
import { modularPackage } from './native-package.js';

/** @returns {object[]} Immutable synthetic package, validated once as in Deployment. */
export function expandedRuntime() {
  const files = modularPackage();
  return runtimeSnapshot({
    manifestText: JSON.stringify(files[0].manifest),
    files: files.map(({ name, source, scope }) => ({ name, source, scope })),
  }, files[0].revision);
}

/**
 * Load the real checkout through both source paths before simulating codec transport.
 * @param {object} t Node test context.
 * @returns {Promise<object[]>} Fresh installation cases for both topologies.
 */
export async function installationCases(t) {
  const snapshot = await readRuntime();
  const sha = 'a'.repeat(40);
  const requests = t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/__local/macros') return Response.json(snapshot);
    if (url.endsWith('/commits/main')) return Response.json({ sha });
    assert.ok(url.includes('/' + sha + '/macros/'));
    if (url.endsWith('/manifest.json')) return new Response(snapshot.manifestText);
    return new Response(snapshot.files.find(file => url.endsWith('/' + file.name)).source);
  });
  try {
    const packages = [
      { label: 'local', macroFiles: await loadLocalMacros(), twoWaySaves: 17 },
      { label: 'pinned main', macroFiles: await loadMainMacros(), twoWaySaves: 17 },
      { label: 'expanded', macroFiles: expandedRuntime(), twoWaySaves: 17 },
    ];
    return packages.flatMap(({ label, macroFiles, twoWaySaves }) => [false, true].map(three => ({
      label: label + (three ? ' Three-Way' : ' Two-Way'), macroFiles, three, saves: twoWaySaves + (three ? 3 : 0),
    })));
  } finally {
    requests.mock.restore();
  }
}

/**
 * Lose each save acknowledgement or readback in isolation on a fresh transport.
 * @param {object} args Deployment inputs.
 * @param {Function} connect Creates new simulated codecs and returns the session opener.
 * @returns {Promise<number>} Number of interrupted runs.
 */
export async function interruptStaging(args, connect) {
  let runs = 0;
  for (const [index, plan] of roomPlan(args.reviewed).entries()) {
    for (const file of plan.macros) {
      const target = file.name.slice(0, -3);
      for (const failure of ['save', 'readback', 'final']) {
        const open = connect();
        let reads = 0, activations = 0, progress;
        const result = await deployRoom({
          ...args, onProgress: event => { progress = event; },
          async open(device, i, signal) {
            const session = await open(device, i, signal);
            return {
              ...session,
              async saveMacro(name, source, overwrite) {
                await session.saveMacro(name, source, overwrite);
                if (index === i && name === target && failure === 'save') throw Error('Lost response');
              },
              async readMacro(name) {
                const saved = await session.readMacro(name);
                if (index === i && name === target && ++reads === (failure === 'final' ? 2 : 1)) return null;
                return saved;
              },
              async setMacroActive() { activations++; throw Error('Unexpected activation'); },
            };
          },
        });
        const label = [index, file.name, failure].join(' ');
        assert.deepEqual(result, { state: 'failed', writeAttempted: true }, label);
        assert.equal(activations, 0, label);
        assert.deepEqual([progress.index, progress.phase, progress.filename], [index, 'staging', file.name], label);
        assert.ok(!JSON.stringify(progress).includes(args.credentials.nodes.password));
        runs++;
      }
    }
  }
  return runs;
}

/** Lose each activation acknowledgement or restart response, then resume in the same session. */
export async function interruptActivation(args, connect) {
  const order = [...args.reviewed.settings.nodes.map((_, i) => i + 1), 0];
  for (const index of order) {
    for (const failure of ['before', 'after', 'restart']) {
      const open = connect();
      const activationHistory = new Map();
      const activations = [];
      const attempt = { ...args, activationHistory, wait: async () => {} };
      const result = await deployRoom({ ...attempt, async open(...params) {
        const session = await open(...params);
        const i = params[1];
        return { ...session,
          async setMacroActive(name, active) {
            activations.push(i);
            if (i === index && failure === 'before') throw Error('Not delivered');
            await session.setMacroActive(name, active);
            if (i === index && failure === 'after') throw Error('Lost activation reply');
          },
          async restartRuntime() {
            await session.restartRuntime();
            if (i === index && failure === 'restart') throw Error('Lost restart reply');
          },
        };
      } });
      assert.deepEqual(result, { state: 'failed', writeAttempted: true });
      assert.deepEqual(activations, order.slice(0, order.indexOf(index) + 1));
      assert.deepEqual(await deployRoom({ ...attempt, open, activationHistory: new Map() }),
        { state: 'failed', writeAttempted: false });
      const events = [];
      assert.deepEqual(await deployRoom({ ...attempt, open, onProgress: event => events.push(event) }), { state: 'verified' });
      assert.equal(events[0].phase, 'preflight');
      assert.deepEqual(events.filter(event => event.state === 'verified').map(event => event.index), order);
      assert.equal(activationHistory.size, 0);
    }
  }

  // The Primary returned valid logs. A different library after restart must
  // still block both the current attempt and the next preflight.
  const open = connect();
  const activationHistory = new Map();
  let progress;
  const attempt = { ...args, activationHistory, wait: async () => {}, onProgress: event => { progress = event; },
    async open(...params) {
      const session = await open(...params);
      if (params[1]) return session;
      return { ...session, async restartRuntime() {
        await session.restartRuntime();
        await session.saveMacro('DWS_Switch', 'changed', true);
      } };
    },
  };
  assert.deepEqual(await deployRoom(attempt), { state: 'failed', writeAttempted: true });
  assert.deepEqual([progress.index, progress.phase, progress.filename], [0, 'startup', 'DWS_Switch.js']);
  assert.deepEqual(await deployRoom(attempt), { state: 'failed', writeAttempted: false });
  assert.deepEqual([progress.index, progress.phase, progress.filename], [0, 'preflight', 'DWS_Switch.js']);
}
