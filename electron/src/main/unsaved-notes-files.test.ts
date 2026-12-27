import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { KeptNote } from '../../../src/core/documents/unsaved-notes';
import { renameOver } from '../../../src/lib/rename-over';
import { createUnsavedNotesFiles } from './unsaved-notes-files';

vi.mock('../../../src/lib/rename-over', { spy: true });

let folder: string;
let notes: Map<string, Omit<KeptNote, 'id'>>;
const onFailed = vi.fn();
const log = vi.fn();

beforeEach(async () => {
  folder = join(await mkdtemp(join(tmpdir(), 'hackdesk-unsaved-notes-')), 'unsaved-notes');
  notes = new Map();
  vi.clearAllMocks();
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(join(folder, '..'), { recursive: true, force: true });
});

const start = () => createUnsavedNotesFiles({ folder, read: (id) => notes.get(id) ?? null, onFailed, log });
const note = (text: string) => ({ key: 'note', text, details: { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' } });
const onDisk = async () => Object.fromEntries(await Promise.all((await readdir(folder)).sort().map(async (name) => (
  [name, (JSON.parse(await readFile(join(folder, name), 'utf8')) as KeptNote).text]
))));
/** A file can't take the place of a folder. */
const block = (id: string) => mkdir(join(folder, `${id}.json`, 'blocked'), { recursive: true });
const unblock = (id: string) => rm(join(folder, `${id}.json`), { recursive: true });

/** Writes, and waits before the last step until `release`. */
async function writeSlowly(files: ReturnType<typeof start>) {
  let release = () => {};
  vi.mocked(renameOver).mockImplementationOnce(async (from, to) => {
    await new Promise<void>((resolve) => { release = resolve; });
    await rename(from, to);
  });
  const flushed = files.flush();
  await vi.waitFor(() => expect(renameOver).toHaveBeenCalled());
  return { flushed, release: () => release() };
}

describe('the files of unsaved notes', () => {
  it('has each note on disk, and there after a restart, until it is saved', async () => {
    const files = start();
    expect(files.load()).toEqual([]);
    notes.set('a', note('One'));
    notes.set('b', { key: 'other', text: 'Two', details: { title: 'Other' } });
    files.change('a');
    files.change('b');
    expect(await files.flush()).toBe(true);
    if (process.platform !== 'win32') expect((await stat(join(folder, 'a.json'))).mode & 0o777).toBe(0o600);
    expect(start().load()).toEqual([{ id: 'a', ...note('One') }, { id: 'b', key: 'other', text: 'Two', details: { title: 'Other' } }]);
    notes.delete('a');
    files.change('a');
    expect(await files.flush()).toBe(true);
    expect(await onDisk()).toEqual({ 'b.json': 'Two' });
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('writes while someone types without a pause', async () => {
    const files = start();
    const began = Date.now();
    let written = '';
    for (let text = 'x'; !written && Date.now() - began < 5000; text += 'x') {
      notes.set('a', note(text));
      files.change('a');
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      written = await onDisk().then((texts) => String(texts['a.json'] ?? ''), () => '');
    }
    expect(written).toMatch(/^x+$/);
    expect(Date.now() - began).toBeGreaterThanOrEqual(400);
    // What was typed since gets its turn, too.
    const last = notes.get('a')!.text;
    await vi.waitFor(async () => expect(await onDisk()).toEqual({ 'a.json': last }), { timeout: 5000 });
  });

  it('tells which note could not be written, and keeps the file its text may have come from', async () => {
    const files = start();
    notes.set('a', note('One'));
    files.change('a');
    await files.flush();
    await block('b');
    notes.delete('a');
    notes.set('b', note('One'));
    files.change('b');
    files.change('a');
    expect(await files.flush()).toBe(false);
    expect(onFailed.mock.calls).toEqual([[['b']]]);
    expect((await readdir(folder)).sort()).toEqual(['a.json', 'b.json']);
    expect(await files.flush()).toBe(false);
    expect([onFailed, log].map((called) => called.mock.calls.length)).toEqual([1, 1]);
    await unblock('b');
    expect(await files.flush()).toBe(true);
    expect(onFailed.mock.lastCall).toEqual([[]]);
    expect(await onDisk()).toEqual({ 'b.json': 'One' });
  });

  it('puts a damaged file aside and reads the others', async () => {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'a.json'), '{"version":1,');
    await writeFile(join(folder, 'b.json'), JSON.stringify({ version: 1, ...note('Two') }));
    await writeFile(join(folder, 'c.json'), JSON.stringify({ version: 1, key: 'c', text: 3, details: {} }));
    await writeFile(join(folder, 'b.json.tmp-1'), 'unfinished');
    expect(start().load()).toEqual([{ id: 'b', ...note('Two') }]);
    expect((await readdir(folder)).sort()).toEqual(['a.damaged', 'b.json', 'c.damaged']);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('keeps what agents changed, and the text without it when it makes no sense', async () => {
    await mkdir(folder, { recursive: true });
    const agent = { edits: [{ from: 0, to: 3, before: 'Two' }], opened: true };
    const write = (name: string, saved: unknown) => writeFile(join(folder, `${name}.json`), JSON.stringify({ version: 1, ...note('One'), agent: saved }));
    await write('a', agent);
    await write('b', { edits: 'none' });
    await write('c', { ...agent, edits: [{ from: 0, to: 30, before: '' }] });
    expect(start().load()).toEqual([{ id: 'a', ...note('One'), agent }, { id: 'b', ...note('One') }, { id: 'c', ...note('One') }]);
  });

  it.each(['on its own', 'when everything is to be written now'])('writes what was typed during a write %s', async (how) => {
    const files = start();
    notes.set('a', note('One'));
    files.change('a');
    const { flushed, release } = await writeSlowly(files);
    notes.set('a', note('One two'));
    files.change('a');
    if (how === 'on its own') {
      release();
      await flushed;
      await vi.waitFor(async () => expect(await onDisk()).toEqual({ 'a.json': 'One two' }), { timeout: 5000 });
    } else {
      const again = files.flush();
      release();
      expect(await again).toBe(true);
      expect(await onDisk()).toEqual({ 'a.json': 'One two' });
    }
  });

  it.each([0, 1])('is not undone by a write that began as HackDesk quit, with %i files made', async (made) => {
    const files = start();
    await mkdir(folder, { recursive: true });
    notes.set('a', note('One'.repeat(1_000_000)));
    files.change('a');
    const flushed = files.flush();
    if (made === 1) {
      // It still writes to it.
      await vi.waitFor(async () => expect(await readdir(folder)).toHaveLength(1), { interval: 0 });
    } else {
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    }
    notes.set('a', note('One two'));
    files.change('a');
    files.dispose();
    await flushed;
    expect(await onDisk()).toEqual({ 'a.json': 'One two' });
  });

  it('writes the last text as HackDesk quits, also over a write that has not ended', async () => {
    const files = start();
    notes.set('a', note('One'));
    files.change('a');
    const { flushed, release } = await writeSlowly(files);
    notes.set('a', note('One two'));
    notes.set('b', note('Other'));
    files.change('a');
    files.change('b');
    files.dispose();
    expect(await onDisk()).toEqual({ 'a.json': 'One two', 'b.json': 'Other' });
    release();
    await flushed;
    expect(await onDisk()).toEqual({ 'a.json': 'One two', 'b.json': 'Other' });
  });
});
