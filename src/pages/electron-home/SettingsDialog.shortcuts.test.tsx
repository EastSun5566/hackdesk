import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { defaultSettings } from '@/lib/settings';

import { plugins } from './plugins';
import {
  renderSettingsDialog,
} from './SettingsDialog.test-utils';

const {
  getHackDeskAPIMock,
  toastErrorMock,
  toastInfoMock,
  toastSuccessMock,
} = vi.hoisted(() => ({
  getHackDeskAPIMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastInfoMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));

vi.mock('@/components/ui/toast', () => ({
  toast: {
    error: toastErrorMock,
    info: toastInfoMock,
    success: toastSuccessMock,
  },
}));

vi.mock('@/lib/electron-api', () => ({
  getHackDeskAPI: getHackDeskAPIMock,
}));

describe('SettingsDialog: shortcuts and updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getHackDeskAPIMock.mockReturnValue(undefined);
    delete window.hackdeskAPI;
    window.localStorage.clear();
  });

  it('saves whether key hints show at once', () => {
    const { onSave } = renderSettingsDialog({ initialTab: 'shortcuts' });
    const toggle = screen.getByRole('switch', { name: 'Show key hints' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(onSave).toHaveBeenCalledWith({ title: 'HackDesk', shortcuts: {}, keyboardNavigation: { characterShortcutsEnabled: true, keyHintsVisible: false } });
  });

  it('lists the command of a plugin while it is there', () => {
    renderSettingsDialog({ initialTab: 'shortcuts' });
    act(() => plugins.add([{
      folder: 'acme.board',
      manifest: {
        id: 'acme.board', version: '1.0.0', api: '1', title: 'Board',
        contributes: { commands: [{ id: 'acme.board.tidy', title: 'Tidy Board' }] },
      },
      builtIn: false,
    }]));
    expect(screen.getByText('Tidy Board')).toBeInTheDocument();
    act(() => plugins.remove('acme.board'));
    expect(screen.queryByText('Tidy Board')).toBeNull();
  });

  it('saves character navigation at once', async () => {
    const { onSave, rerenderSettingsDialog } = renderSettingsDialog({ initialTab: 'shortcuts' });
    const toggle = screen.getByRole('switch', { name: 'Enable ?, / and Space outside text editing' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(onSave).toHaveBeenCalledWith({ title: 'HackDesk', shortcuts: {}, keyboardNavigation: { characterShortcutsEnabled: false, keyHintsVisible: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => { rerenderSettingsDialog({ open: false }); });
    await act(async () => { rerenderSettingsDialog({ open: true }); });
    expect(screen.getByRole('switch', { name: 'Enable ?, / and Space outside text editing' })).toBeChecked();
  });

  it('captures and saves shortcut overrides from the Shortcuts tab', async () => {
    const { onSave } = renderSettingsDialog();

    fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/ }));
    expect(screen.getByLabelText('Search shortcuts')).toBeVisible();

    fireEvent.change(screen.getByLabelText('Search shortcuts'), { target: { value: 'palette' } });
    expect(screen.getByText('Command Palette')).toBeVisible();

    const shortcutButton = screen.getByRole('button', { name: 'Set shortcut for Command Palette' });
    fireEvent.click(shortcutButton);
    await waitFor(() => expect(shortcutButton).toHaveTextContent('Press keys…'));
    fireEvent.keyDown(shortcutButton, { key: 'e', metaKey: true });

    await waitFor(() => expect(shortcutButton).toHaveTextContent('⌘E'));

    expect(onSave).toHaveBeenCalledWith({
      title: 'HackDesk',
      keyboardNavigation: { characterShortcutsEnabled: true, keyHintsVisible: true },
      shortcuts: {
        'hackdesk.palette.show': 'mod+e',
      },
    });
  });

  it('shows removed default shortcuts as unassigned', () => {
    renderSettingsDialog();

    fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/ }));
    fireEvent.change(screen.getByLabelText('Search shortcuts'), { target: { value: 'focus editor' } });

    const row = screen.getByText('Focus Editor').closest('li');
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByRole('button', { name: 'Set shortcut for Focus Editor' })).toHaveTextContent('Unassigned');
  });

  describe('for a popup', () => {
    const POPUP = 'hackdesk.quick-hack.popup';
    const PIN = 'hackdesk.quick-hack.pin';
    const savedSettings = {
      title: 'HackDesk',
      workspaceNavigation: defaultSettings.workspaceNavigation,
      appearance: defaultSettings.appearance,
      editor: defaultSettings.editor,
      hasHackmdApiToken: false,
      hackmdAccounts: { accounts: [], activeAccountId: null },
      hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
      hasLocalVault: false,
      localVault: defaultSettings.localVault,
      onboarding: defaultSettings.onboarding,
      shouldShowHackmdOnboarding: true,
    };
    const answerStatus = (getStatus: () => { shortcut: string; registered: boolean }, wayland = false) => {
      const getGlobalShortcutStatus = vi.fn(async () => ({ shortcuts: { [POPUP]: getStatus() }, wayland }));
      window.hackdeskAPI = { app: { getGlobalShortcutStatus }, platform: 'darwin' } as unknown as typeof window.hackdeskAPI;
      return getGlobalShortcutStatus;
    };
    const openShortcuts = () => fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/ }));
    const getButton = (label: string) => screen.getByRole('button', { name: `Set shortcut for ${label}` });
    const getRow = (label: string) => getButton(label).closest('li') as HTMLElement;

    it.each([
      [true, false, 'Global'],
      [false, false, 'Unavailable'],
      [true, true, 'Requested from your desktop'],
      [false, true, 'Unavailable on this desktop'],
    ])('says whether its global shortcut works (registered: %s, Wayland: %s)', async (registered, wayland, label) => {
      answerStatus(() => ({ shortcut: 'control+alt+h', registered }), wayland);
      renderSettingsDialog();
      openShortcuts();

      const row = getRow('Quick Hack');
      expect(within(row).getByText('⌃⌥H')).toBeVisible();
      expect(within(row).getByText('Checking…')).toBeVisible();
      await waitFor(() => expect(within(row).getByText(label)).toBeVisible());
      // One that works only in the popup has no such line.
      expect(within(getRow('Pin Quick Hack')).queryByText(label)).toBeNull();
    });

    it('records its global shortcut, and asks again whether it works once saved', async () => {
      let status = { shortcut: 'control+alt+h', registered: true };
      const getGlobalShortcutStatus = answerStatus(() => status);
      const { onSave, rerenderSettingsDialog } = renderSettingsDialog({ settings: savedSettings });
      openShortcuts();

      const row = getRow('Quick Hack');
      const button = getButton('Quick Hack');
      await waitFor(() => expect(within(row).getByText('Global')).toBeVisible());
      expect(within(row).getByRole('button', { name: 'Reset shortcut for Quick Hack' })).toBeDisabled();

      // The system would take the keys of the pin, and of the main window, first.
      fireEvent.click(button);
      await waitFor(() => expect(button).toHaveTextContent('Press keys…'));
      fireEvent.keyDown(button, { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
      expect(await screen.findByRole('alert')).toHaveTextContent('⇧⌘P is already assigned to Command Palette, Pin Quick Hack.');
      fireEvent.keyDown(button, { key: 'k', code: 'KeyK', metaKey: true });
      expect(screen.getByRole('alert')).toHaveTextContent('⌘K is already assigned to Command Palette.');
      fireEvent.keyDown(button, { key: 'F5', code: 'F5', shiftKey: true });
      expect(screen.getByRole('alert')).toHaveTextContent('Use a shortcut with ⌘, ⌃ or ⌥.');
      expect(onSave).not.toHaveBeenCalled();

      // Option turns J into ∆ on macOS, but the shortcut belongs to the key.
      fireEvent.keyDown(button, { key: '∆', code: 'KeyJ', ctrlKey: true, altKey: true });
      await waitFor(() => expect(button).toHaveTextContent('⌃⌥J'));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ shortcuts: { [POPUP]: 'ctrl+alt+j' } }));
      expect(within(row).getByText('Checking…')).toBeVisible();

      status = { shortcut: 'ctrl+alt+j', registered: false };
      rerenderSettingsDialog({ settings: { ...savedSettings, shortcuts: { [POPUP]: 'ctrl+alt+j' } } });
      await waitFor(() => expect(within(row).getByText('Unavailable')).toBeVisible());
      expect(getGlobalShortcutStatus).toHaveBeenCalledTimes(2);

      fireEvent.click(button);
      await waitFor(() => expect(button).toHaveTextContent('Press keys…'));
      fireEvent.keyDown(button, { key: 'Backspace' });
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ shortcuts: { [POPUP]: 'none' } }));
      expect(button).toHaveTextContent('Disabled');
      expect(within(row).queryByText(/Unavailable|Checking/)).toBeNull();
    });

    it('records one that works only in it, also with keys the main window uses', async () => {
      const { onSave } = renderSettingsDialog();
      openShortcuts();
      const button = getButton('Pin Quick Hack');
      expect(button).toHaveTextContent('⇧⌘P');

      // Bold in the popup's text field.
      fireEvent.click(button);
      await waitFor(() => expect(button).toHaveTextContent('Press keys…'));
      fireEvent.keyDown(button, { key: 'b', metaKey: true });
      expect(await screen.findByRole('alert')).toHaveTextContent('The text field already uses ⌘B.');
      fireEvent.keyDown(button, { key: 'K', shiftKey: true });
      expect(screen.getByRole('alert')).toHaveTextContent('Use a shortcut with ⌘, ⌃ or ⌥.');
      expect(onSave).not.toHaveBeenCalled();

      fireEvent.keyDown(button, { key: 'k', metaKey: true });
      await waitFor(() => expect(button).toHaveTextContent('⌘K'));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ shortcuts: { [PIN]: 'mod+k' } }));
      // The palette keeps it in the main window.
      expect(getButton('Command Palette')).toHaveTextContent('⌘K');
    });
  });

  it('opens with the saved shortcuts, also those that came after the dialog, and keeps them', async () => {
    const settings = (shortcuts: Record<string, string>) => ({
      title: 'HackDesk',
      workspaceNavigation: defaultSettings.workspaceNavigation,
      appearance: defaultSettings.appearance,
      editor: defaultSettings.editor,
      shortcuts,
      hasHackmdApiToken: false,
      hackmdAccounts: { accounts: [], activeAccountId: null },
      hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
      hasLocalVault: false,
      localVault: defaultSettings.localVault,
      onboarding: defaultSettings.onboarding,
      shouldShowHackmdOnboarding: true,
    });
    // The dialog is there, closed, before the settings have loaded.
    const { onSave, rerenderSettingsDialog } = renderSettingsDialog({ open: false, settings: settings({}) });
    const saved = settings({ 'save-note': 'mod+alt+s' });
    rerenderSettingsDialog({ open: false, settings: saved });
    rerenderSettingsDialog({ open: true, settings: saved });
    fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/ }));
    expect(screen.getByRole('button', { name: 'Set shortcut for Save Note' })).toHaveTextContent('⌥⌘S');

    const button = screen.getByRole('button', { name: 'Set shortcut for Command Palette' });
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveTextContent('Press keys…'));
    fireEvent.keyDown(button, { key: 'j', metaKey: true, altKey: true });
    expect(onSave).toHaveBeenLastCalledWith(expect.objectContaining({ shortcuts: { 'save-note': 'mod+alt+s', 'hackdesk.palette.show': 'mod+alt+j' } }));
  });

  it('shows shortcut conflicts and prevents saving invalid shortcut drafts', async () => {
    const { onSave } = renderSettingsDialog();

    fireEvent.click(screen.getByRole('tab', { name: /Shortcuts/ }));

    const shortcutButton = screen.getByRole('button', { name: 'Set shortcut for Command Palette' });
    fireEvent.click(shortcutButton);
    await waitFor(() => expect(shortcutButton).toHaveTextContent('Press keys…'));
    fireEvent.keyDown(shortcutButton, { key: 'p', metaKey: true });

    expect(await screen.findByRole('alert')).toHaveTextContent('already assigned to Quick Open');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('reports when update checks are unavailable outside packaged Electron', () => {
    renderSettingsDialog({ appVersion: '2.0.0' });

    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Check for Updates' }));

    expect(toastErrorMock).toHaveBeenCalledWith('Update checks are available only in the packaged Electron app.');
  });

  it('runs the Electron update check and reports status toasts', async () => {
    const checkForUpdates = vi.fn(async () => ({ status: 'upToDate' as const }));
    getHackDeskAPIMock.mockReturnValue({
      app: {
        checkForUpdates,
      },
    });
    renderSettingsDialog({ appVersion: '2.0.0-rc.1' });

    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Check for Updates' }));

    const checkingButton = screen.getByRole('button', { name: 'Checking…' });
    expect(checkingButton).toBeDisabled();
    await waitFor(() => {
      expect(toastInfoMock).toHaveBeenCalledWith('HackDesk is up to date.');
    });
    expect(checkForUpdates).toHaveBeenCalledOnce();
  });

  it('opens GitHub Releases instead of checking for updates in beta builds', async () => {
    const checkForUpdates = vi.fn();
    const openExternal = vi.fn(async () => undefined);
    getHackDeskAPIMock.mockReturnValue({
      app: { checkForUpdates },
      shell: { openExternal },
    });
    renderSettingsDialog({ appVersion: '2.0.0-beta.2' });

    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));

    expect(screen.getByText('Unsigned beta · Manual updates')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'View Releases' }));

    await waitFor(() => {
      expect(openExternal).toHaveBeenCalledWith('https://github.com/EastSun5566/hackdesk/releases');
    });
    expect(checkForUpdates).not.toHaveBeenCalled();
  });

  it('reports failures to open GitHub Releases from beta builds', async () => {
    const openExternal = vi.fn(async () => {
      throw new Error('Failed to launch browser.');
    });
    getHackDeskAPIMock.mockReturnValue({
      app: { checkForUpdates: vi.fn() },
      shell: { openExternal },
    });
    renderSettingsDialog({ appVersion: '2.0.0-beta.2' });

    fireEvent.click(screen.getByRole('tab', { name: /Advanced/ }));
    fireEvent.click(screen.getByRole('button', { name: 'View Releases' }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith('Failed to launch browser.');
    });
  });
});
