import aiPlugin from '../../plugins/hackdesk.ai/plugin.json';
import backlinksPlugin from '../../plugins/hackdesk.backlinks/plugin.json';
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
export const BUILT_IN_MANIFESTS = [aiPlugin, backlinksPlugin, editorPlugin, exportPlugin, hackmdPlugin, markdownPlugin, outlinePlugin, palettePlugin, searchPlugin, slidesPlugin, vaultPlugin].map((manifest) => parsePluginManifest(manifest, { builtIn: true }));
