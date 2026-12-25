import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

import type { OpenNoteTab } from './note-workspace';
import { usePluginDocuments } from './usePluginDocuments';

const provided = vi.hoisted(() => ({ documents: null as null | Omit<import('@/core/plugin-api').PluginApi['documents'], 'onDidChange'>, tell: vi.fn() }));

vi.mock('./plugins', () => ({
  providePluginDocuments: (source: typeof provided.documents) => {
    provided.documents = source;
    return () => { provided.documents = null; };
  },
  tellPluginsDocumentChanged: provided.tell,
}));

const active: OpenNoteTab = { tabId: 'active', noteId: 'n1', provider: 'hackmd', workspace: null, title: 'Active', shortId: null, updatedAtMillis: null };
const background: OpenNoteTab = { ...active, tabId: 'background', noteId: 'n2', workspace: 'team', title: 'Background' };
const draft: OpenNoteTab = { kind: 'draft', tabId: 'draft', draftId: 'd1', title: 'New', shortId: null, updatedAtMillis: null };
const blank: OpenNoteTab = { kind: 'blank', tabId: 'blank', title: 'New Tab' };
const local: OpenNoteTab = { ...active, tabId: 'local', noteId: 'l1', provider: 'vault', workspace: null, title: 'Local' };

function setup({ activeTab = active, dirty = [], loaded = ['active', 'background', 'local'] }: {
  activeTab?: OpenNoteTab | null; dirty?: string[]; loaded?: string[];
} = {}) {
  const getNote = vi.fn(async (id: string, teamPath: string | null) => (id === 'gone'
    ? { source: 'error' as const, error: 'Note not found.' }
    : { source: 'remote' as const, data: { title: `Read ${id}`, content: `from HackMD, ${teamPath}` } }));
  const call = vi.fn(async (_scheme: string, _method: string, { id }: { id: string }) => ({ title: `Read ${id}`, content: 'from disk' }));
  const hook = renderHook(({ listed }) => usePluginDocuments({
    api: { hackmd: { getNote }, providers: { call } } as unknown as HackDeskElectronAPI,
    activeTab,
    tabs: Object.fromEntries([active, background, draft, blank, local].map((tab) => [tab.tabId, tab])),
    findLocalNote: (noteId) => (listed && noteId === 'l1' ? { vaultId: 'v2', relativePath: 'Plans/A b.md' } : null),
    localSnapshots: [
      { vaultId: 'v1', notes: [{ id: 'wrong', relativePath: 'Plans/A b.md' }] },
      { vaultId: 'v2', notes: [{ id: 'l1', relativePath: 'Plans/A b.md' }] },
    ] as unknown as LocalVaultSnapshot[],
    workbenchDocuments: {
      getTabContent: (tab) => `shown in ${tab.tabId}`,
      getTabDocument: (tab) => (loaded.includes(tab.tabId) ? {} as DocumentSummary : undefined),
      getTabTitle: (tab) => `Title of ${tab.tabId}`,
      isTabDirty: (tab) => dirty.includes(tab.tabId),
    },
  }), { initialProps: { listed: true } });
  return { ...hook, getNote, call, documents: provided.documents! };
}

