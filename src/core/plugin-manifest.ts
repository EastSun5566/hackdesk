import { z } from 'zod';

import { isValidCustomShortcutConfig } from '@/lib/keyboard-shortcuts';

/**
 * `plugin.json`, as RFC 0001 describes it. Only the parts HackDesk can act on are accepted: a field
 * from the RFC that isn't supported yet (slots, settings, `when`, …) is an error, not silently
 * ignored, so a plugin never seems to declare something that does nothing.
 */

const NAME = '[a-z0-9]+(?:-[a-z0-9]+)*';
const PLUGIN_ID = new RegExp(`^${NAME}\\.${NAME}$`);
const CONTRIBUTION_NAME = new RegExp(`^${NAME}$`);
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const pluginIdSchema = z.string().regex(PLUGIN_ID, 'Use <publisher>.<name> in lowercase kebab-case, like acme.word-count.');

/** The icons HackDesk has for commands. A new one is added when a plugin needs it. */
const COMMAND_ICONS = ['download'] as const;
export type CommandIcon = (typeof COMMAND_ICONS)[number];

const commandSchema = z.strictObject({
  id: z.string(),
  title: z.string().trim().min(1).max(80),
  /** What it does, in a sentence. The palette and Settings search it, and `keywords`, too. */
  description: z.string().trim().max(200).default(''),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  icon: z.enum(COMMAND_ICONS).optional(),
  /** What the command needs. Without it, the command is dimmed and says why. */
  when: z.literal('note').optional(),
});

const keybindingSchema = z.strictObject({
  command: z.string(),
  key: z.string().trim().refine(isValidCustomShortcutConfig, {
    message: 'Use a shortcut with a modifier, like mod+shift+w, that the editor and the system do not reserve.',
  }),
});

const manifestSchema = z.strictObject({
  id: pluginIdSchema,
  version: z.string().regex(SEMVER, 'Use a semantic version, like 0.1.0.'),
  api: z.literal('1'),
  title: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  contributes: z.strictObject({
    commands: z.array(commandSchema).max(200).default([]),
    keybindings: z.array(keybindingSchema).max(200).default([]),
  }).default({ commands: [], keybindings: [] }),
  // Disclosures only: plugins are trusted code (RFC 0001, Trust).
  permissions: z.array(z.string()).default([]),
});

export type PluginManifest = z.infer<typeof manifestSchema>;

function issue(path: (string | number)[], message: string) {
  return new Error(`${path.join('.')}: ${message}`);
}

/**
 * Validates a parsed `plugin.json`. Throws an error naming the first field that is wrong, so the
 * Plugins page and `hackdesk plugin check` can say what to fix.
 */
export function parsePluginManifest(value: unknown, { builtIn }: { builtIn: boolean }): PluginManifest {
  const result = manifestSchema.safeParse(value);
  if (!result.success) {
    const first = result.error.issues[0];
    throw issue(first?.path.map(String) ?? [], first?.message ?? 'Invalid plugin.json');
  }

  const manifest = result.data;
  if (manifest.id.startsWith('hackdesk.') && !builtIn) {
    throw issue(['id'], 'hackdesk. is reserved for built-in plugins.');
  }

  const commandIds = new Set<string>();
  manifest.contributes.commands.forEach((command, index) => {
    const name = command.id.startsWith(`${manifest.id}.`) ? command.id.slice(manifest.id.length + 1) : null;
    if (name === null || !CONTRIBUTION_NAME.test(name)) {
      throw issue(['contributes', 'commands', index, 'id'], `Name it ${manifest.id}.<name>, in lowercase kebab-case.`);
    }
    if (commandIds.has(command.id)) {
      throw issue(['contributes', 'commands', index, 'id'], `${command.id} is declared twice.`);
    }
    commandIds.add(command.id);
  });

  manifest.contributes.keybindings.forEach((keybinding, index) => {
    if (!commandIds.has(keybinding.command)) {
      throw issue(['contributes', 'keybindings', index, 'command'], `${keybinding.command} is not one of this plugin's commands.`);
    }
  });

  return manifest;
}
