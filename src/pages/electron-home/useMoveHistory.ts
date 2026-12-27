import { useRef } from 'react';

import type { NoteSummary } from '@/lib/electron-api';
import type { FolderDropOperation } from '@/lib/hackmd-folder-dnd';
import type { FolderTree } from '@/lib/hackmd-folders';

import { getDone } from './get-done';
import type { NoteMove, PendingMove } from './pending-moves';

type DoneMove = {
  move: PendingMove;
  /** Takes it back. */
  back: PendingMove;
  /** The note as it is after the move. */
  note?: NoteSummary;
};

/** Each entry is what one action moved, be it one note or several. It can still be on its way. */
type History = Record<'undo' | 'redo', Promise<DoneMove[]>[]> & { last: Promise<unknown> };

/** Moves notes and folders, and takes the moves of each workspace back and makes them again, one action at a time. */
export function useMoveHistory({ scopeKey, tree, keepsFolderOrder, moveNote, moveFolder }: {
  scopeKey: string | null;
  tree: FolderTree;
  keepsFolderOrder: boolean;
  /** Both say themselves why a move failed. */
  moveNote: (move: NoteMove) => Promise<{ note: NoteSummary }>;
  moveFolder: (move: FolderDropOperation) => Promise<{ id: string }>;
}) {
  const historiesRef = useRef(new Map<string | null, History>());
  const getHistory = () => {
    const history = historiesRef.current.get(scopeKey) ?? { undo: [], redo: [], last: Promise.resolve() };
    historiesRef.current.set(scopeKey, history);
    return history;
  };

  const makeMove = async (move: PendingMove): Promise<DoneMove> => {
    if (move.name === 'move-note') {
      const { note: before } = move.variables;
      const { note } = await moveNote(move.variables);
      // A file of the same name gave it another one there.
      const title = note.title === before.title ? {} : { title: before.title };
      return { move, note, back: { name: 'move-note', variables: { note, targetFolderId: before.folderPaths?.at(-1)?.id ?? null, ...title } } };
    }
    const { from, to } = move.variables;
    const siblings = keepsFolderOrder ? { siblings: ((from === null ? tree.roots : tree.nodesById.get(from)?.children) ?? []).map(({ id }) => id) } : {};
    const { id } = await moveFolder(move.variables);
    return { move, back: { name: 'move-folder', variables: { folderId: id, from: to, to: from, ...siblings } } };
  };

  const step = (from: 'undo' | 'redo', to: 'undo' | 'redo') => {
    const history = getHistory();
    // Keys pressed in a row wait for each other: a folder can have another id until the step before is done.
    history.last = history.last.then(async () => {
      for (let entry = history[from].pop(); entry; entry = history[from].pop()) {
        const done = await entry;
        // Nothing of it was moved.
        if (done.length === 0) continue;
        // The last one first, so folders find the ones they were next to.
        const moves = [...done].reverse();
        history[to].push(getDone(moves.map(async (one) => {
          const move = from === 'undo' ? one.back : one.move;
          await (move.name === 'move-note' ? moveNote(move.variables) : moveFolder(move.variables));
          return one;
        })));
        await history[to].at(-1);
        return;
      }
    });
  };

  return {
    /** Moves these as one action. Gives those that were moved. */
    run: (moves: PendingMove[]) => {
      const history = getHistory();
      const done = getDone(moves.map(makeMove));
      history.undo.push(done);
      history.redo = [];
      return done;
    },
    undo: () => step('undo', 'redo'),
    redo: () => step('redo', 'undo'),
  };
}
