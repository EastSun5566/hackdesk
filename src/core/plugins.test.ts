import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CommandHandler, CommandRunOptions, PluginApi, PluginUser } from './plugin-api';
import type { BuiltInPluginApi } from './plugin-api-proposed';
import { createPlugins, type PluginSource } from './plugins';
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

type Setup = (hd: BuiltInPluginApi) => unknown;

function entry(setup: Setup) {
  return vi.fn(async () => ({ default: setup }));
}

/** A plugin in the folder with its id. */
function source(declared: { id: string }, code?: Setup | PluginSource['load'], options: Partial<PluginSource> = {}): PluginSource {
  const load = code && (vi.isMockFunction(code) ? code as PluginSource['load'] : entry(code as Setup));
  return { folder: declared.id, manifest: declared, builtIn: false, load, ...options };
}

/** A plugin with the command `run`, which gives `answer`. */
const answering = (id: string, answer: string, declared: object = {}) => source(
  { ...manifest(id, ['run']), ...declared },
  (hd) => { hd.commands.handle(`${id}.run`, () => answer); },
);

function load(sources: PluginSource[], given = services) {
  const plugins = createPlugins(given);
  plugins.add(sources);
  return plugins;
}

const commandsOf = (plugins: ReturnType<typeof createPlugins>) =>
  plugins.manifests().flatMap(({ contributes }) => contributes.commands.map(({ id }) => id));

afterEach(() => { vi.restoreAllMocks(); });

