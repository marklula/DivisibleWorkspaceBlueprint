import assert from 'node:assert/strict';
import test from 'node:test';
import { installationCases } from './fixtures/staging.js';
import { fixtureAccess } from '../simulator/installer-fixtures.js';
import { startLab } from '../simulator/validation-room.js';
import { summary } from '../src/validation/engine.js';

const options = (workflow, three = false, teams = false) => ({
  workflow, three, teams, equipment: Array.from({ length: three ? 3 : 2 }, (_, i) => ({
    scheduler: i && !teams ? 'Movable' : 'None', speakers: 'Quad Camera',
  })), automation: 'On', displays: 2, microphone: 'USB', reinforcement: true,
});

async function check(lab, fault = 'healthy', progress) {
  lab.roomState.fault = fault;
  lab.run.results = await fixtureAccess(lab).sample(AbortSignal.timeout(5000), progress);
  lab.run.sampled = Date.now();
  return summary(lab.run);
}

for (const workflow of ['Cloud', 'Local']) {
  for (const three of [true, false]) for (const teams of [true, false]) {
    test('Automated validation · ' + [workflow, three ? 'Three-Way' : 'Two-Way', teams ? 'Teams' : 'Cisco'].join(' · '), async t => {
      const network = t.mock.method(globalThis, 'fetch', assert.fail);
      const lab = await startLab(options(workflow, three, teams));
      assert.equal(summary(lab.run).verified, false);
      const phases = [];
      const { rows, counts, verified } = await check(lab, 'healthy', phase => phases.push(phase));
      assert.deepEqual(phases, ['Codec', 'Macros', 'Peripherals']);
      assert.deepEqual(rows.map(r => r.phase), [...lab.run.design.rooms.flatMap(() => phases), 'Switch']);
      assert.deepEqual(counts, { passed: three ? 10 : 7, failed: 0, outstanding: 0, warnings: 0 });
      assert.equal(verified, true);
      assert.doesNotMatch(JSON.stringify(lab.run), /fixture-only|1234"|password|const ports|username/i);
      assert.equal(network.mock.callCount(), 0);
    });
  }

  test('N04 ' + workflow + ' checks every installed file on read-only validation resume', async t => {
    for (const { macroFiles, three } of await installationCases(t)) {
      const lab = await startLab({ ...options(workflow, three), macroFiles });
      const { readMacros } = lab.roomState;
      const libraries = macroFiles[0].manifest.files.filter(file => !file.entry);
      assert.equal(libraries.length, macroFiles.length - 2);
      assert.ok(libraries.some(file => file.name === 'DWS_Switch'));
      for (const { name } of libraries) {
        for (const fault of ['missing', 'active', 'changed']) {
          lab.roomState.readMacros = async (index, args) => {
            const result = await readMacros(index, args);
            if (index) return result;
            if (args.Content === 'False') {
              if (fault === 'missing') result.Macro = result.Macro.filter(m => m.Name !== name);
              if (fault === 'active') result.Macro.find(m => m.Name === name).Active = true;
            } else if (fault === 'changed' && args.Name === name) result.Macro.Content += '// changed';
            return result;
          };
          assert.equal((await check(lab)).verified, false, name + ' ' + fault);
          assert.equal(lab.run.results.Primary.Macros.status, 'Failed');
          lab.roomState.readMacros = readMacros;
          assert.equal((await check(lab)).verified, true);
        }
      }
      for (const [index, name] of [[0, 'DWS_Config'], [0, 'DWS_State'], [1, 'DWS_State']]) {
        lab.roomState.readMacros = async (i, args) => {
          const result = await readMacros(i, args);
          if (index === i && args.Name === name) {
            result.Macro.Content = name === 'DWS_Config' ? 'fixture-secret' :
              result.Macro.Content.replace('STATE:', (i ? 'CAPTURED_OPERATION' : 'PENDING') + ': {}, STATE:');
          }
          return result;
        };
        assert.equal((await check(lab)).verified, false);
        assert.doesNotMatch(JSON.stringify(lab.run), /fixture-secret|fixture-only|export default/);
      }
      if (three) {
        lab.roomState.readMacros = (i, args) => readMacros(i === 2 && args.Name === 'DWS_State' ? 1 : i, args);
        assert.equal((await check(lab)).verified, false);
        assert.equal(lab.run.results['Node 2'].Macros.status, 'Failed');
      }
    }
  });

  test(workflow + ' isolates failures and reads fresh results on retry', async () => {
    const settings = options(workflow, true);
    settings.equipment[1].speakers = 'Ceiling Speaker Pro';
    const lab = await startLab(settings);
    for (const [fault, role, phase, message] of [
      ['wrong', 'Node 1', 'Codec', /serial number/],
      ['runtime', 'Node 1', 'Macros', /runtime stopped/],
      ['source', 'Primary', 'Macros', /DWS_Core/],
      ['microphone', 'Node 1', 'Peripherals', /Table Microphone Pro MIC-SIM-NODE1 not detected on Node 1/],
      ['pairing', 'Node 1', 'Peripherals', /Cisco Room Navigator NAV-SIM-NODE1 in Controller not detected on Node 1/],
      ['speaker', 'Node 1', 'Peripherals', /SPK-SIM-NODE1 not detected on Node 1/],
      ['camera', 'Primary', 'Peripherals', /Camera .* not detected on Primary/],
    ]) {
      const result = await check(lab, fault);
      assert.equal(result.verified, false, fault);
      assert.equal(result.counts.failed, 1);
      const row = lab.run.results[role];
      assert.equal(row[phase].status, 'Failed');
      assert.match(row[phase].observed, message);
      if (fault === 'wrong') assert.equal(row.Macros.status, 'Blocked');
      assert.equal(lab.run.results['Node 2'].Peripherals.status, 'Passed');
    }
    const offline = await check(lab, 'offline');
    assert.equal(offline.verified, false);
    assert.equal(lab.run.results.Primary.Codec.status, 'Unavailable');
    assert.equal(lab.run.results['Node 2'].Macros.status, 'Blocked');
    const warning = await check(lab, 'registration');
    assert.equal(warning.verified, false);
    assert.equal(warning.counts.warnings, 1);
    const retry = await check(lab);
    assert.equal(retry.counts.passed, 10);
    assert.equal(retry.verified, true);
    const access = fixtureAccess(lab);
    const controller = new AbortController();
    await assert.rejects(access.sample(controller.signal, () => controller.abort()), { name: 'AbortError' });
    assert.equal((await check(lab)).verified, true);
  });
}

test('a different module fingerprint cannot be accepted as the deployed version', async () => {
  const lab = await startLab(options('Cloud'));
  lab.run.design.files.DWS_Audio = 'b'.repeat(64);
  await check(lab);
  assert.equal(lab.run.results.Primary.Macros.status, 'Failed');
  assert.match(lab.run.results.Primary.Macros.observed, /DWS_Audio/);
});

for (const workflow of ['Local', 'Cloud']) {
  for (const three of [false, true]) {
    test('N12 regular ' + workflow + ' validation runs without a catalog for ' + (three ? 'three' : 'two') + ' rooms', async () => {
      const { prepareInstallation } = await import('../src/validation/installation.js');
      const { deploymentScenario } = await import('../simulator/scenario.js');
      const settings = options(workflow, three);
      settings.equipment.forEach(choice => { choice.scheduler = 'None'; });
      const lab = await startLab(settings);
      const reviewed = deploymentScenario(three ? 'three-way' : '');
      const devices = [reviewed.primary, ...reviewed.nodeChecks.map(n => n.observed)];
      reviewed.equipment = devices.map(d => ({ controllerId: d.peripherals[0].id, scheduler: 'None' }));
      const { rooms, switchSerial, orgId } = lab.run.design;
      const input = { reviewed, macroFiles: reviewed.macroFiles, switchResult: { serial: switchSerial },
        targets: workflow === 'Cloud' ? rooms.map(r => ({ id: r.deviceId, softwareExperience: 'cisco' })) : undefined };
      if (workflow === 'Cloud') await assert.rejects(prepareInstallation(input), /organization/);
      const installation = await prepareInstallation({ ...input, orgId });
      const events = [];
      for (const [i, room] of rooms.entries()) {
        const validation = {
          inventory: async () => room.devices.map(({ type, id }) => ({ type, id, connected: true })),
          cameras: async () => room.cameras, standby: async () => 'On',
          sharing: async () => 'Preview',
        };
        const prepare = () => installation.preflight({ validation }, i, devices[i], room.generated);
        assert.match(await prepare(), /idle presentation/);
        validation.sharing = async () => workflow === 'Cloud' ? 'Preview unknown' : 'Off';
        assert.equal(await prepare(), undefined);
        events.push({ index: i, phase: 'preflight', state: 'complete' }, { index: i, phase: 'staging', state: 'complete' },
          { index: i, phase: 'startup', state: 'verified' });
      }
      lab.run = installation.verified(events, false);
      assert.equal(lab.run.design.simulated, false);
      assert.equal(lab.run.design.rooms[0].previewUnknown, workflow === 'Cloud');
      assert.equal(summary(lab.run).verified, false);
      assert.equal((await check(lab)).verified, true);
      assert.equal((await check(lab, 'registration')).verified, false);
      assert.equal((await check(lab, 'runtime')).verified, false);
      assert.equal((await check(lab, 'microphone')).verified, false);
      assert.equal((await check(lab)).verified, true);
      lab.run.design.rooms[1].standby = 'Off';
      assert.equal((await check(lab)).verified, false);
      assert.match(lab.run.results['Node 1'].Macros.observed, /Standby Control/);
    });
  }
}
