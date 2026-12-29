import { parse } from 'acorn';
import { moduleBindingName } from '../../src/runtime-package.js';
import { createContext, runInContext, Script } from 'node:vm';

// Cache compiled code only. Each codec restart gets fresh bindings, globals and library state.
const compiled = new Map();

/**
 * Compile the flat, static import and export forms used by the Blueprint.
 * Keep entry declarations visible to synchronous fault injection tests. Only those
 * tests defer Core's top-level await. Package tests execute the whole entry.
 * @param {string} source
 * @param {boolean} entry
 * @param {boolean} defer
 * @returns {{imports: object[], exports: Map, script: Script}}
 */
function compile(source, entry, defer) {
  const mode = defer ? 'deferred' : entry ? 'entry' : 'library';
  if (!compiled.has(mode)) compiled.set(mode, new Map());
  const cache = compiled.get(mode);
  if (cache.has(source)) return cache.get(source);

  const { body } = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  const imports = [], exports = new Map();
  let prelude = '', code = '';
  for (const statement of body) {
    const text = source.slice(statement.start, statement.end);
    if (statement.type === 'ImportDeclaration') {
      const name = statement.source.value;
      if (name !== 'xapi' && !/^\.\/DWS_\w+$/.test(name)) throw Error('Invalid RoomOS import ' + name);
      const bindings = statement.specifiers.map(specifier => {
        if (specifier.type === 'ImportNamespaceSpecifier') throw Error('Namespace imports are unsupported');
        const key = specifier.type === 'ImportDefaultSpecifier' ? 'default' : moduleBindingName(specifier.imported);
        return { key, local: specifier.local.name };
      });
      for (const { key, local } of bindings) prelude += `const ${local} = __imports[${imports.length}][${JSON.stringify(key)}];\n`;
      imports.push({ name, bindings });
    } else if (statement.type === 'ExportDefaultDeclaration') {
      exports.set('default', '__default');
      code += 'const __default = ' + source.slice(statement.declaration.start, statement.declaration.end) + ';\n';
    } else if (statement.type === 'ExportNamedDeclaration') {
      if (statement.source) throw Error('Re-exports are unsupported');
      const declaration = statement.declaration;
      if (declaration) {
        code += source.slice(declaration.start, declaration.end) + '\n';
        for (const { id } of declaration.declarations ?? [declaration]) exports.set(moduleBindingName(id), id.name);
      }
      for (const { local, exported } of statement.specifiers) exports.set(moduleBindingName(exported), local.name);
    } else if (defer && statement.type === 'IfStatement' && statement.test.type === 'AwaitExpression' &&
        statement.test.argument.callee?.name === 'needsStartupDelay') {
      // Unit tests invoke init() themselves. Reboot and package tests always run this branch.
      continue;
    } else {
      code += text + '\n';
    }
  }
  code = prelude + code;
  if (!entry) {
    const values = [...exports].map(([key, local]) => JSON.stringify(key) + ': ' + local);
    code = '(__imports => {\n' + code + 'return {' + values.join(',') + '};\n})';
  } else if (!defer) {
    code = '(async () => {\n' + code + '})()';
  }
  const result = { imports, exports, script: new Script('"use strict";\n' + code) };
  cache.set(source, result);
  return result;
}

/**
 * Link the complete reachable graph before evaluating any file. The only external
 * module is xapi. Unit tests may supply generated records and SAM as objects.
 * @param {Map<string, string|object>} files - Saved names without extensions.
 * @param {string} entry
 * @param {object} globals
 * @param {boolean} defer - Expose entry state for unit tests without auto-starting Core.
 * @returns {{run: Function, evaluation: Promise|undefined}}
 */
export function loadEntry(files, entry, globals, defer = false) {
  const context = createContext(globals);
  const linked = new Map(), visiting = new Set();
  /** @param {string} name Saved module name. @returns {object} Linked module or injected exports. */
  function link(name) {
    if (linked.has(name)) return linked.get(name);
    if (visiting.has(name)) throw Error('Circular import ' + name);
    visiting.add(name);
    const file = files.get(name);
    if (!file) throw Error('Missing module ' + name);
    const module = typeof file === 'string' ? compile(file, name === entry, name === entry && defer) : null;
    const dependencies = (module?.imports ?? []).map(({ name: path, bindings }) => {
      const target = link(path.replace(/^\.\//, ''));
      for (const { key } of bindings) {
        if (!target.exports.has(key)) throw Error('Missing export ' + key + ' from ' + path);
      }
      return target;
    });
    const record = { module, dependencies, exports: module?.exports ?? new Set(Object.keys(file)), values: module ? null : file };
    visiting.delete(name);
    linked.set(name, record);
    return record;
  }
  link(entry);
  let evaluation;
  for (const [name, record] of linked) {
    if (!record.module) continue;
    const imports = record.dependencies.map(dependency => dependency.values);
    if (name === entry) {
      context.__imports = imports;
      evaluation = record.module.script.runInContext(context);
    } else {
      record.values = record.module.script.runInContext(context)(imports);
    }
  }
  return { run: code => runInContext(code, context), evaluation };
}
