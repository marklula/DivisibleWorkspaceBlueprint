import assert from 'node:assert/strict';
import test from 'node:test';
import installer from '../package.json' with { type: 'json' };
import { fixtureAccess } from '../simulator/installer-fixtures.js';
import { createValidation, markUnavailable, summary } from '../src/validation/engine.js';
import { reportAlias, reportText } from '../src/validation/fields.js';
import { reportDefinition, validationPdf } from '../src/validation/report.js';
import { startLab } from '../simulator/validation-room.js';
import { callState, cameraAction, transition } from '../simulator/room-controls.js';
import { roomPlan } from '../src/plan.js';
import { deploymentScenario } from '../simulator/scenario.js';

const fixture = (opts = {}) => startLab({
  three: true, workflow: 'Local', displays: 2, microphone: 'USB', reinforcement: true, automation: 'Off',
  equipment: ['None','Movable','LAN'].map(scheduler => ({ scheduler, speakers: 'Quad Camera' })), ...opts,
});

async function sample(lab) {
  lab.run.results = await fixtureAccess(lab).sample(AbortSignal.timeout(5000));
  lab.run.sampled = Date.now();
}

test('AT04: independent Node identities, attachment intent and startup screens survive both generated plans', async () => {
  for (const scheduler of ['Direct','LAN','Movable']) {
    const reviewed = deploymentScenario('three-way');
    reviewed.settings.nodes.forEach((node,i) => {
      node.scheduler = i ? scheduler : 'Movable';
      reviewed.nodeChecks[i].observed.peripherals.push({ type: 'RoomScheduler', id: 'BOOK' + i });
    });
    const [p,n1,n2] = roomPlan(reviewed);
    const parse = async macro => (await import('data:text/javascript,' + encodeURIComponent(macro.content))).default;
    const config = await parse(p.macros.find(m => m.name === 'DWS_Config.js'));
    for (const [i, node] of [n1,n2].entries()) {
      const state = await parse(node.macros.find(m => m.name === 'DWS_State.js'));
      assert.equal(state.NAV_CONTROL, 'NAV-SIM-NODE' + (i+1));
      assert.equal(state.NAV_SCHEDULER, !i || scheduler === 'Movable' ? 'BOOK' + i : undefined);
      assert.equal(config['NODE' + (i+1) + '_NAV_SCHEDULER'],state.NAV_SCHEDULER);
      assert.equal(config['NODE' + (i+1) + '_DISPLAYS'],state.SCREENS);
    }
  }
  const { run: { design } } = await fixture();
  design.rooms[1].devices.push({ type: 'Controller', id: 'duplicate' });
  assert.throws(() => createValidation(design));
});

test('AT08/11: Node 2 alone, fixed modes, excluded inputs, loss, call defaults and targeted Split',async () => {
  const r = { members: [], connector: 4, defaultMode: 'Manual', hasPresenter: true };
  callState(r, false);
  r.fault = 'rejected';
  transition(r,[2]);
  assert.deepEqual(r.members,[]);
  r.fault = 'healthy';
  transition(r,[2]);
  callState(r,true);
  assert.equal(r.mode,'Manual');
  cameraAction(r,'Select',2);
  assert.deepEqual(r.view,[1]);
  cameraAction(r,'Rooms and Presenter');
  cameraAction(r,'Speak',3);
  assert.deepEqual(r.view,[1,3,4]);
  cameraAction(r,'All Rooms Equal');
  cameraAction(r,'Speak',1);
  assert.deepEqual(r.view,[1,3]);
  cameraAction(r,'Automatic');
  cameraAction(r,'Presenter');
  cameraAction(r,'Speak',3);
  assert.deepEqual(r.view,[4,3]);
  callState(r,false);
  assert.deepEqual(r.view,[1]);
  assert.equal(r.mode,'Manual');
  transition(r,[]);
  assert.deepEqual(r.delivery,[{ index: 2, operation: 'Split' }]);
});

