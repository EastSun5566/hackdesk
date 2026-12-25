import { Loader2, Trash2 } from 'lucide-react';

import { getProviderName, noteHas } from '@/core/providers/features';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { DocumentSummary } from '@/lib/electron-api';

import { noteWorkspaceLabel } from './workspace-root-labels';

export function DeleteNoteDialog({
  note,
  isDeleting,
  onCancel,
  onDelete,
}: {
  note: DocumentSummary | null;
  isDeleting: boolean;
  onCancel: () => void;
  onDelete: (note: DocumentSummary) => void;
}) {
  const isFile = noteHas(note, 'files');

  return (
    <AlertDialog open={!!note} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{isFile ? 'Move Note to Trash' : 'Delete Note'}</AlertDialogTitle>
          <AlertDialogDescription>
            {isFile
              ? 'Moves the Markdown file to the system trash.'
              : note && note.provider !== 'hackmd'
                ? `Deletes the note from ${getProviderName(note.provider)}. You cannot undo this in HackDesk.`
              : note?.workspace
                ? 'Deletes the HackMD note. You cannot undo this in HackDesk. Local files stay unchanged.'
                : 'Moves the note to HackMD trash. You can undo this right after deleting. Local files stay unchanged.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {note ? (
          <div className="space-y-5">
            <div className="rounded border border-border-default bg-background-muted px-2.5 py-2 text-sm">
              <p className="truncate font-medium">{note.title || 'Untitled'}</p>
              <p className="mt-1 text-xs text-text-subtle">{noteWorkspaceLabel(note)}</p>
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isDeleting}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={isDeleting}
                onClick={() => onDelete(note)}
                variant="destructive-solid"
              >
                {isDeleting
                  ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  : <Trash2 aria-hidden="true" className="h-4 w-4" />}
                {isFile ? 'Move to Trash' : 'Delete'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </div>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
}
