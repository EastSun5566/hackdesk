import { Suspense, useCallback, useEffect, useRef, type KeyboardEvent, type RefObject } from 'react';

import type { PluginDocument } from '@/core/plugin-api';

import type { DocumentViewEntry } from './plugins';
import { PluginBoundary } from './PluginBoundary';
import { useViewDocument, type NoteLine } from './useViewDocument';

const TAKES_FOCUS = 'button, input, textarea, select, a[href], [contenteditable="true"], [tabindex="0"]';

const EDITS_TEXT = 'input, textarea, select, [contenteditable="true"]';

/** What an undo or redo key asks for, on every platform the ones the editor has. */
function undoKind({ key, ctrlKey, metaKey, altKey, shiftKey }: KeyboardEvent) {
  if (altKey || !(ctrlKey || metaKey)) return null;
  if (key.toLowerCase() === 'z') return shiftKey ? 'redo' : 'undo';
  return key.toLowerCase() === 'y' && ctrlKey && !shiftKey ? 'redo' : null;
}

function Loaded({ onLoaded }: { onLoaded: () => void }) {
  useEffect(onLoaded, [onLoaded]);
  return null;
}

/** A note shown in a plugin's view, where the editor would be. */
export function DocumentView({ frameRef, view: { id, pluginId, title, Component }, note, documentKey, state, onContentChange, onReveal, onStateChange }: {
  frameRef: RefObject<HTMLDivElement>;
  view: Pick<DocumentViewEntry, 'id' | 'pluginId' | 'title' | 'Component'>;
  /** The note as the workspace holds it. */
  note: PluginDocument;
  /** Names the note, so the view and the note's editors work on one document. */
  documentKey: string | null;
  state: unknown;
  onContentChange: (content: string) => void;
  /** Shows a line of the note in its editor. */
  onReveal: (line: NoteLine) => void;
  onStateChange: (viewId: string, state: unknown) => void;
}) {
  const { document, undo } = useViewDocument({ note, documentKey, viewId: id, onContentChange, onReveal });
  // The frame takes the focus commands give the note, and hands it to the view, now or once it has loaded.
  const passFocusOn = useCallback(() => {
    const frame = frameRef.current;
    if (frame && frame === globalThis.document.activeElement) frame.querySelector<HTMLElement>(TAKES_FOCUS)?.focus();
  }, [frameRef]);
  const latestOnStateChange = useRef(onStateChange);
  useEffect(() => {
    latestOnStateChange.current = onStateChange;
  });
  const setState = useCallback((next: unknown) => latestOnStateChange.current(id, next), [id]);

  return (
    <div
      ref={frameRef}
      role="region"
      aria-label={title}
      tabIndex={-1}
      data-hackdesk-focus-target="true"
      data-document-view={id}
      onFocus={passFocusOn}
      onKeyDown={(event) => {
        const kind = undoKind(event);
        if (!kind || event.defaultPrevented || (event.target as Element).closest(EDITS_TEXT)) return;
        event.preventDefault();
        undo(kind);
      }}
      // Whatever a view draws, even at a fixed position, stays inside it.
      className="relative isolate flex min-h-0 min-w-0 flex-1 outline-none contain-strict"
    >
      <PluginBoundary pluginId={pluginId} title={title} className="m-auto p-4 text-sm text-text-subtle">
        {document ? (
          <Suspense fallback={null}>
            <Component document={document} state={state} setState={setState} />
            <Loaded onLoaded={passFocusOn} />
          </Suspense>
        ) : null}
      </PluginBoundary>
    </div>
  );
}
