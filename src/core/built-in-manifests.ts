import backlinksPlugin from '../../plugins/hackdesk.backlinks/plugin.json';
import exportPlugin from '../../plugins/hackdesk.export/plugin.json';
import slidesPlugin from '../../plugins/hackdesk.slides/plugin.json';

import { parsePluginManifest } from './plugin-manifest';

/**
 * What the built-in plugins declare. The main process, which builds the menus, needs this too, and
 * its bundler can't list a folder, so each plugin in `plugins/` is named here.
 */
export const BUILT_IN_MANIFESTS = [backlinksPlugin, exportPlugin, slidesPlugin].map((manifest) => parsePluginManifest(manifest, { builtIn: true }));
