import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { DocumentSummary, HackDeskElectronAPI, NoteSummary } from '@/lib/electron-api';

import { useDocumentCommands, type DocumentCommandOptions } from './useDocumentCommands';

vi.mock('@/components/ui/toast', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const openNote = { id: 'open', title: 'Open', provider: 'hackmd', workspace: null, content: 'saved body' } as unknown as DocumentSummary;
const otherNote = { id: 'other', title: 'Other', provider: 'hackmd', workspace: null } as unknown as NoteSummary;
const localNote = { id: 'local', title: 'Local', provider: 'vault', workspace: null } as unknown as NoteSummary;

function setup() {
  const writeClipboardText = vi.fn(async () => undefined);
  const api = {
    app: { writeClipboardText },
    providers: {
      call: vi.fn(async (scheme: string) => (
        scheme === 'vault' ? { title: 'Local', content: 'local body' } : { source: 'remote', data: { title: 'Other', content: 'remote body' } }
      )),
    },
  } as unknown as HackDeskElectronAPI;
  const options = {
    api,
    deleteNote: vi.fn(),
    documentContent: 'unsaved body',
    documentTitle: 'Open',
    duplicateNote: vi.fn(),
    importMarkdownNote: vi.fn(),
    selectedDocument: openNote,
    selectedNote: { provider: 'hackmd', workspace: null, id: 'open' },
    setDeleteTarget: vi.fn(),
    trackRecentNote: vi.fn(),
  } as unknown as DocumentCommandOptions;
  const { result } = renderHook(() => useDocumentCommands(options));
  return { api, writeClipboardText, copy: result.current.handleCopyNoteContent };
}

describe('handleCopyNoteContent', () => {
  beforeEach(() => vi.clearAllMocks());

  it('copies what the editor shows for the open note, unsaved edits included', async () => {
    const { copy, writeClipboardText } = setup();
    copy(openNote);
    await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith('unsaved body'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Note content copied.'));
  });

  it('reads any other note first, from HackMD or the local vault', async () => {
    const { copy, writeClipboardText } = setup();
    copy(otherNote);
    await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith('remote body'));
    copy(localNote);
    await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith('local body'));
  });
});
