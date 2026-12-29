import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { control } from './fixtures/native-package.js';
import { codecCredentials, deploymentScenario, switchCredentials } from '../simulator/scenario.js';
import { roomPlan } from '../src/plan.js';

const read = url => readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
const guidance = read(new URL('../../agents/skills/roomos-macro.md', import.meta.url));
const deploymentHeader = /\/\*={10,}\/\/[\s\S]*?\*\//g;
const [header] = guidance.match(deploymentHeader);

test('every RoomOS macro and embedded deployment header matches the project rule', () => {
  const directory = new URL('../../macros/', import.meta.url);
  for (const name of readdirSync(directory).filter(name => name.endsWith('.js'))) {
    const source = read(new URL(name, directory));
    assert.ok(source.startsWith(header + '\n'), name);
    for (const [block] of source.matchAll(deploymentHeader)) {
      assert.equal(block, header, name);
    }
  }
});

test('every installed macro begins with the required header, including generated modules', () => {
  const credentials = { nodes: codecCredentials, switch: switchCredentials };
  for (const topology of ['two-way', 'three-way']) {
    const room = { ...deploymentScenario(topology), macroFiles: control };
    for (const plan of roomPlan(room, credentials)) {
      for (const { name, content } of plan.macros) {
        assert.ok(content.replaceAll('\r\n', '\n').startsWith(header + '\n'), name);
      }
    }
  }
});
