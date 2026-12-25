import { rmSync } from 'node:fs';

import type { WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type {
  NoteBacklinksInput,
  NoteBacklinksResponse,
  NoteIndexStatus,
  NoteLinkTarget,
  NotePassagesInput,
  NotePassagesResponse,
  NoteSearchInput,
  NoteSearchResponse,
  NoteSearchScope,
  ResolveNoteLinkInput,
} from '../../../../src/lib/note-index';
import { hackmdNoteKeys, localLinkKey, parseEmbedRef, parseHackmdUrl, resolveLocalLink } from '../../../../src/lib/note-links';
import {
  createHackmdOfflineCache,
  PERSONAL_WORKSPACE,
  type HackmdDurableFallback,
  type HackmdOfflineCache,
} from './hackmd-offline-cache';
import { indexLocalVault, type ReadNotesForIndex } from './local-vault-index';
import { openNoteStore, type NoteStore } from './note-store';

type Log = (message: string, error?: unknown) => void;

const EMPTY_STATUS: NoteIndexStatus = { hackmdNotes: 0, hackmdBytes: 0, localNotes: 0 };

/** A damaged cache file is replaced; without a usable store, HackDesk runs as before, with no index. */
function openStoreOrRebuild(path: string, log: Log): NoteStore | null {
  try {
    return openNoteStore(path, { log });
  } catch (error) {
    log('Note cache: could not open it; starting a new one.', error);
  }
  try {
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true });
    return openNoteStore(path, { log });
  } catch (error) {
    log('Note cache: unavailable; offline reading and text search are off.', error);
    return null;
  }
}

