import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import { defaultSettings } from '@/lib/settings';

import { ElectronHomeOverlays, type ElectronHomeOverlaysProps } from './ElectronHomeOverlays';
import { createOverlayWrapper } from './test-overlays';

vi.mock('./ElectronHomeDialogs', () => ({
  ElectronHomeDialogs: ({ onCreateNote }: { onCreateNote: (title: string) => void }) => (
    <button type="button" onClick={() => onCreateNote('Draft')}>Dialogs mock</button>
  ),
}));

function createProps(overrides: Partial<ElectronHomeOverlaysProps> = {}): ElectronHomeOverlaysProps {
  return {
    picker: {
      folderTree: buildHackmdFolderTree([]),
      onClosed: vi.fn(),
      onMoveNoteToFolder: vi.fn(),
      onSelectFolder: vi.fn(),
      onSelectNote: vi.fn(),
      onSelectRecentNote: vi.fn(),
      onShowCommands: vi.fn(),
      onStateChange: vi.fn(),
      recentNotes: [],
      scope: { type: 'personal', label: 'My Workspace' },
      selectedFolderId: null,
      selectedNoteId: null,
      state: null,
    },
    dialogs: {
      folderLabel: null,
      workspaceProvider: 'hackmd',
      onCreateFolder: vi.fn(),
      onCreateNote: vi.fn(),
      onDeleteFolder: vi.fn(),
      onDeleteNote: vi.fn(),
      onImportHackmdCliToken: vi.fn(async () => ({
        settings: {
          workspaceNavigation: defaultSettings.workspaceNavigation,
          appearance: defaultSettings.appearance,
        editor: defaultSettings.editor,
          hackmdCliConfig: { hasAccessToken: true, hasCustomEndpoint: false },
          hasAppearanceSettings: true,
          hasHackmdApiToken: true,
          hackmdAccounts: { accounts: [], activeAccountId: null },
          hasLocalVault: false,
          onboarding: defaultSettings.onboarding,
          localVault: defaultSettings.localVault,
          shouldShowHackmdOnboarding: false,
          title: 'HackDesk',
        },
        user: {
          email: 'michael@example.com',
          id: 'user-1',
          name: 'Michael',
          photo: null,
          teams: [],
          upgraded: false,
          username: 'michael',
        },
      })),
      onChooseLocalVault: vi.fn(async () => undefined),
      onDisconnectHackmd: vi.fn(),
      onForgetLocalVault: vi.fn(async () => undefined),
      onSwitchLocalVault: vi.fn(async () => undefined),
      onOnboardingConnected: vi.fn(),
      onOnboardingOpenChange: vi.fn(),
      onOpenLocalVault: vi.fn(async () => undefined),
      onRefreshLocalVault: vi.fn(async () => undefined),
      onRenameFolder: vi.fn(),
      onSaveSettings: vi.fn(),
      onSaveToken: vi.fn(async () => undefined),
      onSetupLater: vi.fn(async () => undefined),
      scopeLabel: 'My Workspace',
      settings: {
        workspaceNavigation: defaultSettings.workspaceNavigation,
        appearance: defaultSettings.appearance,
        editor: defaultSettings.editor,
        hackmdCliConfig: { hasAccessToken: false, hasCustomEndpoint: false },
        hasAppearanceSettings: true,
        hasHackmdApiToken: false,
        hackmdAccounts: { accounts: [], activeAccountId: null },
        hasLocalVault: false,
        localVault: defaultSettings.localVault,
        onboarding: defaultSettings.onboarding,
        shouldShowHackmdOnboarding: false,
        title: 'HackDesk',
      },
      status: {
        creatingFolder: false,
        creatingNote: false,
        deletingFolder: false,
        deletingNote: false,
        renamingFolder: false,
        savingSettings: false,
      },
    },
    ...overrides,
  };
}

describe('ElectronHomeOverlays', () => {
  it('wires the picker and dialog callbacks through overlay composition', () => {
    const onCreateNote = vi.fn();
    const props = createProps({ dialogs: { ...createProps().dialogs, onCreateNote } });
    props.picker.state = { mode: 'quick-open', search: 'plan' };
    render(<ElectronHomeOverlays {...props} />, { wrapper: createOverlayWrapper().wrapper });

    expect(screen.getByRole('dialog', { name: 'Quick Open' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Dialogs mock'));
    expect(onCreateNote).toHaveBeenCalledWith('Draft');
  });

  it('asks before it disconnects HackMD', () => {
    const onDisconnectHackmd = vi.fn();
    const { store, wrapper } = createOverlayWrapper({ disconnectHackmd: true });
    render(<ElectronHomeOverlays {...createProps({ dialogs: { ...createProps().dialogs, onDisconnectHackmd } })} />, { wrapper });
    const dialog = () => screen.getByRole('alertdialog', { name: 'Disconnect HackMD?' });

    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(onDisconnectHackmd).not.toHaveBeenCalled();
    expect(store.getState().disconnectHackmd).toBe(false);

    act(() => store.controls.set('disconnectHackmd', true));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Disconnect HackMD' }));
    expect(onDisconnectHackmd).toHaveBeenCalledOnce();
    expect(store.getState().disconnectHackmd).toBe(false);
  });
});
