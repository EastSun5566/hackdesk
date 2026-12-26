import type { PluginCommands } from '../plugins/plugin-commands';
import { CliError, readOptions } from './cli';

export const PLUGIN_HELP = `hackdesk plugin docs                  the guide to writing plugins; read it first
hackdesk plugin list                  the plugins and what is wrong with them (JSON)
hackdesk plugin new <id>              make a small plugin to start from; <id> is like me.daily
                                      --with main makes one that works without a window
hackdesk plugin check <id>            find errors, without running the plugin
hackdesk plugin apply <id>            check the plugin, then run it as its files are now
hackdesk plugin logs <id>             what it wrote to its console, and its errors
hackdesk plugin rollback <id>         go back to the version from before the last change
hackdesk plugin on|off <id>           turn a plugin on or off
hackdesk plugin remove <id>           move a plugin to the Trash

Write a plugin when the user wants HackDesk to do something new: a command, a shortcut, a view of a note, a section
beside it, a fence that draws something, a change to the editor. Its files are in ~/.hackdesk/plugins/<id>/, and you may
edit them directly.

- The first apply waits until the user allows the plugin in HackDesk: tell them before you run it. If your shell gives up
  first, the question stays; run apply again. If they say no, ask what they want instead of trying again.
- List in "permissions" everything the plugin uses. Listing more later asks the user again.
- Edit and apply until it says that the plugin works. Then tell the user how to use it.
- When the user says a plugin doesn't work, read its logs first. If they don't say enough, add console.log calls, apply,
  and ask the user to try again.
- After a rollback the plugin's files stay as they are: copy back the ones from the folder it prints before you apply again.
- Remove a plugin only when the user asks.
`;

const ACTIONS = {
  check: 'check', apply: 'apply', on: 'turnOn', off: 'turnOff', remove: 'remove', rollback: 'rollback', logs: 'logs',
} as const;

/** `hackdesk plugin …` (RFC 0001, Agents). */
export async function runPluginCommand(plugins: PluginCommands, args: string[]) {
  const { words: [action, id, ...rest], options } = readOptions('plugin', args, { with: 'value' });
  const isKnown = action !== undefined && (['list', 'docs', 'new'].includes(action) || Object.hasOwn(ACTIONS, action));
  if (!isKnown) {
    throw new CliError(`${action === undefined ? 'What about plugins?' : `plugin has no ${action}.`} Run: hackdesk help plugin`, 2);
  }
  if (options.with !== undefined && (action !== 'new' || options.with !== 'main')) throw new CliError('Only "plugin new <id>" takes --with, and only --with main.', 2);
  if (action === 'list' || action === 'docs') {
    if (id !== undefined) throw new CliError(`plugin ${action} takes nothing more.`, 2);
    return action === 'docs' ? plugins.readGuide() : `${JSON.stringify(await plugins.list())}\n`;
  }
  if (!id || rest.length > 0) throw new CliError(`plugin ${action} takes the id of one plugin, like me.daily.`, 2);
  const said = action === 'new'
    ? await plugins.create(id, { withMain: options.with === 'main' })
    : await plugins[ACTIONS[action as keyof typeof ACTIONS]](id);
  return `${said}\n`;
}
