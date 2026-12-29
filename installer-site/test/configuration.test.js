import assert from 'node:assert/strict';
import test from 'node:test';
import { ciscoPresenterMicrophoneOptions, presenterMicrophoneOptions } from '../src/configuration.js';

const table = { type: 'AudioMicrophone', name: 'Cisco Table Microphone Pro', serial: 'TABLE-01' };
const ceiling = { type: 'AudioMicrophone', name: 'Cisco Ceiling Microphone Pro', serial: 'CEILING-01' };
const unidentified = { type: 'AudioMicrophone', name: 'Cisco Table Microphone Pro' };

test('lists each identified Cisco microphone separately even when models share a name', () => {
  const peripherals = [table, { ...table, serial: 'TABLE-02' }, ceiling, { ...ceiling }, unidentified];
  const choices = ciscoPresenterMicrophoneOptions(peripherals);
  assert.deepEqual(choices.map(({ value, description, disabled }) => [value, description, disabled]), [
    ['ip:TABLE-01', 'TABLE-01', false],
    ['ip:TABLE-02', 'TABLE-02', false],
    ['ip:CEILING-01', 'CEILING-01', false],
    ['no-serial-0', 'Serial number unavailable', true],
  ]);
  assert.deepEqual(presenterMicrophoneOptions(peripherals), [
    ['none', 'None'],
    ['ip:TABLE-01', 'Cisco Table Microphone Pro · TABLE-01'],
    ['ip:TABLE-02', 'Cisco Table Microphone Pro · TABLE-02'],
    ['ip:CEILING-01', 'Cisco Ceiling Microphone Pro · CEILING-01'],
    ['usb', 'USB'],
    ['analog', 'Analog'],
  ]);
});

test('shows a lone Cisco microphone without letting it be assigned as the presenter', () => {
  const peripherals = [
    { type: 'AudioSpeaker', name: 'Speaker', serial: 'SPEAKER-01' },
    table,
    { ...table },
    unidentified,
  ];
  const choices = ciscoPresenterMicrophoneOptions(peripherals);
  assert.deepEqual(choices.map(({ description, disabled }) => [description, disabled]), [
    ['TABLE-01', true],
    ['Serial number unavailable', true],
  ]);
  assert.deepEqual(ciscoPresenterMicrophoneOptions(null), []);
  assert.deepEqual(presenterMicrophoneOptions(peripherals), [['none', 'None'], ['usb', 'USB'], ['analog', 'Analog']]);
});
