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
      effect: 'view',
    }],
    keybindings: [{ command: 'acme.word-count.show', key: 'mod+shift+w' }],
    slots: [
      { slot: 'details', id: 'acme.word-count.section', title: 'Word count' },
      { slot: 'statusLine', id: 'acme.word-count.status', title: 'Words', command: 'acme.word-count.show' },
    ],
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
    popups: [],
    providers: [{ scheme: 'words', title: 'Words' }],
    settings: { ignoreCode: { type: 'boolean', title: 'Ignore code', default: true } },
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
        contributes: { commands: [], keybindings: [], slots: [], views: [], fences: [], editors: [], popups: [], providers: [], settings: {} },
        requires: [],
        permissions: [],
      });
  });

  it('takes a command of the plugin for an item in the status line, and only there', () => {
    const slot = (entry: object) => parse({ contributes: { commands: wordCount.contributes.commands, slots: [{ id: 'acme.word-count.status', title: 'Words', ...entry }] } });
    expect(slot({ slot: 'statusLine' })).not.toThrow();
    expect(slot({ slot: 'statusLine', command: 'acme.word-count.hide' })).toThrow("contributes.slots.0.command: acme.word-count.hide is not one of this plugin's commands.");
    expect(slot({ slot: 'statusLine', command: '' })).toThrow(/contributes\.slots\.0\.command/);
    expect(slot({ slot: 'details', command: 'acme.word-count.show' })).toThrow(/command/);
  });

  it('takes what a command can be given, by name', () => {
    const id = 'acme.word-count.add';
    const command = (args: object, more = {}) => parse({ contributes: { commands: [{ id, title: 'Add', args: { type: 'object', ...args } }], ...more } });
    const text = { type: 'string', description: 'What to add.' };
    const properties = { text, dueDate: { type: 'string', enum: ['now', 'later'] }, times: { type: 'integer' }, score: { type: 'number' }, pinned: { type: 'boolean' } };
    expect(command({ properties, required: ['text'] })).not.toThrow();
    expect(command({ properties: { 'due-date': text } })).toThrow('contributes.commands.0.args.properties.due-date: Name it in camelCase');
    expect(command({ properties, required: ['texts'] })).toThrow('contributes.commands.0.args.required: texts is not in properties.');
    expect(command({ properties: { list: { type: 'array' } } })).toThrow(/^contributes\.commands\.0\.args\.properties\.list/);
    expect(command({})).toThrow(/properties/);
    // Nothing there could give it.
    const keybindings = [{ command: id, key: 'mod+shift+w' }];
    expect(command({ properties }, { keybindings })).not.toThrow();
    expect(command({ properties, required: ['text'] }, { keybindings })).toThrow(`contributes.keybindings.0.command: ${id} has a required argument, which nothing gives it here.`);
  });

  it('takes what a command does, and counts one that does not say as an edit', () => {
    const effectOf = (more: object) => parsePluginManifest({
      ...wordCount, contributes: { commands: [{ id: 'acme.word-count.add', title: 'Add', ...more }] },
    }, { builtIn: false }).contributes.commands[0].effect;
    expect(effectOf({})).toBe('edit');
    for (const effect of ['read', 'view', 'edit', 'save', 'confirm']) expect(effectOf({ effect })).toBe(effect);
    expect(() => effectOf({ effect: 'never' })).toThrow(/^contributes\.commands\.0\.effect/);
  });

  it('takes settings whose defaults they can have', () => {
    const settings = (declared: object, name = 'size') => parse({ contributes: { settings: { [name]: { title: 'Size', ...declared } } } });
    const options = [{ value: 's', title: 'Small' }, { value: 'l', title: 'Large' }];
    for (const good of [
      { type: 'boolean', default: false }, { type: 'number', default: 2.5, min: 1, max: 3 }, { type: 'string', default: '' }, { type: 'select', default: 'l', options },
    ]) expect(settings(good), good.type).not.toThrow();
    expect(settings({ type: 'number', default: 4, max: 3 })).toThrow('contributes.settings.size.default: It must be a value the setting can have.');
    expect(settings({ type: 'number', default: 0, min: 1 })).toThrow('It must be a value');
    expect(settings({ type: 'select', default: 'm', options })).toThrow('It must be a value');
    expect(settings({ type: 'select', default: 's', options: [options[0], options[0]] })).toThrow('contributes.settings.size.options: s is declared twice.');
    expect(settings({ type: 'boolean', default: 'yes' })).toThrow(/^contributes\.settings\.size\.default/);
    expect(settings({ type: 'color', default: '' })).toThrow(/^contributes\.settings\.size/);
    expect(settings({ type: 'string', default: '', secret: true })).toThrow(/secret/);
    expect(settings({ type: 'string', default: '' }, 'show-seconds')).toThrow('camelCase');
  });

  it('takes a secret from a plugin that says it uses one', () => {
    const contributes = { settings: { token: { type: 'secret', title: 'API token' } } };
    expect(parse({ contributes, permissions: ['secrets'] })().contributes.settings).toEqual(contributes.settings);
    expect(parse({ contributes })).toThrow('permissions: add "secrets", which the setting token needs.');
    expect(parse({ contributes: { settings: { token: { ...contributes.settings.token, default: 'abc' } } }, permissions: ['secrets'] })).toThrow(/default/);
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

  it('puts a command in the tray that can run there', () => {
    const tray = (command: object, id = 'acme.word-count.show') => parse({
      contributes: { commands: [{ id: 'acme.word-count.show', title: 'Show', ...command }], slots: [{ slot: 'menu.tray', command: id }] },
    });
    expect(tray({})).not.toThrow();
    expect(tray({}, 'acme.word-count.hide')).toThrow("contributes.slots.0.command: acme.word-count.hide is not one of this plugin's commands.");
    expect(tray({ when: 'note' })).toThrow("contributes.slots.0.command: acme.word-count.show needs an open note, which the tray doesn't have.");
    expect(tray({ args: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }))
      .toThrow('contributes.slots.0.command: acme.word-count.show has a required argument');
    const slot = { slot: 'menu.tray', command: 'acme.word-count.show' };
    expect(parse({ contributes: { commands: [{ id: 'acme.word-count.show', title: 'Show' }], slots: [slot, slot] } }))
      .toThrow('contributes.slots.1.command: acme.word-count.show is in the tray twice.');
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

  it('names providers by a scheme that means nothing else, once', () => {
    const providers = (...schemes: string[]) => parse({ contributes: { providers: schemes.map((scheme) => ({ scheme, title: 'Gists' })) } });
    expect(providers('gist', 'words')().contributes.providers).toEqual([{ scheme: 'gist', title: 'Gists' }, { scheme: 'words', title: 'Gists' }]);
    for (const scheme of ['hackmd', 'vault', 'draft', 'https', 'file', 'Gist', 'my-gist', 'g', '']) {
      expect(providers(scheme), scheme).toThrow('contributes.providers.0.scheme: Use 2 to 20 lowercase letters');
    }
    expect(providers('gist', 'words', 'gist')).toThrow('contributes.providers.2.scheme: gist is declared twice.');
  });

  it('takes an editor only from a built-in plugin, while its API may still change', () => {
    const editor = (id: string) => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { editors: [{ id: `${id}.plain`, title: 'Plain' }] } });
    expect(() => parsePluginManifest(editor('hackdesk.pad'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(editor('acme.pad'), { builtIn: false })).toThrow('contributes.editors: Only built-in plugins can have an editor for now.');
  });

  it('takes a popup only from a built-in plugin, for the same reason', () => {
    const popup = (id: string) => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { popups: [{ id: `${id}.popup`, title: 'Pad', width: 480, height: 320 }] } });
    expect(() => parsePluginManifest(popup('hackdesk.pad'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(popup('acme.pad'), { builtIn: false })).toThrow('contributes.popups: Only built-in plugins can have a popup for now.');
  });

  it('lets a popup have a command of its own, a global shortcut and a place in the tray', () => {
    const parse = (contributes: object) => parsePluginManifest({ id: 'hackdesk.pad', version: '1.0.0', api: '1', title: 'Pad', contributes }, { builtIn: true });
    const popups = [{ id: 'hackdesk.pad.popup', title: 'Pad', width: 480, height: 320 }];
    const pin = { id: 'hackdesk.pad.pin', title: 'Pin', when: 'popup' };
    const open = { command: 'hackdesk.pad.popup', key: 'mod+alt+k', global: true };
    expect(() => parse({
      popups,
      commands: [pin],
      keybindings: [open, { command: pin.id, key: 'mod+shift+p' }],
      slots: [{ slot: 'menu.tray', command: open.command }],
    })).not.toThrow();

    expect(() => parse({ commands: [pin] })).toThrow('contributes.commands.0.when: This plugin has no popup.');
    expect(() => parse({ popups, commands: [pin], keybindings: [{ ...open, command: pin.id }] }))
      .toThrow('contributes.keybindings.0.global: Only the command of a popup can have a global shortcut for now.');
    expect(() => parse({ popups, commands: [pin], slots: [{ slot: 'menu.tray', command: pin.id }] }))
      .toThrow("hackdesk.pad.pin needs an open popup, which the tray doesn't have.");
    const tray = { slot: 'menu.tray', command: open.command };
    expect(() => parse({ popups, slots: [tray, tray] })).toThrow('hackdesk.pad.popup is in the tray twice.');
  });

  it('takes a command for the editor only from a built-in plugin, for the same reason', () => {
    const forEditor = (id: string) => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { commands: [{ id: `${id}.sort`, title: 'Sort Lines', when: 'editor' }] } });
    expect(() => parsePluginManifest(forEditor('hackdesk.pad'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(forEditor('acme.pad'), { builtIn: false })).toThrow('contributes.commands.0.when: Only built-in plugins can have a command for the editor for now.');
  });

  it('takes a private command only from a built-in plugin, for the same reason', () => {
    const own = (id: string) => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { commands: [{ id: `${id}.read`, title: 'Read', private: true }] } });
    expect(parsePluginManifest(own('hackdesk.pad'), { builtIn: true }).contributes.commands[0]).toMatchObject({ private: true });
    expect(() => parsePluginManifest(own('acme.pad'), { builtIn: false })).toThrow('contributes.commands.0.private: Only built-in plugins can have a private command for now.');
  });

  it('takes its own part of a Settings page only from a built-in plugin, for the same reason', () => {
    const settings = (id: string, page = 'ai') => ({ id, version: '1.0.0', api: '1', title: 'Pad', contributes: { slots: [{ slot: 'settings', id: `${id}.settings`, title: 'Pad', page }] } });
    expect(() => parsePluginManifest(settings('hackdesk.pad'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(settings('hackdesk.pad', 'dictation'), { builtIn: true })).not.toThrow();
    expect(() => parsePluginManifest(settings('hackdesk.pad', 'general'), { builtIn: true })).toThrow(/contributes\.slots\.0\.page/);
    expect(() => parsePluginManifest(settings('acme.pad'), { builtIn: false })).toThrow('contributes.slots.0.slot: Only built-in plugins can draw their own settings for now.');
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
    expect(parse({ contributes: { themes: [] } })).toThrow(/^contributes: Unrecognized key: "themes"/);
    expect(parse({ contributes: { views: [{ id: 'acme.word-count.table', title: 'Table', match: { extensions: ['csv'] } }] } }))
      .toThrow(/^contributes\.views\.0\.match/);
    expect(parse({ contributes: { slots: [{ slot: 'titleBar', id: 'acme.word-count.status', title: 'Words' }] } }))
      .toThrow(/^contributes\.slots\.0\.slot: /);
    const command = { id: 'acme.word-count.show', title: 'Show' };
    expect(parse({ contributes: { commands: [{ ...command, aliases: [] }] } })).toThrow(/^contributes\.commands\.0: Unrecognized key: "aliases"/);
    expect(parse({ contributes: { commands: [{ ...command, when: 'view == \'editor\'' }] } })).toThrow(/^contributes\.commands\.0\.when: /);
    expect(parse({ contributes: { commands: [{ ...command, icon: 'rocket' }] } })).toThrow(/^contributes\.commands\.0\.icon: /);
    expect(parse({ version: 'one' })).toThrow('version: Use a semantic version, like 0.1.0.');
  });

  it('asks for a newer HackDesk, not for other fields, when the plugin was made for a later API', () => {
    expect(parse({ api: '1.0' })().api).toBe('1.0');
    for (const api of ['1.1', '1.10', '2', '2.0']) {
      expect(parse({ api, contributes: { themes: [] } }), api).toThrow(`api: Update HackDesk. This plugin needs API ${api}, and HackDesk has 1.0.`);
    }
    for (const api of ['', '0', '0.9', 'one', '1.', '1.0.0']) expect(parse({ api }), api).toThrow('api: Use "1".');
    expect(parse({ api: 1 })).toThrow(/^api: /);
  });
});