describe('loading plugins', () => {
  it('knows commands from plugin.json and starts a plugin only when one of its commands runs', async () => {
    const handler = vi.fn((args: unknown) => `counted ${JSON.stringify(args)}`);
    const code = entry((hd) => { hd.commands.handle('acme.word-count.show', handler); });
    const plugins = load([source(manifest('acme.word-count', ['show']), code)]);

    expect(plugins.failures()).toEqual([]);
    expect(commandsOf(plugins)).toEqual(['acme.word-count.show']);
    expect(code).not.toHaveBeenCalled();

    await expect(plugins.runCommand('acme.word-count.show', { words: 3 })).resolves.toBe('counted {"words":3}');
    await plugins.runCommand('acme.word-count.show');
    expect(code).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('lets a plugin run another plugin\'s command', async () => {
    const { runCommand } = load([
      source(manifest('acme.a', ['run']), (hd) => {
        hd.commands.handle('acme.a.run', () => hd.commands.run('acme.b.run'));
      }),
      answering('acme.b', 'from b'),
    ]);
    await expect(runCommand('acme.a.run')).resolves.toBe('from b');
  });

  it('starts a plugin at once when its plugin.json asks for that, and the others keep working when it fails', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const early = entry((hd) => { hd.commands.handle('acme.early.run', () => 'early'); });
    const late = entry((hd) => { hd.commands.handle('acme.late.run', () => 'late'); });
    const { runCommand, failures } = load([
      source({ ...manifest('acme.early', ['run']), activation: ['startup'] } as never, early),
      source({ ...manifest('acme.broken', ['run']), activation: ['startup'] } as never, () => { throw new Error('boom'); }),
      source(manifest('acme.late', ['run']), late),
    ]);

    expect(early).toHaveBeenCalledOnce();
    expect(late).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(failures()).toEqual([{ plugin: 'acme.broken', error: 'Could not start: boom' }]));
    expect(reported).toHaveBeenCalledExactlyOnceWith('Plugin acme.broken could not start: boom');
    await expect(runCommand('acme.early.run')).resolves.toBe('early');
    await expect(runCommand('acme.late.run')).resolves.toBe('late');
    expect(early).toHaveBeenCalledOnce();
  });

  it('tells the window when a plugin could not start, unless it is gone by then', async () => {
    const plugins = load([source(manifest('acme.a', ['run']), () => { throw new Error('No luck'); })]);
    const failures: unknown[] = [];
    plugins.onDidChange(() => failures.push(plugins.failures()));
    await expect(plugins.runCommand('acme.a.run')).rejects.toThrow('No luck');
    expect(failures).toEqual([[{ plugin: 'acme.a', error: 'Could not start: No luck' }]]);

    plugins.add([source(manifest('acme.a', ['run']), async () => { throw new Error('Too late'); })]);
    const running = plugins.runCommand('acme.a.run');
    plugins.remove('acme.a');
    failures.length = 0;
    await expect(running).rejects.toThrow('was turned off or reloaded');
    expect(failures).toEqual([]);
  });

  it('shows the editor before a command for it runs, and does not run it when there is none', async () => {
    const steps: string[] = [];
    const showEditor = vi.fn(async () => { steps.push('editor'); });
    const { runCommand } = load([source(
      { ...manifest('hackdesk.a', []), contributes: { commands: [{ id: 'hackdesk.a.sort', title: 'Sort', when: 'editor' }, { id: 'hackdesk.a.count', title: 'Count', when: 'note' }] } } as never,
      (hd) => {
        hd.commands.handle('hackdesk.a.sort', () => { steps.push('sort'); });
        hd.commands.handle('hackdesk.a.count', () => { steps.push('count'); });
      },
      { builtIn: true },
    )], { ...services, showEditor });
    await runCommand('hackdesk.a.sort');
    await runCommand('hackdesk.a.count');
    expect(steps).toEqual(['editor', 'sort', 'count']);

    showEditor.mockRejectedValueOnce(new Error('Open a note first.'));
    await expect(runCommand('hackdesk.a.sort')).rejects.toThrow('Open a note first.');
    expect(steps).toHaveLength(3);
  });

  it('runs a command no plugin has through the app', async () => {
    const runAppCommand = vi.fn(async () => 'from the app');
    const { runCommand } = load([source(manifest('acme.a', ['run']), (hd) => {
      hd.commands.handle('acme.a.run', () => hd.commands.run('search-notes', { query: 'plan' }));
    })], { ...services, runAppCommand });
    await expect(runCommand('acme.a.run')).resolves.toBe('from the app');
    expect(runAppCommand).toHaveBeenCalledExactlyOnceWith('search-notes', { query: 'plan' });
  });

  it('leaves the commands the window\'s code does not handle to its main.ts', async () => {
    const onError = vi.fn();
    const runInBackground = vi.fn(async (commandId: string, args: unknown) => [commandId, args] as unknown);
    const plugins = load([
      source(manifest('acme.only', ['run']), undefined, { runInBackground }),
      source(manifest('acme.both', ['here', 'there', 'other']), (hd) => {
        hd.commands.handle('acme.both.here', () => 'here');
        hd.commands.handle('acme.both.other', () => hd.commands.run('acme.only.run', 2));
      }, { runInBackground }),
    ], { ...services, onError });
    await expect(plugins.runCommand('acme.only.run', 1)).resolves.toEqual(['acme.only.run', 1]);
    await expect(plugins.runAnyCommand('acme.both.other')).resolves.toEqual(['acme.only.run', 2]);
    await expect(plugins.runCommand('acme.both.here')).resolves.toBe('here');
    await expect(plugins.runCommand('acme.both.there', 3)).resolves.toEqual(['acme.both.there', 3]);
    // It has put its error in the log itself.
    runInBackground.mockRejectedValueOnce(new Error('No disk'));
    await expect(plugins.runCommand('acme.only.run')).rejects.toThrow('No disk');
    expect(onError).not.toHaveBeenCalled();
    expect(plugins.failures()).toEqual([]);
  });

  it('turns off a plugin with a wrong plugin.json, says when one can\'t start, and keeps the others', async () => {
    const plugins = load([
      source({ id: 'acme.broken' }),
      source(manifest('acme.elsewhere', ['run']), undefined, { folder: 'acme.moved' }),
      source(manifest('acme.throws', ['run']), () => { throw new Error('boom'); }),
      source(manifest('acme.no-code', ['run'])),
      source(manifest('acme.odd', ['run']), vi.fn(async () => ({}))),
      answering('acme.fine', 'fine'),
    ]);
    const wrong = [
      { plugin: 'acme.broken', error: expect.stringMatching(/^version: /) },
      { plugin: 'acme.moved', error: 'id: acme.elsewhere must match its folder, acme.moved.' },
    ];
    expect(plugins.failures()).toEqual(wrong);
    expect(commandsOf(plugins)).toEqual(['acme.throws.run', 'acme.no-code.run', 'acme.odd.run', 'acme.fine.run']);

    await expect(plugins.runCommand('acme.throws.run')).rejects.toThrow('boom');
    await expect(plugins.runCommand('acme.no-code.run')).rejects.toThrow('it has no ui.ts.');
    await expect(plugins.runCommand('acme.odd.run')).rejects.toThrow('ui.ts must export a default function.');
    expect(plugins.failures()).toEqual([
      ...wrong,
      { plugin: 'acme.throws', error: 'Could not start: boom' },
      { plugin: 'acme.no-code', error: 'Could not start: it has no ui.ts.' },
      { plugin: 'acme.odd', error: 'Could not start: ui.ts must export a default function.' },
    ]);
    // What it declares stays where it was, and says why it doesn't work.
    await expect(plugins.runCommand('acme.throws.run')).rejects.toThrow('boom');
    await expect(plugins.runCommand('acme.unknown.run')).rejects.toThrow('Unknown command: acme.unknown.run');
    await expect(plugins.runCommand('acme.fine.run')).resolves.toBe('fine');
  });

  it('refuses a handler for a command the plugin did not declare, and says when a command has none', async () => {
    const { runCommand } = load([
      source(manifest('acme.a', ['run', 'forgotten']), (hd) => {
        hd.commands.handle('acme.a.run', () => {
          hd.commands.handle('acme.b.run', () => 'stolen');
        });
      }),
      source(manifest('acme.b', ['run'])),
    ]);
    await expect(runCommand('acme.a.run')).rejects.toThrow('acme.b.run is not declared in acme.a\'s plugin.json.');
    await expect(runCommand('acme.a.forgotten')).rejects.toThrow('acme.a did not handle acme.a.forgotten.');
  });

  it('takes back a handler, but not one that came after it', async () => {
    const takeBack: (() => void)[] = [];
    const { runCommand } = load([source(manifest('acme.a', ['run']), (hd) => {
      takeBack.push(hd.commands.handle('acme.a.run', () => 'first'), hd.commands.handle('acme.a.run', () => 'second'));
    })]);
    await expect(runCommand('acme.a.run')).resolves.toBe('second');
    takeBack[0]();
    await expect(runCommand('acme.a.run')).resolves.toBe('second');
    takeBack[1]();
    await expect(runCommand('acme.a.run')).rejects.toThrow('acme.a did not handle acme.a.run.');
  });

  it('runs a private command only for its own plugin', async () => {
    const own = { ...manifest('hackdesk.pad', ['read']), contributes: { commands: [{ id: 'hackdesk.pad.read', title: 'Read', private: true }] } };
    const run: PluginApi['commands']['run'][] = [];
    const plugins = load([
      source(own as never, (hd) => {
        hd.commands.handle('hackdesk.pad.read', () => 'read');
        run.push(hd.commands.run);
      }, { builtIn: true }),
      source(manifest('acme.a', ['run']), (hd) => { run.push(hd.commands.run); }),
    ]);
    await plugins.start('hackdesk.pad');
    await plugins.start('acme.a');
    await expect(run[0]!('hackdesk.pad.read')).resolves.toBe('read');
    await expect(run[1]!('hackdesk.pad.read')).rejects.toThrow('Only hackdesk.pad itself can run hackdesk.pad.read.');
  });

  describe('a command that takes a while', () => {
    const onError = vi.fn();
    afterEach(() => { onError.mockReset(); });

    /** Gives `hd.commands.run` of a plugin beside one with a `main.ts`. */
    function follow(runInBackground?: PluginSource['runInBackground'], here: CommandHandler = (args) => args) {
      let hd!: BuiltInPluginApi;
      const plugins = load([
        source(manifest('acme.slow', ['ask']), undefined, { runInBackground }),
        source(manifest('acme.ui', ['here']), (given) => {
          hd = given;
          hd.commands.handle('acme.ui.here', here);
        }),
      ], { ...services, onError });
      return plugins.start('acme.ui').then(() => hd.commands.run);
    }

    it('reports before it is done', async () => {
      const run = await follow(async (_commandId, args, options) => {
        options?.onProgress?.('Hel');
        options?.onProgress?.('lo');
        return args;
      });
      const onProgress = vi.fn();
      await expect(run('acme.slow.ask', 'done', { onProgress })).resolves.toBe('done');
      expect(onProgress.mock.calls).toEqual([['Hel'], ['lo']]);
      await expect(run('acme.slow.ask', 'alone')).resolves.toBe('alone');
      await expect(run('acme.ui.here', 'any command', { onProgress })).resolves.toBe('any command');
    });

    it('fails as soon as it is cancelled, and reports nothing more', async () => {
      let options!: CommandRunOptions;
      const runInBackground = vi.fn((_commandId: string, _args: unknown, given?: CommandRunOptions) => {
        options = given!;
        return new Promise(() => undefined);
      });
      const run = await follow(runInBackground);
      const controller = new AbortController();
      const onProgress = vi.fn();
      const running = run('acme.slow.ask', undefined, { signal: controller.signal, onProgress });
      await vi.waitFor(() => expect(runInBackground).toHaveBeenCalledOnce());
      expect(options.signal).toBe(controller.signal);
      controller.abort(new Error('Changed my mind'));
      await expect(running).rejects.toThrow('Changed my mind');
      options.onProgress!('late');
      expect(onProgress).not.toHaveBeenCalled();

      await expect(run('acme.slow.ask', undefined, { signal: controller.signal })).rejects.toThrow('Changed my mind');
      expect(runInBackground).toHaveBeenCalledOnce();
    });

    it('follows one that ui.tsx handles, too, and logs no error of one that was cancelled', async () => {
      const told = vi.fn();
      const run = await follow(undefined, async (args, { signal, progress }) => {
        progress(1);
        if (args === 'quick') return signal.aborted;
        await new Promise((resolve) => { signal.addEventListener('abort', resolve); });
        told();
        signal.throwIfAborted();
      });
      await expect(run('acme.ui.here', 'quick')).resolves.toBe(false);
      const onProgress = vi.fn();
      const controller = new AbortController();
      const running = run('acme.ui.here', undefined, { signal: controller.signal, onProgress });
      await vi.waitFor(() => expect(onProgress).toHaveBeenCalledExactlyOnceWith(1));
      controller.abort(new Error('Enough'));
      await expect(running).rejects.toThrow('Enough');
      await vi.waitFor(() => expect(told).toHaveBeenCalledOnce());
      await new Promise((resolve) => { setTimeout(resolve); });
      expect(onError).not.toHaveBeenCalled();
    });
  });

  it('keeps what may still change to built-in plugins', async () => {
    const lists: Setup = (hd) => hd.proposed.commands.list();
    const { runCommand } = load([
      source(manifest('acme.a', ['run']), lists),
      source(manifest('hackdesk.b', ['run']), (hd) => {
        lists(hd);
        hd.commands.handle('hackdesk.b.run', () => 'built in');
      }, { builtIn: true }),
    ]);
    await expect(runCommand('acme.a.run')).rejects.toThrow('hd.proposed may still change, so only built-in plugins can use it.');
    await expect(runCommand('hackdesk.b.run')).resolves.toBe('built in');
  });

  describe('slots', () => {
    const outline = { ...manifest('acme.outline', []), contributes: {
      commands: [{ id: 'acme.outline.show', title: 'Show' }],
      slots: [{ slot: 'details', id: 'acme.outline.section', title: 'Outline' }],
    } };

    it('lists entries from plugin.json, and starts the plugin once when two are first used together', async () => {
      const Section = () => null;
      const code = entry((hd) => {
        hd.slots.register('acme.outline.section', Section);
        hd.commands.handle('acme.outline.show', () => 'shown');
      });
      const { slots, runCommand } = load([source(outline, code)]);
      expect(slots()).toEqual([expect.objectContaining({ slot: 'details', id: 'acme.outline.section', title: 'Outline', pluginId: 'acme.outline' })]);
      expect(code).not.toHaveBeenCalled();

      await expect(Promise.all([slots()[0].load(), runCommand('acme.outline.show')])).resolves.toEqual([Section, 'shown']);
      expect(code).toHaveBeenCalledTimes(1);
    });

    it('lets a plugin render only the entries it declares, and asks it to render each', async () => {
      const other = load([source(outline, (hd) => { hd.slots.register('acme.other.section', () => null); })]);
      await expect(other.slots()[0].load()).rejects.toThrow('acme.other.section is not declared in acme.outline\'s plugin.json.');

      const none = load([source(outline, () => undefined)]);
      await expect(none.slots()[0].load()).rejects.toThrow('acme.outline did not provide acme.outline.section.');
    });
  });

  it('lists views from plugin.json, and starts the plugin when one is first shown', async () => {
    const view = { id: 'acme.board.board', title: 'Board', match: { language: 'markdown' } };
    const Board = () => null;
    const code = entry((hd) => { hd.views.register('acme.board.board', Board); });
    const { views } = load([source({ ...manifest('acme.board', []), contributes: { views: [view] } } as never, code)]);
    expect(views()).toEqual([expect.objectContaining({ ...view, pluginId: 'acme.board' })]);
    expect(code).not.toHaveBeenCalled();
    await expect(views()[0].load()).resolves.toBe(Board);
  });

  it('shows fences of the languages in plugin.json, one plugin per language', async () => {
    const chart = (id: string) => ({ ...manifest(id, []), contributes: { fences: [{ language: 'chart', title: 'Chart' }] } });
    const render = vi.fn();
    const plugins = load([
      source(chart('acme.charts'), (hd) => { hd.fences.register('chart', render); }),
      source(chart('acme.other')),
    ]);
    expect(plugins.fences()).toEqual([expect.objectContaining({ id: 'chart', title: 'Chart', pluginId: 'acme.charts' })]);
    expect(plugins.failures()).toEqual([{ plugin: 'acme.other', error: 'fences: acme.charts already shows chart.' }]);
    await expect(plugins.fences()[0].load()).resolves.toBe(render);

    // The other one has its turn once the language is free.
    plugins.remove('acme.charts');
    expect(plugins.fences().map(({ pluginId }) => pluginId)).toEqual(['acme.other']);
    expect(plugins.failures()).toEqual([]);
  });

  it('loads an editor from the plugin that declares it', async () => {
    const Editor = () => null;
    const editor = { id: 'hackdesk.pad.plain', title: 'Plain' };
    const { editors } = load([source(
      { ...manifest('hackdesk.pad', []), contributes: { editors: [editor] } } as never,
      (hd) => { hd.proposed.editors.register('hackdesk.pad.plain', Editor); },
      { builtIn: true },
    )]);
    expect(editors()).toEqual([expect.objectContaining({ ...editor, pluginId: 'hackdesk.pad' })]);
    await expect(editors()[0].load()).resolves.toBe(Editor);
  });

  it('loads a popup from the plugin that declares it', async () => {
    const Popup = () => null;
    const popup = { id: 'hackdesk.pad.popup', title: 'Pad', width: 480, height: 320 };
    const { popups } = load([source(
      { ...manifest('hackdesk.pad', []), contributes: { popups: [popup] } } as never,
      (hd) => { hd.proposed.popups.register('hackdesk.pad.popup', Popup); },
      { builtIn: true },
    )]);
    expect(popups()).toEqual([expect.objectContaining({ ...popup, pluginId: 'hackdesk.pad' })]);
    await expect(popups()[0].load()).resolves.toBe(Popup);
  });

  it('loads what a plugin shows in Settings', async () => {
    const shown = { component: () => null, reset: async () => undefined };
    const slot = { slot: 'settings', id: 'hackdesk.pad.settings', title: 'Pad', page: 'ai' };
    const { settings, slots } = load([source(
      { ...manifest('hackdesk.pad', []), contributes: { slots: [slot] } } as never,
      (hd) => { hd.proposed.settings.register('hackdesk.pad.settings', shown); },
      { builtIn: true },
    )]);
    expect(slots()).toEqual([]);
    expect(settings()).toEqual([expect.objectContaining({ ...slot, pluginId: 'hackdesk.pad' })]);
    await expect(settings()[0].load()).resolves.toBe(shown);
  });
});

