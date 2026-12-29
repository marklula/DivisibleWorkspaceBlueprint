const privateField = /authorization|password|passphrase|token|secret|pin/i;

function safeParameters(value) {
  if (Array.isArray(value)) return value.map(safeParameters);
  if (typeof value === 'string') return /^\s*(authorization|proxy-authorization):/i.test(value)
    ? 'Authorization: [redacted]' : value;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, content]) =>
    [name, privateField.test(name) ? '[redacted]' : safeParameters(content)]));
  return value;
}

export function createCommandTrace(onChange = () => {}, { deploymentResponseDelayMs = 0 } = {}) {
  const entries = [];
  let context = { stage: 'Room Architecture' };

  async function record({ codec, host, request, parameters, body }, operation) {
    const started = performance.now();
    const entry = {
      sequence: entries.length + 1,
      time: new Date().toISOString(),
      ...context,
      codec,
      host,
      request,
      ...(parameters === undefined ? {} : { parameters: safeParameters(parameters) }),
      ...(body === undefined ? {} : { bodyBytes: new TextEncoder().encode(body).length }),
      result: 'Pending',
    };
    entries.push(entry);
    onChange(entry);
    try {
      const result = await operation();
      if (deploymentResponseDelayMs && entry.attempt && request !== 'WebSocket close') {
        await new Promise((resolve) => setTimeout(resolve, deploymentResponseDelayMs));
      }
      entry.result = result?.StatusCode === undefined ? (result === null || result === undefined ? 'No value' : 'OK')
        : 'HTTP ' + result.StatusCode;
      return result;
    } catch (error) {
      entry.result = 'Rejected';
      throw error;
    } finally {
      entry.elapsedMs = Math.round(performance.now() - started);
      onChange(entry);
    }
  }

  return {
    record,
    setStage(stage) { context = stage; },
    jsonLines: () => entries.map((entry) => JSON.stringify(entry)).join('\n') + (entries.length ? '\n' : ''),
  };
}
