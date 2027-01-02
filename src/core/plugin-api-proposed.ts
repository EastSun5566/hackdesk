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

/** What a plugin shows on a page of Settings. */
export type SettingsPageEntry = {
  /** `active` is whether its page is on screen. Settings searches the others, too, so they are there but hidden. */
  component: ComponentType<{ active: boolean }>;
  /** Puts these settings back to their defaults, when the user resets the page. */
  reset: () => Promise<void>;
};

/** What a popup is drawn with. */
export type PopupProps = {
  /** Whether it is on screen. A closed popup is only hidden, so that it opens at once the next time. */
  open: boolean;
  close: () => void;
  /** The keys of the plugin's commands, by the command's id: as they are shown, and as `aria-keyshortcuts` has them. */
  keys: Record<string, { label: string; aria: string }>;
};

export type ProposedApi = {
  commands: {
    /** Everything the window can do now, as the command palette lists it. */
    list: () => AppCommand[];
  };
  drafts: {
    /** Opens a new note with this text, unsaved, in the main window. Fails, saying why, when that window can't take it. */
    create: (draft: { text: string }) => Promise<void>;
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
  popups: {
    /** Shows a popup this plugin's `plugin.json` declares. */
    register: (popupId: string, component: ComponentType<PopupProps>) => void;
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
