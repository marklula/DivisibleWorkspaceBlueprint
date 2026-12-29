import '../src/vendor/magnetic/token-theme-light-variables.css';
import '../src/styles.css';
import './styles.css';
import { deploymentValidationTitle, mountWorkflow } from '../src/workflow.js';
import { mountValidationLauncher } from './validation.js';
import { fixtureGuide } from './installer-fixtures.js';
import { createCodecTransport } from './codec-transport.js';
import { createCommandTrace } from './command-trace.js';
import { codecCredentials, deploymentScenario } from './scenario.js';

if (!import.meta.env.DEV || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  throw new Error('The simulator is available only on the local development server.');
}

const homeStep = document.getElementById('simulator-home-step');
const start = document.getElementById('start-simulation');
const postDeployment = document.getElementById('post-deployment');
const setup = document.getElementById('validation-setup');
const navigatorPanel = document.getElementById('simulator-navigator');
const inputs = document.querySelector('.simulator-setup');
const notice = document.getElementById('simulator-notice');
const resources = document.getElementById('simulator-resources');
const scenarios = document.getElementById('scenario');
const paceDeployment = document.getElementById('pace-deployment');
const roomSummary = document.getElementById('scenario-architecture');
const traceList = document.getElementById('trace-entries');
const traceCount = document.getElementById('trace-count');
const download = document.getElementById('save-trace');
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
const traceRows = new Map();
let trace;
let workflow;

function showScenarioArchitecture() {
  const { room, target } = deploymentScenario(scenarios.value);
  const topology = room.topology === 'three-way' ? 'Three-Way' : 'Two-Way';
  const experience = room.experience === 'mtr' ? 'Microsoft Teams Rooms Experience' : 'Cisco Rooms Experience';
  roomSummary.textContent = [topology, experience, target.model, room.switchModel, 'Single Display'].join(' · ');
}

function drawEntry(entry) {
  let row = traceRows.get(entry.sequence);
  if (!row) {
    const stickToEnd = traceList.scrollHeight - traceList.scrollTop - traceList.clientHeight < 24;
    const item = document.createElement('li');
    const context = document.createElement('p');
    const request = document.createElement('code');
    const parameters = document.createElement('code');
    const result = document.createElement('strong');
    const path = [entry.stage, entry.phase && entry.phase[0].toUpperCase() + entry.phase.slice(1),
      entry.attempt && 'Run ' + entry.attempt, entry.codec + (entry.host ? ' (' + entry.host + ')' : '')].filter(Boolean);
    context.textContent = `#${entry.sequence} · ${time.format(new Date(entry.time))} · ${path.join(' · ')}`;
    request.textContent = entry.request;
    const details = entry.parameters === undefined ? '' : JSON.stringify(entry.parameters);
    const size = entry.bodyBytes === undefined ? '' : `Body ${entry.bodyBytes} bytes`;
    parameters.textContent = [details, size].filter(Boolean).join(' · ');
    parameters.hidden = !parameters.textContent;
    item.append(context, request, parameters, result);
    traceList.append(item);
    row = { item, result };
    traceRows.set(entry.sequence, row);
    if (stickToEnd) traceList.scrollTop = traceList.scrollHeight;
    traceCount.textContent = traceRows.size + (traceRows.size === 1 ? ' request' : ' requests');
    download.disabled = false;
  }
  row.item.dataset.result = entry.result;
  row.result.textContent = entry.result + (entry.elapsedMs === undefined ? '' : ` · ${entry.elapsedMs} ms`);
}

