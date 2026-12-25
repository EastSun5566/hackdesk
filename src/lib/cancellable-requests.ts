import type { WorkspaceMethod, WorkspaceMethodArgs, WorkspaceMethodResult } from '@/core/providers/note-provider';

import type { HackDeskElectronAPI, RequestOptions } from './electron-api';

/** AbortSignal stays in the renderer; only a request ID crosses the bridge. */
export async function runCancellable<T>(
  api: HackDeskElectronAPI,
  signal: AbortSignal | undefined,
  request: (options?: RequestOptions) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const cancel = api.providers?.cancelRequest;
  if (!signal || !cancel) return request();
  const requestId = crypto.randomUUID();
  const abort = () => { void cancel(requestId).catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await request({ requestId });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    // IPC preserves only an error's message. Restore the caller's cancellation reason.
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** `api.providers.call` that `signal` cancels. */
export function callCancellable<Method extends WorkspaceMethod>(
  api: HackDeskElectronAPI,
  signal: AbortSignal | undefined,
  scheme: string,
  method: Method,
  ...args: WorkspaceMethodArgs<Method>
): Promise<WorkspaceMethodResult<Method>> {
  const { call, callWithId } = api.providers;
  return runCancellable<WorkspaceMethodResult<Method>>(api, signal, (options) => (
    options && callWithId ? callWithId(options.requestId, scheme, method, ...args) : call(scheme, method, ...args)
  ));
}
