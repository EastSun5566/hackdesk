import { readCommandArgs } from '../../../../src/core/command-args';
import type { PluginManifest } from '../../../../src/core/plugin-manifest';

/**
 * The commands of plugins, for agents to run (RFC 0001, Agents). HackDesk's own are left out: some delete or save
 * notes, which agents may not do, and most act on whatever the user has in front of them.
 */
export function createAgentCommands({ listPlugins, runCommand }: {
  /** The plugins that are on, built-in ones included. */
  listPlugins: () => Promise<PluginManifest[]>;
  /** Runs a command wherever its plugin handles it. */
  runCommand: (commandId: string, args: unknown) => Promise<unknown>;
}) {
  const listCommands = async () => (await listPlugins()).flatMap((plugin) => (
    plugin.contributes.commands.map((command) => ({ command, plugin: plugin.title }))
  ));

  return {
    list: async () => (await listCommands()).map(({ command: { id, title, description, when, args }, plugin }) => ({
      id, title, plugin, ...(description ? { description } : {}), when, args,
    })),
    /** Gives what the command gave: text as it is, anything else as JSON, and nothing as ''. */
    async run(commandId: string, given: Record<string, unknown>) {
      const found = (await listCommands()).find(({ command }) => command.id === commandId);
      if (!found) throw new Error(`No plugin that is on has a command ${commandId}. List them with: hackdesk commands`);
      const value = await runCommand(commandId, readCommandArgs(found.command, given));
      return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
    },
  };
}

export type AgentCommands = ReturnType<typeof createAgentCommands>;