describe('plugin documents', () => {
  it('gives the active note as the window shows it', () => {
    expect(setup().documents.active()).toEqual({ uri: 'hackmd://note/n1', title: 'Title of active', text: 'shown in active' });
    expect(setup({ activeTab: draft }).documents.active()).toMatchObject({ uri: 'draft://d1', text: 'shown in draft' });
  });

  it('has no active note for an empty tab, or while the note loads', () => {
    expect(setup({ activeTab: null }).documents.active()).toBeNull();
    expect(setup({ activeTab: blank }).documents.active()).toBeNull();
    expect(setup({ loaded: [] }).documents.active()).toBeNull();
    // A draft kept from last time can be read before its note is.
    expect(setup({ loaded: [], dirty: ['active'] }).documents.active()).toMatchObject({ text: 'shown in active' });
  });

  it('opens a note with its unsaved text, from any tab', async () => {
    const { documents, getNote } = setup({ dirty: ['background'] });
    await expect(documents.open('hackmd://team/team/note/n2')).resolves.toMatchObject({ text: 'shown in background' });
    await expect(documents.open('hackmd://note/n1')).resolves.toMatchObject({ text: 'shown in active' });
    await expect(documents.open('draft://d1')).resolves.toMatchObject({ text: 'shown in draft' });
    expect(getNote).not.toHaveBeenCalled();
  });

  it('reads a note no tab has unsaved text for, as its tab can be out of date', async () => {
    const { documents } = setup();
    await expect(documents.open('hackmd://team/team/note/n2'))
      .resolves.toEqual({ uri: 'hackmd://team/team/note/n2', title: 'Read n2', text: 'from HackMD, team' });
  });

  it('reads a Local Vault note from the folder its URI names', async () => {
    const { documents, call } = setup();
    await expect(documents.open('vault://v2/Plans/A%20b.md')).resolves.toMatchObject({ title: 'Read l1', text: 'from disk' });
    expect(call).toHaveBeenCalledWith('vault', 'read', { provider: 'vault', workspace: null, id: 'l1' });
  });

  it('keeps the URI of an open Local Vault note whose file is gone', () => {
    const { rerender, result } = setup({ activeTab: local });
    rerender({ listed: false });
    rerender({ listed: false });
    expect(provided.documents!.active()).toMatchObject({ uri: 'vault://v2/Plans/A%20b.md', text: 'shown in local' });
    expect(result.current.getNoteUri({ provider: 'vault', workspace: null, id: 'l1' })).toBe('vault://v2/Plans/A%20b.md');
    expect(result.current.getNoteUri({ provider: 'vault', workspace: null, id: 'never seen' })).toBeNull();
  });

  it('says why a note cannot be opened', async () => {
    const { documents } = setup();
    await expect(documents.open('hackmd://note/gone')).rejects.toThrow('Note not found.');
    for (const uri of ['vault://v2/Missing.md', 'vault://v3/Plans/A%20b.md', 'draft://closed', 'https://example.com']) {
      await expect(documents.open(uri)).rejects.toThrow(`There is no note at ${uri}.`);
    }
  });

  it('tells plugins when the active note changes, and gives the same object until then', () => {
    provided.tell.mockClear();
    const text = { current: 'one' };
    const { rerender } = renderHook(({ activeTab }: { activeTab: OpenNoteTab | null }) => usePluginDocuments({
      activeTab,
      tabs: { active, background },
      findLocalNote: () => null,
      localSnapshots: [],
      workbenchDocuments: {
        getTabContent: () => text.current,
        getTabDocument: () => ({} as DocumentSummary),
        getTabTitle: (tab) => tab.title,
        isTabDirty: () => false,
      },
    }), { initialProps: { activeTab: active as OpenNoteTab | null } });
    expect(provided.tell).toHaveBeenCalledTimes(1);
    const first = provided.documents!.active();
    rerender({ activeTab: active });
    expect(provided.tell).toHaveBeenCalledTimes(1);
    expect(provided.documents!.active()).toBe(first);

    text.current = 'two';
    rerender({ activeTab: active });
    expect(provided.tell).toHaveBeenCalledTimes(2);
    expect(provided.documents!.active()).toMatchObject({ text: 'two' });
    rerender({ activeTab: background });
    expect(provided.tell).toHaveBeenCalledTimes(3);
    rerender({ activeTab: null });
    expect(provided.tell).toHaveBeenCalledTimes(4);
    rerender({ activeTab: null });
    expect(provided.tell).toHaveBeenCalledTimes(4);
  });

  it('stops giving notes once the workbench is gone', () => {
    setup().unmount();
    expect(provided.documents).toBeNull();
  });
});