describe('plugins that come and go', () => {
  it('replaces a plugin in place, runs its new code, and says so', async () => {
    const plugins = load([answering('acme.a', 'version 1'), answering('acme.b', 'b')]);
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('version 1');
    const changed = vi.fn(() => commandsOf(plugins));
    const stopListening = plugins.onDidChange(changed);

    plugins.add([answering('acme.a', 'version 2')]);
    expect(changed).toHaveLastReturnedWith(['acme.a.run', 'acme.b.run']);
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('version 2');

    plugins.remove('acme.a');
    expect(changed).toHaveLastReturnedWith(['acme.b.run']);
    await expect(plugins.runCommand('acme.a.run')).rejects.toThrow('Unknown command: acme.a.run');

    plugins.remove('acme.a');
    expect(changed).toHaveBeenCalledTimes(2);
    stopListening();
    plugins.add([answering('acme.a', 'version 3')]);
    expect(changed).toHaveBeenCalledTimes(2);
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('version 3');
  });

  it('gives another key only to what a reloaded plugin draws', () => {
    const drawing = (id: string) => source({ ...manifest(id, []), contributes: {
      slots: [{ slot: 'details', id: `${id}.section`, title: 'Section' }],
    } } as never, () => undefined);
    const plugins = load([drawing('acme.a'), drawing('acme.b')]);
    const [firstA, firstB] = plugins.slots();
    plugins.add([drawing('acme.a')]);
    const [secondA, secondB] = plugins.slots();
    expect(secondA.key).not.toBe(firstA.key);
    expect(secondB).toBe(firstB);
  });

  it('forgets why a plugin could not start once it is replaced', async () => {
    const plugins = load([source(manifest('acme.a', ['run']), () => { throw new Error('boom'); })]);
    await expect(plugins.runCommand('acme.a.run')).rejects.toThrow('boom');
    expect(plugins.failures()).toHaveLength(1);
    plugins.add([answering('acme.a', 'fixed')]);
    expect(plugins.failures()).toEqual([]);
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('fixed');
  });

  it('tells the app what went wrong, and whether the plugin could not start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const told: unknown[] = [];
    const plugins = load([
      source({ ...manifest('acme.start', []), activation: ['startup'] } as never, () => { throw new Error('No start'); }, { build: 'b1' }),
      source(manifest('acme.run', ['fail', 'forgotten']), (hd) => {
        hd.commands.handle('acme.run.fail', async () => { throw new Error('No run'); });
        hd.onStop(() => { throw new Error('No end'); });
      }),
    ], { ...services, onError: ({ folder, build }, error, whileStarting) => told.push([folder, build, (error as Error).message, whileStarting]) });
    await vi.waitFor(() => expect(told).toEqual([['acme.start', 'b1', 'No start', true]]));
    told.length = 0;
    await expect(plugins.runCommand('acme.run.fail')).rejects.toThrow('No run');
    await expect(plugins.runCommand('acme.run.forgotten')).rejects.toThrow('did not handle');
    plugins.remove('acme.run');
    expect(told).toEqual([
      ['acme.run', undefined, 'No run', false],
      ['acme.run', undefined, 'acme.run did not handle acme.run.forgotten.', false],
      ['acme.run', undefined, 'No end', false],
    ]);
  });

  it('calls onStop once when a plugin goes, last first, and goes on when one fails', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stopped: string[] = [];
    const plugins = load([source(manifest('acme.a', ['run']), (hd) => {
      hd.onStop(() => stopped.push('first'));
      hd.onStop(() => { throw new Error('stuck'); });
      hd.onStop(() => stopped.push('last'));
      hd.commands.handle('acme.a.run', () => undefined);
    })]);
    await plugins.runCommand('acme.a.run');
    expect(stopped).toEqual([]);
    plugins.remove('acme.a');
    expect(stopped).toEqual(['last', 'first']);
    expect(reported).toHaveBeenCalledExactlyOnceWith('Plugin acme.a could not clean up.', new Error('stuck'));
  });

  it('cleans up after a plugin that fails to start', async () => {
    const stopped = vi.fn();
    let late: PluginApi['onStop'] = () => undefined;
    const { runCommand } = load([source(manifest('acme.a', ['run']), (hd) => {
      hd.onStop(stopped);
      late = hd.onStop;
      throw new Error('boom');
    })]);
    await expect(runCommand('acme.a.run')).rejects.toThrow('boom');
    expect(stopped).toHaveBeenCalledOnce();
    late(stopped);
    expect(stopped).toHaveBeenCalledTimes(2);
  });

  it('does not use a plugin that started and went just after it was asked for something', async () => {
    const handler = vi.fn();
    const plugins = load([source({
      ...manifest('acme.a', ['run']),
      contributes: {
        commands: [{ id: 'acme.a.run', title: 'Run' }],
        views: [{ id: 'acme.a.board', title: 'Board', match: { language: 'markdown' } }],
      },
    } as { id: string }, (hd) => {
      hd.commands.handle('acme.a.run', handler);
      hd.views.register('acme.a.board', () => null);
    })]);
    await plugins.runCommand('acme.a.run');
    handler.mockClear();

    const running = plugins.runCommand('acme.a.run');
    const drawing = plugins.views()[0].load();
    plugins.remove('acme.a');
    const results = await Promise.allSettled([running, drawing]);
    expect(results.map((result) => result.status === 'rejected' && String(result.reason)))
      .toEqual(Array(2).fill('Error: acme.a was turned off or reloaded.'));
    expect(handler).not.toHaveBeenCalled();
  });

  it('does not start the code of a plugin that went while it was loading', async () => {
    const setup = vi.fn();
    let loaded: (module: unknown) => void = () => undefined;
    const plugins = load([source(manifest('acme.a', ['run']), vi.fn(() => new Promise((resolve) => { loaded = resolve; })))]);
    const running = plugins.runCommand('acme.a.run');
    plugins.add([answering('acme.a', 'new')]);
    loaded({ default: setup });
    await expect(running).rejects.toThrow('acme.a was turned off or reloaded.');
    expect(setup).not.toHaveBeenCalled();
    expect(plugins.failures()).toEqual([]);
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('new');
  });

  it('keeps old code away from the new version, and cleans up what it still starts', async () => {
    let old: PluginApi | null = null;
    const plugins = load([source(manifest('acme.a', ['run']), (hd) => {
      old = hd;
      hd.commands.handle('acme.a.run', () => 'old');
    })]);
    await plugins.runCommand('acme.a.run');
    plugins.add([answering('acme.a', 'new')]);
    await plugins.runCommand('acme.a.run');

    old!.commands.handle('acme.a.run', () => 'late');
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('new');
    const stopped = vi.fn();
    old!.onStop(stopped);
    expect(stopped).toHaveBeenCalledOnce();
  });
});

