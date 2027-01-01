import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getFeatures } from '@/core/providers/features';
import { toast } from '@/components/ui/toast';
import type { PickItem, PickOptions } from '@/core/plugin-api';
import type { AppCommand, BuiltInPluginApi } from '@/core/plugin-api-proposed';
import type { ElectronActionContext } from '@/lib/electron-actions';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import type { ShortcutOverrides } from '@/lib/keyboard-shortcuts';
import { HACKDESK_THEME_PRESETS, type ThemeMode, type ThemePresetId } from '@/lib/themes';

import { plugins, runPluginCommand } from './plugins';
import { pickFromList } from './pick-from-list';
import { createOverlayWrapper } from './test-overlays';
import { usePluginWorkbench } from './usePluginWorkbench';
import { WorkbenchPicker } from './WorkbenchPicker';
import { SETTINGS_TABS } from './SettingsDialogConfig';
import { getActionCommands, getChoiceCommands } from './workbench-commands';
import { useOverlay } from './WorkbenchOverlaysContext';

const context: ElectronActionContext = {
  activeTabIsDraft: false,
  activePaneTabCount: 1,
  activePaneTabsToLeftCount: 0,
  activePaneTabsToRightCount: 0,
  canModifySelectedFolder: true,
  editorMode: 'standard',
  inspectorCollapsed: true,
  isSavingNote: false,
  navigationBackCount: 0,
  navigationForwardCount: 0,
  navigatorCollapsed: false,
  noteDirty: false,
  openTabCount: 1,
  paneCount: 1,
  recentlyClosedTabCount: 0,
  workspaceProblem: null,
  workspaceFeatures: getFeatures('hackmd'),
  noteFeatures: getFeatures('hackmd'),
  selectedFolderId: 'folder-alpha',
  selectedNoteId: 'exact',
  bookOpen: false,
  bookContentsHidden: false,
  hasLocalVault: false,
  keyHintsVisible: true,
};

type WorkbenchState = {
  context: ElectronActionContext;
  shortcuts?: ShortcutOverrides;
  hasHackmdApiToken: boolean;
  themeMode: ThemeMode;
  themePresetId: ThemePresetId;
  extraCommands?: AppCommand[];
};

/** The window's picker and commands, with the palette plugin itself behind them. */
function renderWorkbench(initial: Partial<WorkbenchState> = {}) {
  const { store, wrapper } = createOverlayWrapper();
  const calls = {
    openDraftWithText: vi.fn(async () => undefined),
    runAction: vi.fn(),
    showEditor: vi.fn(async () => undefined),
    showFinderResults: vi.fn(),
    connectHackmd: vi.fn(),
    disconnectHackmd: vi.fn(),
    openSettings: vi.fn(),
    selectThemeMode: vi.fn(),
    selectThemePreset: vi.fn(),
  };

  function Workbench(state: WorkbenchState) {
    const onClosed = usePluginWorkbench({
      overlayStore: store,
      openDraftWithText: calls.openDraftWithText,
      listActions: () => [
        ...getActionCommands(state.context, { shortcuts: state.shortcuts, platform: 'darwin', characterShortcutsEnabled: true }),
        ...state.extraCommands ?? [],
      ],
      listChoices: () => getChoiceCommands({ ...state, ...calls, themePresets: HACKDESK_THEME_PRESETS, settingsTabs: SETTINGS_TABS }),
      runAction: calls.runAction,
      showEditor: calls.showEditor,
      showFinderResults: calls.showFinderResults,
    });
    return (
      <WorkbenchPicker
        state={useOverlay(overlays => overlays.picker)}
        folderTree={buildHackmdFolderTree([])}
        selectedFolderId={null}
        onStateChange={next => store.controls.set('picker', next)}
        onPickFolder={vi.fn()}
        onClosed={onClosed}
      />
    );
  }

  const state: WorkbenchState = { context, hasHackmdApiToken: true, themeMode: 'system', themePresetId: 'hackmd-neo', ...initial };
  const view = render(<Workbench {...state} />, { wrapper });
  return { ...calls, store, setState: (next: Partial<WorkbenchState>) => view.rerender(<Workbench {...state} {...next} />) };
}

const queryPalette = () => screen.queryByRole('dialog', { name: 'Command Palette' });

async function openPalette(search = '') {
  runPluginCommand('hackdesk.palette.show');
  const input = await screen.findByRole('combobox', { name: 'Search commands' });
  fireEvent.change(input, { target: { value: search } });
  return input;
}

/** Runs what the palette shows as `name`, and waits for the palette to close. */
async function pick(name: RegExp | string) {
  fireEvent.click(screen.getByRole('option', { name }));
  await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
}

const headings = () => Array.from(document.querySelectorAll('[cmdk-group-heading]')).map((heading) => heading.textContent);

