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
    await expect(commands.run('acme.no-code.run')).rejects.toThrow('it has commands but no ui.ts.');
    expect(failures.slice(2)).toEqual([
      { plugin: 'acme.throws', error: 'Could not start: boom' },
      { plugin: 'acme.no-code', error: 'Could not start: it has commands but no ui.ts.' },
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

  it('removes everything a plugin registered, and tells listeners', async () => {
    const { commands } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run'], [{ command: 'acme.a.run', key: 'mod+shift+y' }]) },
      entries: { '/plugins/acme.a/ui.ts': entry((hd) => { hd.commands.handle('acme.a.run', () => 'ran'); }) },
    }, { builtIn: false, services });
    const listener = vi.fn();
    commands.subscribe(listener);
    await commands.run('acme.a.run');
    const before = commands.list();
    expect(commands.list()).toBe(before);
    expect(commands.keybindings()).toEqual([{ command: 'acme.a.run', key: 'mod+shift+y' }]);

    commands.removePlugin('acme.a');

    expect(listener).toHaveBeenCalledTimes(1);
    expect(commands.list()).toEqual([]);
    expect(commands.keybindings()).toEqual([]);
    expect(commands.has('acme.a.run')).toBe(false);
  });

  it('runs the code of a plugin that is removed and added again', async () => {
    let version = 1;
    const { commands } = loadPlugins({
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
    commands.removePlugin('acme.a');
    commands.addPlugin(parsePluginManifest(manifest('acme.a', ['run']), { builtIn: false }));

    await expect(commands.run('acme.a.run')).resolves.toBe('version 2');
  });

  it('refuses a plugin that is already loaded', () => {
    const { commands } = loadPlugins({
      manifests: { '/plugins/acme.a/plugin.json': manifest('acme.a', ['run']) },
      entries: {},
    }, { builtIn: false, services });
    expect(() => commands.addPlugin(parsePluginManifest(manifest('acme.a', ['other']), { builtIn: false })))
      .toThrow('acme.a is already loaded.');
    expect(commands.has('acme.a.other')).toBe(false);
  });
});
