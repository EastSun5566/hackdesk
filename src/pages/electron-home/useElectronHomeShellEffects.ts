import { useCallback, useEffect, useRef } from 'react';

import { toast } from '@/components/ui/toast';
import { workspaceHas } from '@/core/providers/features';
import type { AgentEditorSnapshot, AgentProposalInput, AgentProposalShown } from '@/lib/agent-bridge';
import type { ElectronActionId, HackDeskCommandPaletteCommand, HackDeskElectronAPI, HackDeskOpenTarget } from '@/lib/electron-api';

import type { WorkspaceScope } from './types';
import {
  FOLDER_EXPANDED_PREFIX,
  writeStringArrayStorage,
} from './ui-preferences';
import { runCommandFromMain, startUserPlugin } from './user-plugins';

export type QuickCaptureDraftResult =
  | { accepted: true }
  | { accepted: false; error: string };

export function getQuickCaptureDraftError({ scope, ...input }: {
  scope: WorkspaceScope;
  hasToken: boolean;
  hasConfiguredLocalVault: boolean;
  isLocalVaultReady?: boolean;
}) {
  if (scope.type === 'plugin') return workspaceHas(scope, 'newNotes') ? null : `${scope.label} can’t take new notes.`;

  if (scope.type === 'local' && !input.hasConfiguredLocalVault) {
    return 'Choose a local vault before capturing here.';
  }

  if (scope.type === 'local' && input.isLocalVaultReady === false) {
    return 'Local Vault is still loading. Your text is still here.';
  }

  if (!input.hasToken && scope.type !== 'local') {
    return 'Connect HackMD in Settings before capturing here.';
  }

  return null;
}

export type ElectronHomeShellEffectsOptions = {
  api?: HackDeskElectronAPI;
  expandedFolderIds: Set<string>;
  openQuickCaptureDraft: (content: string) => Promise<QuickCaptureDraftResult>;
  /** What the window shows, for a coding agent that asks through the agent bridge. */
  getAgentEditorSnapshot: () => AgentEditorSnapshot;
  /** Offers a coding agent's proposed text for an open tab to the user. */
  showAgentProposal: (input: AgentProposalInput) => AgentProposalShown;
  /** Opens a folder or note asked for from outside (the hackdesk command, Finder). */
  openPath: (target: HackDeskOpenTarget) => void;
  runAction: (actionId: ElectronActionId, options?: { quiet?: boolean }) => unknown;
  /** Where the open folder keeps its expanded folders (see getFolderStateStorageKey). */
  folderStateKey: string | null;
  /**
   * False while the window is loading its workspace. A Quick Hack capture that arrives before the
   * first load is done, as it does in a window opened to take it, waits for it. Once loaded, a
   * capture is answered at once, refused while a vault is changing.
   */
  captureReady?: boolean;
};

type QuickCaptureCommand = Extract<HackDeskCommandPaletteCommand, { type: 'quick-capture:create-draft' }>;

export function useElectronHomeShellEffects({
  api,
  expandedFolderIds,
  openQuickCaptureDraft,
  getAgentEditorSnapshot,
  showAgentProposal,
  openPath,
  runAction,
  folderStateKey,
  captureReady = true,
}: ElectronHomeShellEffectsOptions) {
  useEffect(() => {
    if (!folderStateKey) return;
    writeStringArrayStorage(`${FOLDER_EXPANDED_PREFIX}${folderStateKey}`, expandedFolderIds);
  }, [expandedFolderIds, folderStateKey]);

  const heldCapturesRef = useRef<QuickCaptureCommand[]>([]);
  const loadedOnceRef = useRef(false);
  const answerQuickCapture = useCallback(async (command: QuickCaptureCommand) => {
    const result = command.expiresAt > Date.now()
      ? await openQuickCaptureDraft(command.content)
      : {
        accepted: false as const,
        error: 'Quick Hack did not reach HackDesk. Your text is still here.',
      };
    void api?.app.resolveQuickCaptureSubmission?.({
      requestId: command.requestId,
      ...result,
    });
  }, [api, openQuickCaptureDraft]);

  useEffect(() => {
    if (!captureReady) return;
    loadedOnceRef.current = true;
    for (const command of heldCapturesRef.current.splice(0)) void answerQuickCapture(command);
  }, [answerQuickCapture, captureReady]);

  useEffect(() => {
    return api?.app.onCommand((command) => {
      if (command.type === 'quick-capture:create-draft') {
        if (captureReady || loadedOnceRef.current) void answerQuickCapture(command);
        else heldCapturesRef.current.push(command);
        return;
      }

      if (command.type === 'app:open-path') {
        openPath(command.target);
        return;
      }

      if (command.type === 'agent:start-plugin') {
        void startUserPlugin(command.pluginId).then((problem) => (
          api.app.resolveAgentRequest?.({ requestId: command.requestId, type: command.type, problem })
        ));
        return;
      }

      if (command.type === 'agent:run-command') {
        // Past its expiry the plugin has already been told that it did not end.
        if (command.expiresAt <= Date.now()) return;
        runCommandFromMain(command.commandId, command.args).then(
          (value) => ({ value, error: null }),
          (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
        ).then((result) => (
          api.app.resolveAgentRequest?.({ requestId: command.requestId, type: command.type, ...result })
        )).catch((error: unknown) => {
          console.error(`${command.commandId} could not answer.`, error);
        });
        return;
      }

      if (command.type === 'app:notify') {
        toast.success(command.message, { description: command.description });
        return;
      }

      if (command.type === 'agent:editor-snapshot' || command.type === 'agent:create-draft' || command.type === 'agent:propose-edit') {
        // Past its expiry the agent has already been told the window did not answer.
        if (command.expiresAt <= Date.now()) return;
        if (command.type === 'agent:editor-snapshot') {
          void api.app.resolveAgentRequest?.({ requestId: command.requestId, type: command.type, snapshot: getAgentEditorSnapshot() });
          return;
        }
        if (command.type === 'agent:propose-edit') {
          const { proposalId, tabId, baseContent, content } = command;
          const shown = showAgentProposal({ proposalId, tabId, baseContent, content });
          void api.app.resolveAgentRequest?.({ requestId: command.requestId, type: command.type, ...shown });
          return;
        }
        void openQuickCaptureDraft(command.content).then((result) => {
          if (result.accepted) toast.info('A coding agent opened a new draft.');
          return api.app.resolveAgentRequest?.({ requestId: command.requestId, type: command.type, ...result });
        });
        return;
      }

      runAction(command.type, { quiet: command.fromShortcut });
    });
  }, [answerQuickCapture, api, captureReady, getAgentEditorSnapshot, openPath, openQuickCaptureDraft, runAction, showAgentProposal]);
}
