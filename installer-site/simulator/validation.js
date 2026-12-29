import { outputs } from '../src/validation/equipment.js';
import { startLab } from './validation-room.js';

const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const options = (values, selected) => values.map(v => '<option' + (selected === v ? ' selected' : '') + '>' + esc(v) + '</option>').join('');
const select = (name, label, values, current) => '<label>' + label + '<select name="' + name + '">' + options(values, current) + '</select></label>';
const btn = (id, label, primary = false, disabled = false) => '<button type="button" data-action="' + id + '"' +
  (primary ? ' class="primary"' : '') + (disabled ? ' disabled' : '') + '>' + label + '</button>';
export function mountValidationLauncher(root, launch) {
  function show() {
    root.hidden = false;
    root.innerHTML = `<div class="page-heading"><h1>Validation walkthrough</h1>
      <p>Run automated checks against a simulated deployment. No devices are contacted.</p></div>
      <div class="workflow-panel"><form id="setup" class="panel workflow-panel"><h2>Room Architecture</h2>
      <div class="configuration-fields">
      ${select('topology','Workspaces',['Two-Way','Three-Way'])}
      ${select('workflow','Workflow',['Local','Cloud'])}
      ${select('experience','Software Experience',['Cisco Rooms','Microsoft Teams Rooms'])}
      ${select('displays','Main displays',['Single Display','Dual Display'])}
      ${select('microphone','Presenter Microphone',['None','Cisco','USB','Analog'])}
      ${select('automation','Automation default',['On','Off'])}</div>
      <label class="check-row" hidden><input name="reinforce" type="checkbox">Presenter Reinforcement</label>
      <div id="equipment"></div>
      <div class="summary-actions">${btn('start','Deploy and begin',true)} ${btn('demo','Deployment Summary')}</div></form></div>`;
    const form = root.querySelector('form');
    function equipment() {
      const fields = new FormData(form);
      const teams = fields.get('experience') !== 'Cisco Rooms';
      const count = fields.get('topology') === 'Three-Way' ? 3 : 2;
      root.querySelector('#equipment').innerHTML = Array.from({ length: count }, (_, i) =>
        '<div class="phase"><h3>' + (i ? 'Node ' + i : 'Primary') + ' · Codec Pro G2</h3><div class="configuration-fields">' +
        select('scheduler' + i, 'Booking Navigator', teams ? ['None','Standalone'] :
          ['None', ...(i ? ['Movable'] : []), 'Direct','LAN'], fields.get('scheduler' + i)) +
        select('audio' + i, 'Audio outputs', outputs, fields.get('audio' + i)) +
        '</div></div>').join('');
    }
    equipment();
    form.onchange = e => {
      if (['topology','experience'].includes(e.target.name)) equipment();
      const field = form.elements.reinforce;
      field.parentElement.hidden = !['USB','Analog'].includes(form.elements.microphone.value);
      if (field.parentElement.hidden) field.checked = false;
    };
  }

  async function begin(phase) {
    const fields = new FormData(root.querySelector('form'));
    const three = fields.get('topology') === 'Three-Way';
    const equipment = Array.from({ length: three ? 3 : 2 }, (_, i) => ({
      scheduler: fields.get('scheduler' + i), speakers: fields.get('audio' + i),
    }));
    const lab = await startLab({ three, teams: fields.get('experience') !== 'Cisco Rooms', equipment, workflow: fields.get('workflow'),
      displays: fields.get('displays') === 'Dual Display' ? 2 : 1, automation: fields.get('automation'),
      microphone: fields.get('microphone'), reinforcement: fields.has('reinforce') });
    if (phase === 'microphone') lab.roomState.fault = 'microphone';
    launch(lab.run, { overview: phase === 'report' });
  }

  root.addEventListener('click', event => {
    const id = event.target.closest('button')?.dataset.action;
    if (!id) return;
    void open(id === 'demo' ? 'report' : 'validation');
  });

  async function open(phase) {
    if (root.inert) return;
    root.inert = true;
    try { await begin(phase); }
    catch (error) {
      const notice = document.createElement('p');
      notice.className = 'status';
      notice.setAttribute('role', 'alert');
      notice.textContent = error.message;
      root.prepend(notice);
    } finally { root.inert = false; }
  }

  return {
    show,
    shortcut(params) {
      show();
      const workflow = params.get('installer');
      if (!['Local', 'Cloud'].includes(workflow)) return;
      const fields = root.querySelector('form').elements;
      fields.workflow.value = workflow;
      if (params.get('rooms') === '3') fields.topology.value = 'Three-Way';
      if (params.get('experience') === 'mtr') fields.experience.value = 'Microsoft Teams Rooms';
      fields.topology.dispatchEvent(new Event('change', { bubbles: true }));
      const reinforcement = params.get('reinforcement');
      if (['USB', 'Analog'].includes(reinforcement)) {
        fields.microphone.value = reinforcement;
        fields.microphone.dispatchEvent(new Event('change', { bubbles: true }));
        fields.reinforce.checked = true;
      }
      void open(params.get('phase'));
    },
  };
}
