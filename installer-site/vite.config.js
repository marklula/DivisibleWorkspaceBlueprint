import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, searchForWorkspaceRoot } from 'vite';
import { localInstaller, readRuntime } from './server/local-installer.mjs';
import { localWebex, validationTemplate } from './server/webex-local.mjs';

export default defineConfig(async ({ command, mode, isPreview }) => {
  const localDev = command === 'serve' && !isPreview;
  const localSettings = localDev ? loadEnv(mode, process.cwd(), ['VITE_WEBEX_', 'DWS_LOCAL_CODEC_DETAILS']) : {};
  const useLocalWebex = Boolean(localSettings.VITE_WEBEX_CLIENT_ID?.trim());
  const codecDetails = localSettings.DWS_LOCAL_CODEC_DETAILS;
  const plugins = [];
  if (useLocalWebex) plugins.push(localWebex());
  if (localDev) plugins.push(localInstaller(codecDetails));
  return {
    plugins,
    define: {
      'import.meta.env.BLUEPRINT_PACKAGE_REVISION': JSON.stringify(command === 'build' ? (await readRuntime()).revision : ''),
      'import.meta.env.BLUEPRINT_VALIDATION': JSON.stringify(validationTemplate),
      'import.meta.env.BLUEPRINT_LOCAL_WEBEX': JSON.stringify(useLocalWebex),
      'import.meta.env.BLUEPRINT_LOCAL_CODEC_DETAILS': JSON.stringify(Boolean(codecDetails)),
    },
    base: './',
    publicDir: '.generated-public',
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
