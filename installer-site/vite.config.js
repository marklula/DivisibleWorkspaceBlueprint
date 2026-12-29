import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, searchForWorkspaceRoot } from 'vite';
import { buildSettings } from './vite.production.js';

export { officialRevision } from './vite.production.js';

export default defineConfig(async ({ command, mode, isPreview }) => {
  const localDev = command === 'serve' && !isPreview;
  const localSettings = localDev ? loadEnv(mode, process.cwd(), ['VITE_WEBEX_', 'DWS_LOCAL_CODEC_DETAILS']) : {};
  const useLocalWebex = Boolean(localSettings.VITE_WEBEX_CLIENT_ID?.trim());
  const codecDetails = localSettings.DWS_LOCAL_CODEC_DETAILS;
  const plugins = [];
  if (localDev) {
    // Resolve these only on the development server. Release trees omit server/.
    const { localInstaller } = await import(new URL('./server/local-installer.mjs', import.meta.url).href);
    plugins.push(localInstaller(codecDetails));
    if (useLocalWebex) {
      const { localWebex } = await import(new URL('./server/webex-local.mjs', import.meta.url).href);
      plugins.push(localWebex());
    }
  }
  return {
    plugins,
    ...await buildSettings({ command, mode }, useLocalWebex, codecDetails),
    optimizeDeps: { include: ['pdfjs-dist', 'pdfmake/build/pdfmake.js', 'pdfmake/build/vfs_fonts.js'] },
    server: {
      port: 5180,
      strictPort: true,
      fs: {
        allow: [
          searchForWorkspaceRoot(process.cwd()),
          fileURLToPath(new URL('../wire-diagrams/', import.meta.url)),
          fileURLToPath(new URL('../switch-configs/', import.meta.url)),
        ],
      },
    },
  };
});
