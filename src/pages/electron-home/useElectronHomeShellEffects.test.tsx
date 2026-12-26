import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setPluginProviders } from '@/core/providers/features';
import { toast } from '@/components/ui/toast';
import type { AgentTab, AgentActionInput, AgentTabInput } from '@/lib/agent-bridge';
import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { plugins } from './plugins';
import { getScopeStorageKey } from './repository';
import type { WorkspaceScope } from './types';
import { FOLDER_EXPANDED_PREFIX, readStringArrayStorage } from './ui-preferences';
import { getQuickCaptureDraftError, useElectronHomeShellEffects } from './useElectronHomeShellEffects';

const emptySnapshot = () => ({ workspace: null, tabs: [], activeTab: null });
const agentActions = { listProblems: () => ({ 'close-book': 'No book is open.' }), run: vi.fn(async () => ({ said: 'Done.' })) };
const openAgentTab = vi.fn((_input: AgentTabInput): AgentTab => ({ key: 'key', windowId: 'w1', opened: true, onScreen: true }));

function createApiMock() {
  let commandListener: Parameters<NonNullable<HackDeskElectronAPI['app']['onCommand']>>[0] | null = null;
  const unsubscribe = vi.fn();
  const api = {
    app: {
      onCommand: vi.fn((listener: Parameters<NonNullable<HackDeskElectronAPI['app']['onCommand']>>[0]) => {
        commandListener = listener;
        return unsubscribe;
      }),
      resolveQuickCaptureSubmission: vi.fn(async () => undefined),
      resolveAgentRequest: vi.fn(async () => undefined),
    },
  } as unknown as HackDeskElectronAPI;

  return {
    api,
    emitRefreshCommand: (fromShortcut?: boolean) => commandListener?.(fromShortcut ? { type: 'refresh', fromShortcut } : { type: 'refresh' }),
    emitQuickCaptureCommand: (content: string, expiresAt = Date.now() + 1000) => commandListener?.({
      type: 'quick-capture:create-draft',
      content,
      requestId: 'capture-request',
      expiresAt,
    }),
    emitCommand: (command: Parameters<NonNullable<HackDeskElectronAPI['app']['onCommand']>>[0] extends (command: infer C) => void ? C : never) => commandListener?.(command),
    emitAgentCommand: (command:
      | { type: 'agent:editor-snapshot' }
      | ({ type: 'agent:open-tab' } & AgentTabInput)
      | { type: 'agent:start-plugin'; pluginId: string }
      | { type: 'agent:run-command'; commandId: string; args: unknown }
      | { type: 'agent:list-problems' }
      | ({ type: 'agent:run-action' } & AgentActionInput), expiresAt = Date.now() + 1000) => (
      commandListener?.({ ...command, requestId: 'agent-request', expiresAt })
    ),
    unsubscribe,
  };
}

