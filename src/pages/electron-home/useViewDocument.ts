import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { openDocument } from '@/core/documents/open-documents';
import type { PluginDocument, ViewDocument } from '@/core/plugin-api';
import { useLatest } from '@/lib/use-latest';

/** A line of the note, to show in its editor. */
export type NoteLine = { from: number; to: number; text: string };

/**
 * The note a view shows, for the view to read and edit. The view works on the note's one document, as
 * its editors do: an edit in one shows in the others at once, and the workspace saves it like typing.
 * `document` is null until it is open, which is before the first paint, so a view can always edit.
 */
export function useViewDocument({ note: { uri, title, text: content }, documentKey, viewId, onContentChange, onReveal }: {
  /** The note as the workspace holds it. */
  note: PluginDocument;
  /** Names the note, as its editors do. */
  documentKey: string | null;
  viewId: string;
  onContentChange: (content: string) => void;
  onReveal: (line: NoteLine) => void;
}) {
  const ownKey = useId();
  const key = documentKey ?? ownKey;
  const latest = useLatest({ content, onContentChange, onReveal });
  const openRef = useRef<ReturnType<typeof openDocument> | null>(null);
  const [shown, setShown] = useState<Pick<ViewDocument, 'text' | 'edit' | 'reveal'> | null>(null);

  useLayoutEffect(() => {
    const opened = openDocument(key, latest.current.content, (next) => latest.current.onContentChange(next));
    const { document } = opened;
    let open = true;
    const show = () => {
      const { text, version } = document;
      const checkOpen = () => {
        if (!open) throw new Error('The view is closed, so it can no longer use its note.');
      };
      setShown({
        text: text.toString(),
        edit: (edits) => {
          checkOpen();
          document.edit(edits, viewId, version);
        },
        reveal: (position) => {
          checkOpen();
          const line = text.lineAt(position);
          latest.current.onReveal({ from: line.from, to: line.to, text: line.text });
        },
      });
    };
    opened.undoFor(viewId);
    show();
    const unsubscribe = document.onDidChange(show);
    openRef.current = opened;
    return () => {
      open = false;
      unsubscribe();
      opened.close();
      openRef.current = null;
    };
  }, [key, latest, viewId]);

  useLayoutEffect(() => openRef.current?.takeContent(content), [content]);

  /** Takes back, or makes again, what this view did to the note in any tab. */
  const undo = useCallback((kind: 'undo' | 'redo') => openRef.current?.undoFor(viewId)[kind](), [viewId]);
  const viewDocument: ViewDocument | null = useMemo(() => shown && { uri, title, ...shown }, [uri, title, shown]);
  return { document: viewDocument, undo };
}
