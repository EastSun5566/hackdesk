import { OutputTruncated, TranscribeModel } from 'transcribe-cpp';

export type Recognizer = {
  recognize: (samples: Float32Array, locale: string, signal: AbortSignal) => Promise<string>;
};

/** Loads a model for this process, which holds one. */
export async function loadRecognizer(modelPath: string): Promise<Recognizer> {
  const model = await TranscribeModel.load(modelPath, { backend: 'cpu' });
  return {
    async recognize(samples, locale, signal) {
      const language = locale.split('-')[0]!;
      // Told that speech is Chinese, Qwen3-ASR writes the English words in it with Chinese characters.
      try {
        return (await model.transcribe(samples, { signal, ...(language === 'zh' ? {} : { language }) })).text;
      } catch (error) {
        // The model began to repeat itself or wrote too much, as it does for noise. What it heard before that is good.
        if (error instanceof OutputTruncated) return error.partialResult?.text ?? '';
        throw error;
      }
    },
  };
}
