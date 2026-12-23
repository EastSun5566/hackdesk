import { describe, expect, it } from 'vitest';

import { parsePluginManifest } from './plugin-manifest';

const wordCount = {
  id: 'acme.word-count',
  version: '0.1.0',
  api: '1',
  title: 'Word count',
  description: 'Counts the words in the active note.',
  activation: ['startup'],
  contributes: {
    commands: [{
      id: 'acme.word-count.show',
      title: 'Show word count',
      description: 'Shows how many words the note has.',
      keywords: ['length'],
      icon: 'download',
      when: 'note',
    }],
    keybindings: [{ command: 'acme.word-count.show', key: 'mod+shift+w' }],
    slots: [{ slot: 'details', id: 'acme.word-count.section', title: 'Word count' }],
    views: [{
      id: 'acme.word-count.cloud',
      title: 'Word cloud',
      description: 'Shows the note as a word cloud.',
      keywords: [],
      icon: 'slides',
      match: { language: 'markdown' },
      noteType: 'any',
    }],
    fences: [{ language: 'words', title: 'Word cloud' }],
    editors: [],
  },
  requires: ['acme.dictionary'],
  permissions: [],
};

function parse(overrides: Record<string, unknown>, builtIn = false) {
  return () => parsePluginManifest({ ...wordCount, ...overrides }, { builtIn });
}