describe('plugins that need others', () => {
  /** A plugin with the command `run`. */
  const needing = (id: string, requires: string[], setup: Setup = () => undefined, activation?: string[]) =>
    source({ ...manifest(id, ['run']), requires, activation } as never, setup);

  it('starts the other one first, once, and gives what it offers', async () => {
    const started: string[] = [];
    const user = (id: string) => needing(id, ['acme.words'], (hd) => {
      started.push(id);
      const { count } = hd.plugins.get<{ count: (text: string) => number }>('acme.words');
      hd.commands.handle(`${id}.run`, () => count('one two'));
    });
    const { runCommand, failures } = load([user('acme.a'), user('acme.b'), needing('acme.words', [], () => {
      started.push('acme.words');
      return () => ({ count: (text: string) => text.split(' ').length });
    })]);
    expect(failures()).toEqual([]);
    expect(started).toEqual([]);
    await expect(Promise.all([runCommand('acme.a.run'), runCommand('acme.b.run')])).resolves.toEqual([2, 2]);
    expect(started).toEqual(['acme.words', 'acme.a', 'acme.b']);
  });

  it('gives only what requires names, and says when there is nothing', async () => {
    const { runCommand } = load([
      needing('acme.a', [], (hd) => { hd.plugins.get('acme.b'); }),
      needing('acme.b', []),
      needing('acme.c', ['acme.b'], (hd) => { hd.plugins.get('acme.b'); }),
    ]);
    await expect(runCommand('acme.a.run')).rejects.toThrow("acme.b is not in requires in acme.a's plugin.json.");
    await expect(runCommand('acme.c.run')).rejects.toThrow('acme.b offers nothing to other plugins.');
  });

  it('turns off a plugin whose other one is missing, off or needs it back, and says why', async () => {
    const setup = vi.fn();
    const plugins = load([
      needing('acme.last', ['acme.middle'], () => setup(), ['startup']),
      needing('acme.middle', ['acme.gone']),
      needing('acme.loop-a', ['acme.loop-b']),
      needing('acme.loop-b', ['acme.loop-a']),
      needing('acme.alone', []),
    ]);
    expect(commandsOf(plugins)).toEqual(['acme.alone.run']);
    expect(plugins.failures()).toEqual([
      { plugin: 'acme.last', error: 'requires: acme.gone, which acme.middle needs, is not available.' },
      { plugin: 'acme.middle', error: 'requires: acme.gone, which acme.middle needs, is not available.' },
      { plugin: 'acme.loop-a', error: 'requires: acme.loop-a needs acme.loop-b needs acme.loop-a.' },
      { plugin: 'acme.loop-b', error: 'requires: acme.loop-a, which acme.loop-b needs, is not available.' },
    ]);
    // Its code would load a moment later.
    await new Promise((resolve) => setTimeout(resolve));
    expect(setup).not.toHaveBeenCalled();

    // They start as soon as the missing one is there.
    plugins.add([needing('acme.gone', [])]);
    expect(commandsOf(plugins)).toEqual(['acme.last.run', 'acme.middle.run', 'acme.alone.run', 'acme.gone.run']);
    await vi.waitFor(() => expect(setup).toHaveBeenCalledOnce());
    expect(plugins.failures().map(({ plugin }) => plugin)).toEqual(['acme.loop-a', 'acme.loop-b']);
  });

  it('turns off a plugin that comes before the one it needs, when that one is off for another reason', () => {
    const chart = (id: string) => source({ ...manifest(id, []), contributes: { fences: [{ language: 'chart', title: 'Chart' }] } } as never);
    const plugins = load([needing('acme.a', ['acme.other']), chart('acme.charts'), chart('acme.other')]);
    expect(plugins.failures()).toEqual([
      { plugin: 'acme.a', error: 'requires: acme.other, which acme.a needs, is not available.' },
      { plugin: 'acme.other', error: 'fences: acme.charts already shows chart.' },
    ]);
  });

  it('does not start a plugin when the one it needs fails to', async () => {
    const setup = vi.fn();
    const { runCommand, failures } = load([
      needing('acme.a', ['acme.b'], setup),
      needing('acme.b', [], () => { throw new Error('boom'); }),
    ]);
    await expect(runCommand('acme.a.run')).rejects.toThrow('boom');
    expect(setup).not.toHaveBeenCalled();
    expect(failures().map(({ plugin }) => plugin)).toEqual(['acme.a', 'acme.b']);
  });

  /** One that keeps the names other plugins add to it, and one that adds its name. */
  function keeperAndUser() {
    const names: string[] = [];
    const log: string[] = [];
    const keeper = () => needing('acme.keeper', [], (hd) => {
      hd.onStop(() => log.push('keeper'));
      return ({ onStop }: PluginUser) => ({
        add: (name: string) => {
          names.push(name);
          onStop(() => names.splice(names.indexOf(name), 1));
        },
      });
    });
    const user = (id: string, requires = ['acme.keeper']) => needing(id, requires, (hd) => {
      hd.onStop(() => log.push(id));
      if (requires.includes('acme.keeper')) hd.plugins.get<{ add: (name: string) => void }>('acme.keeper').add(id);
      hd.commands.handle(`${id}.run`, () => undefined);
    });
    return { names, log, keeper, user };
  }

  it('takes out what a plugin added to another one when it goes or comes back', async () => {
    const { names, log, keeper, user } = keeperAndUser();
    const plugins = load([keeper(), user('acme.a'), user('acme.b')]);
    await plugins.runCommand('acme.a.run');
    await plugins.runCommand('acme.b.run');
    expect(names).toEqual(['acme.a', 'acme.b']);

    plugins.add([user('acme.a')]);
    expect(names).toEqual(['acme.b']);
    await plugins.runCommand('acme.a.run');
    expect(names).toEqual(['acme.b', 'acme.a']);

    plugins.remove('acme.b');
    expect(names).toEqual(['acme.a']);
    // The one it was added to went on all the while.
    expect(log).toEqual(['acme.a', 'acme.b']);
  });

  it('starts those that need a plugin again when it is replaced, and turns them off when it goes', async () => {
    const { names, log, keeper, user } = keeperAndUser();
    const plugins = load([keeper(), user('acme.a'), user('acme.b', ['acme.a']), user('acme.alone', [])]);
    await plugins.runCommand('acme.b.run');
    await plugins.runCommand('acme.alone.run');

    plugins.add([keeper()]);
    // Each before the one it needs.
    expect(log).toEqual(['acme.b', 'acme.a', 'keeper']);
    expect(names).toEqual([]);
    await plugins.runCommand('acme.b.run');
    expect(names).toEqual(['acme.a']);

    plugins.remove('acme.keeper');
    expect(names).toEqual([]);
    expect(commandsOf(plugins)).toEqual(['acme.alone.run']);
    expect(plugins.failures().map(({ plugin }) => plugin)).toEqual(['acme.a', 'acme.b']);
    expect(log).not.toContain('acme.alone');
  });
});

