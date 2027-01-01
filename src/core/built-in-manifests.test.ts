import { describe, expect, it } from 'vitest';

import { getActionsWithShortcut, getShortcutProblem } from '@/lib/electron-actions';

import { BUILT_IN_MANIFESTS, listPopupPlugins } from './built-in-manifests';

describe('built-in manifests', () => {
  it('names every plugin in plugins/, so none is missing from the menus and Settings', () => {
    const folders = Object.keys(import.meta.glob('/plugins/*/plugin.json')).map((path) => path.split('/').at(-2));
    expect(BUILT_IN_MANIFESTS.map((manifest) => manifest.id).sort()).toEqual(folders.sort());
  });

  it('knows the plugins that a popup runs', () => {
    expect([...listPopupPlugins('hackdesk.quick-hack.popup')]).toEqual(['hackdesk.quick-hack', 'hackdesk.editor']);
    expect([...listPopupPlugins('hackdesk.none.popup')]).toEqual([]);
  });

  it('gives each command a default key that Settings would take', () => {
    for (const { id, defaultKeybinding } of getActionsWithShortcut()) {
      for (const key of defaultKeybinding?.split(',') ?? []) expect([id, getShortcutProblem(id, key)]).toEqual([id, null]);
    }
  });

  it('says what each command does, also those only an agent or a plugin can run', () => {
    const effects = BUILT_IN_MANIFESTS.flatMap(({ contributes }) => contributes.commands.map(({ id, effect }) => [id, effect]));
    expect(Object.fromEntries(effects)).toEqual({
      'hackdesk.ai.ask': 'confirm',
      'hackdesk.ai.check': 'read',
      'hackdesk.ai.prepare': 'confirm',
      'hackdesk.dictation.install': 'confirm',
      'hackdesk.dictation.record': 'confirm',
      'hackdesk.dictation.remove-model': 'confirm',
      'hackdesk.dictation.status': 'read',
      'hackdesk.dictation.stop': 'confirm',
      'hackdesk.dictation.toggle': 'confirm',
      'hackdesk.export.markdown': 'confirm',
      // Only a person can use these, which electron-actions.ts says.
      'hackdesk.ai.menu': 'view',
      'hackdesk.palette.show': 'view',
      'hackdesk.quick-hack.pin': 'view',
      'hackdesk.search.quick-open': 'view',
    });
  });
});
