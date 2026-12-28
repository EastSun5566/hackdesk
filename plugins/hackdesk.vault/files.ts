import { createHash, randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import {
  cp,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';

import { LOCAL_NOTE_CHANGED_MESSAGE, LOCAL_NOTE_NOT_FOUND_MESSAGE, renameOver, type ListedNote, type SettingsFolder } from '@hackdesk/plugin/main/proposed';

import { toFolderId } from './lists';
import type { DocumentChange, FolderChange, VaultDocument, VaultFolder, VaultNote, VaultSnapshot } from './types';

/** The folders in Settings, the open one first. */
type Folders = () => Promise<SettingsFolder[]>;
type TrashItem = (path: string) => Promise<void>;
type OpenPath = (path: string) => Promise<void>;
type OnPath = (path: string) => void | Promise<void>;

type FileIdentity = { dev: string; ino: string; birthtimeNs: string };
type ManifestNote = { id: string; contentHash?: string; fileIdentity?: FileIdentity };
type VaultManifest = {
  version: 1;
  vaultId: string;
  notes: Record<string, ManifestNote>;
};

type ScanEntry = {
  absolutePath: string;
  relativePath: string;
};

const MANIFEST_DIR = '.hackdesk';
const MANIFEST_FILE = 'manifest.json';
export const IGNORED_DIRS = new Set([MANIFEST_DIR, '.git', 'node_modules']);
const MARKDOWN_EXTENSION = '.md';
const ATTACHMENTS_DIR = 'attachments';
const MAX_MARKDOWN_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
const SCAN_CONCURRENCY = 16;

const defaultManifest = (): VaultManifest => ({
  version: 1,
  vaultId: randomUUID(),
  notes: {},
});

const vaultOperationQueues = new Map<string, Promise<unknown>>();

function enqueueVaultOperation<T>(vaultRoot: string, task: () => Promise<T>): Promise<T> {
  const previous = vaultOperationQueues.get(vaultRoot) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      await assertCanonicalInsideVault(vaultRoot, getManifestPath(vaultRoot));
      return task();
    })
    .finally(() => {
      if (vaultOperationQueues.get(vaultRoot) === next) {
        vaultOperationQueues.delete(vaultRoot);
      }
    });
  vaultOperationQueues.set(vaultRoot, next);
  return next;
}

function hashContent(content: string) {
  return createHash('sha256').update(content).digest('hex');
}

function normalizeFileIdentity(value: unknown): FileIdentity | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { dev, ino, birthtimeNs } = value as Partial<FileIdentity>;
  if (typeof dev !== 'string' || !/^(0|[1-9]\d*)$/.test(dev)
    || typeof ino !== 'string' || !/^[1-9]\d*$/.test(ino)
    || typeof birthtimeNs !== 'string' || !/^[1-9]\d*$/.test(birthtimeNs)) return undefined;
  return { dev, ino, birthtimeNs };
}

function getFileIdentity(fileStat: BigIntStats) {
  // Hard links and filesystems without usable birth/inode metadata cannot prove a move.
  if (fileStat.nlink !== 1n) return undefined;
  return normalizeFileIdentity({
    dev: String(fileStat.dev), ino: String(fileStat.ino), birthtimeNs: String(fileStat.birthtimeNs),
  });
}

function identityKey(identity?: FileIdentity) {
  return identity ? `${identity.dev}:${identity.ino}:${identity.birthtimeNs}` : null;
}

class UnstableVaultScanError extends Error {}

function sameFileState(before: BigIntStats, after: BigIntStats) {
  return before.dev === after.dev && before.ino === after.ino
    && before.birthtimeNs === after.birthtimeNs && before.size === after.size
    && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs
    && before.nlink === after.nlink && after.isFile() && !after.isSymbolicLink();
}

const OVERSIZED_MARKDOWN_REASON = 'Larger than 10 MiB';

function getOversizedMarkdownMessage(relativePath: string) {
  return `Markdown file exceeds 10 MiB: ${relativePath}`;
}

/**
 * Checks the folders a scan reads notes from. The full check (every path segment) runs once per
 * folder; before each note is read, one `realpath` of its folder confirms no segment has since been
 * swapped for a symlink, so a swap is caught per note, as before, at one call instead of one per
 * segment. A note's own `lstat` below already rejects a symlinked file.
 */
function createScanFolderCheck(vaultRoot: string) {
  const checked = new Map<string, Promise<void>>();
  return async (absolutePath: string) => {
    const folder = dirname(absolutePath);
    let check = checked.get(folder);
    if (!check) {
      check = assertCanonicalInsideVault(vaultRoot, folder);
      checked.set(folder, check);
    }
    await check;
    // The walk never follows symlinks, so a folder it listed is its own canonical path.
    if (await realpath(folder) !== folder) throw new UnstableVaultScanError('Local vault changed during scanning.');
  };
}

async function readScannedFile(entry: ScanEntry, checkFolder: (absolutePath: string) => Promise<void>) {
  await checkFolder(entry.absolutePath);
  const before = await lstat(entry.absolutePath, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink()) throw new UnstableVaultScanError('Local vault changed during scanning.');
  // One oversized file must not hide the rest of the vault.
  if (before.size > BigInt(MAX_MARKDOWN_BYTES)) return { entry, skipped: OVERSIZED_MARKDOWN_REASON } as const;
  const content = await readFile(entry.absolutePath, 'utf8');
  const after = await lstat(entry.absolutePath, { bigint: true });
  if (!sameFileState(before, after)) throw new UnstableVaultScanError('Local vault changed during scanning.');
  return { entry, fileStat: after, contentHash: hashContent(content), fileIdentity: getFileIdentity(after) };
}

