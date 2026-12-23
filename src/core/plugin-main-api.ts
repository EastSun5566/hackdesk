import type { PluginApi } from './plugin-api';

export { splitFrontMatter } from '@/lib/front-matter';
export { fuzzySearch } from '@/lib/fuzzy-search';
export { countWordsInText } from '@/lib/count-words';
export { minimalChange } from './documents/minimal-change';

/**
 * `@hackdesk/plugin/main`: what a plugin's `main.ts` may import from HackDesk (RFC 0001, API v1).
 *
 * `main.ts` runs once, also while no window is open, in Node and apart from HackDesk's own process. It can use
 * Node and npm packages, and has no page to draw in.
 */

/** What works without a window. The parts are the same as in `ui.tsx`, and so are the settings and what is stored. */
export type PluginMainApi = {
  commands: {
    /** Handles a command of this plugin that its `ui.tsx` doesn't handle. Returns a function that stops handling it. */
    handle: PluginApi['commands']['handle'];
    /**
     * Runs any command. One of HackDesk's own, or one a `ui.tsx` handles, runs in the window used last, and
     * fails when none is open.
     */
    run: PluginApi['commands']['run'];
  };
  /** Calls `callback` when the plugin is turned off or reloaded. It has 2 seconds, then all that is left of the plugin ends. */
  onStop: (callback: () => void | Promise<void>) => void;
  settings: PluginApi['settings'];
  storage: PluginApi['storage'];
  ui: {
    /** Tells the user something: in the window in front, or with a notification of the system when none is. */
    notify: PluginApi['ui']['notify'];
  };
};

/** `activate` runs when a command needs it, or as HackDesk starts with `"activation": ["startup"]`. */
export function definePlugin(activate: (hd: PluginMainApi) => void | Promise<void>) {
  return activate;
}