test('access loss clears all passed checks and a new session starts without results', async () => {
  const lab = await fixture();
  await sample(lab);
  const { run } = lab;
  assert.equal(summary(run).verified, true);
  const fresh = createValidation(run.design);
  assert.equal(summary(fresh).counts.outstanding, 10);
  assert.equal(fresh.sampled, null);
  markUnavailable(run, 'Access expired.');
  assert.equal(summary(run).verified, false);
  assert.equal(summary(run).counts.passed, 0);
  assert.match(JSON.stringify(reportDefinition(run)), /Access expired/);
});

test('a new installation needs live readings before it can report a pass', async () => {
  const { run } = await fixture({ three: false });
  assert.equal(summary(run).counts.outstanding, 7);
  assert.equal(summary(run).verified, false);
  assert.match(JSON.stringify(reportDefinition(run)), /Validation Incomplete/);
  assert.equal((await validationPdf(run, { notes: 'Test only.' })).type, 'application/pdf');
});

test('optional fields preserve literal text, punctuation, spaces and line breaks in the PDF', async () => {
  const { run } = await fixture({ three: false });
  const fields = {
    0: '  A&B, Inc. <HQ>  ', 1: 'B12 / Room #3 (West)', 2: 'Installers + Co.',
    3: 'Renée O’Neil', 4: '0001:' + 'a'.repeat(80),
    notes: 'Went great!\n  <b>Text</b> & "quotes" — room.example.test\n' + 'a'.repeat(241),
  };
  assert.equal(reportAlias('fixture password'), '');
  assert.equal(reportText({ text: 'node', link: 'https://example.test' }), '');
  assert.equal(reportText(['node']), '');
  const report = JSON.stringify(reportDefinition(run, fields));
  assert.ok(report.includes(installer.version + ' · ' + run.design.workflow));
  for (const value of Object.values(fields)) assert.ok(report.includes(JSON.stringify(value)));
  assert.equal((await validationPdf(run, fields)).type, 'application/pdf');
});

test('the report omits removed fields even if an older form still supplies them', async () => {
  const { run } = await fixture();
  const removed = { recommendations: 'Old advice', ack: true, network: false };
  run.design.rooms.forEach(room => { room.previewUnknown = true; });
  const report = reportDefinition(run, removed);
  const empty = JSON.stringify(report);
  assert.doesNotMatch(empty, /Old advice|Recommendations|Technician acknowledgment|Independent operation observed|Handoff|Runtime revision|Local preview at preflight/);
  assert.equal(empty.match(/Simulated host/g).length, 3);
  const sequence = report.content.find(section => section.table?.body[0][0].text === 'Deployment');
  assert.deepEqual(sequence.table.body.slice(2), run.design.deployment.map((event, i) => [String(i + 1), ...event.split(' · ')]));
  const withNotes = JSON.stringify(reportDefinition(run, { ...removed, 3: 'Sample Technician', notes: 'Audio checked.' }));
  assert.match(withNotes, /Sample Technician/);
  assert.match(withNotes, /Audio checked/);
  assert.doesNotMatch(withNotes, /Old advice|Recommendations|Technician acknowledgment|Independent operation observed/);
});

test('the report shows the local installation time and only page numbers in the footer', async () => {
  const lab = await fixture({ three: false });
  await sample(lab);
  const { run } = lab;
  const report = reportDefinition(run);
  const localTime = new Date(run.created).toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  });
  const content = JSON.stringify(report.content);
  assert.ok(content.includes(localTime));
  assert.doesNotMatch(content, /Automated readings|Automated checks passed/);
  for (const page of [1, 2]) {
    const footer = report.footer(page, 2);
    assert.equal(footer.text, page + ' / 2');
    assert.doesNotMatch(JSON.stringify(footer), /Automated checks passed|SIMULATED/);
  }
});