type ScannedFile = Awaited<ReturnType<typeof readScannedFile>>;
type SkippedScannedFile = Extract<ScannedFile, { skipped: string }>;
type ReadScannedFile = Exclude<ScannedFile, SkippedScannedFile>;

async function mapScanItems<T, R>(items: readonly T[], task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let failed = false;
  let failure: unknown;
  await Promise.all(Array.from({ length: Math.min(SCAN_CONCURRENCY, items.length) }, async () => {
    while (!failed && nextIndex < items.length) {
      const index = nextIndex++;
      try {
        results[index] = await task(items[index]);
      } catch (error) {
        if (!failed) failure = error;
        failed = true;
      }
    }
  }));
  // Drain started tasks before releasing the vault queue or retrying an unstable scan.
  if (failed) throw failure;
  return results;
}

function toVaultRelativePath(vaultRoot: string, absolutePath: string) {
  return relative(vaultRoot, absolutePath).split(sep).join('/');
}

function normalizeRelativePath(input?: string | null) {
  if (!input) {
    return null;
  }

  const normalized = input.replaceAll('\\', '/').replace(/^\/+/, '');
  if (
    normalized.split('/').some((segment) => segment === '.' || segment === '..')
    || normalized.includes('\0')
  ) {
    throw new Error('Path is outside the local vault.');
  }

  return normalized.replace(/\/+$/, '') || null;
}

function resolveInsideVault(vaultRoot: string, relativePath?: string | null) {
  const normalized = normalizeRelativePath(relativePath);
  const target = normalized ? resolve(vaultRoot, normalized) : vaultRoot;
  const root = resolve(vaultRoot);

  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error('Path is outside the local vault.');
  }

  return target;
}

async function resolveVaultChild(vaultRoot: string, relativePath: string) {
  const target = resolveInsideVault(vaultRoot, relativePath);
  if (target === resolve(vaultRoot)) {
    throw new Error('The local vault root cannot be modified.');
  }

  await assertCanonicalInsideVault(vaultRoot, target);
  try {
    if (await realpath(target) === vaultRoot) {
      throw new Error('The local vault root cannot be modified.');
    }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }

  return target;
}

