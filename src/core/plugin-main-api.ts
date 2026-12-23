import type { PluginApi, PluginDocument, TextEdit } from './plugin-api';

export { splitFrontMatter } from '@/lib/front-matter';
export { fuzzySearch } from '@/lib/fuzzy-search';
export { countWordsInText } from '@/lib/count-words';
export { minimalChange } from './documents/minimal-change';
export type { PluginDocument, TextEdit } from './plugin-api';

/**
 * `@hackdesk/plugin/main`: what a plugin's `main.ts` may import from HackDesk (RFC 0001, API v1).
 *
 * `main.ts` runs once, also while no window is open, in Node and apart from HackDesk's own process. It can use
 * Node and npm packages, and has no page to draw in.
 */

/** A note as it was when the plugin opened it. */
export type OpenedNote = PluginDocument & {
  /**
   * Edits the note, and gives it as it is then. Positions are in this object's `text`.
   *
   * When the note has unsaved changes, the edit joins them and the user saves it. Otherwise HackDesk saves it at
   * once. `onWillSave` and `onDidSave` don't hear of that. Fails when someone else changed the saved note since it
   * was opened: open it again.
   */
  edit: (edits: TextEdit | TextEdit[]) => Promise<OpenedNote>;
};

type Edits = TextEdit | TextEdit[] | null | undefined | void;

/** Gets a note as it is about to be saved, and returns what to change in it, if anything. */
export type WillSaveListener = (note: PluginDocument) => Edits | Promise<Edits>;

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
  documents: {
    /** Opens a note by its URI, with any unsaved changes. No window has to show it. Fails when it can't be read. */
    open: (uri: string) => Promise<OpenedNote>;
    /**
     * Calls `listener` before HackDesk saves a note from a tab. What it returns is changed in the note and saved
     * with it; its positions are in `note.text`, also when the user types meanwhile. Undo doesn't take it back.
     *
     * The save waits 2 seconds at most, for all plugins together. It goes on without a plugin that takes longer
     * or fails. After 3 times in a row, HackDesk doesn't ask that plugin until it is reloaded.
     *
     * Returns a function that stops it.
     */
    onWillSave: (listener: WillSaveListener) => () => void;
    /** Calls `listener` after HackDesk saved a note from a tab, with what was saved. Returns a function that stops it. */
    onDidSave: (listener: (note: PluginDocument) => void | Promise<void>) => () => void;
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
