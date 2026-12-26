import { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import type { Extension } from '@codemirror/state';

import { TURN_ON_FIRST } from '../../../plugins/hackdesk.dictation/settings';
import { trackView } from '../../../plugins/hackdesk.editor/attach';
import { toast } from '@/components/ui/toast';
import { getAiErrorMessage } from '@/lib/ai';
import { resolveWorkbenchShortcut } from '@/lib/electron-actions';
import { matchShortcutConfig } from '@/lib/keyboard-shortcuts';
import { useLatest } from '@/lib/use-latest';
import { ActionShortcutContext, useActionShortcut } from '@/pages/electron-home/ActionShortcutContext';

import { dictation, toggleDictation, type DictationHost } from './extension';
import { dictationSettings, getRecognizer } from './recognizer';

export type Dictation = {
  /** Attaches dictation to the note's editor. */
  extension: Extension;
  /** Starts dictating at the selection, or stops and inserts. */
  toggle: () => void;
};

/** Owns dictation for one note: whether it is on, and the recording it started. */
export function useDictation(): Dictation | null {
  const recognizer = getRecognizer();
  const shortcutLabel = useActionShortcut('dictate') ?? '';
  const { shortcuts, platform, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const isShortcut = useCallback((event: KeyboardEvent) => (
    matchShortcutConfig(resolveWorkbenchShortcut('dictate', shortcuts, characterShortcutsEnabled), event, platform)
  ), [characterShortcutsEnabled, platform, shortcuts]);
  const activeRef = useRef<AbortController | null>(null);

  // The editor cancels on close too; this covers a note switched while the editor is kept.
  useEffect(() => () => {
    activeRef.current?.abort();
    activeRef.current = null;
  }, []);

  const start = useCallback<DictationHost['start']>((callbacks) => {
    if (!recognizer) return null;
    if (!dictationSettings.get().enabled) {
      toast.error(TURN_ON_FIRST);
      return null;
    }
    const id = crypto.randomUUID();
    const recording = new AbortController();
    activeRef.current = recording;
    void recognizer.record(id, {
      signal: recording.signal,
      onEvent: (event) => {
        if (event.type === 'disconnected') toast.error('The microphone was disconnected, so dictation stopped.');
        else callbacks.onEvent(event);
      },
    }).then(callbacks.onDone).catch((error: unknown) => {
      const message = getAiErrorMessage(error);
      toast.error(message);
      callbacks.onError(message);
    }).finally(() => {
      if (activeRef.current === recording) activeRef.current = null;
    });
    return {
      stop: () => void recognizer.stop(id).catch(() => undefined),
      cancel: () => recording.abort(),
    };
  }, [recognizer]);

  // The editor keeps the extension it opened with, which asks for what is current.
  const latest = useLatest({ start, shortcutLabel, isShortcut });
  return useMemo(() => {
    if (!recognizer) return null;
    const view = trackView();
    const host: DictationHost = {
      start: callbacks => latest.current.start(callbacks),
      shortcutLabel: () => latest.current.shortcutLabel,
      isShortcut: event => latest.current.isShortcut(event),
    };
    return {
      extension: [view.extension, dictation(host)],
      toggle: () => {
        const editor = view.current();
        if (!editor) return;
        editor.focus();
        toggleDictation(editor, host);
      },
    };
  }, [latest, recognizer]);
}