function showSimulatorView(entry, options = {}) {
  if (entry === postDeployment) clearTrace();
  workflow = mountWorkflow({
    root: document.getElementById('simulator-workflow'),
    rail: document.getElementById('simulator-steps'),
    actions: document.getElementById('simulator-actions'),
    openResources,
    allowCloud: false,
    ...options,
    onStage(event) {
      options.onStage?.(event);
      if (event.stage === deploymentValidationTitle) {
        document.body.classList.add('simulating-validation');
        inputs.hidden = true;
        roomSummary.textContent = postDeployment.textContent;
      }
    },
    onExit(success) {
      navigatorPanel.replaceChildren();
      navigatorPanel.hidden = true;
      postDeployment.disabled = false;
      notice.hidden = !success;
      notice.textContent = success ? 'Simulated installation complete.' : '';
      showScenarioArchitecture();
      if (entry === postDeployment || document.body.classList.contains('simulating-validation')) {
        launcher.show();
        postDeployment.setAttribute('aria-expanded', 'true');
      }
      inputs.hidden = !setup.hidden;
      document.body.classList.remove('simulating-validation');
      window.scrollTo(0, 0);
      homeStep.hidden = false;
      start.disabled = false;
      scenarios.disabled = false;
      paceDeployment.disabled = false;
      (setup.hidden ? entry : postDeployment).focus();
    },
  });
  notice.hidden = true;
  setup.hidden = true;
  postDeployment.disabled = true;
  postDeployment.setAttribute('aria-expanded', 'false');
  start.disabled = true;
  scenarios.disabled = true;
  paceDeployment.disabled = true;
  homeStep.hidden = true;
  return workflow;
}

const launcher = mountValidationLauncher(setup, (run, { overview }) => {
  if (workflow?.active()) return;
  const view = showSimulatorView(postDeployment, { simulation: current => fixtureGuide(current, navigatorPanel) });
  view.preview(run, overview);
});

postDeployment.addEventListener('click', () => {
  if (setup.inert) return;
  if (setup.hidden) launcher.show();
  else setup.hidden = true;
  notice.hidden = true;
  inputs.hidden = !setup.hidden;
  postDeployment.setAttribute('aria-expanded', String(!setup.hidden));
});

function clearTrace() {
  traceRows.clear();
  traceList.replaceChildren();
  traceCount.textContent = '0 requests';
  download.disabled = true;
}

start.addEventListener('click', () => {
  inputs.hidden = false;
  clearTrace();
  const reviewed = deploymentScenario(scenarios.value);
  const { macroFiles } = reviewed;
  trace = createCommandTrace(drawEntry, { deploymentResponseDelayMs: paceDeployment.checked ? 175 : 0 });
  const connect = createCodecTransport(reviewed, trace, { scenario: scenarios.value });
  showSimulatorView(start, {
    connect,
    allowSwitchSave: true,
    loadLocalCodecDetails: async () => ({ targets: [reviewed.target, ...reviewed.settings.nodes], credentials: codecCredentials }),
    loadMacros: (signal) => trace.record({ codec: 'Installer', request: 'Load fixture macro files',
      parameters: { Files: macroFiles.map(({ name }) => name) } }, () => { signal.throwIfAborted(); return macroFiles; }),
    onStage: trace.setStage,
    simulation: run => fixtureGuide(run, navigatorPanel, connect.readMacros),
  }).start();
});

function openResources() {
  const dialog = document.createElement('dialog');
  dialog.innerHTML = '<h2>Resources</h2><p><a href="https://eurl.io/#nakTe_Vn3" target="_blank" rel="noopener">Webex community</a></p>' +
    '<p><a target="_blank" rel="noopener" href="https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint/blob/main/EndUserGuide.pdf">EndUserGuide.pdf</a></p>' +
    '<form method="dialog"><button>Close</button></form>';
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}
resources.addEventListener('click', openResources);

download.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([trace.jsonLines()], { type: 'application/x-ndjson' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'deployment-command-log.jsonl';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

scenarios.addEventListener('change', showScenarioArchitecture);
showScenarioArchitecture();

const params = new URLSearchParams(location.search);
if (params.has('validation') || params.has('installer')) {
  inputs.hidden = true;
  postDeployment.setAttribute('aria-expanded', 'true');
  launcher.shortcut(params);
  history.replaceState(null, '', location.pathname);
}

window.addEventListener('pagehide', () => workflow?.end());
