import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { PluginDataUpdate, PluginDataUpdateResult } from '@/lib/user-plugins';

import { loadPluginData, pluginData, receivePluginData } from './plugin-data';

const ID = 'acme.timer';
let answers: ((result: PluginDataUpdateResult) => void)[];
const setData = vi.fn((_update: PluginDataUpdate) => new Promise<PluginDataUpdateResult>((resolve) => { answers.push(resolve); }));

beforeEach(() => {
  answers = [];
  window.hackdeskAPI = { getRuntimeEnvironment: () => 'electron', plugins: { setData } } as unknown as typeof window.hackdeskAPI;
  loadPluginData({ [ID]: { settings: { minutes: 50 }, storage: { done: 3 } } });
});
afterEach(() => { receivePluginData({ id: ID }); delete window.hackdeskAPI; vi.clearAllMocks(); });

const done = () => pluginData.get(ID, 'storage', 'done');
const store = (value: unknown) => pluginData.set(ID, 'storage', 'done', value);
const change = (value: unknown): PluginDataUpdate => ({ id: ID, kind: 'storage', key: 'done', value });

it('gives a stored value at once, and resolves when it is kept', async () => {
  const listener = vi.fn();
  const stop = pluginData.onDidChange(ID, 'storage', listener);
  expect(done()).toBe(3);
  expect(pluginData.get(ID, 'settings', 'minutes')).toBe(50);
  const value = { today: 4, skipped: undefined };
  const stored = store(value);
  value.today = 0;
  expect(done()).toEqual({ today: 4 });
  expect(setData).toHaveBeenCalledWith(change({ today: 4 }));
  receivePluginData(change({ today: 4 }));
  answers[0]({ value: { today: 4 } });
  await stored;
  expect(listener).toHaveBeenCalledOnce();
  stop();
  receivePluginData(change(5));
  expect(done()).toBe(5);
  expect(listener).toHaveBeenCalledOnce();
});

it('ends with what the main process has when two windows change a value together', async () => {
  const first = store(4);
  const second = store(5);
  // The other window's change got there between this window's two.
  receivePluginData(change(9));
  expect(done()).toBe(5);
  answers[0]({ value: 9 });
  await first;
  expect(done()).toBe(5);
  answers[1]({ value: 5 });
  await second;
  expect(done()).toBe(5);

  const third = store(6);
  answers[2]({ value: 9 });
  await third;
  expect(done()).toBe(9);
});

it('goes back when a value cannot be stored', async () => {
  const stored = store('much too long');
  answers[0]({ value: 3, error: 'A plugin can store 1 MB at most.' });
  await expect(stored).rejects.toThrow('1 MB');
  expect(done()).toBe(3);
  await expect(store(() => undefined)).rejects.toThrow('Only JSON can be stored.');
  expect(done()).toBe(3);
});

it('forgets a plugin that was removed', () => {
  receivePluginData({ id: ID });
  expect(done()).toBeUndefined();
});
