import { renderHook, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import type { DictationEvent } from '@/lib/dictation';
import { defaultSettings } from '@/lib/settings';
import { createSafeSettings } from '@/pages/Home.test-utils';

import { captureMicrophone } from './capture';
import { useDictation } from './useDictation';

vi.mock('./capture', () => ({ captureMicrophone: vi.fn(() => ({ started: Promise.resolve(), stop: async () => undefined })) }));

afterEach(() => { vi.unstubAllGlobals(); });

it('ends the recording when the microphone is disconnected, and says so', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const recorder = {
    start: vi.fn((_input: { requestId: string }, onEvent: (event: DictationEvent) => void) => {
      onEvent({ type: 'capture' });
      return new Promise<string>(() => undefined);
    }),
    stop: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined), sendAudio: vi.fn(async () => undefined),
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
  expect(recorder.stop).not.toHaveBeenCalled();

  vi.mocked(captureMicrophone).mock.calls[0]![1]();
  await waitFor(() => expect(recorder.stop).toHaveBeenCalledWith(recorder.start.mock.calls[0]![0].requestId));
  expect(recorder.cancel).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith('The microphone was disconnected, so dictation stopped.');
  view.destroy();
});
