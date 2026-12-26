import type { ComponentType, ReactNode } from 'react';

/** Splits a note into its front matter and the text after it, as HackDesk reads it. */
export { splitFrontMatter } from '@/lib/front-matter';
/**
 * Finds and ranks what matches a query, as HackDesk's own searches do: typos, initials and words in any order count.
 * `createFuzzySearch` prepares one list for many queries, for `items` of `hd.ui.pick`.
 */
export { createFuzzySearch, fuzzySearch } from '@/lib/fuzzy-search';
/** Counts words as HackDesk shows them: each Chinese, Japanese or Korean character is one. */
export { countWordsInText } from '@/lib/count-words';
/** The one edit that turns a text into another and leaves the rest alone, so cursors stay in place. */
export { minimalChange } from './documents/minimal-change';

/**
 * `@hackdesk/plugin`: all a plugin may import from HackDesk (RFC 0001, API v1). It grows with the
 * API; this is the part that exists.
 */

/** An open note as it was when the plugin asked for it. */
export type PluginDocument = {
  /** Its resource URI, such as `hackmd://note/<id>`. */
  uri: string;
  title: string;
  /** Its Markdown, with any unsaved changes. */
  text: string;
};

/** A note HackDesk knows of. Read its text with `hd.documents.open`. */
export type PluginNote = {
  /** Its resource URI, such as `hackmd://note/<id>`. */
  uri: string;
  title: string;
  /** What its workspace is called, for people, such as "My Workspace". */
  workspace: string;
};

/** A note in the workspace the window shows. */
export type WorkspaceNote = PluginNote & {
  /** The id of its folder in `hd.folders.list`, or null when that list doesn't have it. */
  folder: string | null;
  /** What it opens as. Read it when you draw: opening the note can change it, and `onDidChange` doesn't tell. */
  type: 'note' | 'slide' | 'book';
  tags: string[];
  /** When it last changed, in milliseconds since 1970; null when nothing says so. */
  updatedAt: number | null;
  /** What else finds the note but isn't shown, such as its description and its short id. */
  keywords: string[];
};

/** A folder in the workspace the window shows. */
export type WorkspaceFolder = {
  id: string;
  title: string;
  /** The id of the folder it is in, or null at the top. */
  parent: string | null;
};

/** Puts `insert` where the text from `from` up to `to` is. Without `to` it only inserts, and without `insert` it only deletes. */
export type TextEdit = { from: number; to?: number; insert?: string };

/** The note a view shows. */
export type ViewDocument = PluginDocument & {
  /**
   * Edits the note as typing does: at once, in every tab that shows it, and saved the same way.
   *
   * Positions are in this object's `text`. That stays so with several edits, and when the note has
   * changed since: HackDesk moves each edit over what it didn't know about. Throws when a position is
   * outside `text`, or once the view is closed.
   *
   * Undo and redo keys in the view take each call back and make it again. HackDesk does that itself;
   * a text field in the view keeps its own undo.
   */
  edit: (edits: TextEdit | TextEdit[]) => void;
  /**
   * Shows the line at `position`, which is in `text`, in the note's editor: the one in another pane,
   * or else the editor comes back in this tab. Throws as `edit` does.
   */
  reveal: (position: number) => void;
};

/**
 * What a section in Note Details gets. It is mounted again for each note.
 *
 * An item in the status line gets no props. It shows a few words, in the style HackDesk gives it, and
 * takes no space while it shows nothing.
 */
export type SlotComponent = ComponentType<{
  /** The note Note Details is about. */
  uri: string;
  /**
   * Shows a number after the section's title at the top of Note Details, as in "Backlinks (3)". The
   * function stays the same, so an effect may depend on it.
   */
  setCount: (count: number) => void;
}>;

/**
 * A view of a note, in the note's tab. It is mounted again for each note, and when the tab's pane
 * moves. The first thing in it that takes the keyboard gets the focus when its tab does.
 */
export type ViewComponent = ComponentType<{
  /** The note, with unsaved changes; new each time its text changes. */
  document: ViewDocument;
  /**
   * What the view last gave `setState`, such as the slide it was on: JSON, kept with the tab, also
   * after a restart. It may come from an older version of the plugin, so check it.
   */
  state: unknown;
  /** The function stays the same, so an effect may depend on it. */
  setState: (state: unknown) => void;
}>;

