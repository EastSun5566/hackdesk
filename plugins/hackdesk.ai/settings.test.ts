import { describe, expect, it, vi } from 'vitest';

import { AI_PROVIDER_IDS } from './ai';
import { defaultAiSettings, openAiSettings } from './settings';

/** Storage with these values, which says when `change` changes one. */
function open(values: Record<string, unknown> = {}) {
  const stored = new Map(Object.entries(values));
  const listeners = new Set<() => void>();
  const change = (key: string, value: unknown) => {
    stored.set(key, value);
    for (const listener of listeners) listener();
  };
  const set = vi.fn(async (key: string, value: unknown) => change(key, value));
  const settings = openAiSettings({
    get: <Value,>(key: string) => stored.get(key) as Value | undefined,
    set,
    onDidChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  });
  return { settings, set, change, stored: () => Object.fromEntries(stored) };
}

const command = { id: '0b6a8f4e-2d64-4f0e-9a6c-3f1f2a1c9d10', name: 'Meeting notes', prompt: 'Turn into meeting notes', delivery: 'insert-below' as const };

describe('the AI settings', () => {
  it('have every provider off until one is turned on', () => {
    const { settings } = open();
    expect(settings.get()).toEqual(defaultAiSettings);
    for (const id of AI_PROVIDER_IDS) expect(settings.get().providers[id].enabled).toBe(false);
  });

  it('read each setting on its own, so that a damaged one takes no other with it', () => {
    const { settings } = open({
      providers: { claude: { enabled: true, model: 'haiku' }, codex: 'damaged' },
      defaultProvider: 'unknown', selectionChip: 'yes', translateLanguage: 'Japanese', customCommands: {},
    });
    expect(settings.get()).toEqual({
      ...defaultAiSettings,
      // Providers and options from after these were saved have their defaults.
      providers: { ...defaultAiSettings.providers, claude: { enabled: true, model: 'haiku', commandPath: null, ignoreApiKey: false } },
      translateLanguage: 'Japanese',
    });
  });

  it('leave out only the custom commands that are damaged, and any after the 50th', () => {
    const { settings } = open({
      customCommands: [
        command,
        { ...command, id: crypto.randomUUID(), name: '' },
        { ...command, name: 'Duplicate id' },
        { ...command, id: 'c1', name: 'Not a UUID' },
        'junk',
      ],
    });
    expect(settings.get().customCommands).toEqual([command]);
    const many = open({ customCommands: Array.from({ length: 60 }, () => ({ ...command, id: crypto.randomUUID() })) });
    expect(many.settings.get().customCommands).toHaveLength(50);
  });

  it('are the same object until one changes, wherever that was', async () => {
    const { settings, set, change } = open();
    const before = settings.get();
    expect(settings.get()).toBe(before);
    await settings.set({ translateLanguage: 'French' });
    expect(set).toHaveBeenCalledExactlyOnceWith('translateLanguage', 'French');
    expect(settings.get()).toEqual({ ...before, translateLanguage: 'French' });
    change('selectionChip', false);
    expect(settings.get().selectionChip).toBe(false);
  });

  it('go back to what they were at first', async () => {
    const { settings, stored } = open({ customCommands: [command], selectionChip: false });
    await settings.reset();
    expect(stored()).toEqual(defaultAiSettings);
  });

  it('change custom commands as they are at that time', async () => {
    const { settings, change } = open();
    settings.get();
    change('customCommands', [command]);
    const other = { ...command, id: crypto.randomUUID() };
    await settings.changeCommands((commands) => [...commands, other]);
    expect(settings.get().customCommands).toEqual([command, other]);
  });
});
