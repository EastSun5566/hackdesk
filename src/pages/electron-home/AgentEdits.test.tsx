import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';
import { toast } from '@/components/ui/toast';
import { toDocumentKey } from '@/core/documents/document-key';

import { AgentEditsMark, AgentEditsProvider, useIsAgentEdited } from './AgentEdits';
import type { OpenNoteTab } from './note-workspace';
import { connectUnsavedNotes, type UnsavedNotesConnection } from './unsaved-notes-connection';
import { createMainProcess } from './unsaved-notes.test-utils';

const tab = { tabId: 't1', noteId: 'n1', provider: 'hackmd', workspace: null, title: 'Plan', shortId: null, updatedAtMillis: null } as OpenNoteTab;
const key = toDocumentKey('home', 'note:["hackmd",null,"n1"]');

let connection: UnsavedNotesConnection | undefined;

function Tab() {
  return <><span>{useIsAgentEdited(tab) ? 'edited' : 'as saved'}</span><AgentEditsMark tab={tab} /></>;
}

function setup() {
  const main = createMainProcess();
  const notes = connectUnsavedNotes(main.api)!;
  connection = notes;
  render(<TooltipProvider><AgentEditsProvider notes={notes} scopeKey="home"><Tab /></AgentEditsProvider></TooltipProvider>);
  expect(screen.getByText('as saved')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
  act(() => main.startForAgent({ key, text: 'Saved', details: { title: 'Plan', baseTitle: 'Plan', baseContent: 'Saved' } }, { from: 5, insert: ' agent' }, { windowId: null, opened: false }));
  expect(screen.getByText('edited')).toBeInTheDocument();
  return {
    main,
    async choose(item: string) {
      fireEvent.click(screen.getByRole('button', { name: 'Agent edits in Plan' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: item }));
    },
  };
}

const isGone = () => waitFor(() => expect(screen.getByText('as saved')).toBeInTheDocument());

afterEach(() => {
  connection?.copy.stop();
  vi.restoreAllMocks();
});

it('keeps the changes, which takes the mark away', async () => {
  const { main, choose } = setup();
  await choose('Keep Changes');
  await isGone();
  expect(main.unsaved()).toMatchObject([{ text: 'Saved agent' }]);
});

it('undoes the changes, and says when some stay', async () => {
  const info = vi.spyOn(toast, 'info');
  const { main, choose } = setup();
  const [{ id }] = main.unsaved();
  act(() => main.editForAgent(id, { from: 0, insert: 'An ' }, { windowId: null, opened: false }));
  // Someone changes the second one's word.
  main.other({ type: 'edit', id, replicaId: 'r', version: 2, changes: [9, [1, 'A'], 4], origin: 'editor' });
  await choose('Undo Changes');
  await isGone();
  expect(main.unsaved()).toMatchObject([{ text: 'Saved Agent' }]);
  expect(info).toHaveBeenCalledExactlyOnceWith('Some of the agent’s text is still there, because you changed it.');
});

it('shows the changes, to undo or keep from there', async () => {
  const { main, choose } = setup();
  await choose('View Changes');
  const dialog = await screen.findByRole('dialog', { name: 'An agent edited Plan' });
  expect(dialog).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo Changes' }));
  await isGone();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(main.unsaved()).toMatchObject([{ text: 'Saved' }]);
});
