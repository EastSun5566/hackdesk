/** A Markdown file the scan left out, so the rest of the vault stays usable. */
export type LocalVaultSkippedFile = {
  relativePath: string;
  reason: string;
};

export type ChooseLocalVaultResult = {
  canceled: boolean;
  settings?: import('./electron-api').ElectronSafeSettings;
  /** What the folder holds, which was read to add it. */
  lists?: import('@/core/providers/note-provider').WorkspaceLists;
};

export type LocalDirectoryEntry = {
  name: string;
  path: string;
  hasSubdirectories: boolean;
};

export type LocalDirectoryBrowseResult = {
  path: string;
  parent: string | null;
  home: string;
  entries: LocalDirectoryEntry[];
};

/** What choosing a folder would read, for the confirmation before it is added. */
export type LocalVaultFolderMeasure = {
  path: string;
  name: string;
  notes: number;
  /** Past `limit` files and folders; the count stopped there. */
  exceedsLimit: boolean;
  limit: number;
};

export type LocalVaultChoosePathInput = {
  path: string;
};

export type LocalVaultVaultIdInput = {
  vaultId: string;
};

/** Edits a named working set of vault folders; folders themselves stay in the vault list. */
export type LocalWorkspaceMutation =
  | { type: 'create'; name: string; vaultIds: string[] }
  | { type: 'rename'; id: string; name: string }
  | { type: 'delete'; id: string }
  | { type: 'activate'; id: string | null }
  | { type: 'setVaults'; id: string; vaultIds: string[] };

export type LocalVaultCreateDirectoryInput = {
  parentPath: string;
  name: string;
};

export type LocalVaultCreateDirectoryResult = {
  path: string;
};
