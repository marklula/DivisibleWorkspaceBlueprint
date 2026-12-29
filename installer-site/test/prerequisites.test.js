import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  prerequisiteDependency, prerequisiteProgress, prerequisites,
  removeBlockedConfirmations, supportedSwitches, switchConfigurationPaths,
} from '../src/prerequisites.js';

test('Cloud and Premise checklists preserve the registration, account and configuration order', () => {
  const cloud = prerequisites({ registration: 'cloud', topology: 'three-way', schedulerPanels: true });
  assert.deepEqual(cloud.map(({ id }) => id), [
    'wiring', 'switch-usb', 'switch-provisioning', 'cloud-template', 'registration',
    'schedulers', 'baseline', 'node-accounts', 'switch-save',
  ]);
  assert.match(cloud.find(({ id }) => id === 'registration').detail, /both Node Codecs/);
  const premise = prerequisites({ registration: 'premise', topology: 'two-way', schedulerPanels: false });
  assert.deepEqual(premise.map(({ id }) => id), [
    'wiring', 'switch-usb', 'switch-provisioning', 'registration', 'node-accounts', 'baseline', 'switch-save',
  ]);
  assert.ok([...cloud, ...premise].every(({ certification }) => typeof certification === 'string' && certification.length > 0));
});

test('checklist progress counts installer confirmations', () => {
  const items = prerequisites({ registration: 'cloud', topology: 'two-way', schedulerPanels: false });
  const confirmations = new Set(items.map(({ id }) => id));
  confirmations.delete('baseline');
  assert.deepEqual(prerequisiteProgress(items, confirmations), {
    confirmed: items.length - 1,
    total: items.length,
  });
});

test('resource links follow the topology and supported switch model', () => {
  assert.ok(supportedSwitches('two-way').some(([model]) => model === 'C9200CX-8P'));
  assert.ok(supportedSwitches('three-way').every(([model]) => model !== 'C9200CX-8P'));
  const threeWay = prerequisites({
    registration: 'premise',
    topology: 'three-way',
    schedulerPanels: true,
    switchModel: 'C9200CX-12P',
  });
  assert.match(threeWay.find(({ id }) => id === 'wiring').links[0].href, /#three-way-wiring-diagrams$/);
  assert.match(threeWay.find(({ id }) => id === 'switch-usb').links[0].href, /\/3Way\/C9200CX-12P\/ciscortr\.cfg$/);
});

test('prerequisite files point to main', () => {
  const items = prerequisites({ registration: 'cloud', topology: 'two-way', switchModel: 'C9200CX-8P' });
  const roomLinks = items.filter(({ id }) => ['wiring', 'switch-usb'].includes(id)).flatMap(({ links }) => links);
  assert.equal(roomLinks.length, 3);
  assert.ok(roomLinks.every(({ href }) => href.includes('/blob/main/')));
});

test('every supported switch template has the matching model and room VLANs', async () => {
  const paths = switchConfigurationPaths();
  assert.equal(paths.length, 19);
  await Promise.all(paths.map(async (path) => {
    const [, rooms, model, portCount] = /^switch-configs\/([23])Way\/([\w-]+-(\d+)P)\/ciscortr\.cfg$/.exec(path);
    const config = (await readFile(new URL('../../' + path, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    if (!model.startsWith('C9200CX')) {
      const provisionedModel = /^switch 1 provision ([\w-]+)$/m.exec(config)?.[1];
      assert.equal(provisionedModel, model.toLowerCase() + (model.includes('L-') ? '-4g' : ''), path);
    }
    const interfaces = [...config.matchAll(/^interface GigabitEthernet1\/0\/(\d+)\n((?: [^\n]*\n)*)/gm)];
    const ports = new Map(interfaces.map(([, number, commands]) => [Number(number), commands]));
    assert.equal(interfaces.length, Number(portCount), path);
    assert.equal(ports.size, interfaces.length, `${path} contains a duplicate access port`);
    for (let port = 1; port <= Number(portCount); port += 1) {
      const vlan = (Math.floor((port - 1) / (Number(portCount) / Number(rooms))) + 1) * 100;
      const commands = ports.get(port) ?? '';
      assert.equal(/^ switchport access vlan (\d+)$/m.exec(commands)?.[1], String(vlan), `${path} port ${port}`);
      assert.match(commands, /^ switchport mode access$/m, `${path} port ${port}`);
    }
  }));
});

test('switch-dependent confirmations stay locked until their required steps are complete', () => {
  const items = prerequisites({ registration: 'cloud', topology: 'two-way', schedulerPanels: true });
  const item = (id) => items.find((candidate) => candidate.id === id);
  const confirmed = new Set();
  assert.match(prerequisiteDependency(item('switch-usb'), items, confirmed, ''), /Select the Catalyst switch/);
  assert.equal(prerequisiteDependency(item('wiring'), items, confirmed, ''), '');
  assert.equal(prerequisiteDependency(item('switch-usb'), items, confirmed, 'C9200CX-8P'), '');
  assert.match(prerequisiteDependency(item('switch-provisioning'), items, confirmed, 'C9200CX-8P'), /Prepare the switch USB drive/);
  confirmed.add('switch-usb');
  assert.equal(prerequisiteDependency(item('switch-provisioning'), items, confirmed, 'C9200CX-8P'), '');

  const previous = new Set(items.map(({ id }) => id));
  previous.delete('switch-usb');
  removeBlockedConfirmations(items, previous, 'C9200CX-8P');
  assert.deepEqual([...previous], ['wiring', 'cloud-template']);
});
