import { readFileSync } from 'node:fs';

export const manifest = JSON.parse(readFileSync(new URL('../../../macros/manifest.json', import.meta.url), 'utf8'));
export const control = manifest.files.map(({ file: name, role: scope }) => ({
  name, manifest, scope, revision: '1'.repeat(40),
  source: readFileSync(new URL('../../../macros/' + name, import.meta.url), 'utf8'),
}));

/**
 * @returns {object[]} Independent release for fault injection. Reverse the libraries
 * so staging must resolve the graph regardless of file order.
 */
export function modularPackage() {
  const release = structuredClone(manifest);
  // Keep Core first and Node last for the entry-specific fault fixtures.
  const files = [control[0], ...control.slice(1, -1).reverse(), control.at(-1)];
  release.files = files.map(file => release.files.find(item => item.file === file.name));
  return files.map(file => ({ ...file, manifest: release, revision: '2'.repeat(40) }));
}
