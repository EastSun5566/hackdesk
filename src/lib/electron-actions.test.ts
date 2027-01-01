import { afterEach, describe, expect, it } from 'vitest';

import { getFeatures, type ProviderFeature } from '@/core/providers/features';
import {
  APP_ACTIONS,
  canClash,
  getActionsWithShortcut,
  getElectronActions,
  getShortcutProblem,
  getActionDisabledReason,
  getActionLabel,
  getAgentActions,
  getElectronActionLabel,
  getElectronAction,
  getPluginActions,
  isElectronAction,
  isPluginCommand,
  isPluginPopup,
  isPluginView,
  setPluginsWithActions,
  getResolvedActionShortcut,
  isElectronActionEnabled,
  resolveWorkbenchShortcut,
  type ElectronActionContext,
} from './electron-actions';
import { ELECTRON_MENU_SCHEMA } from './electron-menu-schema';
import { shortcutConfigsOverlap } from './keyboard-shortcuts';
import { BUILT_IN_MANIFESTS } from '@/core/built-in-manifests';
import { parsePluginManifest } from '@/core/plugin-manifest';

const DISCONNECTED = 'Connect HackMD in Settings first.';
const vault = { workspaceFeatures: getFeatures('vault'), noteFeatures: getFeatures('vault') };

const baseContext: ElectronActionContext = {
  editorMode: 'standard',
  workspaceProblem: null,
  workspaceFeatures: getFeatures('hackmd'),
  noteFeatures: getFeatures('hackmd'),
  selectedFolderId: 'folder-1',
  canModifySelectedFolder: true,
  selectedNoteId: 'note-1',
  activeTabIsDraft: false,
  noteDirty: true,
  isSavingNote: false,
  openTabCount: 2,
  activePaneTabCount: 2,
  activePaneTabsToLeftCount: 0,
  activePaneTabsToRightCount: 1,
  navigationBackCount: 1,
  navigationForwardCount: 1,
  recentlyClosedTabCount: 1,
  paneCount: 1,
  inspectorCollapsed: false,
  navigatorCollapsed: false,
  bookOpen: false,
  bookContentsHidden: false,
  hasLocalVault: false,
  keyHintsVisible: true,
};

