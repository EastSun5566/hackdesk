import { Pin } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BuiltInPluginApi, PopupProps } from '@hackdesk/plugin/proposed';
import { Button, Field } from '@hackdesk/plugin/ui/proposed';

import type { EditorApi, MarkdownFieldHandle } from '../hackdesk.editor/api';
import type { openUnsentText } from './unsent-text';

const PIN = 'hackdesk.quick-hack.pin';
const CAPTURED_STATUS_MS = 1600;

type QuickHackProps = PopupProps & {
  hd: BuiltInPluginApi;
  unsentText: ReturnType<typeof openUnsentText>;
  MarkdownField: EditorApi['MarkdownField'];
};

export function QuickHack({ hd, unsentText, MarkdownField, open, close, keys }: QuickHackProps) {
  const [text, setText] = useState(unsentText.get);
  const [error, setError] = useState<string | null>(null);
  /** `captured`: for a moment after a capture with the popup pinned. */
  const [status, setStatus] = useState<'idle' | 'capturing' | 'captured'>('idle');
  const keepOpen = useSyncExternalStore(hd.settings.onDidChange, () => hd.settings.get<boolean>('keepOpen'));
  /** Whether the popup stays open after a capture. Each opening starts from the setting. */
  const [pinned, setPinned] = useState(keepOpen);
  const pinnedRef = useRef(pinned);
  const fieldRef = useRef<MarkdownFieldHandle>(null);
  const isMac = navigator.userAgent.includes('Mac');
  const capturing = status === 'capturing';

  const pin = useCallback((next: boolean) => {
    pinnedRef.current = next;
    setPinned(next);
  }, []);
  useEffect(() => pin(keepOpen), [keepOpen, open, pin]);
  useEffect(() => hd.commands.handle(PIN, () => pin(!pinnedRef.current)), [hd, pin]);

  // A frame later: the field can't take the focus while it is disabled.
  const focusField = useCallback(() => {
    window.requestAnimationFrame(() => fieldRef.current?.focus());
  }, []);
  useEffect(() => {
    focusField();
    window.addEventListener('focus', focusField);
    return () => window.removeEventListener('focus', focusField);
  }, [focusField]);

  useEffect(() => {
    if (status !== 'captured') return undefined;
    const timeout = window.setTimeout(() => setStatus('idle'), CAPTURED_STATUS_MS);
    return () => window.clearTimeout(timeout);
  }, [status]);

  const updateText = (next: string) => {
    setText(next);
    unsentText.set(next);
    setError(null);
    setStatus((current) => (current === 'captured' ? 'idle' : current));
  };

  const capture = async () => {
    if (capturing) return;
    if (!text.trim()) {
      setError('Write something before capturing.');
      focusField();
      return;
    }

    setStatus('capturing');
    setError(null);
    try {
      await hd.proposed.drafts.create({ text });
    } catch (captureError) {
      setError(captureError instanceof Error ? captureError.message : 'Could not capture the note.');
      setStatus('idle');
      focusField();
      return;
    }
    updateText('');
    if (pinnedRef.current) {
      setStatus('captured');
      focusField();
    } else {
      setStatus('idle');
      close();
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void capture();
      }}
    >
      <Field invalid={Boolean(error)} className="flex min-h-0 flex-1 flex-col">
        <MarkdownField
          ref={fieldRef}
          value={text}
          label="Quick Hack note"
          placeholder="Write a note… Markdown works here."
          disabled={capturing}
          invalid={Boolean(error)}
          describedBy={error ? 'quick-hack-error' : undefined}
          onChange={updateText}
          onSubmit={() => void capture()}
        />
        {error ? (
          <p id="quick-hack-error" role="alert" className="shrink-0 px-5 pb-2 text-xs leading-5 text-destructive-default">
            {error}
          </p>
        ) : null}
      </Field>
      <footer className="relative flex h-10 shrink-0 items-center justify-between px-2.5">
        <Button
          size="icon-sm"
          variant="ghost"
          type="button"
          aria-label="Pin Quick Hack"
          aria-pressed={pinned}
          aria-keyshortcuts={keys[PIN]?.aria}
          title={`${pinned ? 'Pinned: stays open after capture' : 'Pin to keep open after capture'}${keys[PIN] ? ` (${keys[PIN].label})` : ''}`}
          onClick={() => pin(!pinned)}
        >
          <Pin aria-hidden="true" className={`h-3.5 w-3.5 ${pinned ? 'fill-current text-primary-default' : 'text-text-subtle'}`} />
        </Button>
        <span role="status" className="pointer-events-none absolute inset-x-32 text-center text-xs tabular-nums text-text-subtle">
          {capturing ? 'Capturing…' : status === 'captured' ? 'Captured' : ''}
        </span>
        <Button size="xs" variant="ghost" type="submit" disabled={capturing}>
          Capture
          <kbd aria-hidden="true" className="text-2xs font-normal text-text-subtle">{isMac ? '⌘↵' : 'Ctrl+Enter'}</kbd>
        </Button>
      </footer>
    </form>
  );
}