describe('plugin manifests', () => {
  it('reads a plugin.json and fills in what it leaves out', () => {
    expect(parsePluginManifest(wordCount, { builtIn: false })).toEqual(wordCount);
    expect(parsePluginManifest({ id: 'acme.empty', version: '1.0.0', api: '1', title: 'Empty' }, { builtIn: false }))
      .toEqual({
        id: 'acme.empty',
        version: '1.0.0',
        api: '1',
        title: 'Empty',
        activation: [],
        contributes: { commands: [], keybindings: [], slots: [], views: [], fences: [], editors: [] },
        requires: [],
        permissions: [],
      });
  });

  it('requires a <publisher>.<name> id in lowercase kebab-case', () => {
    for (const id of ['word-count', 'Acme.word-count', 'acme.word_count', 'acme.word-count.extra', 'acme.-word']) {
      expect(parse({ id }), id).toThrow(/^id: Use <publisher>\.<name>/);
    }
  });

  it('keeps hackdesk. for built-in plugins', () => {
    const builtIn = {
      id: 'hackdesk.export',
      contributes: { commands: [{ id: 'hackdesk.export.markdown', title: 'Export Markdown' }] },
    };
    expect(parse(builtIn)).toThrow('id: hackdesk. is reserved for built-in plugins.');
    expect(parse(builtIn, true)).not.toThrow();
    expect(parse({}, true)).toThrow('id: A built-in plugin is named hackdesk.<name>.');
  });

  it('names every command <plugin id>.<name>, once', () => {
    expect(parse({ contributes: { commands: [{ id: 'other.word-count.show', title: 'Show' }] } }))
      .toThrow('contributes.commands.0.id: Name it acme.word-count.<name>, in lowercase kebab-case.');
    expect(parse({ contributes: { commands: [{ id: 'acme.word-count.Show', title: 'Show' }] } }))
      .toThrow('contributes.commands.0.id: Name it acme.word-count.<name>');
    expect(parse({
      contributes: {
        commands: [
          { id: 'acme.word-count.show', title: 'Show' },
          { id: 'acme.word-count.show', title: 'Show again' },
        ],
      },
    })).toThrow('contributes.commands.1.id: acme.word-count.show is declared twice.');
  });

  it('names slot entries and views like commands, with ids nothing else has', () => {
    expect(parse({ contributes: { slots: [{ slot: 'details', id: 'acme.other.section', title: 'Words' }] } }))
      .toThrow('contributes.slots.0.id: Name it acme.word-count.<name>');
    expect(parse({
      contributes: { ...wordCount.contributes, slots: [{ slot: 'details', id: 'acme.word-count.show', title: 'Words' }] },
    })).toThrow('contributes.slots.0.id: acme.word-count.show is declared twice.');
    const view = { id: 'acme.word-count.section', title: 'Words', match: { language: 'markdown' } };
    expect(parse({ contributes: { ...wordCount.contributes, views: [view] } }))
      .toThrow('contributes.views.0.id: acme.word-count.section is declared twice.');
  });

  it('names fences by the lowercase word after the backticks, once', () => {
    const fence = { language: 'word-cloud_2', title: 'Word cloud' };
    expect(parse({ contributes: { fences: [fence] } })).not.toThrow();
    for (const language of ['', 'Words', 'word cloud', 'c++']) {
      expect(parse({ contributes: { fences: [{ ...fence, language }] } }), language)
        .toThrow('contributes.fences.0.language: Use lowercase letters, digits, - and _.');
    }
    expect(parse({ contributes: { fences: [fence, { ...fence, title: 'Again' }] } }))
      .toThrow('contributes.fences.1.language: word-cloud_2 is declared twice.');
  });

  it('takes an editor only from a built-in plugin, while its API may still change', () => {
    const editor = (id: string) => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { editors: [{ id: `${id}.plain`, title: 'Plain' }] } });
    expect(() => parsePluginManifest(editor('hackdesk.pad'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(editor('acme.pad'), { builtIn: false })).toThrow('contributes.editors: Only built-in plugins can have an editor for now.');
  });

  it('binds keys only to the plugin\'s own commands, with keys HackDesk allows', () => {
    expect(parse({
      contributes: {
        commands: wordCount.contributes.commands,
        keybindings: [{ command: 'acme.other.run', key: 'mod+shift+w' }],
      },
    })).toThrow('contributes.keybindings.0.command: acme.other.run is not one of this plugin\'s commands.');

    for (const key of ['w', 'mod+1']) {
      expect(parse({
        contributes: { commands: wordCount.contributes.commands, keybindings: [{ command: 'acme.word-count.show', key }] },
      }), key).toThrow(/^contributes\.keybindings\.0\.key: Use a shortcut with a modifier/);
    }
  });

  it('knows the permissions a plugin can say it uses, and refuses any other', () => {
    const permissions = ['notes.read', 'notes.write', 'network', 'files', 'secrets', 'shell'];
    expect(parse({ permissions })().permissions).toEqual(permissions);
    expect(parse({ permissions: ['camera'] })).toThrow(/^permissions\.0: /);
  });

  it('refuses a field HackDesk does not support yet, so nothing is declared that does nothing', () => {
    expect(parse({ contributes: { settings: [] } })).toThrow(/^contributes: Unrecognized key: "settings"/);
    expect(parse({ contributes: { views: [{ id: 'acme.word-count.table', title: 'Table', match: { extensions: ['csv'] } }] } }))
      .toThrow(/^contributes\.views\.0\.match/);
    expect(parse({ contributes: { slots: [{ slot: 'statusBar', id: 'acme.word-count.status', title: 'Words' }] } }))
      .toThrow(/^contributes\.slots\.0\.slot: /);
    const command = { id: 'acme.word-count.show', title: 'Show' };
    expect(parse({ contributes: { commands: [{ ...command, args: {} }] } })).toThrow(/^contributes\.commands\.0: Unrecognized key: "args"/);
    expect(parse({ contributes: { commands: [{ ...command, when: 'view == \'editor\'' }] } })).toThrow(/^contributes\.commands\.0\.when: /);
    expect(parse({ contributes: { commands: [{ ...command, icon: 'rocket' }] } })).toThrow(/^contributes\.commands\.0\.icon: /);
    expect(parse({ api: '2' })).toThrow(/^api: /);
    expect(parse({ version: 'one' })).toThrow('version: Use a semantic version, like 0.1.0.');
  });
});
