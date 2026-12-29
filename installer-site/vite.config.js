import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, searchForWorkspaceRoot } from 'vite';
import { readRuntime, validationTemplate } from './scripts/runtime-inputs.mjs';

const installerUrl = 'https://devicescoe.github.io/DivisibleWorkspaceBlueprint/';

export function officialRevision(env) {
  if (env.GITHUB_ACTIONS === 'true' && (env.GITHUB_REPOSITORY !== 'DevicesCoe/DivisibleWorkspaceBlueprint' ||
      env.GITHUB_REF !== 'refs/heads/main')) throw Error('Official builds require upstream main.');
  if (!/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '')) throw Error('Expected a full GITHUB_SHA for the official build.');
  if (env.VITE_INSTALLER_URL !== installerUrl) throw Error('Check the official INSTALLER_URL.');
  if (!env.VITE_WEBEX_CLIENT_ID?.trim()) throw Error('Set WEBEX_CLIENT_ID for the official build.');
  return env.GITHUB_SHA;
}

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
  const official = command === 'build' && mode === 'official';
  const revision = official ? officialRevision(process.env) : '';
  return {
    plugins,
    define: {
      'import.meta.env.BLUEPRINT_BUILD_SHA': JSON.stringify(revision),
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