export function createNoteIndexService({ path, readNotes, keepHackmdNotes = true, log }: {
  path: string;
  readNotes: ReadNotesForIndex;
  keepHackmdNotes?: boolean;
  log: Log;
}) {
  let keepHackmd = keepHackmdNotes;
  // Opened on first use, so starting HackDesk, or quitting before it opens, writes nothing.
  let opened: { store: NoteStore | null; hackmd: HackmdOfflineCache | null } | null = null;
  const open = () => {
    if (!opened) {
      const store = openStoreOrRebuild(path, log);
      opened = { store, hackmd: store ? createHackmdOfflineCache(store, { enabled: keepHackmd, log }) : null };
    }
    return opened;
  };
  // One vault update at a time, so an older scan cannot finish after a newer one.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = (task: (store: NoteStore) => unknown) => {
    const next = queue.then(() => {
      const { store } = open();
      return store ? task(store) : undefined;
    }).catch(error => log('Note cache: could not index the vault.', error));
    queue = next;
    return next;
  };

  /** The disk layer for the fallback cache of `hackmd/cache.ts`. */
  const hackmdFallback: HackmdDurableFallback = {
    read: key => (keepHackmd ? open().hackmd?.read(key) : undefined),
    write: (key, value) => { if (keepHackmd) open().hackmd?.write(key, value); },
    invalidate: (matches) => { if (keepHackmd) open().hackmd?.invalidate(matches); },
    clear: () => open().hackmd?.clear(),
  };

  return {
    hackmdFallback,

    setKeepHackmdNotes(enabled: boolean) {
      keepHackmd = enabled;
      // Turning it off also removes what an earlier session kept.
      if (opened || !enabled) open().hackmd?.setEnabled(enabled);
    },

    /**
     * Indexes one vault. A workspace keeps several folders open, so the others stay indexed; every
     * query names its vault, and forgetVaults clears them all when folders are forgotten.
     */
    indexVault(lists: WorkspaceLists) {
      return enqueue(async (store) => {
        await indexLocalVault(store, lists, readNotes);
      });
    },

    forgetVaults() {
      return enqueue(store => store.keepOnlyWorkspace('local', null));
    },

    /** Forgets one folder's notes, by the manifest id they are indexed under. */
    forgetVault(vaultId: string) {
      return enqueue(store => store.clearWorkspace('local', vaultId));
    },

    search({ query, scope, limit }: NoteSearchInput): NoteSearchResponse {
      if (scope.type === 'hackmd' && !keepHackmd) return { matches: [], indexedCount: 0 };
      const { store } = open();
      if (!store) return { matches: [], indexedCount: 0 };
      return store.search({
        query,
        limit,
        source: scope.type === 'local' ? 'local' : 'hackmd',
        workspace: scope.type === 'local' ? scope.vaultId : scope.teamPath ?? PERSONAL_WORKSPACE,
      });
    },

    /** The copy this computer keeps of one note in the scope; HackMD copies only while they are kept. */
    getNote(scope: NoteSearchScope, noteId: string) {
      if (scope.type === 'hackmd' && !keepHackmd) return null;
      const { store } = open();
      if (!store) return null;
      return scope.type === 'local'
        ? store.getNote('local', scope.vaultId, noteId)
        : store.getNote('hackmd', scope.teamPath ?? PERSONAL_WORKSPACE, noteId);
    },

    /** How many notes each vault and each HackMD workspace has indexed; HackMD only while notes are kept. */
    indexedWorkspaces() {
      const { store } = open();
      if (!store) return { local: [], hackmd: [] };
      return {
        local: store.workspaceCounts('local').map(({ workspace, count }) => ({ vaultId: workspace, noteCount: count })),
        hackmd: keepHackmd
          ? store.workspaceCounts('hackmd').map(({ workspace, count }) => ({
              teamPath: workspace === PERSONAL_WORKSPACE ? null : workspace,
              noteCount: count,
            }))
          : [],
      };
    },

    /** The passages of the scope's notes that best answer a question, for Ask Your Notes. */
    findPassages({ question, scope }: NotePassagesInput): NotePassagesResponse {
      if (scope.type === 'hackmd' && !keepHackmd) return { passages: [], indexedCount: 0 };
      const { store } = open();
      if (!store) return { passages: [], indexedCount: 0 };
      const workspace = scope.type === 'local' ? scope.vaultId : scope.teamPath ?? PERSONAL_WORKSPACE;
      const { passages, indexedCount } = store.findPassages({ question, source: scope.type === 'local' ? 'local' : 'hackmd', workspace });
      return {
        passages: passages.map(({ noteId, title, meta, text }) => ({
          text,
          note: scope.type === 'local'
            ? { kind: 'local', vaultId: scope.vaultId, noteId, title, snippet: null }
            : {
                kind: 'hackmd',
                noteId,
                teamPath: scope.teamPath,
                title,
                shortId: (meta ? (JSON.parse(meta) as { shortId?: string }).shortId : undefined) ?? noteId,
                snippet: null,
              },
        })),
        indexedCount,
      };
    },

    /** Finds the note a link points to, from what this computer already has; never calls HackMD. */
    resolveLink({ target, kind, from }: ResolveNoteLinkInput): NoteLinkTarget | null {
      const { store } = open();
      if (!store) return null;
      const ref = kind === 'embed' ? parseEmbedRef(target) : parseHackmdUrl(target);
      if (ref) {
        if (!keepHackmd) return null;
        const found = store.findHackmdNote(ref);
        return found ? { kind: 'hackmd', ...found } : null;
      }
      if (kind !== 'url' || from.source !== 'local') return null;
      const fromNote = store.getNote('local', from.vaultId, from.noteId);
      const fromPath = fromNote?.meta ? (JSON.parse(fromNote.meta) as { relativePath?: string }).relativePath : undefined;
      const path = fromPath ? resolveLocalLink(fromPath, target) : null;
      const found = path ? store.findLocalNoteByPath(from.vaultId, path) : null;
      return found ? { kind: 'local', vaultId: from.vaultId, ...found } : null;
    },

    backlinks({ target }: NoteBacklinksInput): NoteBacklinksResponse {
      const { store } = open();
      if (!store) return { notes: [], hackmdIndexed: 0 };
      let keys: string[];
      if (target.source === 'local') {
        const note = store.getNote('local', target.vaultId, target.noteId);
        const path = note?.meta ? (JSON.parse(note.meta) as { relativePath?: string }).relativePath : undefined;
        keys = path ? [localLinkKey(path)] : [];
      } else {
        keys = hackmdNoteKeys(target);
      }
      const self = target.source === 'local' ? target.noteId : target.id;
      return {
        notes: store.backlinks(keys).filter(note => note.noteId !== self).map((note): NoteLinkTarget => (note.source === 'local'
          ? { kind: 'local', vaultId: note.workspace, noteId: note.noteId, title: note.title, snippet: null }
          : {
              kind: 'hackmd',
              noteId: note.noteId,
              teamPath: note.workspace === PERSONAL_WORKSPACE ? null : note.workspace,
              title: note.title,
              shortId: (note.meta ? (JSON.parse(note.meta) as { shortId?: string }).shortId : undefined) ?? note.noteId,
              snippet: null,
            })),
        hackmdIndexed: keepHackmd ? store.status().hackmdNotes : 0,
      };
    },

    status(): NoteIndexStatus {
      return open().store?.status() ?? EMPTY_STATUS;
    },

    async close() {
      await queue;
      opened?.store?.close();
    },
  };
}

