import { getProviderName, noteHas } from '@/core/providers/features';
import type { NoteSummary } from '@/lib/electron-api';

/** What deleting a note does, and what the app calls it. */
export function describeNoteDeletion(note: Pick<NoteSummary, 'provider' | 'workspace'>) {
  if (noteHas(note, 'files')) return { title: 'Move Note to Trash', action: 'Move to Trash', detail: 'Moves the Markdown file to the system trash.' };
  const labels = { title: 'Delete Note', action: 'Delete' };
  if (note.provider !== 'hackmd') return { ...labels, detail: `Deletes the note from ${getProviderName(note.provider)}. You cannot undo this in HackDesk.` };
  return {
    ...labels,
    detail: note.workspace
      ? 'Deletes the HackMD note. You cannot undo this in HackDesk. Local files stay unchanged.'
      : 'Moves the note to HackMD trash. You can undo this right after deleting. Local files stay unchanged.',
  };
}

/** `provider` is the scheme of what keeps the folder. */
export function describeFolderDeletion(name: string, provider: string) {
  return provider === 'vault'
    ? { title: 'Move Folder to Trash', action: 'Move to Trash', detail: `Move “${name}” and everything inside to the system trash?` }
    : {
      title: 'Delete Folder',
      action: 'Delete',
      detail: `Delete “${name}” from ${getProviderName(provider)}? You cannot undo this in HackDesk.${provider === 'hackmd' ? ' Local files stay unchanged.' : ''}`,
    };
}
