import './vendor/magnetic/token-theme-light-variables.css';
import './styles.css';
import { createWebexSession } from './webex/oauth.js';

const byId = id => document.getElementById(id);
const form = document.querySelector('form');
const login = byId('login');
const logout = byId('logout');
const count = byId('count');
const status = byId('status');
const results = byId('results');
const json = results.querySelector('pre');
const roles = ['Primary', 'Node 1', 'Node 2'];
const selects = roles.map(role => {
  const label = document.createElement('label');
  const select = document.createElement('select');
  select.required = true;
  label.append(role, select);
  byId('roles').append(label);
  return select;
});
let inventory, controller;

const session = createWebexSession(import.meta.env.VITE_WEBEX_CLIENT_ID, disconnect, { qualification: true });
if (session.configured && import.meta.env.BLUEPRINT_LOCAL_WEBEX) login.disabled = false;
else message('Open the configured localhost installer to use Webex qualification.', true);

function message(text, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function clearResults() {
  results.hidden = true;
  results.querySelector('table').replaceChildren();
  json.textContent = '';
}

function disconnect(reason) {
  controller?.abort();
  controller = inventory = undefined;
  session.clear();
  clearResults();
  for (const select of selects) select.replaceChildren();
  byId('organization').textContent = 'Webex Sign-In';
  form.hidden = logout.hidden = true;
  login.hidden = login.disabled = false;
  message(reason || 'Disconnected.', Boolean(reason));
}

function updateForm(busy = false) {
  count.disabled = busy;
  for (const [index, select] of selects.entries()) {
    select.parentElement.hidden = index >= Number(count.value);
    select.disabled = busy || select.parentElement.hidden;
    if (select.parentElement.hidden) select.value = '';
  }
  form.querySelector('button').disabled = busy;
}

async function request(input, signal) {
  const token = session.accessToken();
  if (!token) throw Error();
  const response = await fetch('/__local/qualification', {
    method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw Error('', { cause: response.status });
  const data = await response.json();
  signal.throwIfAborted();
  return data;
}

function failure(error) {
  return ({
    401: 'Webex access expired. Sign in again.',
    403: 'Check your Webex organization and permissions.',
    409: 'A selected codec changed. Disconnect and check the inventory again.',
    429: 'Webex is limiting requests. Wait before trying again.',
  })[error.cause] || 'Unable to read Webex data. Check access and try again.';
}

login.onclick = async () => {
  const { signal } = controller = new AbortController();
  login.disabled = true;
  logout.hidden = false;
  message('Waiting for Webex Sign-In…');
  try {
    await session.signIn();
    message('Reading the Webex inventory…');
    inventory = await request({}, signal);
    byId('organization').textContent = inventory.organization;
    login.hidden = true;
    if (!inventory.devices.length) return message('No eligible online Cisco Rooms codecs found.', true);
    for (const select of selects) {
      select.replaceChildren(new Option('Select a codec', ''));
      for (const [i, device] of inventory.devices.entries()) {
        select.add(new Option([device.name, device.model, device.serial].join(' · '), String(i)));
      }
    }
    form.hidden = false;
    updateForm();
    message('Confirm the organization, role order and serial numbers before reading.');
  } catch (error) {
    if (!signal.aborted) disconnect(session.accessToken() ? failure(error) : 'Webex Sign-In did not complete. Check popup access and try again.');
  }
};

function render(data, count) {
  const table = results.querySelector('table');
  const row = (label, values, header = false) => {
    const tr = table.insertRow();
    for (const [i, text] of [label, ...values].entries()) {
      const cell = document.createElement(header || !i ? 'th' : 'td');
      cell.textContent = text ?? 'No reading';
      tr.append(cell);
    }
  };
  row('Reading', roles.slice(0, count), true);
  const fields = { platform: 'Codec', release: 'RoomOS', identity: 'Serial match', runtime: 'Macro runtime',
    macros: 'Macro inventory', revisionMatch: 'Package revision matches', state: 'Saved state',
    stateAgreement: 'Live state agrees', peripherals: 'Tracked peripherals', cameras: 'Cameras' };
  for (const [key, label] of Object.entries(fields)) {
    row(label, roles.slice(0, count).map((_, i) => data.samples[i]?.readings[key]));
  }
  json.textContent = JSON.stringify(data, null, 2);
  results.hidden = false;
  const stopped = data.samples.length !== count || data.samples.some(({ readings }) =>
    Object.values(readings).some(value => ['throttled', 'timeout'].includes(value)) || readings.identity !== 'matched');
  message(stopped ? 'Sampling stopped early. Review the readings before retrying.' :
    'Sampling finished. Review all readings for unavailable signals and mismatches.', stopped);
}

form.onchange = () => {
  clearResults();
  updateForm();
  message('');
};
form.onsubmit = async event => {
  event.preventDefault();
  const targets = selects.slice(0, Number(count.value)).map(select => {
    const { id, serial } = inventory.devices[select.value];
    return { id, serial };
  });
  if (new Set(targets.map(t => t.serial)).size !== targets.length) return message('Select a different codec for each role.', true);
  clearResults();
  updateForm(true);
  message('Reading the installed codecs through Webex. Disconnect to cancel.');
  const { signal } = controller;
  try {
    render(await request({ orgId: inventory.orgId, targets }, signal), targets.length);
  } catch (error) {
    if (signal.aborted) return;
    if (error.cause === 401) disconnect(failure(error));
    else message(failure(error), true);
  } finally {
    if (!signal.aborted) updateForm();
  }
};
byId('download').onclick = () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([json.textContent], { type: 'application/json' }));
  link.download = 'webex-qualification-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
logout.onclick = () => disconnect();
window.addEventListener('pagehide', () => disconnect());
