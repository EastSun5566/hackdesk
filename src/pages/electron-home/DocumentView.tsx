import { Suspense, useCallback, useEffect, useRef, type RefObject } from 'react';

import type { PluginDocument } from '@/core/plugin-api';

import type { DocumentViewEntry } from './built-in-plugins';
import { PluginBoundary } from './PluginBoundary';
import { useViewDocument } from './useViewDocument';

const TAKES_FOCUS = 'button, input, textarea, select, a[href], [contenteditable="true"], [tabindex="0"]';

function Loaded({ onLoaded }: { onLoaded: () => void }) {
  useEffect(onLoaded, [onLoaded]);
  return null;
}

/** A note shown in a plugin's view, where the editor would be. */
export function DocumentView({ frameRef, view: { id, title, Component }, note, documentKey, state, onContentChange, onStateChange }: {
  frameRef: RefObject<HTMLDivElement>;
  view: DocumentViewEntry;
  /** The note as the workspace holds it. */
  note: PluginDocument;
  /** Names the note, so the view and the note's editors work on one document. */
  documentKey: string | null;
  state: unknown;
  onContentChange: (content: string) => void;
  onStateChange: (viewId: string, state: unknown) => void;
}) {
  const document = useViewDocument({ note, documentKey, viewId: id, onContentChange });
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
      // Whatever a view draws, even at a fixed position, stays inside it.
      className="relative isolate flex min-h-0 min-w-0 flex-1 outline-none contain-strict"
    >
      <PluginBoundary title={title} className="m-auto p-4 text-sm text-text-subtle">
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
