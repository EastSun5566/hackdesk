import { useCallback } from 'react';
import { writeClipboardText } from '@/lib/clipboard';
import { toast } from '@/components/ui/toast';

import type {
  DocumentSummary,
  HackDeskElectronAPI,
  NoteSummary,
} from '@/lib/electron-api';
import {
  getHackmdNoteUrl,
  getMarkdownNoteLink,
  toOpenHackmdEditorInput,
} from '@/lib/electron-note-links';
import {
  buildMarkdownImportInput,
} from '@/lib/electron-note-portability';

import { noteIdentityMatches, type NoteIdentity } from './note-workspace';
import { readNote } from './read-note';
import type { OverlayControls } from './workbench-overlays';
import type { NewNoteInput } from './workspace-operations';

/** Puts a note's Markdown on the clipboard and says so. */
export function copyNoteContentText(api: HackDeskElectronAPI | undefined, content: string) {
  return writeClipboardText(api, content)
    .then(() => toast.success('Note content copied.'))
    .catch((error) => toast.error(error instanceof Error ? error.message : 'Failed to copy note content.'));
}

function createDeleteNoteTarget(note: NoteSummary): DocumentSummary {
  return {
    ...note,
    content: note.content ?? '',
  };
}

export type DocumentCommandOptions = {
  api?: HackDeskElectronAPI;
  documentContent: string;
  duplicateNote: (note: NoteSummary) => void;
  importMarkdownNote: (input: NewNoteInput) => void;
  selectedDocument?: DocumentSummary;
  selectedNote: NoteIdentity | null;
  selectedParentFolderId?: string;
  overlayControls: OverlayControls;
  trackRecentNote: (note: NoteSummary) => void;
};

export function useDocumentCommands({
  api,
  documentContent,
  duplicateNote,
  importMarkdownNote,
  selectedDocument,
  selectedNote,
  selectedParentFolderId,
  overlayControls,
  trackRecentNote,
}: DocumentCommandOptions) {
  const handleImportMarkdownNote = useCallback(() => {
    if (!api) {
      return;
    }

    void api.app.openTextFile({
      filters: [
        { name: 'Markdown', extensions: ['md', 'markdown'] },
        { name: 'Text', extensions: ['txt'] },
      ],
    }).then((file) => {
      if (!file) {
        return;
      }

      importMarkdownNote(buildMarkdownImportInput(file, selectedParentFolderId));
    }).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to import markdown note.');
    });
  }, [api, importMarkdownNote, selectedParentFolderId]);

  const handleDeleteRequest = useCallback((note: NoteSummary) => {
    const deleteTarget = createDeleteNoteTarget(note);
    // The in-app delete dialog asks, so the question matches the app rather than the system.
    overlayControls.set('deleteNote', deleteTarget);

  }, [overlayControls]);

  const handleOpenEditor = useCallback((note: NoteSummary) => {
    if (!api) {
      return;
    }

    trackRecentNote(note);
    void Promise.resolve(api.shell.openHackmdEditor(toOpenHackmdEditorInput(note))).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to open HackMD editor.');
    });
  }, [api, trackRecentNote]);

  const handleOpenExternal = useCallback((url: string) => {
    if (!api) {
      return;
    }

    void Promise.resolve(api.shell.openExternal(url)).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Failed to open link.');
    });
  }, [api]);

  const handleCopyNoteLink = useCallback((note: NoteSummary) => {
    void writeClipboardText(api, getHackmdNoteUrl(note))
      .then(() => toast.success('Link copied.'))
      .catch((error) => toast.error(error instanceof Error ? error.message : 'Failed to copy link.'));
  }, [api]);

  const handleCopyNoteMarkdownLink = useCallback((note: NoteSummary) => {
    void writeClipboardText(api, getMarkdownNoteLink(note))
      .then(() => toast.success('Markdown link copied.'))
      .catch((error) => toast.error(error instanceof Error ? error.message : 'Failed to copy markdown link.'));
  }, [api]);

  /** The open note copies what its editor shows; any other note is read first, as export does. */
  const handleCopyNoteContent = useCallback((note: NoteSummary) => {
    if (noteIdentityMatches(note, selectedNote) && selectedDocument) {
      void copyNoteContentText(api, documentContent);
      return;
    }

    if (!api) return;
    void readNote(api, note)
      .then((result) => {
        if (result.source === 'error') throw new Error(result.error);
        return copyNoteContentText(api, result.data.content);
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : 'Failed to copy note content.'));
  }, [api, documentContent, selectedDocument, selectedNote]);

  const handleDuplicateNote = useCallback((note: NoteSummary) => {
    duplicateNote(note);
  }, [duplicateNote]);

  return {
    handleCopyNoteContent,
    handleCopyNoteLink,
    handleCopyNoteMarkdownLink,
    handleDeleteRequest,
    handleDuplicateNote,
    handleImportMarkdownNote,
    handleOpenEditor,
    handleOpenExternal,
  };
}
