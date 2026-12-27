import { beforeEach, expect, it, vi } from 'vitest';
import { BackendError, OutputRepetition, OutputTruncated, type TranscriptionResult } from 'transcribe-cpp';

import { loadRecognizer } from './recognizer';

const transcribe = vi.hoisted(() => vi.fn());
vi.mock('transcribe-cpp', async importOriginal => ({
  ...await importOriginal<typeof import('transcribe-cpp')>(),
  TranscribeModel: { load: async () => ({ transcribe }) },
}));

beforeEach(() => { transcribe.mockReset(); });

const recognize = async (locale = 'en') => (await loadRecognizer('model')).recognize(new Float32Array(1), locale, new AbortController().signal);

it('names the language, except Chinese', async () => {
  transcribe.mockResolvedValue({ text: 'Hello' });
  await expect(recognize()).resolves.toBe('Hello');
  await recognize('zh-TW');
  expect(transcribe.mock.calls.map(([, options]) => options.language)).toEqual(['en', undefined]);
});

it.each([OutputRepetition, OutputTruncated])('keeps what the model heard before it was stopped: %o', async (Problem) => {
  const error = new Problem('stopped', 1);
  transcribe.mockRejectedValueOnce(error);
  await expect(recognize()).resolves.toBe('');
  error.partialResult = { text: 'Hello' } as TranscriptionResult;
  transcribe.mockRejectedValueOnce(error);
  await expect(recognize()).resolves.toBe('Hello');
});

it('passes on any other problem', async () => {
  transcribe.mockRejectedValue(new BackendError('broken', 1));
  await expect(recognize()).rejects.toThrow('broken');
});
