import { expect, it, vi } from 'vitest';

import { openDictationSettings } from './settings';

function open(stored: Record<string, unknown>) {
  const listeners = new Set<() => void>();
  return openDictationSettings({
    get: <Value,>(key: string) => stored[key] as Value | undefined,
    set: vi.fn(async (key: string, value: unknown) => {
      stored[key] = value;
      for (const listener of listeners) listener();
    }),
    onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
}

it('is off, in the language of the system, until the user says otherwise', async () => {
  const settings = open({});
  expect(settings.get()).toEqual({ enabled: false, locale: null });
  expect(settings.get()).toBe(settings.get());
  await settings.set({ enabled: true });
  await settings.set({ locale: 'zh-TW' });
  expect(settings.get()).toEqual({ enabled: true, locale: 'zh-TW' });
  await settings.reset();
  expect(settings.get()).toEqual({ enabled: false, locale: null });
});

it.each([
  [{ enabled: 'yes', locale: 'zh-TW' }, { enabled: false, locale: 'zh-TW' }],
  [{ enabled: true, locale: '--help' }, { enabled: true, locale: null }],
  [{ enabled: true, locale: `en-${'a'.repeat(8)}-${'a'.repeat(8)}-${'a'.repeat(8)}-${'a'.repeat(8)}` }, { enabled: true, locale: null }],
])('uses the default for what is damaged: %j', (stored, settings) => {
  expect(open(stored).get()).toEqual(settings);
});
