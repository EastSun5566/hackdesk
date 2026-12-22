import { Suspense, useCallback, useEffect, useRef, type RefObject } from 'react';

import type { PluginDocument } from '@/core/plugin-api';

import type { DocumentViewEntry } from './built-in-plugins';
import { PluginBoundary } from './PluginBoundary';

const TAKES_FOCUS = 'button, input, textarea, select, a[href], [contenteditable="true"], [tabindex="0"]';

function Loaded({ onLoaded }: { onLoaded: () => void }) {
  useEffect(onLoaded, [onLoaded]);
  return null;
}

/** A note shown in a plugin's view, where the editor would be. */
export function DocumentView({ frameRef, view: { id, title, Component }, document, state, onStateChange }: {
  frameRef: RefObject<HTMLDivElement>;
  view: DocumentViewEntry;
  document: PluginDocument;
  state: unknown;
  onStateChange: (viewId: string, state: unknown) => void;
}) {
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
        <Suspense fallback={null}>
          <Component document={document} state={state} setState={setState} />
          <Loaded onLoaded={passFocusOn} />
        </Suspense>
      </PluginBoundary>
    </div>
  );
}
