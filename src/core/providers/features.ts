import type { NoteIdentity } from '../documents/document-key';
import type { ResourceProvider } from '../plugin-main-api';

/** What a place that keeps notes can have besides notes to open and save. */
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
  /** Folders have a description, an icon and a colour besides their name. */
  | 'folderDetails'
  /** A note is a file on this computer. */
  | 'files'
  /** It keeps images for its notes. */
  | 'images'
  | 'newNotes'
  | 'moveNotes'
  | 'deleteNotes'
  | 'newFolders'
  | 'renameFolders'
  | 'moveFolders'
  | 'deleteFolders';

/** What a plugin's provider has, by the method that does it. */
const FEATURE_OF_METHOD: Readonly<Partial<Record<keyof ResourceProvider, ProviderFeature>>> = {
  create: 'newNotes',
  moveNote: 'moveNotes',
  delete: 'deleteNotes',
  createFolder: 'newFolders',
  updateFolder: 'renameFolders',
  moveFolder: 'moveFolders',
  deleteFolder: 'deleteFolders',
};
const EVERY_CHANGE = Object.values(FEATURE_OF_METHOD);

/** The notes a plugin that is on provides. */
export type PluginProvider = {
  scheme: string;
  title: string;
  /** Null until the plugin has started, which it does to list its notes. */
  features: ProviderFeature[] | null;
};

export const getMethodFeatures = (methods: readonly (keyof ResourceProvider)[]) => methods.flatMap((method) => FEATURE_OF_METHOD[method] ?? []);

/**
 * By the scheme of a provider's URIs. The UI offers only what is listed here, so a provider with nothing but
 * notes to open and save needs none of it. It is data, as the UI needs it before any provider runs.
 */
const FEATURES: Readonly<Record<string, readonly ProviderFeature[]>> = {
  hackmd: [...EVERY_CHANGE, 'images', 'history', 'trash', 'versions', 'comments', 'sharing', 'noteSettings', 'webLinks', 'folderOrder', 'folderDetails'],
  vault: [...EVERY_CHANGE, 'images', 'files'],
};

const NONE: readonly ProviderFeature[] = [];

/** Of the plugins that are on, as this window last heard from the main process. */
let pluginProviders: readonly PluginProvider[] = [];
/** Also of those that are off again, whose notes can still be open. */
const pluginTitles = new Map<string, string>();
export const setPluginProviders = (providers: readonly PluginProvider[]) => {
  pluginProviders = providers;
  for (const { scheme, title } of providers) pluginTitles.set(scheme, title);
};

/** What the UI calls the place that keeps a note. */
export const getProviderName = (scheme: string) => (
  scheme === 'hackmd' ? 'HackMD' : scheme === 'vault' ? 'Local Vault' : pluginTitles.get(scheme) ?? scheme
);

export const getFeatures = (scheme: string): readonly ProviderFeature[] => (
  FEATURES[scheme] ?? pluginProviders.find((provider) => provider.scheme === scheme)?.features ?? NONE
);

type Workspace = { type: 'local' | 'personal' | 'team' } | { type: 'plugin'; provider: string };
type Note = Pick<NoteIdentity, 'provider'>;

/** The scheme of the provider that keeps a workspace's notes. */
export const getWorkspaceProvider = (workspace: Workspace) => (
  workspace.type === 'plugin' ? workspace.provider : workspace.type === 'local' ? 'vault' : 'hackmd'
);

export const getWorkspaceFeatures = (workspace: Workspace) => getFeatures(getWorkspaceProvider(workspace));
/** Of the place that keeps the note, whichever workspace is open. No note has no features. */
export const getNoteFeatures = (note: Note | null | undefined) => (note ? getFeatures(note.provider) : NONE);

export const workspaceHas = (workspace: Workspace, feature: ProviderFeature) => getWorkspaceFeatures(workspace).includes(feature);
export const noteHas = (note: Note | null | undefined, feature: ProviderFeature) => getNoteFeatures(note).includes(feature);
