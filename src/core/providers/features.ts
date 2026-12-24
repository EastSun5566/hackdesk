import { LOCAL_VAULT_TEAM_PATH } from '@/lib/local-vault';

import type { NoteIdentity } from '../documents/document-key';

/** What a place that keeps notes can have besides notes and folders. */
export type ProviderFeature =
  /** A list of the notes someone opened last. */
  | 'history'
  /** A list of deleted notes to restore. */
  | 'trash'
  | 'versions'
  | 'comments'
  /** Who can read and edit a note. */
  | 'sharing'
  /** Tags and a description. */
  | 'noteSettings'
  /** A note has an address on the web. */
  | 'webLinks'
  /** Folders stay in the order they are put in. Otherwise they go by name. */
  | 'folderOrder'
  /** A note is a file on this computer. */
  | 'files';

/**
 * By the scheme of a provider's URIs. The UI offers only what is listed here, so a provider with nothing but
 * notes and folders needs none of it. It is data, as the UI needs it before any provider runs.
 */
const FEATURES: Readonly<Record<string, readonly ProviderFeature[]>> = {
  hackmd: ['history', 'trash', 'versions', 'comments', 'sharing', 'noteSettings', 'webLinks', 'folderOrder'],
  vault: ['files'],
};

const NONE: readonly ProviderFeature[] = [];

export const getFeatures = (scheme: string) => FEATURES[scheme] ?? NONE;

type Workspace = { type: 'local' | 'personal' | 'team' };
type Note = Pick<NoteIdentity, 'workspace'>;

export const getWorkspaceFeatures = ({ type }: Workspace) => getFeatures(type === 'local' ? 'vault' : 'hackmd');
/** Of the place that keeps the note, whichever workspace is open. No note has no features. */
export const getNoteFeatures = (note: Note | null | undefined) => (
  note ? getFeatures(note.workspace === LOCAL_VAULT_TEAM_PATH ? 'vault' : 'hackmd') : NONE
);

export const workspaceHas = (workspace: Workspace, feature: ProviderFeature) => getWorkspaceFeatures(workspace).includes(feature);
export const noteHas = (note: Note | null | undefined, feature: ProviderFeature) => getNoteFeatures(note).includes(feature);
