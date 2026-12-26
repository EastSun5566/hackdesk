import type { PluginApi, PluginDocument, TextEdit } from './plugin-api';

export { splitFrontMatter } from '@/lib/front-matter';
export { fuzzySearch } from '@/lib/fuzzy-search';
export { countWordsInText } from '@/lib/count-words';
export { minimalChange } from './documents/minimal-change';
export type { CommandRun, CommandRunOptions, PluginDocument, TextEdit } from './plugin-api';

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

/** A note in the list of a provider. */
export type ProvidedNote = {
  /** Names the note in this provider, always the same. HackDesk makes its URI from it: `gist://note/<id>`. */
  id: string;
  title: string;
  /** The id of the folder it is in. */
  folder?: string | null;
  /** When it last changed, in milliseconds as `Date.now()` gives them. */
  updatedAt?: number | null;
};

export type ProvidedFolder = {
  id: string;
  title: string;
  /** The id of the folder it is in. */
  parent?: string | null;
};

/**
 * Notes that a plugin keeps, such as gists. HackDesk keeps unsaved text, saves it, and asks the user what to do when
 * a note was changed elsewhere.
 *
 * To say that something is wrong, throw: HackDesk shows the message. A call that takes 30 seconds fails.
 */
export type Provider = {
  /** All the notes, and the folders in the order to show them in. */
  list: () => MaybePromise<{ notes: ProvidedNote[]; folders?: ProvidedFolder[] }>;
  /** A note, or null when there is none. */
  read: (id: string) => MaybePromise<{
    title: string;
    text: string;
    /** Names this version of the note's title and text, such as a hash or a date. */
    revision?: string;
  } | null>;
  /**
   * Saves a note. Returns its new `revision`, or null without saving when the note is no longer at the one given.
   * If `read` gives no revisions, HackDesk reads the note first and compares the text itself.
   */
  write: (id: string, note: { title: string; text: string; revision?: string }) => MaybePromise<{ revision?: string } | null>;
  /** Makes a note, and returns its id. */
  create?: (note: { title: string; text: string; folder: string | null }) => MaybePromise<{ id: string; revision?: string }>;
  delete?: (id: string) => MaybePromise<void>;
  /** Null takes the note out of every folder. */
  moveNote?: (id: string, folder: string | null) => MaybePromise<void>;
  createFolder?: (folder: { title: string; parent: string | null }) => MaybePromise<{ id: string }>;
  /** Returns the folder's id if that changes with its title. */
  updateFolder?: (id: string, folder: { title: string }) => MaybePromise<{ id: string } | void>;
  moveFolder?: (id: string, parent: string | null) => MaybePromise<void>;
  deleteFolder?: (id: string) => MaybePromise<void>;
};

type MaybePromise<T> = T | Promise<T>;

/** What works without a window. The parts are the same as in `ui.tsx`, and so are the settings and what is stored. */
export type PluginMainApi = {
  commands: {
    /** Handles a command of this plugin that its `ui.tsx` doesn't handle. Returns a function that stops handling it. */
    handle: PluginApi['commands']['handle'];
    /**
     * Runs any command. One of HackDesk's own, or one a `ui.tsx` handles, runs in the window used last, and
     * fails when none is open. It reports nothing, and doesn't hear of `signal`.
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
  providers: {
    /**
     * Gives HackDesk the notes of a scheme this plugin's `plugin.json` declares. Call it before `activate` ends:
     * HackDesk starts the plugin when it needs one of the notes.
     */
    register: (scheme: string, provider: Provider) => void;
  };
  secrets: {
    /**
     * Gives what the user filled in for a setting of the type `secret`, or null when that is nothing yet. Fails when
     * the system's keyring is locked. Ask for it each time you need it: the user can change it.
     */
    get: (name: string) => Promise<string | null>;
  };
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