/** A code fence in a note. */
export type Fence = {
  /** What is between its first and last line. */
  text: string;
  /** What follows the language on its first line, such as `header="true" delimiter=";"`. */
  info: string;
  /**
   * False when what it shows is part of a line of text. Only `math` gets that: HackDesk shows `$x$`
   * and `$$x$$` with what a plugin has for `math` fences.
   */
  display: boolean;
};

/**
 * Shows a fence in `element`, which is empty and in the page; the plugin may give it classes and
 * styles. It runs again, with a new element, when the fence changes. When it throws, HackDesk shows
 * the error's message in place of the fence, so it should say what is wrong with the text. A click
 * shows the fence's source; a control in `element` stops that by stopping its `mousedown` event.
 */
export type FenceRenderer = (fence: Fence, element: HTMLElement) => void | Promise<void>;

/** A line in a list to pick from. */
export type PickItem = {
  /** Different for each item in a list, and the same for an item that stays while the user types. */
  id: string;
  title: string;
  /** Shown after the title, such as why the item can't be picked. */
  detail?: string;
  /** Words that find the item but aren't shown. */
  keywords?: string[];
  /** A heading above the item. Items of a group follow each other. */
  group?: string;
  icon?: ReactNode;
  /** The keys that do the same, as they are shown: "⌘K". */
  shortcut?: string;
  /** Marks what is in use now and says so to screen readers: "Current theme". */
  current?: string;
  disabled?: boolean;
  /** False to leave the title as it is, instead of marking the part that matches the query. */
  highlight?: false;
  /** True to mark the part of `detail` that matches the query, too. */
  highlightDetail?: boolean;
};

export type PickOptions<Item extends PickItem> = {
  /** Names the dialog. */
  title: string;
  /** Says what the field searches, such as "Search commands". */
  label?: string;
  /** Shown when nothing matches. */
  empty?: string;
  /**
   * What to pick from. HackDesk searches a list itself. A function gets what the user typed and
   * returns what to show, in order; it runs on every key, so it must be quick and change nothing.
   */
  items: Item[] | ((query: string) => Item[]);
  /**
   * What Escape does instead of only closing the list, such as showing the list this one was opened from.
   * `label` is shown beside the key: "Commands". `pick` then resolves to null.
   */
  back?: { label: string; run: () => void };
};

/** The run a command's handler works for. */
export type CommandRun = {
  /** Aborted when whoever ran the command no longer waits for it, such as a window that closed. */
  signal: AbortSignal;
  /** Tells whoever ran the command something before it is done, such as the next words of an answer. */
  progress: (value: unknown) => void;
};

/** How to follow a command while it runs. */
export type CommandRunOptions = {
  /** Cancels it: `run` fails with the signal's reason at once, and the command's handler is told. */
  signal?: AbortSignal;
  /** Gets what the command reports before it is done. */
  onProgress?: (value: unknown) => void;
};

export type CommandHandler = (args: unknown, run: CommandRun) => unknown;

/** A plugin that uses what another one offers. */
export type PluginUser = {
  /** Calls `callback` when that plugin is turned off or reloaded: the time to take out what it added. */
  onStop: (callback: () => void) => void;
};

