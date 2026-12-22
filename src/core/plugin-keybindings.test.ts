import { describe, expect, it } from 'vitest';

import { resolvePluginShortcuts } from './plugin-keybindings';

const base = {
  commandIds: ['acme.a.run', 'acme.b.run'],
  keybindings: [
    { command: 'acme.a.run', key: 'mod+shift+y' },
    { command: 'acme.b.run', key: 'mod+shift+u' },
  ],
  overrides: {},
  takenShortcuts: ['mod+k', 'mod+p'],
  platform: 'darwin',
};

describe('plugin shortcuts', () => {
  it('uses each plugin\'s default key', () => {
    expect(resolvePluginShortcuts(base)).toEqual(new Map([['acme.a.run', 'mod+shift+y'], ['acme.b.run', 'mod+shift+u']]));
  });

  it('lets a default yield to a HackDesk action, a key the user saved, or an earlier plugin', () => {
    expect(resolvePluginShortcuts({ ...base, takenShortcuts: ['mod+shift+y'] }))
      .toEqual(new Map([['acme.b.run', 'mod+shift+u']]));
    expect(resolvePluginShortcuts({ ...base, overrides: { 'acme.b.run': 'mod+shift+y' } }))
      .toEqual(new Map([['acme.b.run', 'mod+shift+y']]));
    expect(resolvePluginShortcuts({ ...base, keybindings: [...base.keybindings, { command: 'acme.b.run', key: 'mod+shift+y' }] }))
      .toEqual(new Map([['acme.a.run', 'mod+shift+y'], ['acme.b.run', 'mod+shift+u']]));
    // mod is ⌘ on macOS, so cmd+shift+y there is the same key.
    expect(resolvePluginShortcuts({ ...base, takenShortcuts: ['cmd+shift+y'] }).has('acme.a.run')).toBe(false);
  });

  it('gives a key the user assigned twice to one command, and never one a HackDesk action has', () => {
    expect(resolvePluginShortcuts({ ...base, overrides: { 'acme.a.run': 'mod+shift+o', 'acme.b.run': 'mod+shift+o' } }))
      .toEqual(new Map([['acme.a.run', 'mod+shift+o']]));
    expect(resolvePluginShortcuts({ ...base, overrides: { 'acme.a.run': 'mod+k' } }))
      .toEqual(new Map([['acme.b.run', 'mod+shift+u']]));
  });

  it('lets the user turn a plugin key off, and ignores keys saved for commands that are gone', () => {
    expect(resolvePluginShortcuts({ ...base, overrides: { 'acme.a.run': 'none', 'acme.gone.run': 'mod+shift+u' } }))
      .toEqual(new Map([['acme.b.run', 'mod+shift+u']]));
  });
});
