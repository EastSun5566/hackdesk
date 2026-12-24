import { createHash, randomUUID } from 'node:crypto';
import { constants, watch, type BigIntStats, type FSWatcher } from 'node:fs';
import {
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
import { homedir } from 'node:os';

import type {
  LocalDirectoryBrowseResult,
  LocalDirectoryEntry,
  LocalDocument,
  LocalFolder,
  LocalVaultAttachmentMutationResult,
  LocalVaultDocumentMutationResult,
  LocalVaultFolderMutationResult,
  LocalVaultImportAttachmentInput,
  LocalNoteSummary,
  LocalRevision,
  LocalVaultCreateFolderInput,
  LocalVaultFolderTargetInput,
  LocalVaultCreateNoteInput,
  LocalVaultMoveFolderInput,
  LocalVaultMoveNoteInput,
  LocalVaultRenameFolderInput,
  LocalVaultRenameNoteInput,
  LocalVaultRevealFolderInput,
  LocalVaultRevealNoteInput,
  LocalVaultSnapshot,
  LocalVaultTrashFolderInput,
  LocalVaultTrashNoteInput,
  LocalVaultWriteInput,
} from '../../../src/lib/local-vault';
import { LOCAL_NOTE_CHANGED_MESSAGE, LOCAL_NOTE_NOT_FOUND_MESSAGE } from '../../../src/lib/note-errors';
import type { LocalImageRequest } from '../../../src/lib/local-image';
import { getActiveLocalVaultPath as getActiveVaultPathFromSettings } from '../../../src/lib/settings';
import { readStoredSettings } from './settings';
import { writeLog } from './logging';
import { renameOver } from './rename-over';

type TrashItem = (path: string) => Promise<void>;
type OpenPath = (path: string) => Promise<string>;
type ShowItemInFolder = (path: string) => void;
type WatchFileSystem = (
  path: string,
  options: { recursive: boolean },
  listener: (eventType: string, filename: string | Buffer | null) => void,
) => FSWatcher;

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
const IGNORED_DIRS = new Set([MANIFEST_DIR, '.git', 'node_modules']);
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

type VaultTree = { files: ScanEntry[]; folders: LocalFolder[] };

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
      const folder: LocalFolder = {
        id: `local-folder:${relativePath}`,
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
export const LOCAL_VAULT_SIZE_LIMIT = 20_000;

/**
 * Counts what choosing a folder would scan, by the scan's own rules, and stops at `limit` entries
 * so measuring a huge folder (a home folder, a drive) stays quick.
 */
export async function measureLocalVaultFolder(root: string, limit = LOCAL_VAULT_SIZE_LIMIT) {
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
): LocalNoteSummary {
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
    revision: {
      contentHash,
      mtimeMs: Number(fileStat.mtimeNs) / 1e6,
    },
  };
}

export async function getActiveLocalVaultPath() {
  const settings = await readStoredSettings();
  return getActiveVaultPathFromSettings(settings);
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

async function requireActiveLocalVaultPath() {
  const vaultPath = await getActiveLocalVaultPath();
  if (!vaultPath) {
    throw new Error('No local vault is configured.');
  }

  await assertVaultRootExists(vaultPath);
  return realpath(vaultPath);
}

/** Every configured folder, the active one first, so it wins when two folders share an id. */
async function configuredVaultRoots() {
  const settings = await readStoredSettings();
  const active = getActiveVaultPathFromSettings(settings);
  return [...new Set([active, ...settings.localVault.vaults.map((vault) => vault.path)].filter(
    (path): path is string => Boolean(path),
  ))];
}

/** The first configured folder whose manifest matches, resolved like the active folder is. */
async function findConfiguredVaultRoot(matches: (manifest: VaultManifest) => boolean) {
  for (const root of await configuredVaultRoots()) {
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
async function requireNoteVaultRoot(noteId: string) {
  return await findConfiguredVaultRoot((manifest) => (
    Object.values(manifest.notes).some((entry) => entry.id === noteId)
  )) ?? requireActiveLocalVaultPath();
}

/** Where a note is, by its id. Null when no folder has it. */
export async function locateLocalNote(noteId: string): Promise<{ vaultId: string; relativePath: string } | null> {
  let location: { vaultId: string; relativePath: string } | null = null;
  await findConfiguredVaultRoot(({ vaultId, notes }) => {
    const relativePath = Object.keys(notes).find((path) => notes[path].id === noteId);
    if (relativePath !== undefined) location = { vaultId, relativePath };
    return relativePath !== undefined;
  });
  return location;
}

/** The id of the note in a file, or null when its folder has no such note. */
export async function findLocalNoteId({ vaultId, relativePath }: { vaultId: string; relativePath: string }): Promise<string | null> {
  let noteId: string | undefined;
  const root = await findConfiguredVaultRoot((manifest) => {
    if (manifest.vaultId !== vaultId) return false;
    noteId = Object.hasOwn(manifest.notes, relativePath) ? manifest.notes[relativePath].id : undefined;
    return true;
  });
  if (!root || noteId !== undefined) return noteId ?? null;
  // The file may be newer than the last scan.
  return (await scanLocalVault(root)).notes.find((note) => note.relativePath === relativePath)?.id ?? null;
}

/** The configured folder whose manifest has `vaultId`, the id every snapshot and note carries. */
async function requireVaultRootByManifestId(vaultId: string) {
  const root = await findConfiguredVaultRoot((manifest) => manifest.vaultId === vaultId);
  if (!root) throw new Error('Local image context is no longer available.');
  return root;
}

/**
 * The folder a folder-addressed call is for. Each window shows its own folder, and the app-wide
 * active folder follows whichever window last opened one, so a call that names its folder must
 * never fall back to another: it fails instead. Without a name, the active folder is used.
 */
async function requireTargetVaultRoot(vaultId: string | undefined) {
  if (!vaultId) return requireActiveLocalVaultPath();
  const root = await findConfiguredVaultRoot((manifest) => manifest.vaultId === vaultId);
  if (!root) throw new Error('That local folder is no longer available. Reopen it and try again.');
  return root;
}

async function scanLocalVaultOnce(vaultRoot: string): Promise<LocalVaultSnapshot> {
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
    scannedAtMillis: Date.now(),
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

async function scanLocalVaultUnlocked(vaultRoot: string): Promise<LocalVaultSnapshot> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await scanLocalVaultOnce(vaultRoot);
    } catch (error) {
      const missing = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';
      if (attempt !== 0 || (!missing && !(error instanceof UnstableVaultScanError))) throw error;
    }
  }
}

export async function scanLocalVault(vaultRoot: string): Promise<LocalVaultSnapshot> {
  const configuredRoot = resolve(vaultRoot);
  await assertVaultRootExists(configuredRoot);
  const resolvedRoot = await realpath(configuredRoot);
  return enqueueVaultOperation(resolvedRoot, () => scanLocalVaultUnlocked(resolvedRoot));
}

const MAX_BROWSE_ENTRIES = 1000;

/** Resolves a picker path to a real directory, following symlinks like the native dialog does. */
export async function resolveLocalDirectory(inputPath: string): Promise<string> {
  const trimmed = inputPath.trim();
  if (!trimmed || !isAbsolute(trimmed)) {
    throw new Error('Choose an absolute folder path.');
  }
  const target = resolve(trimmed);
  let itemStat;
  try {
    itemStat = await stat(target);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      throw new Error('That folder no longer exists.');
    }
    throw new Error('That folder cannot be opened.');
  }
  if (!itemStat.isDirectory()) {
    throw new Error('That path is not a folder.');
  }
  return realpath(target);
}

async function hasVisibleSubdirectory(directory: string): Promise<boolean> {
  try {
    const children = await readdir(directory, { withFileTypes: true });
    for (const child of children) {
      if (child.isDirectory()) {
        return true;
      }
      if (child.isSymbolicLink()) {
        try {
          if ((await stat(join(directory, child.name))).isDirectory()) {
            return true;
          }
        } catch {
          continue;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Lists the folders inside `inputPath` (the home folder by default) for the in-app folder picker.
 * Read-only: unreadable entries are left out rather than failing the whole listing.
 */
export async function browseLocalDirectories(inputPath?: string | null): Promise<LocalDirectoryBrowseResult> {
  const home = homedir();
  const canonical = await resolveLocalDirectory(inputPath?.trim() ? inputPath : home);
  let dirents;
  try {
    dirents = await readdir(canonical, { withFileTypes: true });
  } catch {
    throw new Error('That folder cannot be opened.');
  }

  const candidates = dirents.slice(0, MAX_BROWSE_ENTRIES);
  const entries = await mapScanItems(candidates, async (dirent): Promise<LocalDirectoryEntry | null> => {
    if (!dirent.isDirectory() && !dirent.isSymbolicLink()) {
      return null;
    }
    const path = join(canonical, dirent.name);
    try {
      if (!(await stat(path)).isDirectory()) {
        return null;
      }
    } catch {
      return null;
    }
    return { name: dirent.name, path, hasSubdirectories: await hasVisibleSubdirectory(path) };
  });

  const listed = entries.filter((entry): entry is LocalDirectoryEntry => entry !== null);
  listed.sort((left, right) => {
    // Dotted folders sort after visible ones, like the native picker.
    const leftHidden = left.name.startsWith('.') ? 1 : 0;
    const rightHidden = right.name.startsWith('.') ? 1 : 0;
    return leftHidden - rightHidden || left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
  });

  return {
    path: canonical,
    parent: dirname(canonical) === canonical ? null : dirname(canonical),
    home,
    entries: listed,
  };
}

const MAX_DIRECTORY_NAME_LENGTH = 255;

function sanitizeDirectoryName(input: string) {
  const name = input.trim();
  if (!name || name === '.' || name === '..' || name.length > MAX_DIRECTORY_NAME_LENGTH
    || name.includes('/') || name.includes('\\') || name.includes('\0') || IGNORED_DIRS.has(name)) {
    throw new Error(`Folder name "${input.trim() || input}" cannot be used here.`);
  }
  return name;
}

/** Creates one folder inside an existing directory for the in-app folder picker. */
export async function createLocalDirectory(parentPath: string, name: string): Promise<{ path: string }> {
  const parent = await resolveLocalDirectory(parentPath);
  const folderName = sanitizeDirectoryName(name);
  const path = join(parent, folderName);
  try {
    await mkdir(path, { recursive: false });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
      throw new Error('A folder with that name already exists.');
    }
    throw new Error('That folder could not be created.');
  }
  return { path };
}

export async function revealLocalVaultRoot(openPath: OpenPath, input: LocalVaultFolderTargetInput = {}) {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  const error = await openPath(vaultRoot);
  if (error) {
    throw new Error(error);
  }
}

export async function revealLocalVaultNote(input: LocalVaultRevealNoteInput, showItemInFolder: ShowItemInFolder) {
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
  await enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    showItemInFolder(resolveInsideVault(vaultRoot, note.relativePath));
  });
}

export async function revealLocalVaultFolder(input: LocalVaultRevealFolderInput, showItemInFolder: ShowItemInFolder) {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  showItemInFolder(resolveInsideVault(vaultRoot, input.relativePath));
}

/**
 * Where a configured folder lives and the id its notes are indexed under, read without scanning it.
 * Null for a folder that is gone or has no manifest yet: nothing of it is watched or indexed.
 */
export async function readLocalVaultIdentity(path: string): Promise<{ rootPath: string; vaultId: string } | null> {
  try {
    await assertVaultRootExists(path);
    const rootPath = await realpath(path);
    const { vaultId } = await readManifest(rootPath);
    return { rootPath, vaultId };
  } catch {
    return null;
  }
}

/** The snapshot of the folder a window shows, by its manifest id; without one, the active folder's. */
export async function getLocalVaultSnapshotFor(vaultId: string | undefined) {
  return vaultId ? scanLocalVaultFolder(vaultId) : getActiveLocalVaultSnapshot();
}

export async function scanLocalVaultFolder(vaultId: string) {
  return scanLocalVault(await requireTargetVaultRoot(vaultId));
}

export async function getActiveLocalVaultSnapshot() {
  const vaultRoot = await getActiveLocalVaultPath();
  return vaultRoot ? scanLocalVault(vaultRoot) : null;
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

async function findNoteById(vaultRoot: string, noteId: string) {
  try {
    return await findNoteByIdOnce(vaultRoot, noteId);
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    await scanLocalVaultUnlocked(vaultRoot);
    return findNoteByIdOnce(vaultRoot, noteId);
  }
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

async function readLocalNoteUnlocked(vaultRoot: string, noteId: string): Promise<LocalDocument> {
  const note = await findNoteById(vaultRoot, noteId);
  const content = await readFile(resolveInsideVault(vaultRoot, note.relativePath), 'utf8');
  return { ...note, content };
}

/**
 * Reads the text of `notes` for the search index, by the paths a scan of `snapshot` reported.
 * A file that vanished, grew too large or moved outside the vault since is left out.
 */
export async function readLocalVaultNotesForIndex(snapshot: LocalVaultSnapshot, notes: readonly LocalNoteSummary[]) {
  const vaultRoot = await realpath(snapshot.rootPath);
  return enqueueVaultOperation(vaultRoot, async () => {
    const read = await mapScanItems(notes, async (note) => {
      try {
        const absolutePath = resolveInsideVault(vaultRoot, note.relativePath);
        await assertCanonicalInsideVault(vaultRoot, absolutePath);
        if ((await stat(absolutePath)).size > MAX_MARKDOWN_BYTES) return null;
        const content = await readFile(absolutePath, 'utf8');
        return { note, content, contentHash: hashContent(content) };
      } catch {
        return null;
      }
    });
    return read.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  });
}

export async function readLocalNote(noteId: string): Promise<LocalDocument> {
  const vaultRoot = await requireNoteVaultRoot(noteId);
  return enqueueVaultOperation(vaultRoot, () => readLocalNoteUnlocked(vaultRoot, noteId));
}

/** Resolves only images belonging to a saved note in a configured folder. */
export async function readLocalVaultImage(input: LocalImageRequest): Promise<{ bytes: Uint8Array<ArrayBuffer>; mimeType: string }> {
  const vaultRoot = await requireVaultRootByManifestId(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const manifest = await readManifest(vaultRoot);
    if (manifest.vaultId !== input.vaultId || manifest.notes[input.relativePath]?.id !== input.noteId) {
      throw new Error('Local image context is no longer available.');
    }
    const notePath = resolveInsideVault(vaultRoot, input.relativePath);
    await assertCanonicalInsideVault(vaultRoot, notePath);
    if (!(await stat(notePath)).isFile()) throw new Error('Local note is unavailable.');

    // URL delimiters are removed before decoding: %23 is a filename character, not a fragment.
    const imagePath = decodeURIComponent(input.src.split(/[?#]/, 1)[0]);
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
      if (await findConfiguredVaultRoot((manifest) => manifest.vaultId === input.vaultId) !== vaultRoot) {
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

export async function createLocalNote(input: LocalVaultCreateNoteInput): Promise<LocalVaultDocumentMutationResult> {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const parentPath = normalizeRelativePath(input.parentPath);
    const absolutePath = await createUniqueMarkdownPath(vaultRoot, parentPath, input.title ?? 'Untitled');
    await assertCanonicalInsideVault(vaultRoot, absolutePath);
    const content = input.content ?? '';
    if (Buffer.byteLength(content, 'utf8') > MAX_MARKDOWN_BYTES) throw new Error('Markdown files cannot exceed 10 MiB.');
    await writeFile(absolutePath, content, { encoding: 'utf8', flag: 'wx' });
    const relativePath = toVaultRelativePath(vaultRoot, absolutePath);
    const manifest = await readManifest(vaultRoot);
    const id = randomUUID();
    manifest.notes[relativePath] = { id, contentHash: hashContent(content) };
    await writeManifest(vaultRoot, manifest);
    const document = await readLocalNoteUnlocked(vaultRoot, id);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function importLocalVaultAttachment(
  input: LocalVaultImportAttachmentInput,
): Promise<LocalVaultAttachmentMutationResult> {
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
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
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);

    return {
      attachment: {
        link: encodeMarkdownLinkPath(link),
        relativePath,
      },
      snapshot,
    };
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

function assertRevisionMatches(current: LocalRevision, expected: LocalRevision) {
  if (current.contentHash !== expected.contentHash) {
    throw new Error(LOCAL_NOTE_CHANGED_MESSAGE);
  }
}

export async function writeLocalNote(input: LocalVaultWriteInput): Promise<LocalVaultDocumentMutationResult> {
  if (Buffer.byteLength(input.content, 'utf8') > MAX_MARKDOWN_BYTES) throw new Error('Markdown files cannot exceed 10 MiB.');
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    const filePath = resolveInsideVault(vaultRoot, note.relativePath);
    const currentContent = await readFile(filePath, 'utf8');
    // A file that has this very text already, from an earlier try or another app, is not in the way.
    if (currentContent !== input.content) {
      assertRevisionMatches({ contentHash: hashContent(currentContent), mtimeMs: (await stat(filePath)).mtimeMs }, input.expectedRevision);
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

    const document = await readLocalNoteUnlocked(vaultRoot, input.noteId);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function renameLocalNote(input: LocalVaultRenameNoteInput): Promise<LocalVaultDocumentMutationResult> {
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    if (input.expectedRevision) {
      assertRevisionMatches(note.revision, input.expectedRevision);
    }

    const source = resolveInsideVault(vaultRoot, note.relativePath);
    const target = await createUniqueMarkdownPath(vaultRoot, note.parentPath, input.title);
    await rename(source, target);
    await moveManifestNotePath(vaultRoot, note.relativePath, toVaultRelativePath(vaultRoot, target));
    const document = await readLocalNoteUnlocked(vaultRoot, input.noteId);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function moveLocalNote(input: LocalVaultMoveNoteInput): Promise<LocalVaultDocumentMutationResult> {
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    if (input.expectedRevision) {
      assertRevisionMatches(note.revision, input.expectedRevision);
    }

    const source = resolveInsideVault(vaultRoot, note.relativePath);
    const target = await createUniqueMarkdownPath(vaultRoot, normalizeRelativePath(input.parentPath), note.title);
    await rename(source, target);
    await moveManifestNotePath(vaultRoot, note.relativePath, toVaultRelativePath(vaultRoot, target));
    const document = await readLocalNoteUnlocked(vaultRoot, input.noteId);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { document, snapshot };
  });
}

export async function trashLocalNote(input: LocalVaultTrashNoteInput, trashItem: TrashItem): Promise<LocalVaultSnapshot> {
  const vaultRoot = await requireNoteVaultRoot(input.noteId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const note = await findNoteById(vaultRoot, input.noteId);
    await trashItem(resolveInsideVault(vaultRoot, note.relativePath));
    return scanLocalVaultUnlocked(vaultRoot);
  });
}

function getMutatedFolder(snapshot: LocalVaultSnapshot, relativePath: string) {
  const folder = snapshot.folders.find((candidate) => candidate.relativePath === relativePath);
  if (!folder) {
    throw new Error('Local folder was changed but could not be indexed.');
  }

  return folder;
}

export async function createLocalFolder(input: LocalVaultCreateFolderInput): Promise<LocalVaultFolderMutationResult> {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const parentPath = normalizeRelativePath(input.parentPath);
    const folderName = sanitizeFolderName(input.name);
    const folderPath = await resolveVaultChild(vaultRoot, parentPath ? `${parentPath}/${folderName}` : folderName);
    await mkdir(folderPath, { recursive: false });
    const relativePath = toVaultRelativePath(vaultRoot, folderPath);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, relativePath), snapshot };
  });
}

export async function renameLocalFolder(input: LocalVaultRenameFolderInput): Promise<LocalVaultFolderMutationResult> {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const source = await resolveVaultChild(vaultRoot, input.relativePath);
    const targetPath = toVaultRelativePath(vaultRoot, join(dirname(source), sanitizeFolderName(input.name)));
    const target = await resolveVaultChild(vaultRoot, targetPath);
    await rename(source, target);
    const relativePath = toVaultRelativePath(vaultRoot, target);
    await remapManifestFolder(vaultRoot, normalizeRelativePath(input.relativePath)!, relativePath);
    const snapshot = await scanLocalVaultUnlocked(vaultRoot);
    return { folder: getMutatedFolder(snapshot, relativePath), snapshot };
  });
}

export async function moveLocalFolder(input: LocalVaultMoveFolderInput): Promise<LocalVaultSnapshot> {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const source = await resolveVaultChild(vaultRoot, input.relativePath);
    const targetDirectory = resolveInsideVault(vaultRoot, input.parentPath);
    await assertCanonicalInsideVault(vaultRoot, targetDirectory);
    await mkdir(targetDirectory, { recursive: true });
    const target = join(targetDirectory, basename(source));
    await assertCanonicalInsideVault(vaultRoot, target);
    await rename(source, target);
    await remapManifestFolder(vaultRoot, normalizeRelativePath(input.relativePath)!, toVaultRelativePath(vaultRoot, target));
    return scanLocalVaultUnlocked(vaultRoot);
  });
}

export async function trashLocalFolder(input: LocalVaultTrashFolderInput, trashItem: TrashItem): Promise<LocalVaultSnapshot> {
  const vaultRoot = await requireTargetVaultRoot(input.vaultId);
  return enqueueVaultOperation(vaultRoot, async () => {
    const folderPath = await resolveVaultChild(vaultRoot, input.relativePath);
    await trashItem(folderPath);
    return scanLocalVaultUnlocked(vaultRoot);
  });
}

export type LocalVaultWatcher = {
  close: () => void;
  pause: () => void;
  resume: (refresh?: boolean) => void;
};

export function watchLocalVault(
  vaultRoot: string,
  onChange: (snapshot: LocalVaultSnapshot) => void,
  watchFileSystem: WatchFileSystem = watch,
): LocalVaultWatcher {
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scanning = false;
  let scanAgain = false;
  let closed = false;
  let pauseDepth = 0;
  let dirtyWhilePaused = false;

  const runScan = async () => {
    if (closed) {
      return;
    }
    if (scanning) {
      scanAgain = true;
      return;
    }
    scanning = true;
    try {
      const snapshot = await scanLocalVault(vaultRoot);
      if (!closed) {
        onChange(snapshot);
      }
    } catch (error) {
      writeLog('local-vault', 'Failed to rescan local vault after filesystem event.', {
        message: error instanceof Error ? error.message : String(error),
      }, 'warn');
    } finally {
      scanning = false;
      if (!closed && scanAgain) {
        scanAgain = false;
        void runScan();
      }
    }
  };

  const notify = (_eventType?: string, filename?: string | Buffer | null) => {
    if (closed) {
      return;
    }
    if (filename && filename.toString().split(/[\\/]/).some((segment) => IGNORED_DIRS.has(segment))) {
      return;
    }
    if (pauseDepth > 0) {
      dirtyWhilePaused = true;
      return;
    }
    if (timer) {
      clearTimeout(timer);
    }

    timer = setTimeout(() => {
      timer = null;
      void runScan();
    }, 150);
  };

  try {
    watcher = watchFileSystem(vaultRoot, { recursive: true }, notify);
    watcher.on('error', (error) => {
      writeLog('local-vault', 'Local vault watcher failed.', { message: error.message }, 'warn');
    });
  } catch (error) {
    writeLog('local-vault', 'Failed to watch local vault.', {
      message: error instanceof Error ? error.message : String(error),
    }, 'warn');
  }

  return {
    close: () => {
      closed = true;
      scanAgain = false;
      if (timer) {
        clearTimeout(timer);
      }
      watcher?.close();
    },
    pause: () => {
      pauseDepth += 1;
      if (timer) {
        clearTimeout(timer);
        timer = null;
        dirtyWhilePaused = true;
      }
    },
    resume: (refresh = false) => {
      if (closed) {
        return;
      }

      pauseDepth = Math.max(0, pauseDepth - 1);
      if (pauseDepth === 0 && (refresh || dirtyWhilePaused)) {
        dirtyWhilePaused = false;
        void runScan();
      }
    },
  };
}
