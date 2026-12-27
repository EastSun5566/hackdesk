import aiPlugin from '../../plugins/hackdesk.ai/plugin.json';
import backlinksPlugin from '../../plugins/hackdesk.backlinks/plugin.json';
import dictationPlugin from '../../plugins/hackdesk.dictation/plugin.json';
import editorPlugin from '../../plugins/hackdesk.editor/plugin.json';
import exportPlugin from '../../plugins/hackdesk.export/plugin.json';
import hackmdPlugin from '../../plugins/hackdesk.hackmd/plugin.json';
import markdownPlugin from '../../plugins/hackdesk.markdown/plugin.json';
import outlinePlugin from '../../plugins/hackdesk.outline/plugin.json';
import palettePlugin from '../../plugins/hackdesk.palette/plugin.json';
import searchPlugin from '../../plugins/hackdesk.search/plugin.json';
import slidesPlugin from '../../plugins/hackdesk.slides/plugin.json';
import vaultPlugin from '../../plugins/hackdesk.vault/plugin.json';

import { parsePluginManifest } from './plugin-manifest';

/**
 * What the built-in plugins declare. The main process, which builds the menus, needs this too, and
 * its bundler can't list a folder, so each plugin in `plugins/` is named here.
 */
export const BUILT_IN_MANIFESTS = [aiPlugin, backlinksPlugin, dictationPlugin, editorPlugin, exportPlugin, hackmdPlugin, markdownPlugin, outlinePlugin, palettePlugin, searchPlugin, slidesPlugin, vaultPlugin].map((manifest) => parsePluginManifest(manifest, { builtIn: true }));

/** The built-in plugins the user can turn off. HackDesk's own menus leave out what those add. */
const CAN_BE_OFF: readonly string[] = ['hackdesk.ai', 'hackdesk.dictation'];
export const canBeOff = (pluginId: string) => CAN_BE_OFF.includes(pluginId);

/** What the built-in plugins declare that are on. */
export const listBuiltInManifests = (off: readonly string[]) => BUILT_IN_MANIFESTS.filter(({ id }) => !off.includes(id));

/** Fails for a command that only another plugin's own code may run. Only built-in plugins have those. */
export function requireNotPrivate(commandId: string) {
  const owner = BUILT_IN_MANIFESTS.find(({ contributes }) => contributes.commands.some(({ id, private: isPrivate }) => isPrivate && id === commandId));
  if (owner) throw new Error(`Only ${owner.id} itself can run ${commandId}.`);
}
