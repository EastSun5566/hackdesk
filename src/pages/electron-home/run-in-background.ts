import type { CommandRunOptions } from '@/core/plugin-api-proposed';
import { getDesktopAPI } from '@/lib/desktop-api';
import { stripIpcErrorPrefix } from '@/lib/note-errors';

/** Runs a command in the `main.ts` of its plugin. */
export async function runInBackground(commandId: string, args: unknown, { signal, onProgress }: CommandRunOptions = {}) {
  // Its plugin may have started for it in the meantime.
  signal?.throwIfAborted();
  const api = getDesktopAPI()?.plugins;
  const requestId = signal || onProgress ? crypto.randomUUID() : undefined;
  const cancel = () => { void api?.cancelRun?.(requestId!); };
  signal?.addEventListener('abort', cancel);
  try {
    return await api?.runInBackground?.(commandId, args, requestId && { requestId, onProgress });
  } catch (error) {
    throw new Error(error instanceof Error ? stripIpcErrorPrefix(error.message) : String(error), { cause: error });
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
