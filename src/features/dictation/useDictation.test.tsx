import { renderHook, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { DictationEvent } from '@/lib/dictation';
import { defaultSettings } from '@/lib/settings';
import { createSafeSettings } from '@/pages/Home.test-utils';

import { useDictation } from './useDictation';

afterEach(() => { vi.unstubAllGlobals(); });

it('says that the microphone was disconnected', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const recorder = {
    start: vi.fn((_input: { requestId: string }, _onEvent: (event: DictationEvent) => void) => new Promise<string>(() => undefined)),
    stop: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined),
  };
  const get = vi.fn(async () => createSafeSettings({ dictation: { ...defaultSettings.dictation, enabled: true } }));
  vi.stubGlobal('hackdeskAPI', { dictation: recorder, settings: { get } });
  const { result } = renderHook(() => useDictation());
  // Outside the page: waitFor tries again whenever the page changes, which toggling would do forever.
  const view = new EditorView({ extensions: result.current!.extension });
  await waitFor(() => {
    // Does nothing until the settings are there.
    result.current!.toggle();
    expect(recorder.start).toHaveBeenCalledOnce();
  });
  expect(error).not.toHaveBeenCalled();
  recorder.start.mock.calls[0]![1]({ type: 'disconnected' });
  expect(error).toHaveBeenCalledWith('The microphone was disconnected, so dictation stopped.');
  view.destroy();
});
