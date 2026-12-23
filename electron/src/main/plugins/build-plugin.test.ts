import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PLUGIN_CONSOLES_KEY, PROVIDED_PACKAGES_KEY } from '../../../../src/lib/user-plugins';
import { buildPlugin, hasChanged, readPluginManifest } from './build-plugin';

const ID = 'acme.hello';
let root: string;
let folder: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hackdesk-build-'));
  folder = join(root, ID);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function write(files: Record<string, string>, to = folder) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(to, path)), { recursive: true });
    await writeFile(join(to, path), text);
  }
}

const manifest = (more: object = {}) => JSON.stringify({ id: ID, version: '1.2.3', api: '1', title: 'Hello', ...more });

/** Runs a build's code as a window does. */
async function load(code: string, packages: Record<string, unknown> = {}) {
  Object.assign(globalThis, { [PROVIDED_PACKAGES_KEY]: packages });
  return await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`) as { default: (hd: unknown) => unknown };
}

describe('building a plugin', () => {
  it('builds several at the same time', async () => {
    await write({ 'plugin.json': manifest(), 'ui.ts': 'export default () => "one";' });
    const built = await Promise.all([1, 2, 3].map(() => buildPlugin(folder, ID)));
    expect(built.map(({ code }) => code.includes('one'))).toEqual([true, true, true]);
  });

  it('bundles its files, with the packages HackDesk provides taken from the window', async () => {
    await write({
      'plugin.json': manifest({ permissions: ['notes.read'] }),
      'ui.tsx': `
        import React, { useState } from 'react';
        import { definePlugin } from '@hackdesk/plugin';
        import { greet } from './greet';
        import own from 'own-package';
        export default definePlugin((hd) => [greet(hd as string), <p>hi</p>, React.useState === useState, own]);`,
      'greet.ts': 'export const greet = (name: string): string => `Hello ${name}`;',
      'node_modules/own-package/index.js': 'module.exports = 42;',
      // What it says about JSX is for the author's editor.
      'tsconfig.json': '{ "compilerOptions": { "jsx": "react", "jsxFactory": "nothing" } }',
    });
    const built = await buildPlugin(folder, ID);
    expect(built.manifest).toMatchObject({ id: ID, version: '1.2.3', permissions: ['notes.read'] });
    expect(built.packages).toEqual(['@hackdesk/plugin', 'react', 'react/jsx-runtime']);
    expect(built.styles).toBeNull();
    expect(Object.keys(built.inputs).sort()).toEqual(['greet.ts', 'node_modules/own-package/index.js', 'plugin.json', 'ui.tsx']);

    const module = await load(built.code, {
      react: { useState: () => 1, default: { useState: null }, __esModule: true },
      'react/jsx-runtime': { jsx: (type: string, props: object) => ({ type, props }) },
      '@hackdesk/plugin': { definePlugin: (setup: unknown) => setup },
    });
    expect(module.default('you')).toEqual(['Hello you', { type: 'p', props: { children: 'hi' } }, false, 42]);
  });

  it('gives its code a console of its own, unless a file has one already', async () => {
    await write({
      'plugin.json': manifest(),
      'ui.ts': "import './own'; import 'package'; export default () => { console.log('ui'); (() => console.warn('ui'))(); };",
      'own.ts': "const console = { log() {} }; console.log('own'); export {};",
      'node_modules/package/index.js': "console.log('package');",
    });
    const lines: unknown[] = [];
    Object.assign(globalThis, { [PLUGIN_CONSOLES_KEY]: (id: string) => ({
      log: (text: string) => lines.push([id, 'log', text]), warn: (text: string) => lines.push([id, 'warn', text]),
    }) });
    const built = await buildPlugin(folder, ID);
    (await load(built.code)).default(null);
    expect(lines).toEqual([[ID, 'log', 'package'], [ID, 'log', 'ui'], [ID, 'warn', 'ui']]);
    expect(Object.keys(built.inputs).sort()).toEqual(['node_modules/package/index.js', 'own.ts', 'plugin.json', 'ui.ts']);
  });

  it('keeps styles apart, and images inside them', async () => {
    await write({
      'plugin.json': manifest(),
      'ui.ts': "import './ui.css'; export default () => {};",
      'ui.css': '.a { background: url(./dot.png); }',
      'dot.png': 'png',
    });
    expect((await buildPlugin(folder, ID)).styles).toContain('url(data:image/png');
  });

  it('says where each mistake is', async () => {
    await write({
      'plugin.json': manifest(),
      'ui.ts': "import './missing';\nimport 'left-pad';\nexport default () => {};",
    });
    await expect(buildPlugin(folder, ID)).rejects.toThrow([
      'ui.ts:1:8 Could not resolve "./missing"',
      'ui.ts:2:8 Could not resolve "left-pad". Install it in the plugin’s folder.',
    ].join('\n'));

    await write({ 'ui.ts': Array.from({ length: 7 }, (_, index) => `import './missing-${index}';`).join('\n') });
    await expect(buildPlugin(folder, ID)).rejects.toThrow(/missing-4"\n…and 2 more\.$/);
    await write({ 'ui.ts': 'const a = ;' });
    await expect(buildPlugin(folder, ID)).rejects.toThrow('ui.ts:1:11 Unexpected ";"');
    await rm(join(folder, 'ui.ts'));
    await expect(buildPlugin(folder, ID)).rejects.toThrow('It has no ui.tsx or ui.ts.');
  });

  it('knows when a file it was built from changes or goes, also in a folder that is a link', async () => {
    const elsewhere = join(root, 'code/hello');
    await write({ 'plugin.json': manifest(), 'ui.ts': "import '../shared'; export default () => {};", '../shared.ts': '' }, elsewhere);
    await symlink(elsewhere, folder, 'junction');
    const { inputs } = await buildPlugin(folder, ID);
    expect(await hasChanged(folder, inputs)).toBe(false);
    await write({ 'README.md': 'Not part of it' });
    expect(await hasChanged(folder, inputs)).toBe(false);
    await write({ '../shared.ts': 'export {};' }, elsewhere);
    expect(await hasChanged(folder, inputs)).toBe(true);
    await write({ '../shared.ts': '' }, elsewhere);
    await rm(join(folder, 'plugin.json'));
    expect(await hasChanged(folder, inputs)).toBe(true);
  });
});

describe('reading plugin.json', () => {
  it.each([
    ['is missing.', null],
    ['', '{ "id": '],
    ['version: ', manifest({ version: '1' })],
    ['id: acme.other must match its folder, acme.hello.', manifest({ id: 'acme.other' })],
    ['id: hackdesk. is reserved', manifest({ id: 'hackdesk.editor' })],
  ])('says what is wrong: %s', async (expected, text) => {
    await mkdir(folder, { recursive: true });
    if (text !== null) await writeFile(join(folder, 'plugin.json'), text);
    await expect(readPluginManifest(folder, ID)).rejects.toThrow(text === null ? `plugin.json ${expected}` : `plugin.json: ${expected}`);
  });
});