export type PluginApi = {
  commands: {
    /**
     * Handles a command this plugin's `plugin.json` declares. What the handler returns goes to whoever ran the
     * command: another plugin, or an agent, which gets text as it is and anything else as JSON. Returns a function
     * that stops handling it.
     */
    handle: (commandId: string, handler: CommandHandler) => () => void;
    /** Runs any command: the plugin's own, another plugin's or one of HackDesk's. `options` follow one that takes a while. */
    run: (commandId: string, args?: unknown, options?: CommandRunOptions) => Promise<unknown>;
  };
  documents: {
    /** The note in the active pane, or null when it shows none. The same object until something in it changes. */
    active: () => PluginDocument | null;
    /**
     * Calls `listener` when `active` gives something else: another note, or a new title or text, so on every
     * key the user types. Returns a function that stops that.
     */
    onDidChange: (listener: () => void) => () => void;
    /** Reads a note by its URI, open or not. Fails when it can't be read. */
    open: (uri: string) => Promise<PluginDocument>;
  };
  fences: {
    /** Shows code fences of a language this plugin's `plugin.json` declares, while the cursor is not in them. */
    register: (language: string, render: FenceRenderer) => void;
  };
  folders: {
    /**
     * The folders in the workspace the window shows, each before the ones in it. The first is Root, with the
     * notes that are in no other. The same array until something in it changes.
     */
    list: () => readonly WorkspaceFolder[];
    /** The id of the folder selected in the sidebar, or null. */
    active: () => string | null;
    /** Calls `listener` when `list` or `active` gives something else. Returns a function that stops that. */
    onDidChange: (listener: () => void) => () => void;
    /** Selects a folder in the sidebar and shows it there. Fails when `list` doesn't have it. */
    show: (folderId: string) => Promise<void>;
  };
  notes: {
    /** The notes in the workspace the window shows. The same array until something in it changes. */
    list: () => readonly WorkspaceNote[];
    /**
     * The notes opened last, newest first: HackMD notes of any workspace, and those of the open Local Vault folder.
     * The same array until something in it changes.
     */
    recent: () => readonly PluginNote[];
    /** Calls `listener` when `list` or `recent` gives something else, such as after a note is deleted. Returns a function that stops that. */
    onDidChange: (listener: () => void) => () => void;
    /**
     * The notes that link to a note that is open or in `list`. HackDesk finds them in the Local Vault and in
     * the HackMD notes opened before.
     */
    backlinks: (uri: string) => Promise<PluginNote[]>;
    /**
     * The notes in `list` with all the words of `query` in their title or text, each with the part of its text
     * around a match. HackDesk searches one Local Vault folder, or the HackMD notes opened before.
     */
    search: (query: string) => Promise<(WorkspaceNote & { snippet: string })[]>;
    /**
     * Shows a note in a tab. With `reveal`, also in the sidebar, which then goes to the note's workspace, unless no
     * workspace lists it, as for someone else's note. Fails when there is none at `uri`.
     */
    show: (uri: string, options?: { reveal?: boolean }) => Promise<void>;
  };
  /**
   * Calls `callback` when the plugin is turned off or reloaded. HackDesk takes away all that was
   * registered on `hd` itself; this is for the rest, such as a timer or a listener on `window`.
   */
  onStop: (callback: () => void) => void;
  plugins: {
    /**
     * What another plugin offers to plugins. That plugin must be in `requires` in this one's
     * `plugin.json`; HackDesk then starts it first.
     */
    get: <Exports>(pluginId: string) => Exports;
  };
  settings: {
    /**
     * The value of a setting this plugin's `plugin.json` declares: what the user chose, or the default. It
     * always fits what `plugin.json` says, also when it was chosen for another version of the plugin.
     */
    get: <Value extends boolean | number | string = boolean | number | string>(name: string) => Value;
    /** Calls `listener` when the user changes one of the plugin's settings. Returns a function that stops that. */
    onDidChange: (listener: () => void) => () => void;
  };
  slots: {
    /** Shows `component` as a slot entry this plugin's `plugin.json` declares. */
    register: (entryId: string, component: SlotComponent) => void;
  };
  /**
   * JSON values the plugin keeps, also after a restart and in every window: 1 MB at most in all. They are in a
   * file anyone can read, so no place for a password.
   */
  storage: {
    /** What was last stored under `key`, or undefined. Store a new value instead of changing this one. */
    get: <Value = unknown>(key: string) => Value | undefined;
    /** Stores a value, or removes it when it is undefined. `get` gives it at once; this resolves when it is on disk. */
    set: (key: string, value: unknown) => Promise<void>;
    /** Calls `listener` when a value changes, in this window or another. Returns a function that stops that. */
    onDidChange: (listener: () => void) => () => void;
  };
  views: {
    /** Shows notes as `component` in a view this plugin's `plugin.json` declares. */
    register: (viewId: string, component: ViewComponent) => void;
  };
  ui: {
    /**
     * Tells the user about something that is done, with a notification of the system when HackDesk is not in
     * front. For a failure, throw: HackDesk shows the error.
     */
    notify: (message: string, options?: { description?: string }) => void;
    /**
     * Lets the user pick from a searchable list. Resolves to the item, or null when they close the
     * list or something else opens in its place.
     */
    pick: <Item extends PickItem>(options: PickOptions<Item>) => Promise<Item | null>;
  };
};

/**
 * `activate` runs once, when something the plugin declares is first used. A plugin that offers something
 * to other plugins returns a function: HackDesk calls it for each plugin that asks, and gives that one
 * what it returns (`hd.plugins.get`).
 */
export function definePlugin<Exports = void>(activate: (hd: PluginApi) => void | ((user: PluginUser) => Exports)) {
  return activate;
}
