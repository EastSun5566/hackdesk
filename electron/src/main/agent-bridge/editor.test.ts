import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createVaultProvider } from '../../../../src/core/providers/vault-provider';
import { toDocumentKey } from '../../../../src/core/documents/document-key';
import { createNoteOpener } from '../../../../src/core/documents/open-notes';
import { createUnsavedNotes } from '../../../../src/core/documents/unsaved-notes';
import type { WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import type { AgentTab, AgentTabInput } from '../../../../src/lib/agent-bridge';
import { createAgentEditor } from './editor';
import type { AgentWindowResult } from './window';

const uri = (name: string) => `vault://v/${name}.md`;
const vault = { vaultId: 'v', settingsId: 's' };
const keyOf = (draftKey: string) => toDocumentKey('local:v', draftKey);

let notes: ReturnType<typeof createUnsavedNotes>;
let files: Record<string, string>;
const openTab = vi.fn<(input: AgentTabInput) => Promise<AgentWindowResult<AgentTab>>>();

function createEditor() {
  const provider = createVaultProvider({
    find: async (_workspace: string, path: string) => (path in files ? path : null),
    read: async (path: string) => ({ title: path.replace('.md', ''), text: files[path], revision: 'r1' }),
  } as Partial<WorkspaceProvider> as WorkspaceProvider);
  const opener = createNoteOpener({ notes, providers: new Map([['vault', provider]]), save: vi.fn() });
  return createAgentEditor({
    getOpener: () => opener,
    getNotes: () => ({ start: notes.startForAgent, edit: notes.editForAgent, countOpened: notes.countOpenedForAgent }),
    openTab,
  });
}

const append = (insert: string) => (text: string) => [{ from: text.length, to: text.length, insert }];
const unsavedText = (name: string) => notes.find(keyOf(`note:["vault",null,"${name}.md"]`))?.text ?? null;

beforeEach(() => {
  notes = createUnsavedNotes(() => undefined);
  files = { 'A.md': 'A\r\ntext', 'B.md': 'B' };
  openTab.mockReset().mockImplementation(async ({ draftKey, mayOpen }) => ({
    status: 'answered',
    value: mayOpen ? { key: keyOf(draftKey), windowId: 'w1', opened: true, onScreen: false } : { problem: 'full' },
  }));
});

describe('a preview', () => {
  it('shows what an edit would make, and follows the note', async () => {
    const editor = createEditor();
    const look = await editor.preview(uri('A'), append('!'));
    expect(await look()).toEqual({ title: 'A', before: 'A\ntext', after: 'A\ntext!' });
    files['A.md'] = 'New';
    expect(await look()).toEqual({ title: 'A', before: 'New', after: 'New!' });
    expect(unsavedText('A')).toBeNull();
    expect(openTab).not.toHaveBeenCalled();
    await editor.change(uri('A'), vault, append('?'));
    expect(await look()).toMatchObject({ before: 'New?', after: 'New?!' });
  });
});

describe('an agent’s edit', () => {
  it('makes unsaved text of a saved note, in a tab', async () => {
    const editor = createEditor();
    expect(await editor.change(uri('A'), vault, append('!'))).toMatchObject({ onScreen: false, edits: [{ insert: '!' }] });
    expect(openTab.mock.calls).toEqual([[{ draftKey: 'note:["vault",null,"A.md"]', title: 'A', scopeKey: null, vault, mayOpen: true }]]);
    expect(unsavedText('A')).toBe('A\ntext!');
    expect(notes.find(keyOf('note:["vault",null,"A.md"]'))!.details).toEqual({ title: 'A', baseTitle: 'A', baseContent: 'A\r\ntext', baseRevision: 'r1' });
    // The next one finds the text where it is.
    await editor.change(uri('A'), vault, append('?'));
    expect(openTab.mock.lastCall).toMatchObject([{ scopeKey: 'local:v' }]);
    expect(unsavedText('A')).toBe('A\ntext!?');
  });

  it('joins others made at the same time', async () => {
    const editor = createEditor();
    await Promise.all(['1', '2', '3'].map((insert) => editor.change(uri('B'), vault, append(insert))));
    expect([...unsavedText('B')!].sort().join('')).toBe('123B');
  });

  it('is made in the text there is once the tab is open, or not at all', async () => {
    const editor = createEditor();
    openTab.mockImplementationOnce(async ({ draftKey }) => {
      const id = 'typed';
      notes.receive('w1', { type: 'open', id, key: keyOf(draftKey), text: 'Typed', details: { title: 'B', baseTitle: 'B', baseContent: 'B' } });
      return { status: 'answered', value: { key: keyOf(draftKey), windowId: 'w1', opened: false, onScreen: true } };
    });
    await expect(editor.change(uri('B'), vault, (text) => {
      if (text !== 'B') throw new Error('It changed.');
      return append('!')(text);
    })).rejects.toThrow('It changed.');
    expect(unsavedText('B')).toBe('Typed');
  });

  it('opens no tab when it changes nothing, or can’t be made', async () => {
    const editor = createEditor();
    expect(await editor.change(uri('A'), vault, () => [])).toEqual({ edits: [], onScreen: true });
    await expect(editor.change(uri('A'), vault, () => { throw new Error('No.'); })).rejects.toThrow('No.');
    await expect(editor.change(uri('Gone'), vault, append('!'))).rejects.toThrow('There is no note at');
    expect(openTab).not.toHaveBeenCalled();
  });

  it('needs a window that is ready', async () => {
    const editor = createEditor();
    openTab.mockResolvedValueOnce({ status: 'no-window' }).mockResolvedValueOnce({ status: 'answered', value: { problem: 'not-ready' } });
    await expect(editor.change(uri('A'), vault, append('!'))).rejects.toThrow('No HackDesk window is open');
    await expect(editor.change(uri('A'), vault, append('!'))).rejects.toThrow('still loading');
    expect(unsavedText('A')).toBeNull();
  });
});

it('makes new notes', async () => {
  const created = await createEditor().create('Plan', '# Plan\r\n');
  const id = created.replace('draft://', '');
  expect(notes.find(keyOf(`draft:${id}`))).toMatchObject({ text: '# Plan\n', details: { title: 'Plan' } });
});

it('leaves at most ten notes for the user that they did not open', async () => {
  const editor = createEditor();
  const uris: string[] = [];
  for (let index = 0; index < 10; index += 1) uris.push(await editor.create('New', `${index}`));
  await expect(editor.create('New', 'more')).rejects.toThrow('10 notes');
  await expect(editor.change(uri('A'), vault, append('!'))).rejects.toThrow('10 notes');
  notes.dismissAgentEdits(keyOf(`draft:${uris[0].replace('draft://', '')}`));
  await editor.change(uri('A'), vault, append('!'));
  expect(unsavedText('A')).toBe('A\ntext!');
});
