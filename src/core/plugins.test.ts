import { describe, expect, it, vi } from 'vitest';

import type { PluginApi } from './plugin-api';
import { parsePluginManifest } from './plugin-manifest';
import { loadPlugins } from './plugins';
import { pluginServices as services } from './plugins.test-utils';

function manifest(id: string, commands: string[], keybindings: { command: string; key: string }[] = []) {
  return {
    id,
    version: '0.1.0',
    api: '1',
    title: `Title of ${id}`,
    contributes: { commands: commands.map((name) => ({ id: `${id}.${name}`, title: name })), keybindings },
  };
}

function entry(setup: (hd: PluginApi) => void) {
  return vi.fn(async () => ({ default: setup }));
}

describe('loading plugins', () => {
  it('lists commands from plugin.json and starts a plugin only when one of its commands runs', async () => {
    const handler = vi.fn((args: unknown) => `counted ${JSON.stringify(args)}`);
    const load = entry((hd) => {
      hd.commands.handle('acme.word-count.show', handler);
    });
    const { commands, failures } = loadPlugins({
      manifests: { '/plugins/acme.word-count/plugin.json': manifest('acme.word-count', ['show']) },
      entries: { '/plugins/acme.word-count/ui.ts': load },
    }, { builtIn: false, services });

    expect(failures).toEqual([]);
    expect(commands.list()).toEqual([
      { id: 'acme.word-count.show', title: 'show', pluginId: 'acme.word-count', pluginTitle: 'Title of acme.word-count' },
    ]);
    expect(load).not.toHaveBeenCalled();

    await expect(commands.run('acme.word-count.show', { words: 3 })).resolves.toBe('counted {"words":3}');
    await commands.run('acme.word-count.show');
    expect(load).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('lets a plugin run another plugin\'s command', async () => {
    const { commands } = loadPlugins({
      manifests: {
        '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']),
        '/plugins/acme.b/plugin.json': manifest('acme.b', ['run']),
      },
      entries: {
        '/plugins/acme.a/ui.ts': entry((hd) => {
          hd.commands.handle('acme.a.run', () => hd.commands.run('acme.b.run'));
        }),
        '/plugins/acme.b/ui.ts': entry((hd) => {
          hd.commands.handle('acme.b.run', () => 'from b');
        }),
      },
    }, { builtIn: false, services });

    await expect(commands.run('acme.a.run')).resolves.toBe('from b');
  });

  it('starts a plugin at once when its plugin.json asks for that, and the others keep working when it fails', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const early = entry((hd) => { hd.commands.handle('acme.early.run', () => 'early'); });
    const late = entry((hd) => { hd.commands.handle('acme.late.run', () => 'late'); });
    const { commands, failures } = loadPlugins({
      manifests: {
        '/plugins/acme.early/plugin.json': { ...manifest('acme.early', ['run']), activation: ['startup'] },
        '/plugins/acme.broken/plugin.json': { ...manifest('acme.broken', ['run']), activation: ['startup'] },
        '/plugins/acme.late/plugin.json': manifest('acme.late', ['run']),
      },
      entries: {
        '/plugins/acme.early/ui.ts': early,
        '/plugins/acme.broken/ui.ts': entry(() => { throw new Error('boom'); }),
        '/plugins/acme.late/ui.ts': late,
      },
    }, { builtIn: false, services });

    expect(early).toHaveBeenCalledOnce();
    expect(late).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(failures).toEqual([{ plugin: 'acme.broken', error: 'Could not start: boom' }]));
    expect(reported).toHaveBeenCalledExactlyOnceWith('Plugin acme.broken could not start: boom');
    await expect(commands.run('acme.early.run')).resolves.toBe('early');
    await expect(commands.run('acme.late.run')).resolves.toBe('late');
    expect(early).toHaveBeenCalledOnce();
    reported.mockRestore();
  });

  it('runs a command no plugin has through the app', async () => {
    const runAppCommand = vi.fn(async () => 'from the app');
    const { commands } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']) },
      entries: {
        '/plugins/acme.a/ui.ts': entry((hd) => {
          hd.commands.handle('acme.a.run', () => hd.commands.run('search-notes', { query: 'plan' }));
        }),
      },
    }, { builtIn: false, services: { ...services, runAppCommand } });
    await expect(commands.run('acme.a.run')).resolves.toBe('from the app');
    expect(runAppCommand).toHaveBeenCalledExactlyOnceWith('search-notes', { query: 'plan' });
  });

  it('turns off a plugin that fails to load or start, and keeps the others', async () => {
    const { commands, failures } = loadPlugins({
      manifests: {
        '/plugins/acme.broken/plugin.json': { id: 'acme.broken' },
        '/plugins/acme.moved/plugin.json': manifest('acme.elsewhere', ['run']),
        '/plugins/acme.throws/plugin.json': manifest('acme.throws', ['run']),
        '/plugins/acme.no-code/plugin.json': manifest('acme.no-code', ['run']),
        '/plugins/acme.fine/plugin.json': manifest('acme.fine', ['run']),
      },
      entries: {
        '/plugins/acme.throws/ui.ts': entry(() => {
          throw new Error('boom');
        }),
        '/plugins/acme.fine/ui.ts': entry((hd) => {
          hd.commands.handle('acme.fine.run', () => 'fine');
        }),
      },
    }, { builtIn: false, services });

    expect(failures).toEqual([
      { plugin: 'acme.broken', error: expect.stringMatching(/^version: /) },
      { plugin: 'acme.moved', error: 'id: acme.elsewhere must match its folder, acme.moved.' },
    ]);
    expect(commands.list().map((command) => command.id)).toEqual(['acme.throws.run', 'acme.no-code.run', 'acme.fine.run']);

    await expect(commands.run('acme.throws.run')).rejects.toThrow('boom');
    await expect(commands.run('acme.no-code.run')).rejects.toThrow('it has no ui.ts.');
    expect(failures.slice(2)).toEqual([
      { plugin: 'acme.throws', error: 'Could not start: boom' },
      { plugin: 'acme.no-code', error: 'Could not start: it has no ui.ts.' },
    ]);
    expect(commands.list().map((command) => command.id)).toEqual(['acme.fine.run']);
    await expect(commands.run('acme.throws.run')).rejects.toThrow('Unknown command: acme.throws.run');
    await expect(commands.run('acme.fine.run')).resolves.toBe('fine');
  });

  it('refuses a handler for a command the plugin did not declare, and says when a command has none', async () => {
    const { commands } = loadPlugins({
      manifests: {
        '/plugins/acme.a/plugin.json': manifest('acme.a', ['run', 'forgotten']),
        '/plugins/acme.b/plugin.json': manifest('acme.b', ['run']),
      },
      entries: {
        '/plugins/acme.a/ui.ts': entry((hd) => {
          hd.commands.handle('acme.a.run', () => {
            hd.commands.handle('acme.b.run', () => 'stolen');
          });
        }),
      },
    }, { builtIn: false, services });

    await expect(commands.run('acme.a.run')).rejects.toThrow('acme.b.run is not declared in acme.a\'s plugin.json.');
    await expect(commands.run('acme.a.forgotten')).rejects.toThrow('acme.a did not handle acme.a.forgotten.');
  });

  it('removes everything a plugin registered', async () => {
    const { commands, remove } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']) },
      entries: { '/plugins/acme.a/ui.ts': entry((hd) => { hd.commands.handle('acme.a.run', () => 'ran'); }) },
    }, { builtIn: false, services });
    await commands.run('acme.a.run');

    remove('acme.a');

    expect(commands.list()).toEqual([]);
    expect(commands.has('acme.a.run')).toBe(false);
  });

  it('runs the code of a plugin that is removed and added again', async () => {
    let version = 1;
    const { commands, add, remove } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']) },
      entries: {
        '/plugins/acme.a/ui.ts': async () => ({
          default: (hd: PluginApi) => {
            const loaded = version;
            hd.commands.handle('acme.a.run', () => `version ${loaded}`);
          },
        }),
      },
    }, { builtIn: false, services });
    await expect(commands.run('acme.a.run')).resolves.toBe('version 1');

    version = 2;
    remove('acme.a');
    add(parsePluginManifest(manifest('acme.a', ['run']), { builtIn: false }));

    await expect(commands.run('acme.a.run')).resolves.toBe('version 2');
  });

  it('refuses a plugin that is already loaded', () => {
    const { commands, add } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']) },
      entries: {},
    }, { builtIn: false, services });
    expect(() => add(parsePluginManifest(manifest('acme.a', ['other']), { builtIn: false })))
      .toThrow('acme.a is already loaded.');
    expect(commands.has('acme.a.other')).toBe(false);
  });

  describe('slots', () => {
    const outline = { ...manifest('acme.outline', ['show']), contributes: {
      commands: [{ id: 'acme.outline.show', title: 'Show' }],
      slots: [{ slot: 'details', id: 'acme.outline.section', title: 'Outline' }],
    } };
    const load = (setup: (hd: PluginApi) => void) => {
      const start = entry(setup);
      const plugins = loadPlugins({
        manifests: { '/plugins/acme.outline/plugin.json': outline },
        entries: { '/plugins/acme.outline/ui.tsx': start },
      }, { builtIn: false, services });
      return { start, ...plugins };
    };

    it('lists entries from plugin.json, starts the plugin once, and removes them with it', async () => {
      const Section = () => null;
      const { start, commands, slots, remove } = load((hd) => {
        hd.slots.render('acme.outline.section', Section);
        hd.commands.handle('acme.outline.show', () => 'shown');
      });
      expect(slots.list()).toEqual([
        { slot: 'details', id: 'acme.outline.section', title: 'Outline', pluginId: 'acme.outline' },
      ]);
      expect(start).not.toHaveBeenCalled();

      await expect(slots.load('acme.outline.section')).resolves.toBe(Section);
      await expect(commands.run('acme.outline.show')).resolves.toBe('shown');
      expect(start).toHaveBeenCalledTimes(1);

      remove('acme.outline');
      expect(slots.list()).toEqual([]);
      await expect(slots.load('acme.outline.section')).rejects.toThrow('No plugin declares acme.outline.section.');
    });

    it('starts a plugin once when its section and its command are first used together', async () => {
      const { start, commands, slots } = load((hd) => {
        hd.slots.render('acme.outline.section', () => null);
        hd.commands.handle('acme.outline.show', () => 'shown');
      });
      await Promise.all([slots.load('acme.outline.section'), commands.run('acme.outline.show')]);
      expect(start).toHaveBeenCalledTimes(1);
    });

    it('lets a plugin render only the entries it declares, and asks it to render each', async () => {
      const other = load((hd) => { hd.slots.render('acme.other.section', () => null); });
      await expect(other.slots.load('acme.outline.section')).rejects.toThrow('acme.other.section is not declared in acme.outline\'s plugin.json.');
      expect(other.slots.list()).toEqual([]);

      const none = load(() => undefined);
      await expect(none.slots.load('acme.outline.section')).rejects.toThrow('acme.outline did not provide acme.outline.section.');
    });
  });

  it('lists views from plugin.json, starts the plugin when one is first shown, and removes them with it', async () => {
    const view = { id: 'acme.board.board', title: 'Board', match: { language: 'markdown' } };
    const Board = () => null;
    const start = entry((hd) => { hd.views.register('acme.board.board', Board); });
    const { views, remove } = loadPlugins({
      manifests: { '/plugins/acme.board/plugin.json': { ...manifest('acme.board', []), contributes: { views: [view] } } },
      entries: { '/plugins/acme.board/ui.tsx': start },
    }, { builtIn: false, services });
    expect(views.list()).toEqual([{ ...view, description: '', keywords: [], pluginId: 'acme.board' }]);
    expect(start).not.toHaveBeenCalled();

    await expect(views.load('acme.board.board')).resolves.toBe(Board);
    remove('acme.board');
    expect(views.list()).toEqual([]);
  });

  it('shows fences of the languages in plugin.json, one plugin per language', async () => {
    const chart = (id: string) => ({ ...manifest(id, []), contributes: { fences: [{ language: 'chart', title: 'Chart' }] } });
    const render = vi.fn();
    const start = entry((hd) => { hd.markdown.fences.register('chart', render); });
    const { fences, failures, add, remove } = loadPlugins({
      manifests: {
        '/plugins/acme.charts/plugin.json': chart('acme.charts'),
        '/plugins/acme.other/plugin.json': chart('acme.other'),
      },
      entries: { '/plugins/acme.charts/ui.ts': start },
    }, { builtIn: false, services });
    expect(fences.get('chart')).toEqual({ id: 'chart', title: 'Chart', pluginId: 'acme.charts' });
    expect(fences.get('js')).toBeNull();
    expect(failures).toEqual([{ plugin: 'acme.other', error: 'fences: acme.charts already shows chart.' }]);
    expect(start).not.toHaveBeenCalled();
    await expect(fences.load('chart')).resolves.toBe(render);

    remove('acme.charts');
    expect(fences.get('chart')).toBeNull();
    add(parsePluginManifest(chart('acme.other'), { builtIn: false }));
    expect(fences.get('chart')?.pluginId).toBe('acme.other');
  });

  it('loads an editor from the plugin that declares it', async () => {
    const Editor = () => null;
    const editor = { id: 'hackdesk.pad.plain', title: 'Plain' };
    const { editors, remove } = loadPlugins({
      manifests: { '/plugins/hackdesk.pad/plugin.json': { ...manifest('hackdesk.pad', []), contributes: { editors: [editor] } } },
      entries: { '/plugins/hackdesk.pad/ui.ts': entry((hd) => { hd.proposed.editors.register('hackdesk.pad.plain', Editor); }) },
    }, { builtIn: true, services });
    expect(editors.list()).toEqual([{ ...editor, pluginId: 'hackdesk.pad' }]);
    await expect(editors.load('hackdesk.pad.plain')).resolves.toBe(Editor);
    remove('hackdesk.pad');
    expect(editors.list()).toEqual([]);
  });

  describe('plugins that need others', () => {
    /** Plugins by id: what each requires and what its code does. Each has a command, `run`. */
    function load(plugins: Record<string, { requires?: string[]; activation?: string[]; setup?: (hd: PluginApi) => unknown }>) {
      const ids = Object.keys(plugins);
      return loadPlugins({
        manifests: Object.fromEntries(ids.map((id) => [`/plugins/${id}/plugin.json`, {
          ...manifest(id, ['run']), requires: plugins[id].requires, activation: plugins[id].activation,
        }])),
        entries: Object.fromEntries(ids.map((id) => [`/plugins/${id}/ui.ts`, async () => ({ default: plugins[id].setup ?? (() => undefined) })])),
      }, { builtIn: false, services });
    }

    it('starts the other one first, once, and gives what it offers', async () => {
      const started: string[] = [];
      const user = (id: string) => ({
        requires: ['acme.words'],
        setup: (hd: PluginApi) => {
          started.push(id);
          const { count } = hd.plugins.get<{ count: (text: string) => number }>('acme.words');
          hd.commands.handle(`${id}.run`, () => count('one two'));
        },
      });
      const { commands, failures } = load({
        'acme.a': user('acme.a'),
        'acme.b': user('acme.b'),
        'acme.words': { setup: () => { started.push('acme.words'); return { count: (text: string) => text.split(' ').length }; } },
      });
      expect(failures).toEqual([]);
      expect(started).toEqual([]);
      await expect(Promise.all([commands.run('acme.a.run'), commands.run('acme.b.run')])).resolves.toEqual([2, 2]);
      expect(started).toEqual(['acme.words', 'acme.a', 'acme.b']);
    });

    it('gives only what requires names', async () => {
      const { commands } = load({
        'acme.a': { setup: (hd) => { hd.plugins.get('acme.b'); } },
        'acme.b': {},
      });
      await expect(commands.run('acme.a.run')).rejects.toThrow("acme.b is not in requires in acme.a's plugin.json.");
    });

    it('turns off a plugin whose other one is missing, off or needs it back, and says why', async () => {
      const activation = ['startup'];
      const setup = vi.fn();
      const { commands, failures } = load({
        'acme.last': { requires: ['acme.middle'], activation, setup },
        'acme.middle': { requires: ['acme.gone'] },
        'acme.loop-a': { requires: ['acme.loop-b'] },
        'acme.loop-b': { requires: ['acme.loop-a'] },
        'acme.alone': {},
      });
      expect(commands.list().map(({ pluginId }) => pluginId)).toEqual(['acme.alone']);
      expect(Object.fromEntries(failures.map(({ plugin, error }) => [plugin, error]))).toEqual({
        'acme.last': 'requires: acme.gone, which acme.middle needs, is not available.',
        'acme.middle': 'requires: acme.gone, which acme.middle needs, is not available.',
        'acme.loop-a': 'requires: acme.loop-a needs acme.loop-b needs acme.loop-a.',
        'acme.loop-b': 'requires: acme.loop-a, which acme.loop-b needs, is not available.',
      });
      // Its code would load a moment later.
      await new Promise((resolve) => setTimeout(resolve));
      expect(setup).not.toHaveBeenCalled();
    });

    it('does not start a plugin when the one it needs fails to', async () => {
      const setup = vi.fn();
      const { commands, failures } = load({
        'acme.a': { requires: ['acme.b'], setup },
        'acme.b': { setup: () => { throw new Error('boom'); } },
      });
      await expect(commands.run('acme.a.run')).rejects.toThrow('boom');
      expect(setup).not.toHaveBeenCalled();
      expect(failures.map(({ plugin }) => plugin)).toEqual(['acme.b', 'acme.a']);
    });
  });
});
