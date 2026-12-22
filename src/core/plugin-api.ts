import type { CommandHandler } from './commands';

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
  };
};

export function definePlugin(activate: (hd: PluginApi) => void) {
  return activate;
}
