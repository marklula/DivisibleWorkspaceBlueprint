import manifest from '../../macros/manifest.json' with { type: 'json' };

const codecModel = 'Codec Pro G2';

export const codecCredentials = { username: 'simulator', password: 'fixture-only' };
export const switchCredentials = { username: 'simulator-switch', password: 'fixture-only' };

export function deploymentScenario(scenario) {
  const threeWay = scenario === 'mtr-three-way' || scenario === 'three-way' || scenario === 'node-2-startup-failed';
  const teams = scenario === 'mtr' || scenario === 'mtr-three-way';
  const experience = teams ? 'mtr' : 'cisco';
  // These sources exercise the installer’s runtime contract checks. The simulator supplies the startup logs.
  const macroFiles = [
    { name: 'DWS_Core.js', scope: 'primary', source: `import xapi from 'xapi';
import { createCommunication } from './DWS_Communication';
import { createSwitch } from './DWS_Switch';
import { createStorage } from './DWS_Storage';
import { createPeripherals } from './DWS_Peripherals';
import { createUI } from './DWS_UI';
import { createAudioRouting } from './DWS_AudioRouting';
import { createCamera } from './DWS_Camera';
import { createWorkspace } from './DWS_Workspace';
import { createNavigator } from './DWS_Navigator';
import DWS from './DWS_Config';
import state from './DWS_State';
export default {};` },
    { name: 'DWS_Communication.js', scope: 'primary', source: 'export function createCommunication() {} export function readXMLRecords() {}' },
    { name: 'DWS_Switch.js', scope: 'primary', source: 'export function createSwitch() {}' },
    { name: 'DWS_Storage.js', scope: 'primary', source: 'export function createStorage() {}' },
    { name: 'DWS_Peripherals.js', scope: 'primary', source: "import { readXMLRecords } from './DWS_Communication'; export function createPeripherals() {} export function usableInventory() {}" },
    { name: 'DWS_UI.js', scope: 'primary', source: "import images from './DWS_Images'; export function createUI() {}" },
    { name: 'DWS_AudioRouting.js', scope: 'primary', source: "import { SAM } from './DWS_Audio'; import { usableInventory } from './DWS_Peripherals'; export function createAudioRouting() {}" },
    { name: 'DWS_Camera.js', scope: 'primary', source: "export function createCamera() {}" },
    { name: 'DWS_Workspace.js', scope: 'primary', source: "export function createWorkspace() {}" },
    { name: 'DWS_Audio.js', scope: 'primary', source: "import xapi from 'xapi'; export const SAM = {};" },
    { name: 'DWS_Images.js', scope: 'primary', source: 'export default {};' },
    { name: 'DWS_Navigator.js', scope: 'shared', source: "export function createNavigator() {}" },
    { name: 'DWS_Node.js', scope: 'node', source: "import xapi from 'xapi'; import { createNavigator } from './DWS_Navigator'; import DWS_SEC from './DWS_State'; export default {};" },
  ];
  function codec(serial) {
    return {
      platform: codecModel, experience, roomOs: 'RoomOS 27.1.1', activeCalls: 0, macros: [],
      peripherals: [
        { type: 'TouchPanel', name: 'Room Navigator', role: 'Controller', model: 'TableStand', id: 'NAV-' + serial, serial: 'NAV-' + serial },
        { type: 'AudioMicrophone', name: 'Table Microphone Pro', serial: 'MIC-' + serial },
      ],
    };
  }
  const nodes = (threeWay ? [1, 2] : [1]).map((index) => ({
    host: 'node-' + index + '.example.test', serial: 'SIM-NODE' + index, model: codecModel, alias: 'Training ' + index,
  }));
  return {
    target: { host: 'primary.example.test', serial: 'SIM-PRIMARY', model: codecModel },
    room: { topology: threeWay ? 'three-way' : 'two-way', experience,
      switchModel: threeWay ? 'C9200CX-12P' : 'C9200CX-8P', displays: '1' },
    settings: { nodes, microphoneSource: 'none', automation: 'Off', reinforcement: false },
    primary: { ...codec('PRIMARY'), videoInputs: [true, true, true] },
    nodeChecks: nodes.map(({ serial }) => ({ observed: codec(serial) })),
    macroFiles: macroFiles.map(file => ({ ...file, manifest, revision: '0'.repeat(40) })),
  };
}