test('AT14/15: current results, incomplete PDF, successful retry and automatic network details',async () => {
  const lab = await fixture({three:false});
  const { run } = lab;
  lab.roomState.fault = 'microphone';
  await sample(lab);
  const incomplete = JSON.stringify(reportDefinition(run,{0:'fixture password',1:'site'}));
  assert.match(incomplete,/Validation Incomplete/);
  assert.match(incomplete,/MIC-SIM-NODE1/);
  assert.doesNotMatch(incomplete,/\b[RMPC]\d{2}\b|\b(?:S1|N1) · /);
  assert.match(incomplete,/\.example\.test/);
  assert.match(incomplete,/fixture password/);
  lab.roomState.fault = 'healthy';
  await sample(lab);
  const complete = JSON.stringify(reportDefinition(run));
  assert.match(complete,/7 passed · 0 failed · 0 outstanding/);
  assert.doesNotMatch(complete,/\b[RMPC]\d{2}\b|\b(?:S1|N1) · /);
  assert.match(complete,/primary.example.test/);
  assert.doesNotMatch(complete,/Failed|fixture-only|Final Split|Room state|Output Delay|Active call|On-site/);
  assert.equal((await validationPdf(run,{})).type,'application/pdf');
});

test('AT04/05: explicit equipment choices and verified simulator handoff without credentials or redeployment', async () => {
  const { equipmentIssues } = await import('../src/validation/equipment.js');
  const { prepareInstallation } = await import('../src/validation/installation.js');
  const reviewed = deploymentScenario('three-way');
  const inventories = [reviewed.primary,...reviewed.nodeChecks.map(c => c.observed)].map(o => o.peripherals);
  const equipment = inventories.map(p => ({ controllerId: p[0].id, scheduler: 'None', speakers: 'Quad Camera' }));
  assert.deepEqual(equipmentIssues(inventories,equipment,false),[]);
  inventories[2].push({type:'TouchPanel',role:'Controller',id:'other'});
  equipment[2].controllerId = '';
  assert.match(equipmentIssues(inventories,equipment,false)[0],/Controller/);
  equipment[2].controllerId = 'other';
  assert.deepEqual(equipmentIssues(inventories,equipment,false),[]);
  inventories[2][1].serial = '';
  assert.match(equipmentIssues(inventories,equipment,false)[0],/identity/);
  inventories[2][1].serial = 'MIC-NODE2';
  const installation = await prepareInstallation({ reviewed: { ...reviewed, equipment },
    macroFiles: reviewed.macroFiles, switchResult: { serial: 'SW1', version: '17.15' }, simulated: true });
  const events = [];
  assert.throws(() => installation.verified(events, true));
  for (const [index, inventory] of inventories.entries()) {
    const session = {
      runtimeRunning: async () => true,
      validation: {
        cameras: async () => [{ serial: 'CAM-' + index, name: 'Camera' }],
        sharing: async () => 'Off', standby: async () => 'On',
        inventory: async () => inventory.map(p => ({ id: p.id || p.serial, type: p.role || 'Microphone', connected: true })),
      },
    };
    assert.equal(await installation.preflight(session, index, reviewed.primary), undefined);
    events.push({ index, phase: 'preflight', state: 'complete' }, { index, phase: 'staging', state: 'complete' });
  }
  events.push(...[1, 2, 0].map(index => ({ index, phase: 'startup', state: 'verified' })));
  const run = installation.verified(events, true);
  assert.equal(run.design.registered, false);
  assert.deepEqual(run.design.deployment.slice(-3), ['Node 1 · startup', 'Node 2 · startup', 'Primary · startup']);
  assert.doesNotMatch(JSON.stringify(run), /credentials|fixture-only|password|const ports/);
});

test('report links the Pro wiring on upstream main and omits unavailable links', async () => {
  const { run } = await fixture();
  const report = wiring => JSON.stringify(reportDefinition({ ...run, design: { ...run.design, wiring } }));
  assert.ok(report('3W-G1-12P.pdf').includes('https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint/blob/main/wire-diagrams/3W-G1-12P.pdf'));
  assert.doesNotMatch(report(undefined), /wire-diagrams\/|undefined/);
});