describe('electron action registry', () => {
  it('keeps Local Vault Finder available without a HackMD token', () => {
    expect(getActionDisabledReason(getElectronAction('search-notes'), { ...baseContext, ...vault, workspaceProblem: 'Local Vault is not open.' })).toBeNull();
  });

  it('has more for agents: a note to open, and commands that need an argument', () => {
    const plugin = parsePluginManifest({
      id: 'acme.a', version: '1.0.0', api: '1', title: 'A',
      contributes: {
        commands: [
          { id: 'acme.a.add', title: 'Add', effect: 'edit', args: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
          { id: 'acme.a.show', title: 'Show', effect: 'view', when: 'note' },
        ],
        views: [{ id: 'acme.a.view', title: 'Map', match: { language: 'markdown' } }],
      },
    }, { builtIn: false });
    const actions = getAgentActions([plugin]);
    expect(actions.map(({ id }) => id)).toEqual(['open-note', ...APP_ACTIONS.map(({ id }) => id), 'acme.a.add', 'acme.a.show', 'acme.a.view']);
    // The window shows a view, and a plugin runs its commands.
    expect(actions.slice(-3)).toEqual([
      expect.objectContaining({ fromPlugin: true, effect: 'edit' }),
      expect.objectContaining({ fromPlugin: true, effect: 'view', target: 'note' }),
      expect.not.objectContaining({ fromPlugin: true }),
    ]);
  });

  it('lists a plugin command with what its plugin.json says', () => {
    const [count, about, mark] = getPluginActions(parsePluginManifest({
      id: 'hackdesk.word-count',
      version: '1.0.0',
      api: '1',
      title: 'Word count',
      contributes: {
        commands: [
          { id: 'hackdesk.word-count.show', title: 'Show Word Count', description: 'Counts words.', keywords: ['length'], when: 'note' },
          { id: 'hackdesk.word-count.about', title: 'About Word Count' },
          { id: 'hackdesk.word-count.mark', title: 'Mark Long Sentences', when: 'editor' },
        ],
        keybindings: [{ command: 'hackdesk.word-count.show', key: 'mod+shift+y' }],
      },
    }, { builtIn: true }));

    expect(count).toMatchObject({
      id: 'hackdesk.word-count.show',
      label: 'Show Word Count',
      description: 'Counts words.',
      keywords: ['length'],
      category: 'note',
      scope: 'editor',
      defaultKeybinding: 'mod+shift+y',
      effect: 'edit',
      target: 'note',
    });
    expect(getActionDisabledReason(count, baseContext)).toBeNull();
    expect(getActionDisabledReason(count, { ...baseContext, selectedNoteId: null })).toBe('Select a note first.');

    expect(about).toMatchObject({ category: 'app', scope: 'global', defaultKeybinding: undefined, effect: 'edit', target: undefined });
    expect(getActionDisabledReason(about, { ...baseContext, selectedNoteId: null })).toBeNull();

    // The editor also has drafts.
    expect(mark).toMatchObject({ category: 'note', scope: 'editor' });
    expect(getActionDisabledReason(mark, { ...baseContext, selectedNoteId: null, openTabCount: 1 })).toBeNull();
    expect(getActionDisabledReason(mark, { ...baseContext, selectedNoteId: null, openTabCount: 0 })).toBe('Open a note tab first.');
  });

  it('has no two commands that ask for the same default key, built-in plugins included', () => {
    for (const platform of ['darwin', 'win32']) {
      const bound = [...APP_ACTIONS, ...BUILT_IN_MANIFESTS.flatMap(getPluginActions)].filter((action) => action.defaultKeybinding);
      const clashes = bound.flatMap((action, index) => bound.slice(index + 1)
        .filter((other) => canClash(action, other) && shortcutConfigsOverlap(action.defaultKeybinding!, other.defaultKeybinding!, platform))
        .map((other) => `${action.id} and ${other.id}`));
      expect(clashes, platform).toEqual([]);
    }
  });

  describe('with another plugin', () => {
    const board = (key: string) => parsePluginManifest({
      id: 'acme.board',
      version: '1.0.0',
      api: '1',
      title: 'Board',
      contributes: {
        commands: [{ id: 'acme.board.tidy', title: 'Tidy Board' }, { id: 'acme.board.sort', title: 'Sort Board' }],
        keybindings: [{ command: 'acme.board.tidy', key }, { command: 'acme.board.sort', key: 'mod+alt+9' }],
        views: [{ id: 'acme.board.board', title: 'Board', match: { language: 'markdown' } }],
      },
    }, { builtIn: false });
    afterEach(() => setPluginsWithActions(BUILT_IN_MANIFESTS));

    it('leaves out a command that needs an argument', () => {
      const args = (required: string[]) => ({ type: 'object', properties: { text: { type: 'string' } }, required });
      const manifest = parsePluginManifest({
        id: 'acme.a', version: '1.0.0', api: '1', title: 'A',
        contributes: { commands: [{ id: 'acme.a.add', title: 'Add', args: args(['text']) }, { id: 'acme.a.show', title: 'Show', args: args([]) }] },
      }, { builtIn: false });
      expect(getPluginActions(manifest).map(({ id }) => id)).toEqual(['acme.a.show']);
    });

    it('has its commands and views until it goes, and the built-in ones all along', () => {
      const before = getElectronActions();
      setPluginsWithActions([...BUILT_IN_MANIFESTS, board('mod+alt+8')]);
      expect(getElectronActions().map(({ id }) => id)).toEqual([
        ...before.map(({ id }) => id), 'acme.board.tidy', 'acme.board.sort', 'acme.board.board',
      ]);
      expect(getElectronAction('acme.board.tidy')).toMatchObject({ label: 'Tidy Board' });
      expect(isPluginView('acme.board.board')).toBe(true);
      expect(resolveWorkbenchShortcut('acme.board.tidy', undefined)).toBe('mod+alt+8');

      setPluginsWithActions(BUILT_IN_MANIFESTS);
      expect(getElectronActions()).toEqual(before);
      expect(isElectronAction('acme.board.tidy')).toBe(false);
      expect(isPluginView('acme.board.board')).toBe(false);
    });

    it('leaves out what a plugin keeps to itself', () => {
      const commands = BUILT_IN_MANIFESTS.flatMap(({ contributes }) => contributes.commands).filter((command) => command.private);
      expect(commands.map(({ id }) => id)).toContain('hackdesk.dictation.record');
      expect(commands.filter(({ id }) => isElectronAction(id))).toEqual([]);
    });

    it('keeps the commands of a built-in one that is missing, unless the user can turn it off', () => {
      const all = getElectronActions().map(({ id }) => id);
      setPluginsWithActions([]);
      expect(all.filter((id) => !isElectronAction(id))).toEqual(['hackdesk.ai.menu', 'hackdesk.dictation.toggle', 'hackdesk.quick-hack.popup']);
      expect(() => getElectronAction('hackdesk.ai.menu')).toThrow();
    });

    it('leaves a default key with the first command that has it, and the user\'s own key with the one they chose', () => {
      // Ctrl+Alt+9 is the other command's Mod+Alt+9 on Windows and Linux.
      setPluginsWithActions([...BUILT_IN_MANIFESTS, board('ctrl+alt+9')]);
      expect(resolveWorkbenchShortcut('acme.board.tidy', undefined)).toBe('ctrl+alt+9');
      expect(resolveWorkbenchShortcut('acme.board.sort', undefined)).toBeUndefined();
      expect(resolveWorkbenchShortcut('acme.board.sort', { 'acme.board.sort': 'mod+alt+9' })).toBe('mod+alt+9');

      // One of HackDesk's own two keys for the palette.
      setPluginsWithActions([...BUILT_IN_MANIFESTS, board('mod+shift+p')]);
      expect(resolveWorkbenchShortcut('acme.board.tidy', undefined)).toBeUndefined();
      expect(resolveWorkbenchShortcut('hackdesk.palette.show', undefined)).toBe('mod+k,mod+shift+p');
    });
  });

  it('tells plugin commands from HackDesk\'s own', () => {
    const plugin = BUILT_IN_MANIFESTS.flatMap(getPluginActions).map(({ id }) => id);
    expect(getActionsWithShortcut().map(({ id }) => id).filter(isPluginCommand)).toEqual(plugin);
  });

  describe('with a popup', () => {
    const popup = 'hackdesk.quick-hack.popup';
    const pin = 'hackdesk.quick-hack.pin';

    it('has a command that opens it, and its own commands only among the shortcuts', () => {
      expect(getElectronAction(popup)).toMatchObject({ label: 'Quick Hack', category: 'app', effect: 'never', global: true, defaultKeybinding: 'control+alt+h' });
      expect(isPluginPopup(popup)).toBe(true);
      expect(isPluginPopup(pin)).toBe(false);
      expect(isElectronAction(popup)).toBe(true);
      // Nothing but the popup can run its own.
      expect(isElectronAction(pin)).toBe(false);
      expect(getElectronActions().map(({ id }) => id)).not.toContain(pin);
      expect(getAgentActions(BUILT_IN_MANIFESTS).map(({ id }) => id)).not.toContain(pin);
      expect(getActionsWithShortcut().map(({ id }) => id)).toEqual(expect.arrayContaining([popup, pin]));
    });

    it('lets it share keys with the main window, but not a global shortcut', () => {
      const palette = 'hackdesk.palette.show';
      expect(resolveWorkbenchShortcut(palette, { [pin]: 'mod+k' })).toBe('mod+k,mod+shift+p');
      expect(resolveWorkbenchShortcut(pin, { [palette]: 'mod+shift+p' })).toBe('mod+shift+p');
      expect(resolveWorkbenchShortcut(palette, { [popup]: 'mod+k' })).toBe('none');
      expect(resolveWorkbenchShortcut(pin, { [popup]: 'mod+shift+p' })).toBe('none');
    });

    it('ignores saved keys that would take typing away', () => {
      expect(getShortcutProblem(popup, 'shift+f5')).toBe('modifier');
      expect(getShortcutProblem('save-note', 'shift+f5')).toBeNull();
      expect(resolveWorkbenchShortcut(popup, { [popup]: 'shift+f5' })).toBe('control+alt+h');
      // The default in its place still yields to another command that has the same keys.
      expect(resolveWorkbenchShortcut(popup, { [popup]: 'shift+f5', 'save-note': 'control+alt+h' })).toBe('none');
      expect(resolveWorkbenchShortcut(pin, { [pin]: 'mod+b' })).toBe('mod+shift+p');
      expect(resolveWorkbenchShortcut(pin, { [pin]: 'none' })).toBe('none');
    });
  });

  it('lists the commands only a person can use, each with a reason', () => {
    const reasons = Object.fromEntries(getElectronActions().flatMap(action => action.effect === 'never' ? [[action.id, action.notForAgents]] : []));
    expect(reasons).toEqual({
      'hackdesk.quick-hack.popup': 'It waits for the user to write something.',
      'open-leader-menu': 'It waits for the user’s next key.',
      'focus-next-region': 'It acts on where the user’s keyboard is.',
      'focus-previous-region': 'It acts on where the user’s keyboard is.',
      'scroll-half-page-up': 'It acts on where the user’s keyboard is.',
      'scroll-half-page-down': 'It acts on where the user’s keyboard is.',
      'focus-editor': 'It acts on where the user’s keyboard is.',
      'focus-navigator': 'It acts on where the user’s keyboard is.',
      'focus-inspector': 'It acts on where the user’s keyboard is.',
      'find-in-note': 'It waits for the user to type what to find.',
      'search-notes': 'It waits for the user to type what to find.',
      'hackdesk.palette.show': 'It waits for the user to type what to find.',
      'hackdesk.search.quick-open': 'It waits for the user to type what to find.',
      'hackdesk.ai.menu': 'It waits for the user to say what they want.',
      'attach-image': 'The user has to choose a file.',
      'import-markdown-note': 'The user has to choose a file.',
      'change-local-vault': 'The user has to choose a folder.',
    });
  });

  it('lists the commands an agent runs only after the user agrees or allows saving', () => {
    const withEffect = (effect: string) => getElectronActions().filter(action => action.effect === effect).map(({ id }) => id).sort();
    expect(withEffect('save')).toEqual([
      'duplicate-note', 'move-note-to-folder', 'new-folder', 'rename-folder', 'rename-note', 'save-as-template', 'save-note',
    ]);
    expect(withEffect('confirm')).toEqual([
      'clear-offline-copies', 'close-other-tabs', 'close-tab', 'close-tabs-to-right',
      'copy-markdown-link', 'copy-note-content', 'copy-note-link', 'delete-folder', 'delete-note',
      'export-debug-logs', 'hackdesk.dictation.toggle', 'hackdesk.export.markdown', 'open-note-web-editor', 'reveal-note-in-finder', 'reveal-vault-in-finder', 'share-note',
    ]);
  });

  it('counts what starts a note or changes its text as an edit', () => {
    expect(getElectronActions().filter(({ effect }) => effect === 'edit').map(({ id }) => id)).toEqual(['new-tab', 'new-note', 'new-note-from-template']);
  });

  it('says what a command acts on when it needs a selected note or folder', () => {
    const ready: ElectronActionContext = {
      ...baseContext,
      noteFeatures: [...getFeatures('hackmd'), ...getFeatures('vault')],
      activePaneTabsToLeftCount: 1,
      paneCount: 2,
      bookOpen: true,
      hasLocalVault: true,
    };
    // Every command can run here, so none escapes the check below.
    expect(APP_ACTIONS.filter(action => getActionDisabledReason(action, ready)).map(({ id }) => id)).toEqual(['set-editor-mode-standard']);
    const needing = (missing: Partial<ElectronActionContext>, target: string) => APP_ACTIONS
      .filter(action => action.effect !== 'never' && action.target !== target
        && !getActionDisabledReason(action, ready) && getActionDisabledReason(action, { ...ready, ...missing }))
      .map(({ id }) => id);
    // These act on the window or the open book, which only has to show a note.
    expect(needing({ selectedNoteId: null }, 'note')).toEqual(['previous-chapter', 'next-chapter', 'toggle-inspector']);
    expect(needing({ canModifySelectedFolder: false }, 'folder')).toEqual([]);
  });

  it('keeps action IDs unique and exposes menu shortcuts', () => {
    const ids = getElectronActions().map((action) => action.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(getElectronAction('new-note')).toMatchObject({
      label: 'New Note',
      menuAccelerator: 'Command+N',
    });
    expect(getElectronAction('new-folder')).toMatchObject({
      label: 'New Folder',
      menuAccelerator: 'Shift+CmdOrCtrl+N',
    });
    expect(getElectronAction('hackdesk.palette.show')).toMatchObject({
      label: 'Command Palette',
      category: 'navigation',
      defaultKeybinding: 'mod+k,mod+shift+p',
      rendererShortcut: true,
    });
    expect(getElectronAction('hackdesk.search.quick-open')).toMatchObject({
      label: 'Quick Open',
      category: 'navigation',
      defaultKeybinding: 'mod+p',
      rendererShortcut: true,
    });
    expect(getElectronAction('new-tab')).toMatchObject({
      label: 'New Tab',
      shortcut: '⌘T',
      menuAccelerator: 'CmdOrCtrl+T',
    });
    expect(getElectronAction('toggle-theme')).toMatchObject({
      label: 'Toggle Theme',
    });
    expect(getElectronAction('toggle-theme').shortcut).toBeUndefined();
    expect(getElectronAction('toggle-theme').menuAccelerator).toBeUndefined();
    expect(getElectronAction('set-editor-mode-vim')).toMatchObject({
      label: 'Use Vim Editor Mode',
      category: 'app',
    });
    expect(getElectronAction('set-editor-mode-emacs')).toMatchObject({
      label: 'Use Emacs Editor Mode',
      category: 'app',
    });
    expect(getElectronAction('set-editor-mode-kakoune')).toMatchObject({
      label: 'Use Kakoune Editor Mode',
      category: 'app',
    });
    expect(getElectronAction('toggle-navigator')).toMatchObject({
      label: 'Toggle Sidebar',
      shortcut: '⌘B',
      menuAccelerator: 'CmdOrCtrl+B',
    });
    expect(getElectronAction('focus-workspace')).toMatchObject({ label: 'Switch Workspace…', scope: 'global' });
    expect(getResolvedActionShortcut('toggle-hack-mode', undefined, 'darwin')).toBe('⌘.');
    expect(getResolvedActionShortcut('toggle-hack-mode', undefined, 'win32')).toBe('Ctrl+.');
    expect(getActionLabel(getElectronAction('toggle-hack-mode'), { ...baseContext, hackMode: true })).toBe('Leave Hack Mode');
    expect(getActionLabel(getElectronAction('toggle-hack-mode'), baseContext)).toBe('Enter Hack Mode');
    expect(getElectronAction('focus-workspace').defaultKeybinding).toBe('mod+shift+o');
    expect(getElectronAction('export-debug-logs')).toMatchObject({
      label: 'Export Debug Logs',
      menuAccelerator: 'Shift+CmdOrCtrl+L',
    });
    expect(getElectronAction('save-note')).toMatchObject({
      category: 'note',
      shortcut: '⌘S',
      menuAccelerator: 'CmdOrCtrl+S',
    });
    expect(getElectronAction('find-in-note')).toMatchObject({
      shortcut: '⌘F',
      menuAccelerator: 'CmdOrCtrl+F',
    });
    expect(getElectronAction('search-notes')).toMatchObject({
      label: 'Focus Note Finder',
      shortcut: '/',
    });
    expect(getElectronAction('search-notes').menuAccelerator).toBeUndefined();
    expect(getElectronAction('navigate-back')).toMatchObject({
      shortcut: '⌘[',
      menuAccelerator: 'CmdOrCtrl+[',
    });
    expect(getElectronAction('navigate-forward')).toMatchObject({
      shortcut: '⌘]',
      menuAccelerator: 'CmdOrCtrl+]',
    });
    expect(getElectronAction('hackdesk.export.markdown')).toMatchObject({
      label: 'Export Note as Markdown',
    });
    expect(getElectronAction('hackdesk.export.markdown').menuAccelerator).toBeUndefined();
    expect(getElectronAction('hackdesk.slides.view')).toMatchObject({ label: 'Show Slides', icon: 'slides', scope: 'editor' });
    expect(getElectronAction('attach-image')).toMatchObject({
      label: 'Attach Image…',
    });
    expect(getElectronAction('attach-image').shortcut).toBeUndefined();
    expect(getElectronAction('attach-image').menuAccelerator).toBeUndefined();
    expect(getElectronAction('import-markdown-note')).toMatchObject({
      label: 'Import Markdown Note',
      shortcut: '⌘O',
      menuAccelerator: 'CmdOrCtrl+O',
    });
    expect(getElectronAction('close-tab')).toMatchObject({
      label: 'Close Tab',
      menuAccelerator: 'CmdOrCtrl+W',
    });
    expect(getElectronAction('reopen-last-closed-tab')).toMatchObject({
      label: 'Reopen Last Closed Tab',
      menuAccelerator: 'Shift+CmdOrCtrl+T',
    });
    expect(getElectronAction('focus-next-tab')).toMatchObject({
      shortcut: '⌥⌘→',
      menuAccelerator: 'CmdOrCtrl+Alt+Right',
    });
    expect(getElectronAction('focus-previous-tab')).toMatchObject({
      shortcut: '⌥⌘←',
      menuAccelerator: 'CmdOrCtrl+Alt+Left',
    });
    expect(getElectronAction('focus-next-pane').shortcut).toBeUndefined();
    expect(getElectronAction('focus-next-pane').menuAccelerator).toBeUndefined();
    expect(getElectronAction('focus-previous-pane').shortcut).toBeUndefined();
    expect(getElectronAction('focus-previous-pane').menuAccelerator).toBeUndefined();
    expect(getElectronAction('focus-navigator')).toMatchObject({
      shortcut: '⇧⌘E',
      menuAccelerator: 'Shift+CmdOrCtrl+E',
    });
    expect(getElectronAction('focus-workspace')).toMatchObject({ shortcut: '⇧⌘O', menuAccelerator: 'Shift+CmdOrCtrl+O' });
    expect(getElectronAction('focus-editor').shortcut).toBeUndefined();
    expect(getElectronAction('focus-editor').menuAccelerator).toBeUndefined();
    expect(getElectronAction('focus-inspector').shortcut).toBeUndefined();
    expect(getElectronAction('focus-inspector').menuAccelerator).toBeUndefined();
    expect(getElectronAction('toggle-inspector').shortcut).toBeUndefined();
    expect(getElectronAction('toggle-inspector').menuAccelerator).toBeUndefined();
    expect(getElectronAction('split-pane-right')).toMatchObject({
      label: 'Split Pane Right',
      shortcut: '⌘\\',
      menuAccelerator: 'CmdOrCtrl+\\',
    });
  });

  it('exposes action labels and display shortcut helpers from the registry', () => {
    expect(getElectronActionLabel('toggle-navigator')).toBe('Toggle Sidebar');
    expect(getResolvedActionShortcut('hackdesk.palette.show', undefined, 'darwin')).toBe('⌘K, ⇧⌘P');
    expect(getResolvedActionShortcut('hackdesk.palette.show', { 'hackdesk.palette.show': 'mod+j' }, 'darwin')).toBe('⌘J');
    expect(getResolvedActionShortcut('hackdesk.palette.show', { 'hackdesk.palette.show': 'none' }, 'darwin')).toBeUndefined();
    expect(getResolvedActionShortcut('hackdesk.search.quick-open', undefined, 'win32')).toBe('Ctrl+P');
    expect(getResolvedActionShortcut('import-markdown-note', undefined, 'darwin')).toBe('⌘O');
    expect(getResolvedActionShortcut('focus-workspace', undefined, 'darwin')).toBe('⇧⌘O');
    expect(getResolvedActionShortcut('focus-workspace', undefined, 'win32')).toBe('Ctrl+Shift+O');
  });

  it('keeps the native menu schema linked to registered actions', () => {
    const actionIds = new Set(getElectronActions().map((action) => action.id));
    const menuActionIds = ELECTRON_MENU_SCHEMA.flatMap((section) => (
      section.items.flatMap((item) => item.type === 'action' ? [item.actionId] : [])
    ));

    expect(menuActionIds.length).toBeGreaterThan(0);
    expect(menuActionIds.every((actionId) => actionIds.has(actionId))).toBe(true);
    expect(ELECTRON_MENU_SCHEMA.find((section) => section.id === 'help')?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'link', url: 'https://api.hackmd.io/v1/docs/swagger.json' }),
    ]));
  });

  it('exposes categories for grouped command palette rendering', () => {
    expect(getElectronActions().map((action) => action.category)).toEqual(expect.arrayContaining([
      'create',
      'navigation',
      'view',
      'note',
      'folder',
      'app',
    ]));
  });

  it('offers version history only for a selected note, once HackMD is connected', () => {
    const action = getElectronAction('show-note-versions');

    expect(getActionDisabledReason(action, baseContext)).toBeNull();
    expect(getActionDisabledReason(action, { ...baseContext, selectedNoteId: null })).toBe('Select a note first.');
    expect(getActionDisabledReason(action, { ...baseContext, workspaceProblem: DISCONNECTED })).toBe(DISCONNECTED);
  });

  it('offers the trash only with HackMD connected, next to History in the View menu', () => {
    const action = getElectronAction('show-trash');
    const viewActionIds = ELECTRON_MENU_SCHEMA.find((section) => section.id === 'view')?.items
      .flatMap((item) => item.type === 'action' ? [item.actionId] : []) ?? [];

    expect(action.category).toBe('navigation');
    expect(getActionDisabledReason(action, { ...baseContext, workspaceProblem: DISCONNECTED })).toBe(DISCONNECTED);
    expect(viewActionIds.indexOf('show-trash')).toBe(viewActionIds.indexOf('go-history') + 1);
  });

  it('offers a command only where the workspace, or the place that keeps the note, has what it needs', () => {
    const unavailable = (context: Partial<ElectronActionContext>) => APP_ACTIONS
      .filter((action) => getActionDisabledReason(action, { ...baseContext, ...context }) === 'Not available in this workspace.')
      .map(({ id }) => id);
    const ofNotes = ['open-note-web-editor', 'show-note-versions', 'copy-note-link', 'copy-markdown-link', 'note-settings', 'share-note'];
    const ofWorkspaces = ['go-history', 'show-trash'];
    expect(unavailable({})).toEqual(['reveal-note-in-finder']);
    expect(new Set(unavailable(vault))).toEqual(new Set([...ofNotes, ...ofWorkspaces]));
    // The note decides, not the workspace on screen.
    expect(new Set(unavailable({ noteFeatures: vault.noteFeatures }))).toEqual(new Set(ofNotes));
    expect(new Set(unavailable({ workspaceFeatures: vault.workspaceFeatures }))).toEqual(new Set(['reveal-note-in-finder', ...ofWorkspaces]));
    // A plugin's, say, with nothing but notes to open and save.
    const ofChangeableNotes = ['attach-image', 'move-note-to-folder', 'delete-note'];
    const ofChangeableWorkspaces = ['new-note', 'new-folder', 'rename-folder', 'delete-folder', 'import-markdown-note', 'new-note-from-template', 'save-as-template', 'duplicate-note'];
    expect(new Set(unavailable({ canModifySelectedFolder: true, workspaceFeatures: [], noteFeatures: [] })))
      .toEqual(new Set(['reveal-note-in-finder', ...ofNotes, ...ofWorkspaces, ...ofChangeableNotes, ...ofChangeableWorkspaces]));
    // Each comes with its own part of it.
    const comesWith = (features: ProviderFeature[]) => {
      const missing = new Set(unavailable({ canModifySelectedFolder: true, workspaceFeatures: features, noteFeatures: features }));
      return [...ofChangeableNotes, ...ofChangeableWorkspaces].filter((id) => !missing.has(id as never));
    };
    expect(comesWith(['newNotes'])).toEqual(['new-note', 'import-markdown-note', 'new-note-from-template', 'duplicate-note']);
    expect(comesWith(['newNotes', 'newFolders'])).toEqual(['new-note', 'new-folder', 'import-markdown-note', 'new-note-from-template', 'save-as-template', 'duplicate-note']);
    for (const [feature, id] of [['images', 'attach-image'], ['moveNotes', 'move-note-to-folder'], ['deleteNotes', 'delete-note'], ['renameFolders', 'rename-folder'], ['deleteFolders', 'delete-folder']] as const) {
      expect(comesWith([feature])).toEqual([id]);
    }
    // A draft needs no place yet.
    expect(unavailable({ canStartDraft: true, workspaceFeatures: [], noteFeatures: [] })).not.toContain('new-note');
  });

  it('explains when note, tab, book and vault actions do not apply', () => {
    const reason = (id: Parameters<typeof getElectronAction>[0], context: Partial<ElectronActionContext> = {}) => (
      getActionDisabledReason(getElectronAction(id), { ...baseContext, ...context })
    );

    expect(reason('reveal-note-in-finder', { selectedNoteId: null })).toBe('Select a note first.');
    expect(reason('move-note-to-folder', { workspaceProblem: 'Local Vault is not open.' })).toBe('Local Vault is not open.');
    expect(reason('share-note', { workspaceProblem: DISCONNECTED })).toBe(DISCONNECTED);
    expect(reason('copy-note-link', { workspaceProblem: DISCONNECTED })).toBeNull();
    expect(reason('duplicate-note', { selectedNoteId: null })).toBe('Select a note first.');
    expect(reason('rename-note')).toBeNull();
    expect(reason('rename-note', { selectedNoteId: null })).toBe('Save the draft first; its first line becomes the title.');
    expect(reason('rename-note', { selectedNoteId: null, openTabCount: 0 })).toBe('Open a note tab first.');
    expect(reason('move-tab-left')).toBe('No tabs to the left in this pane.');
    expect(reason('move-tab-left', { activePaneTabsToLeftCount: 1 })).toBeNull();
    expect(reason('move-tab-right')).toBeNull();
    expect(reason('close-book')).toBe('Open a book first.');
    expect(reason('reveal-vault-in-finder')).toBe('Open a local folder first.');
    expect(getActionLabel(getElectronAction('toggle-book-contents'), { ...baseContext, bookOpen: true, bookContentsHidden: true })).toBe('Show Book Contents');
    expect(getActionLabel(getElectronAction('change-local-vault'), baseContext)).toBe('Open Local Folder…');
    expect(getActionLabel(getElectronAction('change-local-vault'), { ...baseContext, hasLocalVault: true })).toBe('Change Local Vault…');
  });

  it('reports disabled reasons from shared context', () => {
    expect(isElectronActionEnabled(getElectronAction('save-note'), baseContext)).toBe(true);
    expect(getActionDisabledReason(getElectronAction('save-note'), {
      ...baseContext,
      noteDirty: false,
    })).toBe('No unsaved note changes.');
    expect(isElectronActionEnabled(getElectronAction('save-note'), {
      ...baseContext,
      activeTabIsDraft: true,
      selectedNoteId: null,
    })).toBe(true);
    expect(getActionDisabledReason(getElectronAction('rename-folder'), {
      ...baseContext,
      selectedFolderId: null,
      canModifySelectedFolder: false,
    })).toBe('Select a folder first.');
    expect(getActionDisabledReason(getElectronAction('new-note'), {
      ...baseContext,
      workspaceProblem: DISCONNECTED,
    })).toBe('Connect HackMD in Settings first.');
    expect(getActionDisabledReason(getElectronAction('import-markdown-note'), {
      ...baseContext,
      workspaceProblem: 'Local Vault is not open.',
    })).toBe('Local Vault is not open.');
    expect(getActionDisabledReason(getElectronAction('hackdesk.export.markdown'), {
      ...baseContext,
      selectedNoteId: null,
    })).toBe('Select a note first.');
    expect(getActionDisabledReason(getElectronAction('attach-image'), {
      ...baseContext,
      selectedNoteId: null,
    })).toBe('Select a note first.');
    expect(getActionDisabledReason(getElectronAction('close-tab'), {
      ...baseContext,
      openTabCount: 0,
    })).toBe('Open a note tab first.');
    expect(getActionDisabledReason(getElectronAction('close-tabs-to-right'), {
      ...baseContext,
      activePaneTabsToRightCount: 0,
    })).toBe('No tabs to the right in this pane.');
    expect(getActionDisabledReason(getElectronAction('reopen-last-closed-tab'), {
      ...baseContext,
      recentlyClosedTabCount: 0,
    })).toBe('No recently closed note tabs.');
    expect(getActionDisabledReason(getElectronAction('navigate-back'), {
      ...baseContext,
      navigationBackCount: 0,
    })).toBe('No previous note location.');
    expect(getActionDisabledReason(getElectronAction('navigate-forward'), {
      ...baseContext,
      navigationForwardCount: 0,
    })).toBe('No next note location.');
    expect(getActionDisabledReason(getElectronAction('split-pane-right'), {
      ...baseContext,
      paneCount: 6,
    })).toBe('The editor holds up to 6 panes. Close one first.');
    expect(getActionDisabledReason(getElectronAction('split-pane-down'), { ...baseContext, paneCount: 5 })).toBeNull();
    expect(getActionDisabledReason(getElectronAction('toggle-pane-zoom'), { ...baseContext, paneCount: 1 })).toBe('Split the editor first.');
    expect(getActionLabel(getElectronAction('toggle-pane-zoom'), { ...baseContext, paneCount: 2, paneZoomed: true })).toBe('Restore Panes');
    expect(getActionDisabledReason(getElectronAction('move-tab-to-other-pane'), {
      ...baseContext,
      paneCount: 1,
    })).toBe('Split the editor before moving tabs between panes.');
    expect(getActionDisabledReason(getElectronAction('set-editor-mode-standard'), baseContext)).toBe(
      'Standard editor mode is already active.',
    );
    expect(getActionDisabledReason(getElectronAction('set-editor-mode-vim'), baseContext)).toBeNull();
    expect(getActionDisabledReason(getElectronAction('set-editor-mode-emacs'), {
      ...baseContext,
      editorMode: 'emacs',
    })).toBe('Emacs editor mode is already active.');
    expect(getActionDisabledReason(getElectronAction('set-editor-mode-kakoune'), {
      ...baseContext,
      editorMode: 'kakoune',
    })).toBe('Kakoune editor mode is already active.');
  });

  it('lets a saved shortcut keep keys that a later default also uses', () => {
    expect(resolveWorkbenchShortcut('open-leader-menu', { 'new-note': 'mod+j' })).toBe('none');
    expect(getResolvedActionShortcut('open-leader-menu', { 'new-note': 'mod+j' }, 'darwin')).toBeUndefined();
    expect(resolveWorkbenchShortcut('new-note', { 'new-note': 'mod+j' })).toBe('mod+j');
    expect(resolveWorkbenchShortcut('open-leader-menu', { 'new-note': 'mod+e' })).toBe('mod+j');
    expect(resolveWorkbenchShortcut('open-leader-menu', { 'open-leader-menu': 'mod+e', 'new-note': 'mod+j' })).toBe('mod+e');
  });
});
