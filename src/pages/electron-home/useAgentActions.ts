import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';

import { parseWorkspaceId, type AgentActionInput, type AgentActionResult, type AgentEditorSnapshot } from '@/lib/agent-bridge';
import { getActionDisabledReason, getActionLabel, getElectronAction, getElectronActions, isElectronAction, type ElectronActionContext } from '@/lib/electron-actions';
import type { ElectronActionId } from '@/lib/electron-api';

import { getActiveEditor } from './agent-editor-snapshot';

/** The main process waits a little longer, so an agent hears what went wrong here. */
const WAIT_MS = 15_000;
const CHECK_EVERY_MS = 50;
/** How long the rest of the window may take to follow the note that has just opened. */
const SETTLES_IN_MS = 1_000;

const LINE_NEEDS_EDITOR = 'The note is open, but it doesn’t show its text now, so there is no line to go to.';

type Options = {
  actionContext: ElectronActionContext;
  runAction: (id: ElectronActionId, options: { quiet: boolean }) => unknown;
  getSnapshot: () => AgentEditorSnapshot;
  showNote: (uri: string) => Promise<void>;
  /** Shows a workspace; `folder` is what Settings calls a Local Vault folder. */
  showWorkspace: (workspace: NonNullable<ReturnType<typeof parseWorkspaceId>>, folder: string | undefined) => Promise<void> | void;
};

/** Commands an agent gives something that people choose in HackDesk, as far as this window can take it. */
const WITH_ARGS = new Set<string>(['focus-workspace']);

function getProblem(id: ElectronActionId, context: ElectronActionContext) {
  const action = getElectronAction(id);
  if (action.effect !== 'never' && action.args?.required.length && !WITH_ARGS.has(id)) return 'Agents can’t run it yet.';
  return getActionDisabledReason(action, context);
}

/** Runs HackDesk's own commands for agents (RFC 0002). They act on what is active, so the note an agent names is shown first. */
export function useAgentActions(options: Options) {
  // A command goes on while the window shows a note or a workspace, so it needs what there is by then.
  const latest = useRef(options);
  useLayoutEffect(() => { latest.current = options; });

  const listProblems = useCallback(() => Object.fromEntries(getElectronActions().flatMap(({ id }) => {
    const problem = getProblem(id, latest.current.actionContext);
    return problem ? [[id, problem]] : [];
  })), []);

  const run = useCallback(async ({ commandId, note, args }: AgentActionInput): Promise<AgentActionResult> => {
    const deadline = Date.now() + WAIT_MS;
    const waitFor = async (isDone: () => boolean, until = deadline) => {
      while (!isDone()) {
        if (Date.now() > until) return false;
        // Not a frame: a hidden window has none.
        await new Promise((resolve) => { setTimeout(resolve, CHECK_EVERY_MS); });
      }
      return true;
    };
    const isShown = () => latest.current.getSnapshot().activeTab?.uri === note;
    // A note that is still loading is no note to act on yet.
    const isLoaded = () => latest.current.actionContext.selectedNoteId !== null || latest.current.actionContext.activeTabIsDraft;

    try {
      if (note !== null) {
        if (!isShown()) await latest.current.showNote(note);
        if (!await waitFor(() => isShown() && isLoaded())) return { error: `HackDesk did not open ${note}. The user may have to look at the window.` };
      }

      if (commandId === 'open-note') {
        if (typeof args.line !== 'number') return { said: 'Opened the note.' };
        // Its tab can be there before its editor is.
        const getEditor = () => {
          const editor = getActiveEditor();
          return editor?.getText() === latest.current.getSnapshot().activeTab?.content ? editor : null;
        };
        if (!await waitFor(() => getEditor() !== null)) return { error: LINE_NEEDS_EDITOR };
        const editor = getEditor()!;
        const lines = editor.getText().split('\n');
        if (args.line < 1 || args.line > lines.length) return { error: `The note is open, but it has lines 1 to ${lines.length}.` };
        editor.setCursor(lines.slice(0, args.line - 1).reduce((position, line) => position + line.length + 1, 0));
        return { said: `Opened the note at line ${args.line}.` };
      }

      if (commandId === 'focus-workspace') {
        const id = String(args.workspace);
        const workspace = parseWorkspaceId(id);
        if (!workspace) return { error: `There is no workspace ${id}.` };
        const isThere = () => latest.current.getSnapshot().workspace === id;
        if (!isThere()) await latest.current.showWorkspace(workspace, args.folder as string | undefined);
        return await waitFor(isThere) ? { said: 'Switched the workspace.' } : { error: `HackDesk did not switch to ${id}.` };
      }

      if (!isElectronAction(commandId)) return { error: `There is no command ${commandId}.` };
      const problem = () => getProblem(commandId, latest.current.actionContext);
      // Showing the note may take a moment to reach every part of the window.
      if (note !== null) await waitFor(() => problem() === null, Date.now() + SETTLES_IN_MS);
      const reason = problem();
      if (reason) return { error: reason };
      const label = getActionLabel(getElectronAction(commandId), latest.current.actionContext);
      const done = latest.current.runAction(commandId, { quiet: true });
      if (done === false || done === 'unavailable') return { error: `${label} has nothing to act on now.` };
      // What the next command asks about is what this one leaves.
      await new Promise((resolve) => { setTimeout(resolve, CHECK_EVERY_MS); });
      return { said: `Done: ${label}.` };
    } catch (error) {
      return { error: error instanceof Error && error.message ? error.message : `${commandId} failed.` };
    }
  }, []);

  return useMemo(() => ({ listProblems, run }), [listProblems, run]);
}
