import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { version } from 'esbuild';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { checkPlugin } from './check-plugin';
import * as uiApi from '../../../../src/core/plugin-api';
import * as mainApi from '../../../../src/core/plugin-main-api';
import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import { createPlugins } from '../../../../src/core/plugins';
import { pluginServices } from '../../../../src/core/plugins.test-utils';
import { createPluginThread } from '../../plugin-host/plugin-thread';
import { PROVIDED_PACKAGES } from '../../../../src/lib/user-plugins';
import { buildPluginTools } from '../../../../scripts/plugin-tools';

const root = resolve(import.meta.dirname, '../../../..');
const extension = process.platform === 'win32' ? '.exe' : '';
let output: string;
const tools = () => ({
  esbuild: join(output, 'esbuild', `esbuild${extension}`),
  typescript: join(output, 'typescript', `tsc${extension}`),
  types: join(output, 'plugin-types'),
});

beforeAll(async () => {
  output = await mkdtemp(join(tmpdir(), 'hackdesk-plugin-tools-'));
  await buildPluginTools(output);
}, 60_000);
afterAll(() => rm(output, { recursive: true, force: true, maxRetries: 10 }));

const versionOf = (program: string) => execFileSync(program, ['--version'], { encoding: 'utf8' }).trim();

it('has the programs plugins are built and checked with, for this computer', async () => {
  expect(versionOf(tools().esbuild)).toBe(version);
  const typescript = JSON.parse(await readFile(join(root, 'node_modules/typescript/package.json'), 'utf8')) as { version: string };
  expect(versionOf(tools().typescript)).toBe(`Version ${typescript.version}`);
});

it('has types for everything a plugin can import, complete and without the rest of HackDesk', async () => {
  const file = join(output, 'all.ts');
  await writeFile(file, [...PROVIDED_PACKAGES, '@hackdesk/plugin/editor'].map((name, index) => `export type P${index} = typeof import('${name}');`).join('\n'));
  await writeFile(join(output, 'tsconfig.json'), JSON.stringify({
    extends: './plugin-types/tsconfig.json', compilerOptions: { skipLibCheck: false }, files: ['all.ts'],
  }));
  const listed = execFileSync(tools().typescript, ['-p', output, '--listFiles', '--pretty', 'false'], { encoding: 'utf8' });
  const files = listed.split(/\r?\n/).filter((line) => line && !line.includes('/typescript/lib.')).map((line) => line.slice(line.lastIndexOf('/plugin-types/') + 14));
  expect(files.filter((path) => path.startsWith('hackdesk/')).sort()).toMatchInlineSnapshot(`
    [
      "hackdesk/assets.d.ts",
      "hackdesk/plugins/hackdesk.editor/api.d.ts",
      "hackdesk/src/core/documents/minimal-change.d.ts",
      "hackdesk/src/core/plugin-api.d.ts",
      "hackdesk/src/lib/count-words.d.ts",
      "hackdesk/src/lib/front-matter.d.ts",
      "hackdesk/src/lib/fuzzy-search.d.ts",
    ]
  `);
  expect(files.filter((path) => path.includes('node_modules'))).toEqual([]);
});

/** The code blocks in a guide that are a whole `ui.tsx`. */
async function readExamples(guide: string) {
  const text = (await readFile(join(root, guide), 'utf8')).replaceAll('\r\n', '\n');
  return [...text.matchAll(/^```(tsx?)\n([\s\S]*?)^```$/gm)].map(([, language, code]) => ({ entry: language === 'tsx' ? 'ui.tsx' : 'main.ts', code }));
}

it('finds no errors in the examples of the guides', async () => {
  const examples = [...await readExamples('docs/plugin-api.md'), ...await readExamples('docs/plugins.md')];
  expect(examples.length).toBeGreaterThan(8);
  expect(examples.filter(({ entry }) => entry === 'main.ts')).toHaveLength(7);
  await Promise.all(examples.map(async ({ entry, code }, index) => {
    const id = `test.example-${index}`;
    const folder = join(output, id);
    await mkdir(folder);
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({ id, version: '0.1.0', api: '1', title: 'Example', permissions: ['background'] }));
    await writeFile(join(folder, entry), code);
    await expect(checkPlugin(folder, id, tools()), code).resolves.toBeUndefined();
  }));
});

const samples = join(root, 'scripts/fixtures/plugin-api-v1');
const readSampleIds = async () => (await readdir(samples)).filter((name) => name.startsWith('sample.'));

it('still takes the plugins written for v1', async () => {
  const ids = await readSampleIds();
  expect(ids).toHaveLength(3);
  await Promise.all(ids.map(async (id) => {
    await expect(checkPlugin(join(samples, id), id, tools()), id).resolves.toBeUndefined();
  }));
});

/** The names of the functions on `hd`, such as `notes.list`. */
function listFunctions(value: object, path = ''): string[] {
  // Reading `proposed` fails outside a built-in plugin.
  return Object.keys(value).filter((name) => name !== 'proposed').flatMap((name) => {
    const part = (value as Record<string, unknown>)[name];
    return typeof part === 'function' ? [`${path}${name}`] : listFunctions(part as object, `${path}${name}.`);
  });
}

it('has a plugin for v1 that uses each part of the API', async () => {
  const manifest = { id: 'acme.a', version: '1.0.0', api: '1', title: 'A', activation: ['startup'] };
  let ui!: object;
  const plugins = createPlugins(pluginServices);
  plugins.add([{ folder: manifest.id, manifest, builtIn: false, load: async () => ({ default: (hd: object) => { ui = hd; } }) }]);
  await plugins.start(manifest.id);
  let main!: object;
  await createPluginThread({ id: manifest.id, url: '', manifest: parsePluginManifest(manifest, { builtIn: false }), data: { settings: {}, storage: {} }, path: null }, {
    send: () => undefined,
    importCode: async () => ({ default: (hd: object) => { main = hd; } }),
  }).start();

  const ids = await readSampleIds();
  const read = async (names: string[]) => (await Promise.all(ids.flatMap((id) => names.map((name) => readFile(join(samples, id, name), 'utf8').catch(() => ''))))).join('\n');
  const unused = async (hd: object, api: object, types: string, code: string) => [
    ...listFunctions(hd).map((name) => `hd.${name}`),
    ...Object.keys(api),
    ...[...(await readFile(join(root, 'src/core', types), 'utf8')).matchAll(/^export type (?:(\w+)\b|\{ (.*) \})/gm)].flatMap(([, one, more]) => one ?? more.split(', ')),
  ].filter((name) => !new RegExp(`(?<![\\w.])${name.replaceAll('.', '\\.')}\\b`).test(code));
  // Add a plugin that uses it to scripts/fixtures/plugin-api-v1.
  expect(await unused(ui, uiApi, 'plugin-api.ts', await read(['ui.ts', 'ui.tsx']))).toEqual([]);
  expect(await unused(main, mainApi, 'plugin-main-api.ts', await read(['main.ts']))).toEqual([]);

  const contributed = await Promise.all(ids.map(async (id) => parsePluginManifest(JSON.parse(await readFile(join(samples, id, 'plugin.json'), 'utf8')), { builtIn: false }).contributes));
  const missing = Object.keys(contributed[0]).filter((kind) => contributed.every((contributes) => Object.keys(contributes[kind as keyof typeof contributes]).length === 0));
  // Only built-in plugins can have these.
  expect(missing).toEqual(['editors', 'popups']);
});

it('comes with the guide', async () => {
  expect(await readdir(tools().types)).toEqual(expect.arrayContaining(['README.md', 'version.txt', 'tsconfig.json']));
});
