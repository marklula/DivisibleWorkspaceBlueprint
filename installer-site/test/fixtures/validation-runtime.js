import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { validationTemplate } from '../../scripts/runtime-inputs.mjs';
import { validationCommands } from '../../src/webex/validation.js';

// Execute the actual generated helper with a simulated device-local xAPI.
// The cloud only gets macro lifecycle commands and the masked Message.Send.
export function validationRuntime(http, { needsRestart = false, audio, publish, inventory, remove, log = () => {}, warn = assert.fail } = {}) {
  const records = new Map();
  const calls = [];
  const events = new Map();
  const timers = new Map();
  const key = (id, name) => id + '/' + name;
  const ok = { status: 'OK' };

  async function launch(id, name) {
    const macro = records.get(key(id, name));
    const xapi = {
      Config: { Audio: { ConnectorSetup: audio } },
      Status: { SystemUnit: {
        ProductPlatform: { get: async () => audio.platform },
        State: { NumberOfActiveCalls: { get: async () => audio.calls } },
      } },
      Command: {
        HttpClient: {
          Get: args => http(id, 'Get', args),
          Post: (args, body) => http(id, 'Post', args, body),
        },
        Macros: { Macro: {
          Save: (args, body) => command(id, 'Macros.Macro.Save', args, undefined, body),
          Remove: args => remove?.(args.Name) ?? command(id, 'Macros.Macro.Remove', args),
          Get: args => inventory?.() ?? command(id, 'Macros.Macro.Get', args),
        } },
      },
      Event: { Message: { Send: { Text: { on(listener) {
        events.set(id, listener);
        return () => events.delete(id);
      } } } } },
    };
    await runInNewContext(macro.Content.replace("import xapi from 'xapi';", ''), {
      xapi, setTimeout: handler => timers.set(id, handler), console: { log, warn },
    });
  }

  async function command(id, path, args, signal, body) {
    signal?.throwIfAborted();
    calls.push({ id, path, args, body });
    const Name = args?.Name;
    const selected = key(id, Name);
    switch (path) {
      case 'Macros.Macro.Save':
        if (publish && Name.endsWith('_Result')) {
          const response = await publish(JSON.parse(body.slice(3)));
          if (response) return response;
        }
        if (args.Overwrite === 'False') assert.equal(records.has(selected), false);
        records.set(selected, { Name, Content: body, Active: 'False' });
        break;
      case 'Macros.Macro.Get':
        if (Name) return { Macro: records.get(selected) };
        return records.size ? { Macro: [...records].filter(([k]) => k.startsWith(id + '/')).map(([, record]) => ({ Name: record.Name, Active: record.Active })) } : {};
      case 'Macros.Macro.Activate':
        records.get(selected).Active = 'True';
        if (!needsRestart) await launch(id, Name);
        break;
      case 'Macros.Runtime.Restart':
        for (const [k, record] of records) {
          if (k.startsWith(id + '/') && record.Active === 'True') await launch(id, record.Name);
        }
        break;
      case 'Macros.Macro.Deactivate':
        events.delete(id);
        records.get(selected).Active = 'False';
        break;
      case 'Macros.Macro.Remove':
        records.delete(selected);
        break;
      case 'Message.Send':
        await events.get(id)(args.Text);
        break;
      default:
        assert.fail('Unexpected cloud command ' + path);
    }
    return ok;
  }

  return {
    records, calls, timers, events, command, validationTemplate,
    status: async () => ({ SystemUnit: { State: { NumberOfActiveCalls: 0 } } }),
    commandSchema: async () => Object.fromEntries(validationCommands.map(name => [name, {}])),
    configuration: async (_id, key) => key === 'HttpClient.AllowInsecureHTTPS' ? 'True' : 'On',
  };
}
