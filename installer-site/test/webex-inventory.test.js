import assert from 'node:assert/strict';
import test from 'node:test';

import { createWebexApi, sameWebexTarget } from '../src/webex/api.js';

function videoDevice(id, platform, overrides = {}) {
  return {
    id, displayName: id, devicePlatform: platform, serial: 'CODEC-' + id, ip: '192.0.2.10',
    connectionStatus: 'connected', type: 'roomdesk', product: 'Codec Pro', permissions: ['xapi'], ...overrides,
  };
}

test('lists online devices matching the selected Codec models and Software Experience', async (t) => {
  const cisco = videoDevice('Cisco', 'cisco', { product: 'Codec Pro G2' });
  const devices = [
    cisco,
    videoDevice('Cisco Pro', 'cisco'),
    videoDevice('Cisco EQ', 'cisco', { product: 'Cisco Room Kit EQ' }),
    videoDevice('Cisco Pro kit', 'cisco', { product: 'Cisco Room Kit Pro' }),
    videoDevice('Cisco with issues', 'cisco', { connectionStatus: 'connectedWithIssues' }),
    videoDevice('Cisco offline', 'cisco', { connectionStatus: 'offline' }),
    videoDevice('Cisco unknown status', 'cisco', { connectionStatus: '' }),
    videoDevice('Teams plural', 'microsoftTeamsRooms', { product: 'Cisco Room Kit Pro G2' }),
    videoDevice('Teams singular', 'microsoftTeamsRoom', { product: 'Codec Pro G2' }),
    videoDevice('Teams Pro', 'microsoftTeamsRooms'),
    videoDevice('Teams EQ', 'microsoftTeamsRooms', { product: 'Codec EQ', type: '' }),
    videoDevice('Teams without xAPI', 'microsoftTeamsRooms', { product: 'Codec Pro G2', permissions: [] }),
    videoDevice('Zoom', 'zoomRooms'),
    videoDevice('Zoom without management', 'zoomRooms', { permissions: [], ip: '', serial: '' }),
    videoDevice('Excluded phone', 'cisco', { product: 'Codec Pro G2', type: 'phone' }),
    videoDevice('Excluded platform', 'unknown', { product: 'Codec Pro G2' }),
  ];
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === '/webex/api/v1/devices?max=100') return Response.json({ items: devices });
    assert.equal(url, '/webex/api/v1/devices/Cisco');
    return Response.json({ ...cisco, product: 'Codec Pro' });
  });

  const api = createWebexApi({ accessToken: () => 'fixture-token' }, { local: true });
  const rolesByDevice = async (experience, models) => {
    const { devices } = await api.inventory(experience, models);
    return Object.fromEntries(devices.map(({ id, selectable }) => [id, selectable]));
  };

  assert.deepEqual(await rolesByDevice('cisco', ['Codec Pro G2', 'Codec EQ']), {
    Cisco: true,
    'Cisco EQ': true,
  });
  assert.deepEqual(await rolesByDevice('cisco', ['Codec Pro']), {
    'Cisco Pro': true,
    'Cisco Pro kit': true,
    'Cisco with issues': true,
  });
  assert.deepEqual(await rolesByDevice('mtr', ['Codec Pro G2']), {
    'Teams plural': true,
    'Teams singular': true,
  });

  const { devices: ciscoInventory } = await api.inventory('cisco', ['Codec Pro G2']);
  const selected = ciscoInventory.find(({ id }) => id === cisco.id);
  assert.equal(sameWebexTarget(await api.deviceDetails(cisco.id), selected), false);
  assert.equal(sameWebexTarget({ ...selected, softwareExperience: 'mtr' }, selected), false);
});
