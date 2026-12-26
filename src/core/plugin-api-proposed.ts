import type { ComponentType, ReactNode } from 'react';

import type { EditorComponent } from './editor-host';
import type { PluginApi, PluginUser } from './plugin-api';

/** For an editor (`hd.proposed.editors`): where HackDesk shows a note that is loading. */
export { EDITOR_CONTENT_MAX_WIDTH, EDITOR_CONTENT_WIDTH, EDITOR_LINE_WIDTH, EDITOR_SIDE_PADDING } from '@/lib/editor-content-layout';
export type { DocumentConnection, EditorComponent, EditorHost } from './editor-host';
export type { Editor } from './editors';

/**
 * `@hackdesk/plugin/proposed`: API that may still change, so only built-in plugins can use it (RFC 0001,
 * Versioning). It is apart from `@hackdesk/plugin` so that the types user plugins get don't have it.
 */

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

/** How to follow a command while it runs. */
export type CommandRunOptions = {
  /** Ends it: `run` fails with the signal's reason at once, and the command is told. */
  signal?: AbortSignal;
  /** Gets what the command reports before it is done. */
  onProgress?: (value: unknown) => void;
};

/** What a plugin shows on a page of Settings. */
export type SettingsPageEntry = {
  /** `active` is whether its page is on screen. Settings searches the others, too, so they are there but hidden. */
  component: ComponentType<{ active: boolean }>;
  /** Puts these settings back to their defaults, when the user resets the page. */
  reset: () => Promise<void>;
};

export type ProposedApi = {
  commands: {
    /**
     * `hd.commands.run` for a command that takes a while. Only one the `main.ts` of a built-in plugin handles
     * hears of `signal` and can report; any other just runs.
     */
    run: (commandId: string, args?: unknown, options?: CommandRunOptions) => Promise<unknown>;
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
  settings: {
    /** Shows a `settings` slot entry this plugin's `plugin.json` declares. */
    register: (entryId: string, entry: SettingsPageEntry) => void;
  };
};

/** What a built-in plugin gets. */
export type BuiltInPluginApi = PluginApi & { proposed: ProposedApi };

/** `definePlugin` of `@hackdesk/plugin`, for a plugin that uses `hd.proposed`. */
export function definePlugin<Exports = void>(activate: (hd: BuiltInPluginApi) => void | ((user: PluginUser) => Exports)) {
  return activate;
}
