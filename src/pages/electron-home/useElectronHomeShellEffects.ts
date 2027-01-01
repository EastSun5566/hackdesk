import { useCallback, useEffect, useRef } from 'react';

import { toast } from '@/components/ui/toast';
import { workspaceHas } from '@/core/providers/features';
import type { AgentActionInput, AgentActionResult, AgentEditorSnapshot, AgentTab, AgentTabInput } from '@/lib/agent-bridge';
import type { ElectronActionId, HackDeskCommandPaletteCommand, HackDeskElectronAPI, HackDeskOpenTarget } from '@/lib/electron-api';

import type { WorkspaceScope } from './types';
import {
  FOLDER_EXPANDED_PREFIX,
  writeStringArrayStorage,
} from './ui-preferences';
import { runCommandFromMain, startUserPlugin } from './user-plugins';

/** Why the workspace can't take a new note now, or null when it can. */
export function getDraftError({ scope, ...input }: {
  scope: WorkspaceScope;
  hasToken: boolean;
  hasConfiguredLocalVault: boolean;
  isLocalVaultReady?: boolean;
}) {
  if (scope.type === 'plugin') return workspaceHas(scope, 'newNotes') ? null : `${scope.label} can’t take new notes.`;

  if (scope.type === 'local' && !input.hasConfiguredLocalVault) {
    return 'Choose a local vault first.';
  }

  if (scope.type === 'local' && input.isLocalVaultReady === false) {
    return 'Local Vault is still loading. Your text is still here.';
  }

  if (!input.hasToken && scope.type !== 'local') {
    return 'Connect HackMD in Settings first.';
  }

  return null;
}

export type ElectronHomeShellEffectsOptions = {
  api?: HackDeskElectronAPI;
  expandedFolderIds: Set<string>;
  /** Opens a new note with this text. Fails, saying why, when the window can't take it. */
  openDraftWithText: (text: string) => Promise<void>;
  /** What the window shows, for a coding agent that asks through the agent bridge. */
  getAgentEditorSnapshot: () => AgentEditorSnapshot;
  /** Sees to it that a note an agent edits has a tab. */
  openAgentTab: (input: AgentTabInput) => AgentTab;
  /** Runs HackDesk's commands for a coding agent, and says which can't run now. */
  agentActions: { listProblems: () => Record<string, string>; run: (input: AgentActionInput) => Promise<AgentActionResult> };
  /** Opens a folder or note asked for from outside (the hackdesk command, Finder). */
  openPath: (target: HackDeskOpenTarget) => void;
  runAction: (actionId: ElectronActionId, options?: { quiet?: boolean }) => unknown;
  /** Where the open folder keeps its expanded folders (see getFolderStateStorageKey). */
  folderStateKey: string | null;
  /**
   * False while the window is loading its workspace. A draft asked for before the first load is
   * done, as in a window opened to take it, waits for it. Once loaded, the answer comes at once,
   * and is a no while a vault is changing.
   */
  readyForDrafts?: boolean;
};

type DraftRequest = Extract<HackDeskCommandPaletteCommand, { type: 'draft:create' }>;

export function useElectronHomeShellEffects({
  api,
  expandedFolderIds,
  openDraftWithText,
  getAgentEditorSnapshot,
  agentActions,
  openAgentTab,
  openPath,
  runAction,
  folderStateKey,
  readyForDrafts = true,
}: ElectronHomeShellEffectsOptions) {
  useEffect(() => {
    if (!folderStateKey) return;
    writeStringArrayStorage(`${FOLDER_EXPANDED_PREFIX}${folderStateKey}`, expandedFolderIds);
  }, [expandedFolderIds, folderStateKey]);

  const heldDraftsRef = useRef<DraftRequest[]>([]);
  const loadedOnceRef = useRef(false);
  const answerDraftRequest = useCallback(async (command: DraftRequest) => {
    const { requestId } = command;
    // Past its expiry the popup has already been told that nobody answered.
    if (command.expiresAt <= Date.now()) return;
    const ack = await openDraftWithText(command.text).then(
      () => ({ requestId, accepted: true as const }),
      (error: unknown) => ({ requestId, accepted: false as const, error: error instanceof Error ? error.message : String(error) }),
    );
    void api?.app.resolveDraftRequest?.(ack);
  }, [api, openDraftWithText]);

  useEffect(() => {
    if (!readyForDrafts) return;
    loadedOnceRef.current = true;
    for (const command of heldDraftsRef.current.splice(0)) void answerDraftRequest(command);
  }, [answerDraftRequest, readyForDrafts]);

  useEffect(() => {
    return api?.app.onCommand((command) => {
      if (command.type === 'draft:create') {
        if (readyForDrafts || loadedOnceRef.current) void answerDraftRequest(command);
        else heldDraftsRef.current.push(command);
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

      if (command.type === 'agent:open-tab') {
        if (command.expiresAt <= Date.now()) return;
        const { requestId, type, draftKey, title, scopeKey, vault, mayOpen } = command;
        const tab = readyForDrafts ? openAgentTab({ draftKey, title, scopeKey, vault, mayOpen }) : { problem: 'not-ready' as const };
        void api.app.resolveAgentRequest?.({ requestId, type, tab });
        return;
      }

      if (command.type === 'agent:editor-snapshot' || command.type === 'agent:list-problems' || command.type === 'agent:run-action') {
        // Past its expiry the agent has already been told the window did not answer.
        if (command.expiresAt <= Date.now()) return;
        const { requestId } = command;
        if (command.type === 'agent:editor-snapshot') {
          void api.app.resolveAgentRequest?.({ requestId, type: command.type, snapshot: getAgentEditorSnapshot() });
          return;
        }
        if (command.type === 'agent:list-problems') {
          void api.app.resolveAgentRequest?.({ requestId, type: command.type, problems: agentActions.listProblems() });
          return;
        }
        const { type, commandId, note, args, confirmed } = command;
        void agentActions.run({ commandId, note, args, confirmed }).then((result) => api.app.resolveAgentRequest?.({ requestId, type, ...result }));
        return;
      }

      runAction(command.type, { quiet: command.fromShortcut });
    });
  }, [agentActions, answerDraftRequest, api, readyForDrafts, getAgentEditorSnapshot, openAgentTab, openPath, runAction]);
}
