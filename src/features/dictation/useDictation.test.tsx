import { renderHook, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import { defaultSettings } from '@/lib/settings';
import { createSafeSettings } from '@/pages/Home.test-utils';
import { createFakeDictation } from '@/test/fake-dictation';

import { useDictation } from './useDictation';

afterEach(() => { vi.unstubAllGlobals(); });

/** Starts dictating in an editor of its own. */
async function start({ plugins, record }: ReturnType<typeof createFakeDictation>) {
  const get = vi.fn(async () => createSafeSettings({ dictation: { ...defaultSettings.dictation, enabled: true } }));
  vi.stubGlobal('hackdeskAPI', { plugins, settings: { get } });
  const { result, unmount } = renderHook(() => useDictation());
  // Outside the page: waitFor tries again whenever the page changes, which toggling would do forever.
  const view = new EditorView({ extensions: result.current!.extension });
  await waitFor(() => {
    // Does nothing until the settings are there.
    result.current!.toggle();
    expect(record).toHaveBeenCalledOnce();
  });
  return { view, unmount };
}

it('says that the microphone was disconnected', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const fake = createFakeDictation();
  const { view } = await start(fake);
  expect(error).not.toHaveBeenCalled();
  fake.record.mock.calls[0]![1]({ type: 'disconnected' });
  expect(error).toHaveBeenCalledWith('The microphone was disconnected, so dictation stopped.');
  view.destroy();
});

it('cancels when the note goes, without a word even if recording had not begun', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  error.mockClear();
  let fail!: (error: Error) => void;
  const fake = createFakeDictation({ record: () => new Promise((_resolve, reject) => { fail = reject; }) });
  const { view, unmount } = await start(fake);
  unmount();
  expect(fake.cancel).toHaveBeenCalledOnce();
  fail(new Error('This operation was aborted'));
  await new Promise((resolve) => { setTimeout(resolve); });
  expect(error).not.toHaveBeenCalled();
  view.destroy();
});
