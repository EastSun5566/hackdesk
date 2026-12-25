export type VaultFolder = {
  id: string;
  name: string;
  relativePath: string;
  parentPath: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
};

export type VaultNote = {
  id: string;
  title: string;
  relativePath: string;
  parentPath: string | null;
  createdAtMillis: number | null;
  updatedAtMillis: number | null;
  /** A hash of its text. */
  revision: string;
};

export type VaultDocument = VaultNote & { content: string };

/** What a scan of a folder found. */
export type VaultSnapshot = {
  /** The id in the folder's manifest. */
  vaultId: string;
  rootPath: string;
  notes: VaultNote[];
  folders: VaultFolder[];
  /** Markdown files left out, so the rest of the folder stays usable. */
  skippedFiles: { relativePath: string; reason: string }[];
};

export type DocumentChange = { document: VaultDocument; snapshot: VaultSnapshot };
export type FolderChange = { folder: VaultFolder; snapshot: VaultSnapshot };
