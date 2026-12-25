import { getWorkspaceProvider } from '@/core/providers/features';
import type { ElectronSafeSettings, HackDeskElectronAPI } from '@/lib/electron-api';

import type { ElectronHomeOverlaysProps } from './ElectronHomeOverlays';
import type { HomeLocalVaultActions } from './useHomeLocalVaultActions';
import type { WorkspaceScope } from './types';
import type { useElectronNoteMutations } from './useElectronNoteMutations';
import type { OverlayControls } from './workbench-overlays';

type NoteMutations = ReturnType<typeof useElectronNoteMutations>;
export function useHomeOverlayProps({
  api,
  picker,
  overlayControls,
  displayScope,
  localVaultActions,
  localVaultError,
  localVaultNoteCount,
  mutations,
  onHackmdDisconnected,
  onChooseNoteLocation,
  selectedFolderLabel,
  onOnboardingConnected,
  settings,
}: {
  api: HackDeskElectronAPI | undefined;
  picker: ElectronHomeOverlaysProps['picker'];
  overlayControls: OverlayControls;
  displayScope: WorkspaceScope;
  localVaultActions: HomeLocalVaultActions;
  localVaultError: string | null;
  localVaultNoteCount: ElectronHomeOverlaysProps['dialogs']['localVaultNoteCount'];
  mutations: NoteMutations;
  onHackmdDisconnected: () => void;
  onChooseNoteLocation?: () => void;
  selectedFolderLabel: string | null;
  onOnboardingConnected: () => void;
  settings: ElectronSafeSettings | undefined;
}): ElectronHomeOverlaysProps {
  return {
    picker,
    dialogs: {
      api,
      folderLabel: selectedFolderLabel,
      scopeLabel: displayScope.label,
      workspaceProvider: getWorkspaceProvider(displayScope),
      settings,
      localVaultError,
      localVaultNoteCount,
      status: {
        creatingFolder: mutations.createFolderMutation.isPending,
        creatingNote: mutations.createNoteMutation.isPending,
        deletingFolder: mutations.deleteFolderMutation.isPending,
        deletingNote: mutations.deleteNoteMutation.isPending,
        renamingFolder: mutations.renameFolderMutation.isPending,
        savingSettings:
          mutations.updateSettingsMutation.isPending || mutations.disconnectHackmdMutation.isPending,
      },
      onCreateFolder: (input) => mutations.createFolderMutation.mutate(input),
      onCreateNote: (title) => mutations.createNoteMutation.mutate(title),
      onChooseNoteLocation,
      onChooseLocalVault: localVaultActions.chooseLocalVault,
      onDisconnectHackmd: () => {
        mutations.disconnectHackmdMutation.mutate(undefined, {
          onSuccess: onHackmdDisconnected,
        });
      },
      onDeleteFolder: (folder) => mutations.deleteFolderMutation.mutate({
        folderId: folder.id,
        parentFolderId: folder.parentId,
      }),
      onDeleteNote: (note) => mutations.deleteNoteMutation.mutate(note),
      onImportHackmdCliToken: () => mutations.importHackmdCliTokenMutation.mutateAsync(),
      onForgetLocalVault: localVaultActions.forgetLocalVault,
      onSwitchLocalVault: localVaultActions.switchLocalVault,
      localWorkspaceActions: {
        create: localVaultActions.createLocalWorkspace,
        rename: localVaultActions.renameLocalWorkspace,
        remove: localVaultActions.deleteLocalWorkspace,
        activate: localVaultActions.activateLocalWorkspace,
        setVaults: localVaultActions.setLocalWorkspaceFolders,
      },
      onOpenLocalVault: localVaultActions.openLocalVault,
      onOnboardingConnected,
      onOnboardingOpenChange: (open) => overlayControls.set('onboarding', open),
      onRefreshLocalVault: localVaultActions.refreshLocalVault,
      onRenameFolder: (folderId, input) => mutations.renameFolderMutation.mutate({ folderId, input }),
      onSaveSettings: (input) => { void mutations.submitSettings(input); },
      onSaveToken: async (token, label) => {
        await mutations.updateSettingsMutation.mutateAsync({
          title: settings?.title ?? 'HackDesk',
          hackmdApiToken: token,
          ...(label ? { hackmdAccountLabel: label } : {}),
        });
      },
      onSetupLater: async () => {
        await mutations.updateSettingsMutation.mutateAsync({
          title: settings?.title ?? 'HackDesk',
          onboarding: { hackmdTokenSetupDeferred: true },
        });
      },
    },
  };
}