describe('useElectronHomeShellEffects', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('opens a tab for an agent, once the window can', () => {
    const { api, emitAgentCommand } = createApiMock();
    const input: AgentTabInput = { draftKey: 'draft:d1', title: 'Plan', scopeKey: null, vault: null, mayOpen: true };
    const options = {
      api, expandedFolderIds: new Set<string>(), openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })), getAgentEditorSnapshot: emptySnapshot,
      agentActions, openAgentTab, openPath: vi.fn(), runAction: vi.fn(), folderStateKey: null,
    };
    const { rerender } = renderHook((captureReady: boolean) => useElectronHomeShellEffects({ ...options, captureReady }), { initialProps: false });
    emitAgentCommand({ type: 'agent:open-tab', ...input });
    expect(openAgentTab).not.toHaveBeenCalled();
    expect(api.app.resolveAgentRequest).toHaveBeenLastCalledWith({ requestId: 'agent-request', type: 'agent:open-tab', tab: { problem: 'not-ready' } });
    rerender(true);
    emitAgentCommand({ type: 'agent:open-tab', ...input }, Date.now() - 1);
    expect(openAgentTab).not.toHaveBeenCalled();
    emitAgentCommand({ type: 'agent:open-tab', ...input });
    expect(openAgentTab).toHaveBeenCalledExactlyOnceWith(input);
    expect(api.app.resolveAgentRequest).toHaveBeenLastCalledWith({
      requestId: 'agent-request', type: 'agent:open-tab', tab: { key: 'key', windowId: 'w1', opened: true, onScreen: true },
    });
  });

  it('persists expanded folder ids by scope', () => {
    const scope: WorkspaceScope = { type: 'team', label: 'Design', teamPath: 'design' };
    const scopeStorageKey = getScopeStorageKey(scope);

    renderHook(() => useElectronHomeShellEffects({
      expandedFolderIds: new Set(['folder-a']),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: scopeStorageKey,
    }));

    expect(readStringArrayStorage(`${FOLDER_EXPANDED_PREFIX}${scopeStorageKey}`)).toEqual(new Set(['folder-a']));
  });

  it('subscribes native Electron commands to action dispatch and cleans up', () => {
    const { api, emitRefreshCommand, unsubscribe } = createApiMock();
    const runAction = vi.fn();
    const { unmount } = renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction,
      folderStateKey: 'personal',
    }));

    act(() => {
      emitRefreshCommand();
    });

    expect(runAction).toHaveBeenCalledWith('refresh', { quiet: undefined });
    act(() => {
      emitRefreshCommand(true);
    });
    expect(runAction).toHaveBeenLastCalledWith('refresh', { quiet: true });

    unmount();

    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('routes quick capture commands to draft creation and acknowledges the result', async () => {
    const { api, emitQuickCaptureCommand } = createApiMock();
    const openQuickCaptureDraft = vi.fn(async () => ({ accepted: true as const }));
    const runAction = vi.fn();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft,
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction,
      folderStateKey: 'personal',
    }));

    await act(async () => {
      emitQuickCaptureCommand('  # Capture\n  Body  ');
    });

    expect(openQuickCaptureDraft).toHaveBeenCalledWith('  # Capture\n  Body  ');
    expect(api.app.resolveQuickCaptureSubmission).toHaveBeenCalledWith({
      requestId: 'capture-request',
      accepted: true,
    });
    expect(runAction).not.toHaveBeenCalled();
  });

  it('holds a capture that arrives while the workspace loads and answers it once ready', async () => {
    const { api, emitQuickCaptureCommand, emitRefreshCommand } = createApiMock();
    const openQuickCaptureDraft = vi.fn(async () => ({ accepted: true as const }));
    const runAction = vi.fn();
    const { rerender } = renderHook(({ captureReady }) => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft,
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction,
      folderStateKey: 'personal',
      captureReady,
    }), { initialProps: { captureReady: false } });

    await act(async () => {
      emitQuickCaptureCommand('# Early capture');
      emitRefreshCommand();
    });
    expect(openQuickCaptureDraft).not.toHaveBeenCalled();
    expect(api.app.resolveQuickCaptureSubmission).not.toHaveBeenCalled();
    expect(runAction).toHaveBeenCalledWith('refresh', { quiet: undefined });

    await act(async () => { rerender({ captureReady: true }); });

    expect(openQuickCaptureDraft).toHaveBeenCalledOnce();
    expect(openQuickCaptureDraft).toHaveBeenCalledWith('# Early capture');
    expect(api.app.resolveQuickCaptureSubmission).toHaveBeenCalledWith({ requestId: 'capture-request', accepted: true });
  });

  it('answers a capture at once once the workspace has loaded, even while a vault changes', async () => {
    const { api, emitQuickCaptureCommand } = createApiMock();
    const refused = { accepted: false as const, error: 'Local Vault is still loading. Your text is still here.' };
    const openQuickCaptureDraft = vi.fn(async () => refused);
    const { rerender } = renderHook(({ captureReady }) => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft,
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
      captureReady,
    }), { initialProps: { captureReady: true } });

    rerender({ captureReady: false });
    await act(async () => {
      emitQuickCaptureCommand('# During a vault change');
    });

    expect(openQuickCaptureDraft).toHaveBeenCalledWith('# During a vault change');
    expect(api.app.resolveQuickCaptureSubmission).toHaveBeenCalledWith({ requestId: 'capture-request', ...refused });
  });

  it('answers a held capture that expired while the workspace loaded without creating a draft', async () => {
    const { api, emitQuickCaptureCommand } = createApiMock();
    const openQuickCaptureDraft = vi.fn(async () => ({ accepted: true as const }));
    const { rerender } = renderHook(({ captureReady }) => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft,
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
      captureReady,
    }), { initialProps: { captureReady: false } });

    await act(async () => {
      emitQuickCaptureCommand('# Too late', Date.now() - 1);
    });
    await act(async () => { rerender({ captureReady: true }); });

    expect(openQuickCaptureDraft).not.toHaveBeenCalled();
    expect(api.app.resolveQuickCaptureSubmission).toHaveBeenCalledWith({
      requestId: 'capture-request',
      accepted: false,
      error: 'Quick Hack did not reach HackDesk. Your text is still here.',
    });
  });

  it('rejects expired quick capture commands without creating a draft', async () => {
    const { api, emitQuickCaptureCommand } = createApiMock();
    const openQuickCaptureDraft = vi.fn(async () => ({ accepted: true as const }));
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft,
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
    }));

    await act(async () => {
      emitQuickCaptureCommand('# Too late', Date.now() - 1);
    });

    expect(openQuickCaptureDraft).not.toHaveBeenCalled();
    expect(api.app.resolveQuickCaptureSubmission).toHaveBeenCalledWith({
      requestId: 'capture-request',
      accepted: false,
      error: 'Quick Hack did not reach HackDesk. Your text is still here.',
    });
  });

  it('answers an agent snapshot request with what the window shows', () => {
    const { api, emitAgentCommand } = createApiMock();
    const snapshot = { workspace: 'hackmd:personal', tabs: [], activeTab: null };
    const runAction = vi.fn();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: () => snapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction,
      folderStateKey: 'personal',
    }));

    act(() => {
      emitAgentCommand({ type: 'agent:editor-snapshot' });
    });

    expect(api.app.resolveAgentRequest).toHaveBeenCalledWith({ requestId: 'agent-request', type: 'agent:editor-snapshot', snapshot });
    expect(runAction).not.toHaveBeenCalled();
  });

  it('runs a command for an agent, and says which can’t run now', async () => {
    const { api, emitAgentCommand } = createApiMock();
    const runAction = vi.fn();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction,
      folderStateKey: 'personal',
    }));

    await act(async () => {
      emitAgentCommand({ type: 'agent:list-problems' });
      emitAgentCommand({ type: 'agent:run-action', commandId: 'open-note', note: 'draft://d1', args: { line: 2 }, confirmed: null });
    });

    expect(api.app.resolveAgentRequest).toHaveBeenNthCalledWith(1, { requestId: 'agent-request', type: 'agent:list-problems', problems: { 'close-book': 'No book is open.' } });
    expect(agentActions.run).toHaveBeenCalledWith({ commandId: 'open-note', note: 'draft://d1', args: { line: 2 }, confirmed: null });
    expect(api.app.resolveAgentRequest).toHaveBeenNthCalledWith(2, { requestId: 'agent-request', type: 'agent:run-action', said: 'Done.' });
    expect(runAction).not.toHaveBeenCalled();
  });

  it('tells an agent whether the plugin it turned on starts', async () => {
    const { api, emitAgentCommand } = createApiMock();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
    }));
    emitAgentCommand({ type: 'agent:start-plugin', pluginId: 'acme.gone' });
    await vi.waitFor(() => expect(api.app.resolveAgentRequest).toHaveBeenCalledWith({
      requestId: 'agent-request', type: 'agent:start-plugin', problem: 'It is not in the HackDesk window.',
    }));
  });

  it('runs a command for a plugin\'s main.ts, and shows what it tells the user', async () => {
    const { api, emitAgentCommand, emitCommand } = createApiMock();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
    }));
    const run = vi.spyOn(plugins, 'runAnyCommand').mockResolvedValueOnce(7).mockRejectedValueOnce(new Error('No note is open.'));
    emitAgentCommand({ type: 'agent:run-command', commandId: 'acme.timer.run', args: 1 });
    await vi.waitFor(() => expect(api.app.resolveAgentRequest).toHaveBeenLastCalledWith({
      requestId: 'agent-request', type: 'agent:run-command', value: 7, error: null,
    }));
    expect(run).toHaveBeenCalledWith('acme.timer.run', 1);
    emitAgentCommand({ type: 'agent:run-command', commandId: 'acme.timer.run', args: 1 });
    await vi.waitFor(() => expect(api.app.resolveAgentRequest).toHaveBeenLastCalledWith({
      requestId: 'agent-request', type: 'agent:run-command', error: 'No note is open.',
    }));
    run.mockClear();
    emitAgentCommand({ type: 'agent:run-command', commandId: 'acme.timer.run', args: 1 }, Date.now() - 1);
    expect(run).not.toHaveBeenCalled();

    const show = vi.spyOn(toast, 'success').mockReturnValue('');
    emitCommand({ type: 'app:notify', message: 'Time is up', description: 'Take a break' });
    expect(show).toHaveBeenCalledWith('Time is up', { description: 'Take a break' });
  });

  it('hands a path opened from outside to the window instead of running it as an action', () => {
    const { api, emitCommand } = createApiMock();
    const openPath = vi.fn();
    const runAction = vi.fn();
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot: emptySnapshot,
      agentActions,
      openAgentTab,
      openPath,
      runAction,
      folderStateKey: 'personal',
    }));

    act(() => {
      emitCommand({ type: 'app:open-path', target: { kind: 'new-folder', path: '/notes', notePath: 'Plan.md' } });
    });

    expect(openPath).toHaveBeenCalledWith({ kind: 'new-folder', path: '/notes', notePath: 'Plan.md' });
    expect(runAction).not.toHaveBeenCalled();
  });

  it('ignores agent requests that expired before they arrived', () => {
    const { api, emitAgentCommand } = createApiMock();
    agentActions.run.mockClear();
    const getAgentEditorSnapshot = vi.fn(emptySnapshot);
    renderHook(() => useElectronHomeShellEffects({
      api,
      expandedFolderIds: new Set(),
      openQuickCaptureDraft: vi.fn(async () => ({ accepted: true as const })),
      getAgentEditorSnapshot,
      agentActions,
      openAgentTab,
      openPath: vi.fn(),
      runAction: vi.fn(),
      folderStateKey: 'personal',
    }));

    act(() => {
      emitAgentCommand({ type: 'agent:editor-snapshot' }, Date.now() - 1);
      emitAgentCommand({ type: 'agent:run-action', commandId: 'toggle-theme', note: null, args: {}, confirmed: null }, Date.now() - 1);
    });

    expect(getAgentEditorSnapshot).not.toHaveBeenCalled();
    expect(agentActions.run).not.toHaveBeenCalled();
    expect(api.app.resolveAgentRequest).not.toHaveBeenCalled();
  });

  it('returns stable quick capture guard reasons without opening other UI', () => {
    expect(getQuickCaptureDraftError({
      scope: { type: 'personal', label: 'My Workspace' },
      hasToken: false,
      hasConfiguredLocalVault: false,
    })).toBe('Connect HackMD in Settings before capturing here.');
    expect(getQuickCaptureDraftError({
      scope: { type: 'local', label: 'Notes' },
      hasToken: false,
      hasConfiguredLocalVault: false,
    })).toBe('Choose a local vault before capturing here.');
    expect(getQuickCaptureDraftError({
      scope: { type: 'team', label: 'Team', teamPath: 'team' },
      hasToken: true,
      hasConfiguredLocalVault: false,
    })).toBeNull();
  });

  it('takes a capture into a plugin’s notes only if they can take new ones', () => {
    const input = { scope: { type: 'plugin', label: 'Box', provider: 'box' }, hasToken: false, hasConfiguredLocalVault: false } as const;
    setPluginProviders([{ scheme: 'box', title: 'Box', features: [] }]);
    expect(getQuickCaptureDraftError(input)).toBe('Box can’t take new notes.');
    setPluginProviders([{ scheme: 'box', title: 'Box', features: ['newNotes'] }]);
    expect(getQuickCaptureDraftError(input)).toBeNull();
    setPluginProviders([]);
  });
});
