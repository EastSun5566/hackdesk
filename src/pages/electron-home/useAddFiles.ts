import { useCallback } from 'react';

import { confirmDialog } from '@/components/ConfirmDialogHost';
import { toast } from '@/components/ui/toast';
import { getProviderName, getWorkspaceProvider, workspaceHas } from '@/core/providers/features';
import type { HackDeskElectronAPI, HackDeskOpenTarget } from '@/lib/electron-api';

import type { WorkspaceScope } from './types';
import type { AddFilesVariables } from './useElectronNoteMutations';
import type { FilesToAdd } from './useFileDrop';

/** Adds files dropped or pasted on the note tree: Markdown files become notes, and folders are copied into a workspace of files. */
export function useAddFiles({ api, scope, addFiles, openPath }: {
  api: HackDeskElectronAPI | undefined;
  scope: WorkspaceScope;
  addFiles: (files: AddFilesVariables) => void;
  openPath: (target: HackDeskOpenTarget) => void;
}) {
  return useCallback(async ({ notes, folders, others }: FilesToAdd, parentFolderId: string | null, from: 'drop' | 'paste') => {
    if (!api) return;
    const keepsFiles = workspaceHas(scope, 'files');
    if (folders.length && !keepsFiles) toast.error(`Folders can’t be added to ${getProviderName(getWorkspaceProvider(scope))}. Add Markdown files instead.`);
    else if (others) toast.error('Only folders and Markdown files can be added.');
    const folderPaths = keepsFiles ? folders.map((folder) => api.app.getPathForFile(folder)) : [];
    // A folder dropped at the top level may be meant as one more folder to work in.
    if (from === 'drop' && folderPaths.length === 1 && !notes.length && parentFolderId === null) {
      const { confirmed, isAlternative } = await confirmDialog({
        message: `Copy “${folders[0].name}” into this vault?`,
        detail: 'HackDesk can also open the folder where it is, as a vault folder of its own.',
        confirmLabel: 'Copy Folder',
        alternativeLabel: 'Open Folder',
      });
      if (!confirmed) return;
      if (isAlternative) {
        openPath({ kind: 'new-folder', path: folderPaths[0] });
        return;
      }
    }
    if (notes.length || folderPaths.length) addFiles({ notes, folderPaths, parentFolderId });
  }, [addFiles, api, openPath, scope]);
}
