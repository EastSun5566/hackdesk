import aiPlugin from '../../plugins/hackdesk.ai/plugin.json';
import backlinksPlugin from '../../plugins/hackdesk.backlinks/plugin.json';
import dictationPlugin from '../../plugins/hackdesk.dictation/plugin.json';
import editorPlugin from '../../plugins/hackdesk.editor/plugin.json';
import exportPlugin from '../../plugins/hackdesk.export/plugin.json';
import hackmdPlugin from '../../plugins/hackdesk.hackmd/plugin.json';
import markdownPlugin from '../../plugins/hackdesk.markdown/plugin.json';
import outlinePlugin from '../../plugins/hackdesk.outline/plugin.json';
import palettePlugin from '../../plugins/hackdesk.palette/plugin.json';
import quickHackPlugin from '../../plugins/hackdesk.quick-hack/plugin.json';
import searchPlugin from '../../plugins/hackdesk.search/plugin.json';
import slidesPlugin from '../../plugins/hackdesk.slides/plugin.json';
import vaultPlugin from '../../plugins/hackdesk.vault/plugin.json';

import { isOwnCommand, listNeeded, parsePluginManifest } from './plugin-manifest';

/**
 * What the built-in plugins declare. The main process, which builds the menus, needs this too, and
 * its bundler can't list a folder, so each plugin in `plugins/` is named here.
 */
export const BUILT_IN_MANIFESTS = [aiPlugin, backlinksPlugin, dictationPlugin, editorPlugin, exportPlugin, hackmdPlugin, markdownPlugin, outlinePlugin, palettePlugin, quickHackPlugin, searchPlugin, slidesPlugin, vaultPlugin].map((manifest) => parsePluginManifest(manifest, { builtIn: true }));

/** The built-in plugins the user can turn off. HackDesk's own menus leave out what those add. */
const CAN_BE_OFF: readonly string[] = ['hackdesk.ai', 'hackdesk.dictation', 'hackdesk.quick-hack'];
export const canBeOff = (pluginId: string) => CAN_BE_OFF.includes(pluginId);

/** What the built-in plugins declare that are on. */
export const listBuiltInManifests = (off: readonly string[]) => BUILT_IN_MANIFESTS.filter(({ id }) => !off.includes(id));

/** Fails when no built-in plugin has it. */
export function getBuiltInPopup(popupId: string) {
  const popup = BUILT_IN_MANIFESTS.flatMap(({ contributes }) => contributes.popups).find(({ id }) => id === popupId);
  if (!popup) throw new Error(`Unknown popup: ${popupId}`);
  return popup;
}

/** The plugins that a popup's window runs: its own and those that one needs. */
export function listPopupPlugins(popupId: string) {
  const owner = BUILT_IN_MANIFESTS.find(({ contributes }) => contributes.popups.some(({ id }) => id === popupId));
  return owner ? listNeeded(owner.id, (pluginId) => BUILT_IN_MANIFESTS.find(({ id }) => id === pluginId)?.requires ?? []) : new Set<string>();
}

/** Fails for a command that only another plugin's own code may run. Only built-in plugins have those. */
export function requireNotPrivate(commandId: string) {
  const owner = BUILT_IN_MANIFESTS.find(({ contributes }) => contributes.commands.some((command) => isOwnCommand(command) && command.id === commandId));
  if (owner) throw new Error(`Only ${owner.id} itself can run ${commandId}.`);
}
