import { renderHook } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';

import { toast } from '@/components/ui/toast';
import { createFakeDictation, receiveDictationSettings } from '@/test/fake-dictation';

import { useDictation } from './useDictation';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Starts dictating in an editor of its own. */
function start({ plugins, record }: ReturnType<typeof createFakeDictation>) {
  receiveDictationSettings({ enabled: true, locale: null });
  vi.stubGlobal('hackdeskAPI', { plugins });
  const { result, unmount } = renderHook(() => useDictation());
  const view = new EditorView({ extensions: result.current!.extension });
  result.current!.toggle();
  expect(record).toHaveBeenCalledOnce();
  return { view, unmount };
}

it('records nothing until dictation is on, and says so', () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const { plugins, record } = createFakeDictation();
  receiveDictationSettings({ enabled: false, locale: null });
  vi.stubGlobal('hackdeskAPI', { plugins });
  const { result } = renderHook(() => useDictation());
  const view = new EditorView({ extensions: result.current!.extension });
  result.current!.toggle();
  expect(error).toHaveBeenCalledExactlyOnceWith('Turn on dictation in Settings › Dictation first.');
  expect(record).not.toHaveBeenCalled();
  receiveDictationSettings({ enabled: true, locale: null });
  result.current!.toggle();
  expect(record).toHaveBeenCalledOnce();
  view.destroy();
});

it('says that the microphone was disconnected', () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  const fake = createFakeDictation();
  const { view } = start(fake);
  expect(error).not.toHaveBeenCalled();
  fake.record.mock.calls[0]![1]({ type: 'disconnected' });
  expect(error).toHaveBeenCalledWith('The microphone was disconnected, so dictation stopped.');
  view.destroy();
});

it('cancels when the note goes, without a word even if recording had not begun', async () => {
  const error = vi.spyOn(toast, 'error').mockReturnValue('toast');
  let fail!: (error: Error) => void;
  const fake = createFakeDictation({ record: () => new Promise((_resolve, reject) => { fail = reject; }) });
  const { view, unmount } = start(fake);
  unmount();
  expect(fake.cancel).toHaveBeenCalledOnce();
  fail(new Error('This operation was aborted'));
  await new Promise((resolve) => { setTimeout(resolve); });
  expect(error).not.toHaveBeenCalled();
  view.destroy();
});
