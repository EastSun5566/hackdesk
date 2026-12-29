import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerEditor, type Editor } from '@/core/editors';
import type { AgentConfirm, AgentEditorSnapshot } from '@/lib/agent-bridge';
import type { ElectronActionContext } from '@/lib/electron-actions';

import { createOperationContext } from './agent-operations.test-utils';
import { useAgentActions } from './useAgentActions';
import { createWorkbenchActionContext } from './useWorkbenchActions';

const PLAN = 'vault://v1/Plan.md';
const OTHER = 'vault://v1/Other.md';

function contextWith(changes: Partial<ElectronActionContext> = {}): ElectronActionContext {
  return {
    ...createWorkbenchActionContext({
      bookContentsHidden: false, bookOpen: false, canModifySelectedFolder: false, editorMode: 'standard', hasLocalVault: true, inspectorCollapsed: false,
      isSavingNote: false, keyHintsVisible: true, navigatorCollapsed: false, noteDirty: false, noteFeatures: [],
      selectedFolderId: null, selectedNoteId: 'n1', workspaceFeatures: [], workspaceProblem: null,
      workspaceState: { tabs: {}, panes: [], activePaneId: 'p', backStack: [], forwardStack: [], recentlyClosedTabs: [], zoomedPaneId: null } as never,
    }),
    ...changes,
  };
}

function shows(uri: string | null, content = 'one\ntwo\nthree', workspace = 'local:v1'): AgentEditorSnapshot {
  const tab = { uri, title: 'A', unsaved: false, active: true };
  return { workspace, tabs: [tab], activeTab: { ...tab, content, selection: null } };
}