it('lets a built-in plugin open a draft, and says why when it can’t', async () => {
  const { openDraftWithText } = renderWorkbench();
  let hd!: BuiltInPluginApi;
  act(() => plugins.add([{
    folder: 'hackdesk.pad',
    builtIn: true,
    manifest: { id: 'hackdesk.pad', version: '1.0.0', api: '1', title: 'Pad', contributes: { commands: [{ id: 'hackdesk.pad.run', title: 'Run' }] } },
    load: async () => ({ default: (api: BuiltInPluginApi) => { hd = api; api.commands.handle('hackdesk.pad.run', () => undefined); } }),
  }]));
  await act(() => plugins.runCommand('hackdesk.pad.run'));
  await hd.proposed.drafts.create({ text: '# Idea' });
  expect(openDraftWithText).toHaveBeenCalledExactlyOnceWith('# Idea');
  openDraftWithText.mockRejectedValueOnce(new Error('Choose a local vault first.'));
  await expect(hd.proposed.drafts.create({ text: '# Idea' })).rejects.toThrow('Choose a local vault first.');
  act(() => plugins.remove('hackdesk.pad'));
});

describe('the command palette', () => {
  it('lists every command, everyday ones first, without a search', async () => {
    renderWorkbench();
    const input = await openPalette();

    expect(input).toHaveAttribute('placeholder', 'Search commands…');
    expect(headings()).toEqual(['Commands']);
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(20);
    expect(options[0]).toHaveAccessibleName(/^New Tab/);
    const names = options.map((option) => option.textContent ?? '');
    const indexOf = (title: string) => names.findIndex((name) => name.startsWith(title));
    expect(indexOf('Rename Note')).toBeLessThan(indexOf('Open Settings'));
    expect(indexOf('Command Palette')).toBe(-1);
    expect(indexOf('Connect HackMD')).toBe(-1);
    expect(indexOf('Use Dark Theme')).toBe(-1);
    expect(screen.getByText('⌘N')).toBeVisible();
  });

  it('shows at most eight commands for a search, and the others under their own headings', async () => {
    renderWorkbench();
    await openPalette('e');
    expect(headings()).toEqual(['Actions', 'Account', 'Settings', 'Appearance', 'Finder']);
    expect(within(screen.getByRole('group', { name: 'Actions' })).getAllByRole('option')).toHaveLength(8);
  });

  it('searches commands only, not notes, folders, or workspaces', async () => {
    renderWorkbench();
    await openPalette('alpha');
    expect(headings()).toEqual(['Finder']);
  });

  it('finds Switch Workspace…, not Quick Open, for "workspaces"', async () => {
    renderWorkbench();
    await openPalette('workspaces');
    // Quick Open no longer lists workspaces; they have their own switcher.
    expect(screen.getByRole('option', { name: /^Switch Workspace…/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /^Quick Open/ })).not.toBeInTheDocument();
  });

  it('finds a command under the name it has at other times, too', async () => {
    renderWorkbench({ context: { ...context, bookOpen: true } });
    await openPalette('toggle book');
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName(/^Hide Book Contents/);
  });

  it('tolerates typos', async () => {
    renderWorkbench();
    await openPalette('setings');
    expect(screen.getAllByRole('option', { name: /Open Settings/ })[0]).toBeVisible();
  });

  it('highlights the matched part of each title, except in what it offers for any search', async () => {
    renderWorkbench();
    const input = await openPalette('nn');
    const marks = (name: RegExp) => [...screen.getByRole('option', { name }).querySelectorAll('mark')].map((mark) => mark.textContent);
    expect(marks(/^New Note(?! from)/)).toEqual(['N', 'N']);

    fireEvent.change(input, { target: { value: 'tabs right' } });
    expect(marks(/Close Tabs to Right/)).toEqual(['Tabs', 'Right']);
    expect(marks(/Show Finder Results/)).toEqual([]);

    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByRole('dialog').querySelector('mark')).toBeNull();
  });

  it('runs a command with Enter, already closed so what it shows is not covered', async () => {
    const { runAction, store } = renderWorkbench();
    const pickers: unknown[] = [];
    runAction.mockImplementation(() => pickers.push(store.getState().picker));
    const input = await openPalette('new note');
    const action = screen.getByRole('option', { name: /^New Note(?! from)/ });
    expect(action).toHaveAttribute('aria-selected', 'true');
    expect(within(action).getByText('⌘N')).toBeVisible();

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
    expect(runAction.mock.calls).toEqual([['new-note']]);
    expect(pickers).toEqual([null]);
  });

  it('closes before it shows the editor for a command of the editor', async () => {
    const { showEditor, runAction, store } = renderWorkbench();
    const pickers: unknown[] = [];
    showEditor.mockImplementation(async () => {
      pickers.push(store.getState().picker);
      throw new Error('Open a note first.');
    });
    const error = vi.spyOn(toast, 'error').mockReturnValue('');
    // The second time its plugin is there already, so the command runs before the list would close by itself.
    for (const times of [1, 2]) {
      await openPalette('ask ai');
      await pick(/^Ask AI…/);
      await waitFor(() => expect(error).toHaveBeenCalledTimes(times));
      await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
    }
    expect(error).toHaveBeenLastCalledWith('Open a note first.');
    expect(pickers).toEqual([null, null]);
    expect(runAction).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('says so when HackDesk does not have the command', async () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('');
    renderWorkbench({ extraCommands: [{ id: 'acme.gone', title: 'Gone Command', description: '', keywords: [], category: 'app', icon: null }] });
    await openPalette('gone command');
    await pick('Gone Command');
    await waitFor(() => expect(error).toHaveBeenCalledExactlyOnceWith('Unknown command: acme.gone'));
    error.mockRestore();
  });

  it('runs nothing when it is closed with Escape or its button', async () => {
    const { runAction } = renderWorkbench();
    const input = await openPalette('new note');
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());

    await openPalette('new note');
    fireEvent.click(screen.getByRole('button', { name: 'Close command palette' }));
    await waitFor(() => expect(queryPalette()).not.toBeInTheDocument());
    // The next time it starts empty.
    runPluginCommand('hackdesk.palette.show');
    expect(await screen.findByRole('combobox')).toHaveValue('');
    expect(runAction).not.toHaveBeenCalled();
  });

  it('leads to Quick Open in the same dialog, and back with Escape', async () => {
    const { store, runAction } = renderWorkbench();
    const shown: boolean[] = [];
    await openPalette('quick open');
    const unsubscribe = store.subscribe(() => shown.push(Boolean(document.querySelector('[role="dialog"]'))));
    fireEvent.click(screen.getByRole('option', { name: /^Quick Open/ }));
    const quickOpen = await screen.findByRole('combobox', { name: 'Search notes and folders' });
    fireEvent.keyDown(quickOpen, { key: 'Escape' });
    expect(await screen.findByRole('combobox', { name: 'Search commands' })).toHaveValue('');
    unsubscribe();
    expect(shown).not.toContain(false);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('runs what acts on the focused part of the workbench only once the dialog has closed', async () => {
    const { runAction } = renderWorkbench();
    const openDialogs: number[] = [];
    runAction.mockImplementation(() => openDialogs.push(document.querySelectorAll('[role="dialog"][data-open]').length));
    await openPalette('next workbench region');
    await pick(/^Next Workbench Region/);
    await waitFor(() => expect(runAction.mock.calls).toEqual([['focus-next-region']]));
    expect(openDialogs).toEqual([0]);
  });

  it('shows the search in the Finder', async () => {
    const { showFinderResults, runAction } = renderWorkbench();
    await openPalette(' weekly plan ');
    await pick('Show Finder Results for “weekly plan”');
    expect(showFinderResults.mock.calls).toEqual([['weekly plan']]);
    expect(runAction).not.toHaveBeenCalled();
  });

  it('connects HackMD without a token, and disconnects it with one', async () => {
    const { connectHackmd, disconnectHackmd, setState } = renderWorkbench({ hasHackmdApiToken: false });
    await openPalette('connect');
    expect(headings()).toContain('Account');
    await pick(/^Connect HackMD/);
    expect(connectHackmd).toHaveBeenCalledOnce();

    setState({ hasHackmdApiToken: true });
    await openPalette('disconnect');
    expect(screen.queryByRole('option', { name: /^Connect HackMD/ })).not.toBeInTheDocument();
    await pick(/^Disconnect HackMD/);
    expect(disconnectHackmd).toHaveBeenCalledOnce();
  });

  it('opens a Settings page', async () => {
    const { openSettings } = renderWorkbench();
    await openPalette('settings ai');
    await pick(/^Open Settings: AI/);
    expect(openSettings.mock.calls).toEqual([['ai']]);
  });

  it('changes the appearance and the theme, and marks what is in use', async () => {
    const { selectThemeMode, selectThemePreset, setState } = renderWorkbench();
    await openPalette('dark');
    await pick(/^Use Dark Theme/);
    expect(selectThemeMode.mock.calls).toEqual([['dark']]);
    await openPalette('noctis');
    await pick(/^Use Theme: Noctis/);
    expect(selectThemePreset.mock.calls).toEqual([['noctis']]);

    setState({ themeMode: 'dark', themePresetId: 'solarized' });
    const input = await openPalette('dark');
    expect(screen.getByRole('option', { name: /Use Dark Theme.*Current appearance/ })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.change(input, { target: { value: 'solarized' } });
    const current = screen.getByRole('option', { name: /Solarized.*Current theme/ });
    expect(current).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(current);
    expect(selectThemePreset).toHaveBeenCalledOnce();
  });

  it('says why a command cannot run, and does not run it', async () => {
    const { runAction } = renderWorkbench({ context: { ...context, noteFeatures: getFeatures('vault') } });
    await openPalette('share');
    const share = screen.getByRole('option', { name: /Share Note…/ });
    expect(share).toHaveAttribute('aria-disabled', 'true');
    expect(share).toHaveTextContent('Not available in this workspace.');
    fireEvent.click(share);
    expect(queryPalette()).toBeInTheDocument();
    expect(runAction).not.toHaveBeenCalled();
  });

  it('offers Open Local Folder until a vault is set, then Change Local Vault', async () => {
    const { runAction, setState } = renderWorkbench();
    await openPalette('open local folder');
    await pick(/^Open Local Folder…/);
    expect(runAction).toHaveBeenCalledWith('change-local-vault');
    setState({ context: { ...context, hasLocalVault: true } });
    await openPalette('vault');
    expect(screen.getByRole('option', { name: /^Change Local Vault…/ })).toBeVisible();
  });

  it('shows customized shortcuts', async () => {
    renderWorkbench({ shortcuts: { 'new-note': 'mod+j' } });
    await openPalette('new note');
    const action = screen.getByRole('option', { name: /^New Note(?! from)/ });
    expect(within(action).getByText('⌘J')).toBeVisible();
    expect(within(action).queryByText('⌘N')).not.toBeInTheDocument();
  });
});

describe('hd.ui.pick', () => {
  const fruit = [
    { id: 'apple', title: 'Apple', detail: 'Red' },
    { id: 'banana', title: 'Banana', keywords: ['yellow'], disabled: true },
    { id: 'cherry', title: 'Cherry', keywords: ['small'] },
  ];

  function pickOne<Item extends PickItem>(options: PickOptions<Item>) {
    const { store } = renderWorkbench();
    let picked!: Promise<Item | null>;
    act(() => { picked = pickFromList(store, options); });
    return { store, picked };
  }

  it('searches a list by title, detail and keywords, and resolves to the item', async () => {
    const { picked } = pickOne({ title: 'Fruit', items: fruit });
    const input = screen.getByRole('combobox', { name: 'Search' });
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['AppleRed', 'Banana', 'Cherry']);
    fireEvent.change(input, { target: { value: 'red' } });
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName(/^Apple/);
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing found.')).toBeVisible();
    fireEvent.change(input, { target: { value: 'small' } });
    fireEvent.click(screen.getByRole('option', { name: 'Cherry' }));
    expect(await picked).toBe(fruit[2]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('resolves to null when it is closed, or when another list takes its place', async () => {
    const first = pickOne({ title: 'Fruit', items: fruit });
    act(() => first.store.controls.set('picker', { mode: 'move-note', search: '' }));
    expect(await first.picked).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Move Note to Folder' })).toBeInTheDocument();

    let second!: Promise<PickItem | null>;
    act(() => { second = pickFromList(first.store, { title: 'Fruit', items: fruit }); });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(await second).toBeNull();
  });

  it('goes back with Escape to the list it was opened from, or else closes', async () => {
    const { store } = renderWorkbench();
    let picked!: Promise<PickItem | null>;
    const show = (run: () => void) => act(() => { picked = pickFromList(store, { title: 'Fruit', items: fruit, back: { label: 'Baskets', run } }); });
    const escape = () => fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });

    show(() => void pickFromList(store, { title: 'Baskets', items: [] }));
    expect(screen.getByRole('dialog', { name: 'Fruit' })).toHaveAccessibleDescription('Press Esc for baskets.');
    expect(screen.getByText('Baskets')).toBeInTheDocument();
    escape();
    expect(await picked).toBeNull();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve); }); });
    expect(screen.getByRole('dialog', { name: 'Baskets' })).toBeInTheDocument();

    show(() => undefined);
    escape();
    expect(await picked).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    show(() => { throw new Error('No baskets.'); });
    picked.catch(() => undefined);
    escape();
    await expect(picked).rejects.toThrow('No baskets.');
  });

  it('marks what matches in the detail only when asked', () => {
    pickOne({ title: 'Fruit', items: (query) => fruit.slice(0, 1).flatMap((item) => [item, { ...item, id: 'marked', highlightDetail: Boolean(query) }]) });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'red' } });
    expect(screen.getAllByRole('option').map((option) => option.querySelector('mark')?.textContent)).toEqual([undefined, 'Red']);
  });

  it('fails and closes when the plugin cannot list its items', async () => {
    const { store } = renderWorkbench();
    let picked!: Promise<PickItem | null>;
    act(() => {
      picked = pickFromList(store, { title: 'Broken', items: () => { throw new Error('No list today.'); } });
      picked.catch(() => undefined);
    });
    await expect(picked).rejects.toThrow('No list today.');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});