describe('changes of notes', () => {
  it('tells a plugin until it stops listening or is gone, and reports a listener that fails', async () => {
    const watching = { documents: new Set<() => void>(), folders: new Set<() => void>(), notes: new Set<() => void>() };
    const watch = (listeners: Set<() => void>) => (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    };
    const onError = vi.fn();
    const heard: string[] = [];
    let stopNotes!: () => void;
    const plugins = load([source(manifest('acme.a', ['run']), (hd) => {
      hd.commands.handle('acme.a.run', () => 'on');
      hd.documents.onDidChange(() => heard.push('document'));
      hd.documents.onDidChange(() => { throw new Error('boom'); });
      hd.folders.onDidChange(() => heard.push('folders'));
      stopNotes = hd.notes.onDidChange(() => heard.push('notes'));
      hd.notes.onDidChange(() => undefined);
    })], {
      ...services,
      onError,
      documents: { ...services.documents, onDidChange: watch(watching.documents) },
      folders: { ...services.folders, onDidChange: watch(watching.folders) },
      notes: { ...services.notes, onDidChange: watch(watching.notes) },
    });
    await plugins.runCommand('acme.a.run');
    const tell = () => [...watching.documents, ...watching.folders, ...watching.notes].forEach((listener) => listener());

    tell();
    expect(heard).toEqual(['document', 'folders', 'notes']);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ folder: 'acme.a' }), new Error('boom'), false);
    stopNotes();
    tell();
    expect(heard).toEqual(['document', 'folders', 'notes', 'document', 'folders']);
    plugins.remove('acme.a');
    expect(watching.documents.size + watching.folders.size + watching.notes.size).toBe(0);
  });
});

