import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getAgentOperation, type AgentOperationContext } from './agent-operations';
import { createOperationContext } from './agent-operations.test-utils';
import type { OpenNoteTab } from './note-workspace';

let context: AgentOperationContext;
beforeEach(() => { context = createOperationContext(); });

const get = (id: string, args: Record<string, unknown> = {}) => getAgentOperation(id, args, context)!;

describe('commands on notes', () => {
  it('saves what is typed, under a new title too', async () => {
    expect(await get('save-note').run()).toBe('Saved.');
    await get('rename-note', { title: ' Later ' }).run();
    expect(context.saveNote).toHaveBeenNthCalledWith(1, context.selectedDocument, context.shown);
    expect(context.saveNote).toHaveBeenNthCalledWith(2, context.selectedDocument, { ...context.shown, title: 'Later' }, 'Later');
    expect(() => get('rename-note', { title: ' ' })).toThrow('--title is empty.');
  });

  it('saves a new note, once there is a place for it', async () => {
    const draft = { tabId: 'd', kind: 'draft', draftId: 'd1', title: 'New' } as unknown as OpenNoteTab;
    context = { ...context, activeTab: draft, selectedDocument: undefined };
    await get('save-note').run();
    expect(context.saveDraft).toHaveBeenCalledExactlyOnceWith(draft, context.shown);
    context.saveDraft = null;
    expect(() => get('save-note')).toThrow('has not chosen where to keep notes');
  });

  it('moves a note to a folder by its path or id, and out of it', async () => {
    for (const folder of ['Plans/2026', '/Plans/2026/', 'f2', '/']) await get('move-note-to-folder', { folder }).run();
    expect(vi.mocked(context.moveNote).mock.calls.map(([, id]) => id)).toEqual(['f2', 'f2', 'f2', null]);
    expect(() => get('move-note-to-folder', { folder: 'Plan' })).toThrow('There is no folder Plan here. There are: Plans, Plans/2026, Templates.');
  });

  it('starts a note from a template of the workspace', async () => {
    expect(await get('new-note-from-template', { template: 'hackmd://note/t1' }).run()).toContain('Weekly');
    expect(context.openTemplate).toHaveBeenCalledWith(context.templates[0]);
    expect(() => get('new-note-from-template', { template: 'hackmd://note/n1' })).toThrow('hackmd://note/t1 Weekly');
  });

  it('asks before others can read a note, and says what changes', async () => {
    const operation = get('share-note', { read: 'guest' });
    expect(operation.ask?.about).toEqual([['Note', 'Plan'], ['Read', 'Private → Public'], ['Write', 'Owner']]);
    await operation.run();
    expect(context.updateNote).toHaveBeenCalledWith(context.selectedDocument, { readPermission: 'guest', writePermission: 'owner' });
    expect(get('share-note', { read: 'owner' }).ask).toBeUndefined();
    expect(() => get('share-note')).toThrow('--read or --write');
  });
});

describe('commands on folders', () => {
  it('makes one in the folder given, or the selected one', async () => {
    context.selectedParentFolderId = 'f1';
    await get('new-folder', { name: 'New' }).run();
    await get('new-folder', { name: 'New', folder: 'Plans/2026' }).run();
    await get('new-folder', { name: 'New', folder: '/' }).run();
    expect(vi.mocked(context.createFolder).mock.calls).toEqual([['New', 'f1'], ['New', 'f2'], ['New', null]]);
  });

  it('renames one', async () => {
    await get('rename-folder', { folder: 'Plans', name: 'Old plans' }).run();
    expect(context.renameFolder).toHaveBeenCalledWith('f1', 'Old plans');
  });

  it('asks before it deletes one, and stays with that one', async () => {
    expect(() => get('delete-folder')).toThrow('--folder <path>');
    expect(() => get('delete-folder', { folder: '/' })).toThrow('--folder <path>');
    context.selectedFolder = context.folderTree.nodesById.get('f2')!;
    const operation = get('delete-folder');
    expect(operation).toMatchObject({ ask: { about: [['Folder', 'Plans/2026']], destructive: true }, args: { folder: 'f2' } });
    await operation.run();
    expect(context.deleteFolder).toHaveBeenCalledWith(context.selectedFolder);
  });
});

describe('closing tabs', () => {
  it('asks only when something would be lost', async () => {
    const close = vi.fn();
    const planClose = vi.fn<AgentOperationContext['planClose']>(() => ({ question: null, close }));
    context.planClose = planClose;
    expect(get('close-tab').ask).toBeNull();
    await get('close-other-tabs').run();
    expect(planClose).toHaveBeenLastCalledWith('others', context.activeTab);
    expect(close).toHaveBeenCalledOnce();
    planClose.mockReturnValue({ question: { title: 'Close Tab', message: 'Close “Plan”?', detail: 'It has unsaved changes.', confirmLabel: 'Close Tab', destructive: true }, close });
    expect(get('close-tab').ask).toEqual({ title: 'Close “Plan”?', detail: 'It has unsaved changes.', confirmLabel: 'Close Tab', destructive: true });
  });
});

it('leaves every other command as it is', () => {
  expect(get('toggle-theme')).toBeUndefined();
});
