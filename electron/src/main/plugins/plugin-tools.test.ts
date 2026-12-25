import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { version } from 'esbuild';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { checkPlugin } from './check-plugin';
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
  expect(examples.filter(({ entry }) => entry === 'main.ts')).toHaveLength(6);
  await Promise.all(examples.map(async ({ entry, code }, index) => {
    const id = `test.example-${index}`;
    const folder = join(output, id);
    await mkdir(folder);
    await writeFile(join(folder, 'plugin.json'), JSON.stringify({ id, version: '0.1.0', api: '1', title: 'Example', permissions: ['background'] }));
    await writeFile(join(folder, entry), code);
    await expect(checkPlugin(folder, id, tools()), code).resolves.toBeUndefined();
  }));
});

it('comes with the guide', async () => {
  expect(await readdir(tools().types)).toEqual(expect.arrayContaining(['README.md', 'version.txt', 'tsconfig.json']));
});
