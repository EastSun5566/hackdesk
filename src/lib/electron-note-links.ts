import type { NoteSummary, OpenHackmdEditorInput } from './electron-api';
import { getHackmdNotePath } from './hackmd-path';

const HACKMD_ORIGIN = 'https://hackmd.io';

type LinkedNote = Pick<NoteSummary, 'publishType' | 'shortId' | 'userPath' | 'workspace' | 'permalink' | 'publishLink'>;

export function getHackmdNoteUrl(note: LinkedNote) {
  return `${HACKMD_ORIGIN}${getHackmdNotePath(toOpenHackmdEditorInput(note))}`;
}

export function escapeMarkdownLinkText(text: string) {
  return text.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

export function getMarkdownNoteLink(note: LinkedNote & Pick<NoteSummary, 'title'>) {
  const title = note.title.trim() || 'Untitled';
  return `[${escapeMarkdownLinkText(title)}](${getHackmdNoteUrl(note)})`;
}

export function toOpenHackmdEditorInput(note: LinkedNote): OpenHackmdEditorInput {
  return {
    publishType: note.publishType,
    shortId: note.shortId,
    userPath: note.userPath,
    teamPath: note.workspace,
    permalink: note.permalink,
    publishLink: note.publishLink,
  };
}
