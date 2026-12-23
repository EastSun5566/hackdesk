import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import { mustAsk, type UserPlugin, type UserPlugins } from '../../../../src/lib/user-plugins';
import type { AgentBridgeWindowResult } from '../agent-bridge/router';
import { checkPlugin } from './check-plugin';
import type { PluginQuestions } from './plugin-questions';
import { copyPluginTypes, type PluginTools } from './plugin-tools';
import type { UserPluginsService } from './user-plugins';

type PluginCommandsOptions = {
  plugins: UserPluginsService;
  questions: PluginQuestions;
  tools: PluginTools;
  /** Where the user's code editor finds the types. */
  typesFolder: string;
  hasWindow: () => boolean;
  /** Starts the plugin's `main.ts`, and gives what is wrong with it. Null when it has none. */
  startInBackground: (id: string) => Promise<{ problem: string | null } | null>;
  /** Starts the plugin's code in a window, and gives what is wrong with it. */
  startInWindow: (id: string) => Promise<AgentBridgeWindowResult<string | null>>;
};

/** The files `hackdesk plugin new` makes: the smallest plugin that does something, in a window or without one. */
function draftPlugin(id: string, withMain: boolean) {
  const title = id.slice(id.lastIndexOf('.') + 1).split('-').filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
  const command = `${id}.hello`;
  const manifest = {
    id,
    version: '0.1.0',
    api: '1',
    title,
    description: 'Says hello.',
    permissions: withMain ? ['background'] : [],
    contributes: { commands: [{ id: command, title: `Say Hello from ${title}` }] },
  };
  parsePluginManifest(manifest, { builtIn: false });
  return {
    'plugin.json': `${JSON.stringify(manifest, null, 2)}\n`,
    [withMain ? 'main.ts' : 'ui.tsx']: `import { definePlugin } from '@hackdesk/plugin${withMain ? '/main' : ''}';

export default definePlugin((hd) => {
  hd.commands.handle('${command}', () => {
    hd.ui.notify('Hello from ${title}.');
  });
});
`,
    'tsconfig.json': `${JSON.stringify({ extends: '../../plugin-types/tsconfig.json' }, null, 2)}\n`,
  };
}

/** A plugin's files may have an error now, which doesn't matter to a version that was built before. */
function ignoreFileErrors(list: UserPlugins): UserPlugins {
  return { ...list, plugins: list.plugins.map((plugin) => ({ ...plugin, error: null })) };
}

/**
 * What `hackdesk plugin` does. Each gives a sentence for the agent that ran it, or fails with an error that
 * says what to fix.
 */
export function createPluginCommands({ plugins, questions, tools, typesFolder, hasWindow, startInBackground, startInWindow }: PluginCommandsOptions) {
  async function find(id: string) {
    const { plugins: list } = await plugins.list();
    const plugin = list.find((candidate) => candidate.id === id);
    if (!plugin) throw new Error(`There is no plugin ${id} in ${plugins.folder}. List them with: hackdesk plugin list`);
    return plugin;
  }

  /** What the user allows the plugin, after asking them when HackDesk has to. */
  async function getConsent(plugin: UserPlugin) {
    if (!mustAsk(plugin)) return undefined;
    if (!hasWindow()) throw new Error('HackDesk has to ask the user about this plugin. Open a HackDesk window, then try again.');
    const allowed = await questions.ask(plugin, plugin.allowed ? 'reload' : 'turn-on');
    if (!allowed) throw new Error(`The user did not allow ${plugin.title}. Ask them before you try again.`);
    return allowed;
  }

  /** Starts a plugin that was turned on just now: most mistakes only show then. */
  async function start({ plugins: list, safeMode }: UserPlugins, id: string) {
    const plugin = list.find((candidate) => candidate.id === id);
    if (!plugin?.on || plugin.error) throw new Error(plugin?.error ?? `${id} is not there any more.`);
    const name = `${plugin.title} ${plugin.version}`;
    if (safeMode) return `${name} is on, but HackDesk is running without plugins. The user can start them in Settings → Plugins.`;
    const background = await startInBackground(id);
    const result = background?.problem ? null : await startInWindow(id);
    if (result?.status === 'no-window') {
      return background ? `${name} is on and works in the background.` : `${name} is on. It starts with the next HackDesk window.`;
    }
    const problem = result === null ? background?.problem : result.status === 'timed-out' ? 'It did not start in time.' : result.value;
    if (problem) throw new Error(`${name} is on, but it doesn’t work. ${problem}\nMore: hackdesk plugin logs ${id}`);
    return `${name} is on and works.`;
  }

  return {
    list: plugins.list,
    async create(id: string, { withMain = false } = {}) {
      const files = draftPlugin(id, withMain);
      const folder = join(await plugins.ensureFolder(), id);
      await copyPluginTypes(tools.types, typesFolder);
      await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
        throw error.code === 'EEXIST' ? new Error(`${folder} is already there.`) : error;
      });
      try {
        for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text);
      } catch (error) {
        await rm(folder, { recursive: true, force: true });
        throw error;
      }
      return `Made ${folder}. Edit it, then run: hackdesk plugin apply ${id}`;
    },
    async check(id: string) {
      const { title } = await find(id);
      await checkPlugin(join(plugins.folder, id), id, tools);
      return `${title} has no errors.`;
    },
    async apply(id: string) {
      const plugin = await find(id);
      await checkPlugin(join(plugins.folder, id), id, tools);
      return start(await plugins.apply(id, await getConsent(plugin)), id);
    },
    async turnOn(id: string) {
      const plugin = await find(id);
      if (plugin.allowed) {
        return start(ignoreFileErrors(await plugins.turnOn(id)), id);
      }
      if (plugin.error) throw new Error(plugin.error);
      return start(await plugins.turnOn(id, await getConsent(plugin)), id);
    },
    async rollback(id: string) {
      await find(id);
      const list = await plugins.goBack(id);
      const { title, version, on } = list.plugins.find((plugin) => plugin.id === id)!;
      const source = await plugins.getSourceFolder(id);
      const status = on ? await start(ignoreFileErrors(list), id) : `${title} ${version} is off.`;
      return `Went back. ${status} Your files did not change.${source ? ` This version’s are in ${source}` : ''}`;
    },
    async turnOff(id: string) {
      const { title } = await find(id);
      await plugins.turnOff(id);
      return `${title} is off.`;
    },
    async remove(id: string) {
      const { title } = await find(id);
      await plugins.remove(id);
      return `${title} is in the Trash.`;
    },
    async logs(id: string) {
      const { title } = await find(id);
      return plugins.readLog(id).join('\n') || `${title} has logged nothing since HackDesk started.`;
    },
    readGuide: () => readFile(join(tools.types, 'README.md'), 'utf8'),
  };
}

export type PluginCommands = ReturnType<typeof createPluginCommands>;
