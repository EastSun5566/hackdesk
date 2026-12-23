import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { buildPlugin } from './build-plugin';
import { createPluginLogs } from './plugin-logs';
import { getPluginFileUrl } from './plugin-url';

vi.mock('electron', () => ({ app: {} }));

const ID = 'acme.hello';
const BUILD = '0d9f3a52-5c0e-4b52-9f0c-3a1f5b7a9c11';
const GONE = '11111111-5c0e-4b52-9f0c-3a1f5b7a9c11';
const now = () => new Date(2026, 0, 1, 9, 5, 7);
let folder: string;

beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'hackdesk-logs-')); });
afterEach(() => rm(folder, { recursive: true, force: true }));

it('names the place in the plugin\'s files, not in its build', async () => {
  await mkdir(join(folder, ID, 'lib'), { recursive: true });
  await writeFile(join(folder, ID, 'plugin.json'), JSON.stringify({ id: ID, version: '1.0.0', api: '1', title: 'Hello' }));
  await writeFile(join(folder, ID, 'ui.ts'), "import { helper } from './lib/helper';\nexport default () => helper(null as never);\n");
  await writeFile(join(folder, ID, 'lib/helper.ts'), 'type Note = { title: string };\n\nexport const helper = (note: Note) =>\n  note.title.length;\n');
  const code = (await buildPlugin(join(folder, ID), ID)).code!;
  await writeFile(join(folder, 'ui.js'), code);
  const line = code.split('\n').findIndex((text) => text.includes('.title.length'));
  const column = code.split('\n')[line].indexOf('note.title');

  const logs = createPluginLogs({ getCodePath: (id, build, file) => join(folder, build === BUILD && id === ID ? file : 'gone.js'), now });
  const at = (build: string) => `${getPluginFileUrl(ID, build, 'ui.js')}:${line + 1}:${column + 1}`;
  logs.add({ id: ID, level: 'error', text: `${at(BUILD)} No title. ${at(BUILD)}` });
  logs.add({ id: ID, level: 'log', text: `${at(GONE)} No title.` });
  expect(logs.read(ID)).toEqual([
    '09:05:07 error lib/helper.ts:4:3 No title. lib/helper.ts:4:3',
    `09:05:07 log   ui.js:${line + 1}:${column + 1} No title.`,
  ]);
});

it('names the place in main.ts, which runs from the disk', async () => {
  await mkdir(join(folder, ID), { recursive: true });
  await writeFile(join(folder, ID, 'plugin.json'), JSON.stringify({ id: ID, version: '1.0.0', api: '1', title: 'Hello', permissions: ['background'] }));
  await writeFile(join(folder, ID, 'main.ts'), 'type Hd = { stop: () => void };\n\nexport default (hd: Hd) => hd.stop();\n');
  const code = (await buildPlugin(join(folder, ID), ID)).mainCode!;
  await writeFile(join(folder, 'main.mjs'), code);
  const line = code.split('\n').findIndex((text) => text.includes('hd.stop()'));
  const column = code.split('\n')[line].indexOf('hd.stop()');
  const logs = createPluginLogs({ getCodePath: (_id, _build, file) => join(folder, file), now });
  for (const path of ['/home/me/.hackdesk', '/C:/Users/A%20B/.hackdesk']) {
    logs.add({ id: ID, level: 'error', text: `file://${path}/plugin-builds/${ID}/${BUILD}/main.mjs:${line + 1}:${column + 1} No` });
  }
  expect(logs.read(ID)).toEqual(['09:05:07 error main.ts:3:28 No', '09:05:07 error main.ts:3:28 No']);
});

it('keeps the last lines of each plugin, until it is removed', () => {
  const logs = createPluginLogs({ getCodePath: () => 'gone.js', now });
  logs.add({ id: 'acme.other', level: 'warn', text: 'other' });
  for (let index = 1; index <= 250; index += 1) logs.add({ id: ID, level: 'log', text: String(index) });
  expect(logs.read(ID)).toHaveLength(200);
  expect(logs.read(ID)[0]).toBe('09:05:07 log   51');
  expect(logs.read(ID).at(-1)).toBe('09:05:07 log   250');
  logs.remove(ID);
  expect(logs.read(ID)).toEqual([]);
  expect(logs.read('acme.other')).toEqual(['09:05:07 warn  other']);
});
