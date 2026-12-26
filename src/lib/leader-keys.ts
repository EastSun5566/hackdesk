import {
  getActionDisabledReason,
  getActionLabel,
  getElectronAction,
  getResolvedActionShortcut,
  isElectronAction,
  type ElectronActionContext,
} from './electron-actions';
import type { ElectronActionId } from './electron-api';
import type { ShortcutOverrides } from './keyboard-shortcuts';

type LeaderGroup = { label: string; keys: Record<string, ElectronActionId> };
type LeaderEntry = LeaderGroup | ElectronActionId;

/**
 * The leader menu, letter by letter. Groups take one letter and their actions a second, so
 * Space n n makes a note. Letters echo the action where they can: r rename, x delete, s split.
 */
export const LEADER_KEYS: Record<string, LeaderEntry> = {
  n: {
    label: 'Note',
    keys: {
      n: 'new-note', t: 'new-note-from-template', r: 'rename-note', d: 'duplicate-note', m: 'move-note-to-folder',
      s: 'save-note', l: 'copy-note-link', k: 'copy-markdown-link', c: 'copy-note-content', i: 'note-settings', h: 'share-note', v: 'show-note-versions',
      e: 'hackdesk.export.markdown', b: 'open-as-book', p: 'present-note', x: 'delete-note',
    },
  },
  t: {
    label: 'Tab',
    keys: {
      w: 'close-tab', o: 'close-other-tabs', r: 'close-tabs-to-right', u: 'reopen-last-closed-tab',
      h: 'move-tab-left', l: 'move-tab-right', j: 'focus-next-tab', k: 'focus-previous-tab',
    },
  },
  p: {
    label: 'Pane',
    keys: {
      s: 'split-pane-right', d: 'split-pane-down', z: 'toggle-pane-zoom', '=': 'equalize-panes', m: 'move-tab-to-other-pane',
      h: 'focus-pane-left', j: 'focus-pane-down', k: 'focus-pane-up', l: 'focus-pane-right',
    },
  },
  g: {
    label: 'Go',
    keys: {
      w: 'focus-workspace', o: 'hackdesk.search.quick-open', s: 'search-notes', v: 'show-view-options', h: 'go-history', t: 'show-trash', b: 'navigate-back',
      f: 'navigate-forward', e: 'focus-editor', n: 'focus-navigator', d: 'focus-inspector',
    },
  },
  v: {
    label: 'View',
    keys: {
      s: 'toggle-navigator', f: 'toggle-hack-mode', d: 'toggle-inspector', t: 'toggle-theme', k: 'toggle-key-hints',
      c: 'toggle-book-contents', l: 'hackdesk.slides.view',
    },
  },
  a: { label: 'AI', keys: { a: 'hackdesk.ai.menu', d: 'hackdesk.dictation.toggle' } },
  f: { label: 'Folder', keys: { n: 'new-folder', r: 'rename-folder', x: 'delete-folder' } },
  k: 'hackdesk.palette.show',
  '?': 'show-keyboard-shortcuts',
  ',': 'open-settings',
};

const listCommands = ({ keys }: LeaderGroup) => Object.values(keys).filter(isElectronAction);

/** A group that plugins which are off leave with one command is named after that. */
function getGroupLabel(group: LeaderGroup, actionContext: ElectronActionContext) {
  const [first, ...others] = listCommands(group);
  return first && others.length === 0 ? getActionLabel(getElectronAction(first), actionContext) : group.label;
}

export type LeaderItem = {
  key: string;
  label: string;
  /** Set for an action; a group has none and opens the next level. */
  actionId?: ElectronActionId;
  /** The action's own shortcut, so the menu teaches it too. */
  shortcut?: string;
  disabledReason?: string;
};

export type LeaderLevel = { path: string[]; title: string[]; items: LeaderItem[] };

/** The menu at `path` (letters typed so far), or null when no such level exists. */
export function getLeaderLevel(path: string[], {
  actionContext,
  shortcuts,
  platform,
  characterShortcutsEnabled,
}: {
  actionContext: ElectronActionContext;
  shortcuts: ShortcutOverrides | undefined;
  platform: string;
  characterShortcutsEnabled: boolean;
}): LeaderLevel | null {
  let entries: Record<string, LeaderEntry> = LEADER_KEYS;
  const title = ['Commands'];
  for (const key of path) {
    const entry = entries[key];
    if (!entry || typeof entry === 'string' || listCommands(entry).length === 0) return null;
    entries = entry.keys;
    title.push(getGroupLabel(entry, actionContext));
  }
  return {
    path,
    title,
    // The plugins of a command, or of all in a group, may be off.
    items: Object.entries(entries).filter(([, entry]) => (typeof entry === 'string' ? isElectronAction(entry) : listCommands(entry).length > 0)).map(([key, entry]): LeaderItem => {
      if (typeof entry !== 'string') return { key, label: getGroupLabel(entry, actionContext) };
      const action = getElectronAction(entry);
      return {
        key,
        label: getActionLabel(action, actionContext),
        actionId: entry,
        shortcut: getResolvedActionShortcut(entry, shortcuts, platform, characterShortcutsEnabled)?.split(', ')[0],
        disabledReason: getActionDisabledReason(action, actionContext) ?? undefined,
      };
    }),
  };
}

/** Every full key sequence and the action it runs, such as ['n', 'n'] → new-note. */
export function leaderSequences(entries: Record<string, LeaderEntry> = LEADER_KEYS, prefix: string[] = []): [string[], ElectronActionId][] {
  return Object.entries(entries).flatMap(([key, entry]) => (typeof entry === 'string'
    ? [[[...prefix, key], entry] as [string[], ElectronActionId]]
    : leaderSequences(entry.keys, [...prefix, key])));
}