describe('settings and storage', () => {
  function createData(kept: Record<string, unknown> = {}) {
    const listeners = new Set<() => void>();
    const stopped = vi.fn();
    return {
      kept,
      listeners,
      stopped,
      store: {
        get: (id: string, kind: string, key: string) => kept[`${id} ${kind} ${key}`],
        set: async (id: string, kind: string, key: string, value: unknown) => {
          kept[`${id} ${kind} ${key}`] = value;
          for (const listener of [...listeners]) listener();
        },
        onDidChange: (_id: string, _kind: string, listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); stopped(); }; },
      },
    };
  }
  const timer = {
    ...manifest('acme.timer', []),
    activation: ['startup'],
    permissions: ['secrets'],
    contributes: { settings: { minutes: { type: 'number', title: 'Minutes', default: 25, max: 90 }, token: { type: 'secret', title: 'API token' } } },
  };
  async function startWith(data: ReturnType<typeof createData>) {
    const plugins = createPlugins({ ...services, data: data.store });
    let hd!: BuiltInPluginApi;
    plugins.add([source(timer, (given) => { hd = given; })]);
    await plugins.start('acme.timer');
    return { plugins, hd };
  }

  it('gives a plugin what the user chose if the setting can have it, else the default', async () => {
    const data = createData();
    const { hd } = await startWith(data);
    expect(hd.settings.get('minutes')).toBe(25);
    data.kept['acme.timer settings minutes'] = 50;
    expect(hd.settings.get<number>('minutes')).toBe(50);
    for (const old of [120, '50', null]) {
      data.kept['acme.timer settings minutes'] = old;
      expect(hd.settings.get('minutes')).toBe(25);
    }
    expect(() => hd.settings.get('seconds')).toThrow("seconds is not a setting in acme.timer's plugin.json.");
    expect(() => hd.settings.get('toString')).toThrow('is not a setting');
    expect(() => hd.settings.get('token')).toThrow('token is a secret. Read it in main.ts, with hd.secrets.get.');
  });

  it('stores values under the plugin, and tells it of changes until it stops', async () => {
    const data = createData();
    const { plugins, hd } = await startWith(data);
    const listener = vi.fn();
    hd.storage.onDidChange(listener);
    const stop = hd.settings.onDidChange(listener);
    await hd.storage.set('done', 3);
    expect(hd.storage.get<number>('done')).toBe(3);
    expect(data.kept).toEqual({ 'acme.timer storage done': 3 });
    expect(listener).toHaveBeenCalledTimes(2);
    hd.settings.onDidChange(() => undefined);
    stop();
    expect(data.listeners.size).toBe(2);
    plugins.remove('acme.timer');
    expect(data.listeners.size).toBe(0);
    expect(data.stopped).toHaveBeenCalledTimes(3);
  });
});
