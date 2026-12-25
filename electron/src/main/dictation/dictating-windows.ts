import type { WebContents } from 'electron';

const dictating = new WeakMap<WebContents, string>();

/** Marks a window as recording for a request, or no longer for `ended`, unless another has started since. */
export function setDictating(window: WebContents, requestId: string | null, ended?: string) {
  if (requestId) dictating.set(window, requestId);
  else if (dictating.get(window) === ended) dictating.delete(window);
}

/** Whether a window is recording speech, and so may use the microphone. */
export function isDictating(window: WebContents | null) {
  return Boolean(window && dictating.has(window));
}
