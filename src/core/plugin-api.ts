import type { ComponentType } from 'react';

import type { CommandHandler } from './commands';

/** Splits a note into its front matter and the text after it, as HackDesk reads it. */
export { splitFrontMatter } from '@/lib/front-matter';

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
  document: PluginDocument;
  /**
   * What the view last gave `setState`, such as the slide it was on: JSON, kept with the tab, also
   * after a restart. It may come from an older version of the plugin, so check it.
   */
  state: unknown;
  /** The function stays the same, so an effect may depend on it. */
  setState: (state: unknown) => void;
}>;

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

export type PluginApi = {
  commands: {
    /** Handles a command this plugin's `plugin.json` declares. Returns a function that stops handling it. */
    handle: (commandId: string, handler: CommandHandler) => () => void;
    /** Runs any command, the plugin's own or another plugin's. */
    run: (commandId: string, args?: unknown) => Promise<unknown>;
  };
  documents: {
    /** The note in the active pane, or null when it shows none. */
    active: () => PluginDocument | null;
    /** Reads a note by its URI, open or not. Fails when it can't be read. */
    open: (uri: string) => Promise<PluginDocument>;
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
  };
  /** May still change, so only built-in plugins can use it (RFC 0001, Versioning). */
  proposed: {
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

export function definePlugin(activate: (hd: PluginApi) => void) {
  return activate;
}
