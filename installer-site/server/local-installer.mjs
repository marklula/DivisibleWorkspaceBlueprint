import { readFile } from 'node:fs/promises';
import { localPackageRevision, readPackage, runtimeSnapshot } from '../src/macro-source.js';

const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * @param {URL} [directory] Macros directory for the installer checkout.
 * @returns {Promise<object>} Verified package and revision.
 */
export async function readRuntime(directory = new URL('../../macros/', import.meta.url)) {
  const snapshot = await readPackage(name => readFile(new URL(name, directory)));
  const revision = await localPackageRevision(snapshot);
  runtimeSnapshot(snapshot, revision);
  return { ...snapshot, revision };
}

/**
 * @param {string} [codecDetails] Optional local sign-in data, served separately.
 * @param {URL} [directory] Server-owned location independent of the request path.
 * @returns {object} Loopback-only Vite plugin.
 */
export function localInstaller(codecDetails, directory) {
  return {
    name: 'blueprint-local-installer',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const macros = request.url === '/__local/macros';
        if (!macros && !(codecDetails && request.url === '/__local/sign-in')) return next();

        const { localPort, remoteAddress } = request.socket;
        const { host, origin, 'sec-fetch-site': fetchSite } = request.headers;
        const localHost = ['localhost', '127.0.0.1', '[::1]'].some((address) => host === `${address}:${localPort}`);
        if (request.method !== 'GET' || !loopbackAddresses.has(remoteAddress) || !localHost ||
            fetchSite !== 'same-origin' || (origin && origin !== `http://${host}`)) {
          response.writeHead(403).end();
          return;
        }
        let body;
        try {
          body = macros ? JSON.stringify(await readRuntime(directory)) : codecDetails;
        } catch {
          response.writeHead(500).end();
          return;
        }
        response.writeHead(200, {
          'Cache-Control': 'no-store',
          'Content-Type': 'application/json',
          'X-Content-Type-Options': 'nosniff',
        }).end(body);
      });
    },
  };
}