function sanitizeFileName(input: string) {
  const trimmed = input.trim() || 'Untitled';
  const cleaned = [...trimmed]
    .map((character) => ('<>:"/\\|?*'.includes(character) || character.charCodeAt(0) < 32 ? '-' : character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'Untitled';
}

function sanitizeFolderName(input: string) {
  const name = sanitizeFileName(input);
  if (name === '.' || name === '..' || IGNORED_DIRS.has(name)) {
    throw new Error(`Folder name "${name}" is reserved by the local vault.`);
  }

  return name;
}

function splitFileName(fileName: string) {
  const sanitized = sanitizeFileName(basename(fileName));
  const extension = extname(sanitized);
  const stem = extension ? sanitized.slice(0, -extension.length) : sanitized;
  return {
    extension,
    stem: stem || 'attachment',
  };
}

function encodeMarkdownLinkPath(relativePath: string) {
  return relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function getTitleFromRelativePath(relativePath: string) {
  return basename(relativePath, MARKDOWN_EXTENSION);
}

function getManifestPath(vaultRoot: string) {
  return join(vaultRoot, MANIFEST_DIR, MANIFEST_FILE);
}

async function readManifest(vaultRoot: string): Promise<VaultManifest> {
  await assertCanonicalInsideVault(vaultRoot, getManifestPath(vaultRoot));
  try {
    const content = await readFile(getManifestPath(vaultRoot), 'utf8');
    const parsed = JSON.parse(content) as Partial<VaultManifest>;
    if (parsed.version !== 1 || typeof parsed.vaultId !== 'string' || typeof parsed.notes !== 'object' || !parsed.notes) {
      throw new Error('Local vault manifest is invalid. Repair or remove .hackdesk/manifest.json explicitly.');
    }

    return {
      version: 1,
      vaultId: parsed.vaultId,
      notes: Object.fromEntries(
        Object.entries(parsed.notes).filter(([, entry]) => (
          entry
          && typeof entry === 'object'
          && typeof entry.id === 'string'
          && entry.id.length > 0
        )).map(([path, entry]) => [path, {
          id: entry.id,
          ...(typeof entry.contentHash === 'string' ? { contentHash: entry.contentHash } : {}),
          ...(normalizeFileIdentity(entry.fileIdentity) ? { fileIdentity: normalizeFileIdentity(entry.fileIdentity) } : {}),
        }]),
      ),
    };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return defaultManifest();
    }
    throw error;
  }
}

async function writeManifest(vaultRoot: string, manifest: VaultManifest) {
  await assertCanonicalInsideVault(vaultRoot, getManifestPath(vaultRoot));
  await mkdir(join(vaultRoot, MANIFEST_DIR), { recursive: true });
  const path = getManifestPath(vaultRoot);
  const content = `${JSON.stringify(manifest, null, 2)}\n`;
  try {
    if (await readFile(path, 'utf8') === content) {
      return;
    }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }
  await atomicWriteFile(path, content);
}

/** Runs at most `concurrency` tasks at once; a finished task hands its slot to the next waiting one. */
function createLimiter(concurrency: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < concurrency) active += 1;
    else await new Promise<void>((resolveSlot) => waiting.push(resolveSlot));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

type VaultTree = { files: ScanEntry[]; folders: VaultFolder[] };

const EMPTY_TREE: VaultTree = { files: [], folders: [] };

/**
 * Lists a vault's notes and folders in one walk. The entry types `readdir` reports already say what
 * is a file, a folder or a symlink, so only folders are stat'ed (for their dates). Each call is a
 * round trip on a network or FSKit volume, so folders are read in parallel; the results keep the
 * order of a depth-first walk, so the manifest stays stable from one scan to the next.
 */
async function scanVaultTree(vaultRoot: string): Promise<VaultTree> {
  const limit = createLimiter(SCAN_CONCURRENCY);
  const walk = async (current: string): Promise<VaultTree> => {
    const entries = await limit(() => readdir(current, { withFileTypes: true }));
    const parts = await Promise.all(entries.map(async (entry): Promise<VaultTree> => {
      const absolutePath = join(current, entry.name);
      if (entry.isFile()) {
        return extname(entry.name).toLowerCase() === MARKDOWN_EXTENSION
          ? { files: [{ absolutePath, relativePath: toVaultRelativePath(vaultRoot, absolutePath) }], folders: [] }
          : EMPTY_TREE;
      }
      // Symlinks are neither files nor folders here, so they are skipped like before.
      if (!entry.isDirectory() || IGNORED_DIRS.has(entry.name)) return EMPTY_TREE;
      const itemStat = await limit(() => lstat(absolutePath));
      // Replaced (by a symlink, say) since it was listed.
      if (!itemStat.isDirectory()) return EMPTY_TREE;
      const relativePath = toVaultRelativePath(vaultRoot, absolutePath);
      const folder: VaultFolder = {
        id: toFolderId(relativePath),
        name: entry.name,
        relativePath,
        parentPath: dirname(relativePath) === '.' ? null : dirname(relativePath).split(sep).join('/'),
        createdAtMillis: itemStat.birthtimeMs,
        updatedAtMillis: itemStat.mtimeMs,
      };
      const children = await walk(absolutePath);
      return { files: children.files, folders: [folder, ...children.folders] };
    }));
    return { files: parts.flatMap((part) => part.files), folders: parts.flatMap((part) => part.folders) };
  };
  const tree = await walk(vaultRoot);
  tree.folders.sort((left, right) => left.relativePath.localeCompare(right.relativePath, undefined, { sensitivity: 'base' }));
  return tree;
}

/** How many entries a folder is measured up to before HackDesk asks whether it is meant. */
export const VAULT_SIZE_LIMIT = 20_000;

/**
 * Counts what choosing a folder would scan, by the scan's own rules, and stops at `limit` entries
 * so measuring a huge folder (a home folder, a drive) stays quick.
 */
export async function measureVault(root: string, limit = VAULT_SIZE_LIMIT) {
  let entries = 0;
  let notes = 0;
  const pending = [root];
  while (pending.length) {
    const current = pending.pop()!;
    let children;
    try {
      children = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of children) {
      if (entry.isSymbolicLink() || (entry.isDirectory() && IGNORED_DIRS.has(entry.name))) continue;
      entries += 1;
      if (entries >= limit) return { notes, entries, exceedsLimit: true };
      if (entry.isDirectory()) pending.push(join(current, entry.name));
      else if (entry.isFile() && extname(entry.name).toLowerCase() === MARKDOWN_EXTENSION) notes += 1;
    }
  }
  return { notes, entries, exceedsLimit: false };
}

function createNoteSummary(
  manifest: VaultManifest,
  entry: ScanEntry,
  contentHash: string,
  fileStat: BigIntStats,
): VaultNote {
  const manifestEntry = manifest.notes[entry.relativePath] ?? { id: randomUUID() };
  const fileIdentity = getFileIdentity(fileStat);
  manifest.notes[entry.relativePath] = {
    id: manifestEntry.id,
    contentHash,
    ...(fileIdentity ? { fileIdentity } : {}),
  };

  return {
    id: manifestEntry.id,
    title: getTitleFromRelativePath(entry.relativePath),
    relativePath: entry.relativePath,
    parentPath: dirname(entry.relativePath) === '.' ? null : dirname(entry.relativePath).split(sep).join('/'),
    createdAtMillis: Number(fileStat.birthtimeNs) / 1e6,
    updatedAtMillis: Number(fileStat.mtimeNs) / 1e6,
    revision: contentHash,
  };
}

async function assertVaultRootExists(vaultRoot: string) {
  const itemStat = await lstat(vaultRoot);
  if (itemStat.isSymbolicLink()) {
    throw new Error('Local vault root cannot be a symbolic link.');
  }
  if (!itemStat.isDirectory()) {
    throw new Error('Configured local vault is not a folder.');
  }
}

async function assertCanonicalInsideVault(vaultRoot: string, targetPath: string) {
  const canonicalRoot = await realpath(vaultRoot);
  const relativeTarget = relative(vaultRoot, targetPath);
  if (isAbsolute(relativeTarget) || relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`)) {
    throw new Error('Path is outside the canonical local vault.');
  }
  let cursor = vaultRoot;
  let existingPath = vaultRoot;
  // Inspect the original path components before realpath can hide a symlink alias.
  for (const segment of relativeTarget.split(sep).filter(Boolean)) {
    cursor = join(cursor, segment);
    try {
      const item = await lstat(cursor);
      if (item.isSymbolicLink()) {
        throw new Error('Local vault paths cannot traverse symbolic links.');
      }
      existingPath = cursor;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
      break;
    }
  }
  const canonicalParent = await realpath(existingPath);
  if (canonicalParent !== canonicalRoot && !canonicalParent.startsWith(`${canonicalRoot}${sep}`)) {
    throw new Error('Path is outside the canonical local vault.');
  }
}

async function requireOpenVaultRoot(folders: Folders) {
  const [open] = await folders();
  if (!open) throw new Error('No local vault is configured.');
  await assertVaultRootExists(open.path);
  return realpath(open.path);
}

/** The first folder whose manifest matches. The open one goes first, so it wins when two have the same id. */
async function findVaultRoot(folders: Folders, matches: (manifest: VaultManifest) => boolean) {
  for (const { path: root } of await folders()) {
    try {
      await assertVaultRootExists(root);
      const canonicalRoot = await realpath(root);
      if (matches(await readManifest(canonicalRoot))) return canonicalRoot;
    } catch {
      // A missing or unreadable folder cannot own the note; the others may.
    }
  }
  return null;
}

/**
 * The folder that holds a note. Notes carry manifest ids that are unique across folders, so a
 * workspace can read and save a note from any of its folders without making that folder active.
 * Without a match it falls back to the active folder, which then reports the note as missing.
 */
async function requireNoteVaultRoot(folders: Folders, noteId: string) {
  return await findVaultRoot(folders, (manifest) => (
    Object.values(manifest.notes).some((entry) => entry.id === noteId)
  )) ?? requireOpenVaultRoot(folders);
}

/** Where a note is, by its id. Null when no folder has it. */
export async function locateNote(folders: Folders, noteId: string): Promise<{ vaultId: string; relativePath: string } | null> {
  let location: { vaultId: string; relativePath: string } | null = null;
  await findVaultRoot(folders, ({ vaultId, notes }) => {
    const relativePath = Object.keys(notes).find((path) => notes[path].id === noteId);
    if (relativePath !== undefined) location = { vaultId, relativePath };
    return relativePath !== undefined;
  });
  return location;
}

/** The id of the note in a file, or null when its folder has no such note. */
export async function findNoteId(folders: Folders, { vaultId, relativePath }: { vaultId: string; relativePath: string }): Promise<string | null> {
  let noteId: string | undefined;
  const root = await findVaultRoot(folders, (manifest) => {
    if (manifest.vaultId !== vaultId) return false;
    noteId = Object.hasOwn(manifest.notes, relativePath) ? manifest.notes[relativePath].id : undefined;
    return true;
  });
  if (!root || noteId !== undefined) return noteId ?? null;
  // The file may be newer than the last scan.
  return (await scanVault(root)).notes.find((note) => note.relativePath === relativePath)?.id ?? null;
}

/**
 * The folder a call names. Each window shows its own folder, so a call never falls back to the open one: it
 * fails instead.
 */
async function requireVaultRoot(folders: Folders, vaultId: string) {
  const root = await findVaultRoot(folders, (manifest) => manifest.vaultId === vaultId);
  if (!root) throw new Error('That local folder is no longer available. Reopen it and try again.');
  return root;
}

async function scanVaultOnce(vaultRoot: string): Promise<VaultSnapshot> {
  const manifest = await readManifest(vaultRoot);
  const { files, folders } = await scanVaultTree(vaultRoot);
  const checkFolder = createScanFolderCheck(vaultRoot);
  const scanned = await mapScanItems(files, (entry) => readScannedFile(entry, checkFolder));
  const loaded = scanned.filter((item): item is ReadScannedFile => !('skipped' in item));
  const skipped = scanned.filter((item): item is SkippedScannedFile => 'skipped' in item);
  const oldByIdentity = new Map<string, [string, ManifestNote][]>();
  const newByIdentity = new Map<string, typeof loaded>();
  for (const item of Object.entries(manifest.notes)) {
    const key = identityKey(item[1].fileIdentity);
    if (key) oldByIdentity.set(key, [...(oldByIdentity.get(key) ?? []), item]);
  }
  for (const item of loaded) {
    const key = identityKey(item.fileIdentity);
    if (key) newByIdentity.set(key, [...(newByIdentity.get(key) ?? []), item]);
  }
  const moves = new Map<string, ManifestNote>();
  const movedFromPaths = new Set<string>();
  for (const item of loaded) {
    if (manifest.notes[item.entry.relativePath]) continue;
    const key = identityKey(item.fileIdentity);
    const candidates = key ? oldByIdentity.get(key) : undefined;
    const previous = candidates?.length === 1 ? candidates[0] : undefined;
    if (key && previous && newByIdentity.get(key)?.length === 1
      && previous[1].contentHash === item.contentHash) {
      moves.set(item.entry.relativePath, previous[1]);
      movedFromPaths.add(previous[0]);
    }
  }
  // Reserve verified moves before path fallback: the old path may already contain a new file.
  const nextManifest: VaultManifest = { ...manifest, notes: {} };
  for (const item of loaded) {
    const path = item.entry.relativePath;
    const existing = moves.get(path) ?? (movedFromPaths.has(path) ? undefined : manifest.notes[path]);
    if (existing) nextManifest.notes[item.entry.relativePath] = existing;
  }
  // Keep a skipped file's ID so its open tabs and drafts still match once it is small enough.
  for (const { entry } of skipped) {
    const existing = movedFromPaths.has(entry.relativePath) ? undefined : manifest.notes[entry.relativePath];
    if (existing) nextManifest.notes[entry.relativePath] = existing;
  }
  const notes = loaded.map(({ entry, contentHash, fileStat }) => (
    createNoteSummary(nextManifest, entry, contentHash, fileStat)
  ));
  // Validate again before publishing so a file moved after its read cannot receive an old ID.
  await mapScanItems(loaded, async ({ entry, fileStat }) => {
    if (!sameFileState(fileStat, await lstat(entry.absolutePath, { bigint: true }))) {
      throw new UnstableVaultScanError('Local vault changed during scanning.');
    }
  });
  await writeManifest(vaultRoot, nextManifest);

  return {
    vaultId: manifest.vaultId,
    rootPath: vaultRoot,
    notes: notes.sort((left, right) => (
      (right.updatedAtMillis ?? 0) - (left.updatedAtMillis ?? 0)
      || left.title.localeCompare(right.title, undefined, { sensitivity: 'base' })
    )),
    folders,
    skippedFiles: skipped
      .map(({ entry, skipped: reason }) => ({ relativePath: entry.relativePath, reason }))
      .sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
  };
}

async function scanVaultUnlocked(vaultRoot: string): Promise<VaultSnapshot> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await scanVaultOnce(vaultRoot);
    } catch (error) {
      const missing = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';
      if (attempt !== 0 || (!missing && !(error instanceof UnstableVaultScanError))) throw error;
    }
  }
}

export async function scanVault(vaultRoot: string): Promise<VaultSnapshot> {
  const configuredRoot = resolve(vaultRoot);
  await assertVaultRootExists(configuredRoot);
  const resolvedRoot = await realpath(configuredRoot);
  return enqueueVaultOperation(resolvedRoot, () => scanVaultUnlocked(resolvedRoot));
}

export async function revealVault(folders: Folders, vaultId: string, openPath: OpenPath) {
  await openPath(await requireVaultRoot(folders, vaultId));
}

/** Hands over where a note's file is, to show or copy it. */
export async function withNotePath(folders: Folders, noteId: string, onPath: OnPath) {
  const vaultRoot = await requireNoteVaultRoot(folders, noteId);
  await enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, noteId);
    await onPath(resolveInsideVault(vaultRoot, note.relativePath));
  });
}

export async function withFolderPath(folders: Folders, { vaultId, relativePath }: { vaultId: string; relativePath: string }, onPath: OnPath) {
  await onPath(resolveInsideVault(await requireVaultRoot(folders, vaultId), relativePath));
}

/** Where these folders and notes are, folders first. Reads the manifest once, however many there are. */
export async function getFilePaths(folders: Folders, vaultId: string, { notes, folders: folderPaths }: { notes: string[]; folders: string[] }) {
  const vaultRoot = await requireVaultRoot(folders, vaultId);
  return enqueueVaultOperation(vaultRoot, () => findAfterRename(vaultRoot, async () => {
    const manifest = await readManifest(vaultRoot);
    const pathsById = new Map(Object.entries(manifest.notes).map(([path, { id }]) => [id, path]));
    const notePaths = notes.map((id) => {
      const path = pathsById.get(id);
      if (path === undefined) throw new Error(LOCAL_NOTE_NOT_FOUND_MESSAGE);
      return path;
    });
    return Promise.all([...folderPaths, ...notePaths].map(async (relativePath) => {
      const path = resolveInsideVault(vaultRoot, relativePath);
      await assertCanonicalInsideVault(vaultRoot, path);
      await stat(path);
      return path;
    }));
  }));
}

/**
 * Where a configured folder lives and the id its notes are indexed under, read without scanning it.
 * Null for a folder that is gone or has no manifest yet: nothing of it is watched or indexed.
 */
export async function readVaultIdentity(path: string): Promise<{ rootPath: string; vaultId: string } | null> {
  try {
    await assertVaultRootExists(path);
    const rootPath = await realpath(path);
    const { vaultId } = await readManifest(rootPath);
    return { rootPath, vaultId };
  } catch {
    return null;
  }
}

/** Scans a folder, by the id it has in Settings or its own. */
export async function scanVaultById(folders: Folders, id: string) {
  const folder = (await folders()).find((candidate) => candidate.id === id);
  return scanVault(folder?.path ?? await requireVaultRoot(folders, id));
}

async function findNoteByIdOnce(vaultRoot: string, noteId: string) {
  const manifest = await readManifest(vaultRoot);
  const match = Object.entries(manifest.notes).find(([, entry]) => entry.id === noteId);
  if (!match) {
    throw new Error(LOCAL_NOTE_NOT_FOUND_MESSAGE);
  }
  const [relativePath] = match;
  const absolutePath = resolveInsideVault(vaultRoot, relativePath);
  await assertCanonicalInsideVault(vaultRoot, absolutePath);
  // A skipped file keeps its ID, so an open tab must not load it into the editor.
  if ((await stat(absolutePath)).size > MAX_MARKDOWN_BYTES) throw new Error(getOversizedMarkdownMessage(relativePath));
  const content = await readFile(absolutePath, 'utf8');
  return createNoteSummary(manifest, { absolutePath, relativePath }, hashContent(content), await stat(absolutePath, { bigint: true }));
}

/** Looks for files once more after a scan when one is gone, as after a rename in another app. */
async function findAfterRename<T>(vaultRoot: string, find: () => Promise<T>) {
  try {
    return await find();
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    await scanVaultUnlocked(vaultRoot);
    return find();
  }
}

function findNoteById(vaultRoot: string, noteId: string) {
  return findAfterRename(vaultRoot, () => findNoteByIdOnce(vaultRoot, noteId));
}

async function remapManifestFolder(vaultRoot: string, fromPath: string, toPath: string) {
  const manifest = await readManifest(vaultRoot);
  const nextNotes: VaultManifest['notes'] = {};
  for (const [path, entry] of Object.entries(manifest.notes)) {
    const nextPath = path === fromPath || path.startsWith(`${fromPath}/`)
      ? `${toPath}${path.slice(fromPath.length)}`
      : path;
    nextNotes[nextPath] = entry;
  }
  await writeManifest(vaultRoot, { ...manifest, notes: nextNotes });
}

async function moveManifestNotePath(vaultRoot: string, fromRelativePath: string, toRelativePath: string) {
  const manifest = await readManifest(vaultRoot);
  const entry = manifest.notes[fromRelativePath];
  if (entry) {
    delete manifest.notes[fromRelativePath];
    manifest.notes[toRelativePath] = entry;
    await writeManifest(vaultRoot, manifest);
  }
}

async function readNoteUnlocked(vaultRoot: string, noteId: string): Promise<VaultDocument> {
  const note = await findNoteById(vaultRoot, noteId);
  const content = await readFile(resolveInsideVault(vaultRoot, note.relativePath), 'utf8');
  return { ...note, content };
}

/**
 * Reads the text of `notes` for the search index, where a scan of `vaultRoot` found them.
 * A file that vanished, grew too large or moved outside the vault since is left out.
 */
export async function readNotesForIndex(vaultRoot: string, notes: readonly Pick<ListedNote, 'id' | 'path'>[]) {
  return enqueueVaultOperation(vaultRoot, async () => {
    const read = await mapScanItems(notes, async ({ id, path }) => {
      try {
        const absolutePath = resolveInsideVault(vaultRoot, path);
        await assertCanonicalInsideVault(vaultRoot, absolutePath);
        if ((await stat(absolutePath)).size > MAX_MARKDOWN_BYTES) return null;
        const text = await readFile(absolutePath, 'utf8');
        return { id, text, revision: hashContent(text) };
      } catch {
        return null;
      }
    });
    return read.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  });
}

export async function readNote(folders: Folders, noteId: string): Promise<VaultDocument> {
  const vaultRoot = await requireNoteVaultRoot(folders, noteId);
  return enqueueVaultOperation(vaultRoot, () => readNoteUnlocked(vaultRoot, noteId));
}

/** Resolves only images belonging to a saved note in a configured folder. */
export async function readImage(folders: Folders, input: { vaultId: string; noteId: string; relativePath: string; link: string }): Promise<{ bytes: Uint8Array<ArrayBuffer>; mimeType: string }> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const manifest = await readManifest(vaultRoot);
    if (manifest.vaultId !== input.vaultId || manifest.notes[input.relativePath]?.id !== input.noteId) {
      throw new Error('Local image context is no longer available.');
    }
    const notePath = resolveInsideVault(vaultRoot, input.relativePath);
    await assertCanonicalInsideVault(vaultRoot, notePath);
    if (!(await stat(notePath)).isFile()) throw new Error('Local note is unavailable.');

    // URL delimiters are removed before decoding: %23 is a filename character, not a fragment.
    const imagePath = decodeURIComponent(input.link.split(/[?#]/, 1)[0]);
    if (!imagePath || /[\\\0]/.test(imagePath) || imagePath.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(imagePath)) {
      throw new Error('Invalid relative image path.');
    }
    const relativePath = relative(vaultRoot, resolve(dirname(notePath), imagePath));
    const filePath = resolveInsideVault(vaultRoot, relativePath);
    if (relativePath.split(sep).some(segment => IGNORED_DIRS.has(segment))) throw new Error('Internal vault files cannot be previewed.');
    const mimeType = IMAGE_MIME_TYPES[extname(filePath).toLowerCase()];
    if (!mimeType) throw new Error('Unsupported image type.');
    await assertCanonicalInsideVault(vaultRoot, filePath);
    if (!(await lstat(filePath)).isFile()) throw new Error('Images must be regular files.');

    // Read through one descriptor, with a bounded buffer even if another process grows the file.
    const file = await open(filePath, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
    try {
      const before = await file.stat();
      if (!before.isFile() || before.size > MAX_ATTACHMENT_BYTES) throw new Error('Images cannot exceed 25 MiB.');
      const buffer = Buffer.alloc(before.size + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
        if (!bytesRead) break;
        length += bytesRead;
      }
      await assertCanonicalInsideVault(vaultRoot, filePath);
      const after = await stat(filePath);
      if (length !== before.size || after.dev !== before.dev || after.ino !== before.ino
        || after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
        throw new Error('Image changed while being read.');
      }
      // The folder may have been forgotten or replaced while the image was read.
      if (await findVaultRoot(folders, (manifest) => manifest.vaultId === input.vaultId) !== vaultRoot) {
        throw new Error('Local image context is no longer available.');
      }
      return { bytes: new Uint8Array(buffer.subarray(0, length)), mimeType };
    } finally {
      await file.close();
    }
  });
}

async function createUniqueMarkdownPath(vaultRoot: string, parentPath: string | null, title: string) {
  const directory = resolveInsideVault(vaultRoot, parentPath);
  await assertCanonicalInsideVault(vaultRoot, directory);
  await mkdir(directory, { recursive: true });
  const baseName = sanitizeFileName(title).replace(new RegExp(`${MARKDOWN_EXTENSION}$`, 'i'), '');

  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? '' : ` ${index}`;
    const absolutePath = join(directory, `${baseName}${suffix}${MARKDOWN_EXTENSION}`);

    try {
      await lstat(absolutePath);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        await assertCanonicalInsideVault(vaultRoot, absolutePath);
        return absolutePath;
      }

      throw error;
    }
  }

  throw new Error('Could not create a unique note file name.');
}

async function createUniqueAttachmentPath(vaultRoot: string, parentPath: string | null, fileName: string) {
  const noteDirectory = resolveInsideVault(vaultRoot, parentPath);
  const attachmentsDirectory = join(noteDirectory, ATTACHMENTS_DIR);
  await assertCanonicalInsideVault(vaultRoot, attachmentsDirectory);
  await mkdir(attachmentsDirectory, { recursive: true });

  const { extension, stem } = splitFileName(fileName);
  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? '' : ` ${index}`;
    const absolutePath = join(attachmentsDirectory, `${stem}${suffix}${extension}`);

    try {
      await lstat(absolutePath);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        await assertCanonicalInsideVault(vaultRoot, absolutePath);
        return absolutePath;
      }

      throw error;
    }
  }

  throw new Error('Could not create a unique attachment file name.');
}

export async function createNote(folders: Folders, input: { vaultId: string; title: string; content: string; parentPath: string | null }): Promise<DocumentChange> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const parentPath = normalizeRelativePath(input.parentPath);
    const absolutePath = await createUniqueMarkdownPath(vaultRoot, parentPath, input.title);
    await assertCanonicalInsideVault(vaultRoot, absolutePath);
    const { content } = input;
    if (Buffer.byteLength(content, 'utf8') > MAX_MARKDOWN_BYTES) throw new Error('Markdown files cannot exceed 10 MiB.');
    await writeFile(absolutePath, content, { encoding: 'utf8', flag: 'wx' });
    const relativePath = toVaultRelativePath(vaultRoot, absolutePath);
    const manifest = await readManifest(vaultRoot);
    const id = randomUUID();
    manifest.notes[relativePath] = { id, contentHash: hashContent(content) };
    await writeManifest(vaultRoot, manifest);
    const document = await readNoteUnlocked(vaultRoot, id);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

/** Keeps an image beside a note, and gives the link to it from there. */
export async function addImage(folders: Folders, input: { noteId: string; fileName: string; bytes: ArrayBuffer }): Promise<{ link: string; snapshot: VaultSnapshot }> {
  const vaultRoot = await requireNoteVaultRoot(folders, input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    if (input.bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('Attachments cannot exceed 25 MiB.');
    const note = await findNoteById(vaultRoot, input.noteId);
    const attachmentPath = await createUniqueAttachmentPath(vaultRoot, note.parentPath, input.fileName);
    await assertCanonicalInsideVault(vaultRoot, attachmentPath);
    await writeFile(attachmentPath, new Uint8Array(input.bytes), { flag: 'wx' });

    const relativePath = toVaultRelativePath(vaultRoot, attachmentPath);
    const noteFolderPath = note.parentPath ? `${note.parentPath}/` : '';
    const link = relativePath.startsWith(noteFolderPath)
      ? relativePath.slice(noteFolderPath.length)
      : relativePath;
    const snapshot = await scanVaultUnlocked(vaultRoot);

    return { link: encodeMarkdownLinkPath(link), snapshot };
  });
}

async function atomicWriteFile(filePath: string, content: string) {
  const temporaryPath = join(dirname(filePath), `.${basename(filePath)}.hackdesk-tmp-${randomUUID()}`);
  let created = false;
  try {
    const handle = await open(temporaryPath, 'wx');
    created = true;
    try {
      await handle.writeFile(content, 'utf8');
      await handle.datasync();
    } finally {
      await handle.close();
    }

    await renameOver(temporaryPath, filePath);
  } catch (error) {
    if (created) await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function assertRevisionMatches(current: string, expected: string) {
  if (current !== expected) {
    throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
  }
}

export async function writeNote(folders: Folders, input: { noteId: string; title?: string; content: string; expectedRevision: string }): Promise<DocumentChange> {
  if (Buffer.byteLength(input.content, 'utf8') > MAX_MARKDOWN_BYTES) throw new Error('Markdown files cannot exceed 10 MiB.');
  const vaultRoot = await requireNoteVaultRoot(folders, input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    const filePath = resolveInsideVault(vaultRoot, note.relativePath);
    const currentContent = await readFile(filePath, 'utf8');
    // A file that has this very text already, from an earlier try or another app, is not in the way.
    if (currentContent !== input.content) {
      assertRevisionMatches(hashContent(currentContent), input.expectedRevision);
      await atomicWriteFile(filePath, input.content);
    }

    if (input.title !== undefined && input.title !== note.title) {
      const target = await createUniqueMarkdownPath(vaultRoot, note.parentPath, input.title);
      const targetRelativePath = toVaultRelativePath(vaultRoot, target);
      await rename(filePath, target);
      try {
        await moveManifestNotePath(vaultRoot, note.relativePath, targetRelativePath);
      } catch (error) {
        try {
          await rename(target, filePath);
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'Failed to save the local note and restore its original path.');
        }
        throw error;
      }
    }

    const document = await readNoteUnlocked(vaultRoot, input.noteId);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function moveNote(folders: Folders, input: { noteId: string; parentPath: string | null; title?: string }): Promise<DocumentChange> {
  const vaultRoot = await requireNoteVaultRoot(folders, input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    const source = resolveInsideVault(vaultRoot, note.relativePath);
    const target = await createUniqueMarkdownPath(vaultRoot, normalizeRelativePath(input.parentPath), input.title ?? note.title);
    await rename(source, target);
    await moveManifestNotePath(vaultRoot, note.relativePath, toVaultRelativePath(vaultRoot, target));
    const document = await readNoteUnlocked(vaultRoot, input.noteId);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function trashNote(folders: Folders, input: { noteId: string }, trashItem: TrashItem): Promise<{ snapshot: VaultSnapshot }> {
  const vaultRoot = await requireNoteVaultRoot(folders, input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    await trashItem(resolveInsideVault(vaultRoot, note.relativePath));
    return { snapshot: await scanVaultUnlocked(vaultRoot) };
  });
}

function getMutatedFolder(snapshot: VaultSnapshot, relativePath: string) {
  const folder = snapshot.folders.find((candidate) => candidate.relativePath === relativePath);
  if (!folder) {
    throw new Error('Local folder was changed but could not be indexed.');
  }

  return folder;
}

export async function createFolder(folders: Folders, input: { vaultId: string; name: string; parentPath: string | null }): Promise<FolderChange> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const parentPath = normalizeRelativePath(input.parentPath);
    const folderName = sanitizeFolderName(input.name);
    const folderPath = await resolveVaultChild(vaultRoot, parentPath ? `${parentPath}/${folderName}` : folderName);
    await mkdir(folderPath, { recursive: false });
    const relativePath = toVaultRelativePath(vaultRoot, folderPath);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, relativePath), snapshot };
  });
}

/**
 * Copies a folder from elsewhere on this computer, with its images and other files but without links and the folders
 * a vault ignores. The original stays where it is, and a folder here that has its name is left alone. A folder put
 * into itself goes beside itself, since pasting a folder just copied means that.
 */
export async function importFolder(folders: Folders, input: { vaultId: string; path: string; parentPath: string | null }): Promise<FolderChange> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  const source = await realpath(input.path);
  if (!(await stat(source)).isDirectory()) throw new Error('Only folders can be copied here.');
  if ((await measureVault(source)).exceedsLimit) {
    throw new Error(`“${basename(source)}” holds more than ${VAULT_SIZE_LIMIT.toLocaleString()} files and folders.`);
  }
  return enqueueVaultOperation(vaultRoot, async () => {
    let parentPath = normalizeRelativePath(input.parentPath);
    const name = sanitizeFolderName(basename(source));
    if (parentPath && resolveInsideVault(vaultRoot, parentPath) === source) parentPath = parentPath.split('/').slice(0, -1).join('/') || null;
    const directory = resolveInsideVault(vaultRoot, parentPath);
    if (directory === source || directory.startsWith(`${source}${sep}`)) throw new Error(`“${name}” can’t be copied into itself.`);
    const target = await createUniqueFolder(vaultRoot, parentPath, name);
    try {
      await cp(source, target, {
        recursive: true,
        preserveTimestamps: true,
        filter: async (path) => path === source || (!IGNORED_DIRS.has(basename(path)) && !(await lstat(path)).isSymbolicLink()),
      });
    } catch (error) {
      await rm(target, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, toVaultRelativePath(vaultRoot, target)), snapshot };
  });
}

/** Makes a folder named `name`, or `name 2` and so on when that is taken. */
async function createUniqueFolder(vaultRoot: string, parentPath: string | null, name: string) {
  for (let index = 1; index < 1000; index += 1) {
    const folderName = index === 1 ? name : `${name} ${index}`;
    const path = await resolveVaultChild(vaultRoot, parentPath ? `${parentPath}/${folderName}` : folderName);
    try {
      await mkdir(path);
      return path;
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error;
    }
  }
  throw new Error('Could not create a unique folder name.');
}

export async function renameFolder(folders: Folders, input: { vaultId: string; relativePath: string; name: string }): Promise<FolderChange> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const source = await resolveVaultChild(vaultRoot, input.relativePath);
    const targetPath = toVaultRelativePath(vaultRoot, join(dirname(source), sanitizeFolderName(input.name)));
    const target = await resolveVaultChild(vaultRoot, targetPath);
    await rename(source, target);
    const relativePath = toVaultRelativePath(vaultRoot, target);
    await remapManifestFolder(vaultRoot, normalizeRelativePath(input.relativePath)!, relativePath);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, relativePath), snapshot };
  });
}

export async function moveFolder(folders: Folders, input: { vaultId: string; relativePath: string; parentPath: string | null }): Promise<FolderChange> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const source = await resolveVaultChild(vaultRoot, input.relativePath);
    const targetDirectory = resolveInsideVault(vaultRoot, input.parentPath);
    await assertCanonicalInsideVault(vaultRoot, targetDirectory);
    await mkdir(targetDirectory, { recursive: true });
    const target = join(targetDirectory, basename(source));
    await assertCanonicalInsideVault(vaultRoot, target);
    await rename(source, target);
    const relativePath = toVaultRelativePath(vaultRoot, target);
    await remapManifestFolder(vaultRoot, normalizeRelativePath(input.relativePath)!, relativePath);
    const snapshot = await scanVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, relativePath), snapshot };
  });
}

export async function trashFolder(folders: Folders, input: { vaultId: string; relativePath: string }, trashItem: TrashItem): Promise<{ snapshot: VaultSnapshot }> {
  const vaultRoot = await requireVaultRoot(folders, input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const folderPath = await resolveVaultChild(vaultRoot, input.relativePath);
    await trashItem(folderPath);
    return { snapshot: await scanVaultUnlocked(vaultRoot) };
  });
}
