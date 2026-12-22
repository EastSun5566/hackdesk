import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { openDocument } from '@/core/documents/open-documents';
import type { PluginDocument, ViewDocument } from '@/core/plugin-api';
import { useLatest } from '@/lib/use-latest';

/**
 * The note a view shows, for the view to read and edit. The view works on the note's one document, as
 * its editors do: an edit in one shows in the others at once, and the workspace saves it like typing.
 * It is null until the document is open, which is before the first paint, so a view can always edit.
 */
export function useViewDocument({ note: { uri, title, text: content }, documentKey, viewId, onContentChange }: {
  /** The note as the workspace holds it. */
  note: PluginDocument;
  /** Names the note, as its editors do. */
  documentKey: string | null;
  viewId: string;
  onContentChange: (content: string) => void;
}): ViewDocument | null {
  const ownKey = useId();
  const key = documentKey ?? ownKey;
  const latest = useLatest({ content, onContentChange });
  const openRef = useRef<ReturnType<typeof openDocument> | null>(null);
  const [shown, setShown] = useState<Pick<ViewDocument, 'text' | 'edit'> | null>(null);

  useLayoutEffect(() => {
    const opened = openDocument(key, latest.current.content, (next) => latest.current.onContentChange(next));
    const { document } = opened;
    let open = true;
    const show = () => {
      const { version } = document;
      setShown({
        text: document.text.toString(),
        edit: (edits) => {
          if (!open) throw new Error('The view is closed, so it can no longer edit its note.');
          document.edit(edits, viewId, version);
        },
      });
    };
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

  return useMemo(() => shown && { uri, title, ...shown }, [uri, title, shown]);
}
