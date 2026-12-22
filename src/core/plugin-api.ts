import type { ComponentType, ReactNode } from 'react';

import type { EditorComponent } from './editor-host';

/** Splits a note into its front matter and the text after it, as HackDesk reads it. */
export { splitFrontMatter } from '@/lib/front-matter';
/** Finds and ranks what matches a query, as HackDesk's own searches do: typos, initials and words in any order count. */
export { fuzzySearch } from '@/lib/fuzzy-search';
/** Counts words as HackDesk shows them: each Chinese, Japanese or Korean character is one. */
export { countWordsInText } from '@/lib/editor-status-store';
/** The one edit that turns a text into another and leaves the rest alone, so cursors stay in place. */
export { minimalChange } from './documents/minimal-change';
/** For an editor, which is proposed API (`hd.proposed.editors`). The widths are where HackDesk shows a note that is loading. */
export { EDITOR_CONTENT_MAX_WIDTH, EDITOR_CONTENT_WIDTH, EDITOR_LINE_WIDTH, EDITOR_SIDE_PADDING } from '@/lib/editor-content-layout';
export type { DocumentConnection, EditorComponent, EditorHost } from './editor-host';
export type { Editor } from './editors';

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

/** What a section in Note Details gets. It is mounted again for each note. */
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

/** A note that links to another one. */
export type LinkingNote = {
  /** Different for each note in a list. */
  id: string;
  title: string;
  /** Where it is, for people: "My Workspace", "Team: design" or "Local Vault". */
  workspace: string;
  /** Shows it in a tab. */
  open: () => void;
};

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
};

/** Something HackDesk can do now: one of its own commands or a plugin's. */
export type AppCommand = {
  id: string;
  /** What it is called now, such as "Hide Book Contents". */
  title: string;
  /** What it is called at other times, when that differs. */
  otherTitle?: string;
  description: string;
  keywords: string[];
  /** `create`, `note`, `folder`, `view`, `navigation`, `app`, `account`, `settings`, `appearance`, `theme`, … */
  category: string;
  icon: ReactNode;
  /** Its keys, as they are shown. */
  shortcut?: string;
  /** Why it can't run now. */
  disabledReason?: string;
  /** Set when what it would choose is in use now: "Current theme". */
  current?: string;
};

export type CommandHandler = (args?: unknown) => unknown;

/** A plugin that uses what another one offers. */
export type PluginUser = {
  /** Calls `callback` when that plugin is turned off or reloaded: the time to take out what it added. */
  onStop: (callback: () => void) => void;
};

export type PluginApi = {
  commands: {
    /** Handles a command this plugin's `plugin.json` declares. Returns a function that stops handling it. */
    handle: (commandId: string, handler: CommandHandler) => () => void;
    /** Runs any command: the plugin's own, another plugin's or one of HackDesk's. */
    run: (commandId: string, args?: unknown) => Promise<unknown>;
  };
  documents: {
    /** The note in the active pane, or null when it shows none. */
    active: () => PluginDocument | null;
    /** Reads a note by its URI, open or not. Fails when it can't be read. */
    open: (uri: string) => Promise<PluginDocument>;
  };
  markdown: {
    fences: {
      /** Shows code fences of a language this plugin's `plugin.json` declares, while the cursor is not in them. */
      register: (language: string, render: FenceRenderer) => void;
    };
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
  slots: {
    /** Shows `component` as a slot entry this plugin's `plugin.json` declares. */
    render: (entryId: string, component: SlotComponent) => void;
  };
  views: {
    /** Shows notes as `component` in a view this plugin's `plugin.json` declares. */
    register: (viewId: string, component: ViewComponent) => void;
  };
  ui: {
    /** Tells the user about something that is done. For a failure, throw: HackDesk shows the error. */
    notify: (message: string, options?: { description?: string }) => void;
    /**
     * Lets the user pick from a searchable list. Resolves to the item, or null when they close the
     * list or something else opens in its place.
     */
    pick: <Item extends PickItem>(options: PickOptions<Item>) => Promise<Item | null>;
  };
  /** May still change, so only built-in plugins can use it (RFC 0001, Versioning). */
  proposed: {
    commands: {
      /** Everything the window can do now, as the command palette lists it. */
      list: () => AppCommand[];
    };
    editors: {
      /** Shows notes in `component`, an editor this plugin's `plugin.json` declares. */
      register: (editorId: string, component: EditorComponent) => void;
    };
    files: {
      /**
       * Asks where to save a text file and writes it. `name` is what to suggest, without an
       * extension; characters a file name can't have are replaced. Resolves to the path, or null
       * when the user cancels.
       */
      save: (file: { name: string; text: string; filters: { name: string; extensions: string[] }[] }) => Promise<string | null>;
    };
    notes: {
      /** The notes HackDesk has indexed that link to an open note. Fails when no open note is at `uri`. */
      backlinks: (uri: string) => Promise<LinkingNote[]>;
    };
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
