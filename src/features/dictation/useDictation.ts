import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Extension } from '@codemirror/state';

import { trackView } from '../../../plugins/hackdesk.editor/attach';
import { toast } from '@/components/ui/toast';
import { getAiErrorMessage } from '@/lib/ai';
import { onDictationSettingsChanged } from '@/lib/dictation';
import { resolveWorkbenchShortcut } from '@/lib/electron-actions';
import { getHackDeskAPI } from '@/lib/electron-api';
import { matchShortcutConfig } from '@/lib/keyboard-shortcuts';
import type { DictationSettings } from '@/lib/settings';
import { useLatest } from '@/lib/use-latest';
import { ActionShortcutContext, useActionShortcut } from '@/pages/electron-home/ActionShortcutContext';

import { captureMicrophone, type MicrophoneCapture } from './capture';
import { dictation, toggleDictation, type DictationHost } from './extension';

export type Dictation = {
  /** Attaches dictation to the note's editor. */
  extension: Extension;
  /** Starts dictating at the selection, or stops and inserts. */
  toggle: () => void;
};

/** Owns dictation for one note: whether it is on, and the recording it started. */
export function useDictation(): Dictation | null {
  const api = getHackDeskAPI();
  const shortcutLabel = useActionShortcut('dictate') ?? '';
  const { shortcuts, platform, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  const isShortcut = useCallback((event: KeyboardEvent) => (
    matchShortcutConfig(resolveWorkbenchShortcut('dictate', shortcuts, characterShortcutsEnabled), event, platform)
  ), [characterShortcutsEnabled, platform, shortcuts]);
  const [settings, setSettings] = useState<DictationSettings | null>(null);
  const activeRef = useRef<string | null>(null);

  // Read when the note opens and again whenever Settings › Dictation saves.
  useEffect(() => {
    if (!api?.dictation) return undefined;
    let generation = 0;
    const load = () => {
      const current = ++generation;
      void api.settings.get().then((saved) => {
        if (current === generation && saved.dictation) setSettings(saved.dictation);
      }).catch(() => undefined);
    };
    load();
    const unsubscribe = onDictationSettingsChanged(load);
    return () => {
      generation += 1;
      unsubscribe();
    };
  }, [api]);

  // The editor cancels on close too; this covers a note switched while the editor is kept.
  useEffect(() => () => {
    const active = activeRef.current;
    activeRef.current = null;
    if (active) void api?.dictation?.cancel(active).catch(() => undefined);
  }, [api]);

  const start = useCallback<DictationHost['start']>((callbacks) => {
    const recorder = api?.dictation;
    if (!recorder || !settings) return null;
    if (!settings.enabled) {
      toast.error('Turn on dictation in Settings › Dictation first.');
      return null;
    }
    const requestId = crypto.randomUUID();
    activeRef.current = requestId;
    let microphone: MicrophoneCapture | null = null;
    // Why the window could not record; the recorder only knows that it was cancelled.
    let microphoneError: unknown = null;
    // What the microphone still holds goes ahead of the request to stop.
    const stop = () => void Promise.resolve(microphone?.stop()).then(() => recorder.stop(requestId)).catch(() => undefined);
    const capture = () => {
      microphone = captureMicrophone(samples => void recorder.sendAudio(requestId, samples).catch(() => undefined), () => {
        toast.error('The microphone was disconnected, so dictation stopped.');
        stop();
      });
      microphone.started.catch((error: unknown) => {
        microphoneError = error;
        void recorder.cancel(requestId).catch(() => undefined);
      });
    };
    void recorder.start({ requestId, locale: settings.locale }, (event) => {
      if (event.type === 'capture') capture();
      else callbacks.onEvent(event);
    }).then((text) => {
      if (microphoneError) throw microphoneError;
      callbacks.onDone(text);
    }).catch((error: unknown) => {
      const message = getAiErrorMessage(error);
      toast.error(message);
      callbacks.onError(message);
    }).finally(() => {
      void microphone?.stop();
      if (activeRef.current === requestId) activeRef.current = null;
    });
    return {
      stop,
      cancel: () => void recorder.cancel(requestId).catch(() => undefined),
    };
  }, [api, settings]);

  // The editor keeps the extension it opened with, which asks for what is current.
  const latest = useLatest({ start, shortcutLabel, isShortcut });
  return useMemo(() => {
    if (!api?.dictation) return null;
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
  }, [api, latest]);
}