function setup() {
  const options = {
    actionContext: contextWith(),
    runAction: vi.fn<(id: string, options: { quiet: boolean }) => unknown>(() => true),
    operations: createOperationContext(),
    getSnapshot: () => shows(PLAN),
    showNote: vi.fn<(uri: string) => Promise<void>>(async () => undefined),
    showWorkspace: vi.fn(),
  };
  const { result, rerender } = renderHook((props: typeof options) => useAgentActions(props), { initialProps: options });
  /** What the window has from then on. */
  const change = (changes: Partial<typeof options>) => { Object.assign(options, changes); rerender({ ...options }); };
  const run = async (commandId: string, { note = null, args = {}, confirmed = null }: { note?: string | null; args?: Record<string, unknown>; confirmed?: AgentConfirm | null } = {}) => {
    const running = result.current.run({ commandId, note, args, confirmed });
    await vi.advanceTimersByTimeAsync(20_000);
    return running;
  };
  return { options, change, run, result };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('commands for agents', () => {
  it('runs one and says what it did, by its name before it ran', async () => {
    const { options, change, run } = setup();
    options.runAction.mockImplementation(() => change({ actionContext: contextWith({ hackMode: true }) }));
    expect(await run('toggle-hack-mode')).toEqual({ said: 'Done: Enter Hack Mode.' });
    expect(options.runAction).toHaveBeenCalledWith('toggle-hack-mode', { quiet: true });
  });

  it('says why one can’t run', async () => {
    const { change, options, run, result } = setup();
    change({ actionContext: contextWith({ editorMode: 'vim', selectedNoteId: null }) });
    expect(await run('set-editor-mode-vim')).toEqual({ error: 'Vim editor mode is already active.' });
    expect(await run('not-there')).toEqual({ error: 'There is no command not-there.' });
    expect(options.runAction).not.toHaveBeenCalled();
    expect(result.current.listProblems()).toMatchObject({ 'set-editor-mode-vim': 'Vim editor mode is already active.' });
    // An agent can say which folder.
    expect(result.current.listProblems()).not.toHaveProperty('delete-folder', 'Select a folder first.');
    expect(result.current.listProblems()).not.toHaveProperty('toggle-theme');
    expect(result.current.listProblems()).not.toHaveProperty('focus-workspace');
  });

  it('says that one had nothing to do, or failed', async () => {
    const { options, run } = setup();
    options.runAction.mockReturnValueOnce('unavailable').mockImplementationOnce(() => { throw new Error('No room.'); });
    expect(await run('next-chapter')).toEqual({ error: 'Next Chapter has nothing to act on now.' });
    expect(await run('toggle-theme')).toEqual({ error: 'No room.' });
  });

  it('shows the note first, and waits until it is there', async () => {
    const { options, change, run } = setup();
    options.showNote.mockImplementation(async () => {
      setTimeout(() => change({ getSnapshot: () => shows(OTHER), actionContext: contextWith({ selectedNoteId: null }) }), 300);
      setTimeout(() => change({ actionContext: contextWith({ selectedNoteId: 'n2' }) }), 600);
    });
    options.runAction.mockImplementation(() => { expect(options.actionContext.selectedNoteId).toBe('n2'); });
    expect(await run('open-as-book', { note: OTHER })).toMatchObject({ said: 'Done: Open as Book.' });
    expect(options.showNote).toHaveBeenCalledWith(OTHER);

    options.showNote.mockClear();
    await run('open-as-book', { note: OTHER });
    expect(options.showNote).not.toHaveBeenCalled();
  });

  it('does nothing when the note does not show', async () => {
    const { options, run } = setup();
    expect(await run('open-as-book', { note: OTHER })).toEqual({ error: expect.stringContaining(`did not open ${OTHER}`) as string });
    options.showNote.mockRejectedValue(new Error('This note is gone.'));
    expect(await run('open-as-book', { note: OTHER })).toEqual({ error: 'This note is gone.' });
    expect(options.runAction).not.toHaveBeenCalled();
  });
});

describe('commands that ask', () => {
  const DELETE = { title: 'Delete Note', detail: expect.stringContaining('HackMD trash') as string, about: [['Note', 'Plan'], ['In', 'My Workspace']], confirmLabel: 'Delete', destructive: true };

  it('says what to ask and about which note, and runs once the user agreed to that', async () => {
    const { options, change, run } = setup();
    change({ actionContext: contextWith({ noteFeatures: ['deleteNotes'] }) });
    const first = await run('delete-note');
    expect(first).toEqual({ ask: DELETE, again: { note: PLAN, args: {} } });
    expect(options.operations.deleteNote).not.toHaveBeenCalled();
    const { ask } = first as { ask: AgentConfirm };
    expect(await run('delete-note', { note: PLAN, confirmed: ask })).toEqual({ said: 'Deleted the note.' });
    expect(options.operations.deleteNote).toHaveBeenCalledOnce();

    // The note has another title by now, so that is asked again.
    const { selectedDocument } = options.operations;
    change({ operations: { ...options.operations, selectedDocument: { ...selectedDocument!, title: 'Other' } } });
    expect(await run('delete-note', { note: PLAN, confirmed: ask })).toMatchObject({ ask: { about: [['Note', 'Other'], ['In', 'My Workspace']] } });
    expect(options.operations.deleteNote).toHaveBeenCalledOnce();
  });

  it('waits for the note to load', async () => {
    const { options, change, run } = setup();
    const { operations } = options;
    change({ actionContext: contextWith({ noteFeatures: ['deleteNotes'] }), operations: { ...operations, selectedDocument: undefined } });
    expect(await run('delete-note')).toEqual({ error: 'The note has not loaded yet. Try again in a moment.' });
    setTimeout(() => change({ operations }), 2_000);
    expect(await run('delete-note')).toMatchObject({ ask: DELETE });
  });

  it('asks about any other that reaches outside HackDesk by its name', async () => {
    const { options, change, run } = setup();
    change({ actionContext: contextWith({ noteFeatures: ['webLinks'] }) });
    const first = await run('copy-note-link');
    expect(first).toMatchObject({ ask: { title: 'Run “Copy Note Link”?', confirmLabel: 'Run' }, again: { note: PLAN, args: {} } });
    expect(options.runAction).not.toHaveBeenCalled();
    expect(await run('copy-note-link', { confirmed: (first as { ask: AgentConfirm }).ask })).toEqual({ said: 'Done: Copy Note Link.' });
  });

  it('says where the note is after a command that moves it', async () => {
    const { options, change, run } = setup();
    change({ actionContext: contextWith({ openTabCount: 1 }) });
    options.operations.saveNote = vi.fn(async () => { setTimeout(() => change({ getSnapshot: () => shows(OTHER) }), 300); });
    expect(await run('rename-note', { args: { title: 'Other' } })).toEqual({ said: `Renamed it to Other, and saved it. The active note is now ${OTHER}.` });
    expect(await run('rename-note', { args: { title: 'Other' } })).toEqual({ said: 'Renamed it to Other, and saved it.' });
    options.operations.saveNote = vi.fn(async () => { throw new Error('No room.'); });
    expect(await run('rename-note', { args: { title: 'Other' } })).toEqual({ error: 'No room.' });
  });
});

describe('open-note', () => {
  function showEditor(text: string) {
    const pane = document.createElement('div');
    pane.dataset.activePane = 'true';
    const focus = document.createElement('div');
    focus.dataset.hackdeskFocus = 'editor';
    const element = document.createElement('div');
    pane.append(focus);
    focus.append(element);
    document.body.append(pane);
    const setCursor = vi.fn();
    registerEditor(element, { getText: () => text, setCursor } as unknown as Editor);
    return setCursor;
  }

  it('puts the cursor at the start of a line once the editor shows', async () => {
    const { run } = setup();
    expect(await run('open-note', { note: PLAN })).toEqual({ said: 'Opened the note.' });
    let setCursor!: ReturnType<typeof showEditor>;
    setTimeout(() => { setCursor = showEditor('one\ntwo\nthree'); }, 200);
    expect(await run('open-note', { note: PLAN, args: { line: 3 } })).toEqual({ said: 'Opened the note at line 3.' });
    expect(setCursor).toHaveBeenCalledWith(8);
    for (const line of [0, 4]) expect(await run('open-note', { note: PLAN, args: { line } })).toEqual({ error: 'The note is open, but it has lines 1 to 3.' });
  });

  it('says that a note without its editor has no line to go to', async () => {
    showEditor('Another note');
    expect(await setup().run('open-note', { note: PLAN, args: { line: 1 } })).toEqual({ error: expect.stringContaining('no line to go to') as string });
  });
});

describe('focus-workspace', () => {
  it('switches, and waits until it has', async () => {
    const { options, change, run } = setup();
    options.showWorkspace.mockImplementation(({ teamPath }: { teamPath?: string }) => {
      setTimeout(() => change({ getSnapshot: () => shows(null, '', teamPath ? `hackmd:team:${teamPath}` : 'local:v2') }), 300);
    });
    expect(await run('focus-workspace', { args: { workspace: 'hackmd:team:atlas' } })).toEqual({ said: 'Switched the workspace.' });
    expect(await run('focus-workspace', { args: { workspace: 'local:v2', folder: 'settings-2' } })).toEqual({ said: 'Switched the workspace.' });
    expect(options.showWorkspace.mock.calls).toEqual([[{ type: 'hackmd', teamPath: 'atlas' }, undefined], [{ type: 'local', vaultId: 'v2' }, 'settings-2']]);
    expect(options.runAction).not.toHaveBeenCalled();
  });

  it('says when it has not, and leaves the one on screen alone', async () => {
    const { options, run } = setup();
    expect(await run('focus-workspace', { args: { workspace: 'hackmd:personal' } })).toEqual({ error: 'HackDesk did not switch to hackmd:personal.' });
    options.showWorkspace.mockClear();
    expect(await run('focus-workspace', { args: { workspace: 'local:v1' } })).toEqual({ said: 'Switched the workspace.' });
    expect(options.showWorkspace).not.toHaveBeenCalled();
  });
});
