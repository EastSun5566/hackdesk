import { setTimeout as wait } from 'node:timers/promises';

import { asNullableString } from './values';

const HACKMD_API_BASE_URL = 'https://api.hackmd.io/v1';
const HACKMD_TIMEOUT_MS = 20_000;
const HACKMD_READ_BUDGET_MS = 30_000;
const HACKMD_UPLOAD_TIMEOUT_MS = 60_000;
const MAX_ERROR_DETAIL_LENGTH = 300;

export type HackmdRequestSettings = {
  readToken: () => Promise<string>;
  baseUrl?: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
  readAttempts?: number;
  readBudgetMs?: number;
  uploadTimeoutMs?: number;
};

export type HackmdRequestInit = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Sent as JSON, unless it is a form. */
  body?: object;
  /** Answers 304, without data, when this is still the note's ETag. */
  ifNoneMatch?: string;
  signal?: AbortSignal;
};

export type HackmdResponse<T> = { status: number; etag: string | null; data: T | undefined };

/** What a request fails with. `status` and `body` are HackMD's answer, if it gave one. */
export type HackmdRequestError = Error & { status?: number; body?: unknown; timeout?: boolean };

/**
 * Sends a request to HackMD as the signed-in account. `path` is one on the HackMD API, with its query. The token is
 * added here and nowhere else, so what asks never sees it.
 */
export type HackmdRequest = <T>(path: string, init?: HackmdRequestInit) => Promise<HackmdResponse<T>>;

type Attempt = { url: string; init: HackmdRequestInit };

function retryAfterMs(value: string | null) {
  if (!value) return undefined;
  const delay = /^\d+$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : undefined;
}

/**
 * Reads the reason from a HackMD error body. The API answers with
 * `{ error: string }`, `{ message }`, `{ error_code, message }`, a quota
 * error `{ error: { code, message } }` or a validation error with per-field
 * `details`.
 */
export function getHackmdErrorDetail(body: unknown): { message: string | null; code: string | null } {
  if (!body || typeof body !== 'object') {
    return { message: null, code: null };
  }

  const { error, message, details, error_code: errorCode } = body as Record<string, unknown>;
  if (error && typeof error === 'object') {
    const quota = error as Record<string, unknown>;
    return { message: asNullableString(quota.message), code: asNullableString(quota.code) };
  }

  const fields = details && typeof details === 'object'
    ? Object.entries(details).flatMap(([field, detail]) => {
      const fieldMessage = detail && typeof detail === 'object' ? asNullableString((detail as { message?: unknown }).message) : null;
      return fieldMessage ? [`${field}: ${fieldMessage}`] : [];
    })
    : [];

  return {
    message: fields.length > 0 ? fields.join('; ') : asNullableString(error) ?? asNullableString(message),
    code: asNullableString(errorCode),
  };
}

export function getHackmdErrorMessage(status: number, statusText: string, body?: unknown) {
  if (status === 401) {
    return 'Your HackMD API token is invalid or expired.';
  }

  if (status === 403) {
    return 'Your HackMD API token does not have permission for this action.';
  }

  if (status >= 500) {
    return 'HackMD is having trouble right now. Please try again in a moment.';
  }

  const detail = getHackmdErrorDetail(body);
  const reason = detail.message && detail.message.length > MAX_ERROR_DETAIL_LENGTH
    ? `${detail.message.slice(0, MAX_ERROR_DETAIL_LENGTH)}…`
    : detail.message;

  if (status === 429) {
    if (detail.code === 'quota_exceeded') {
      return `Your HackMD workspace has reached its quota.${reason ? ` ${reason}` : ''}`;
    }

    return 'HackMD is rate limiting requests right now. Please try again in a moment.';
  }

  if (reason) {
    return `HackMD rejected the request: ${reason}`;
  }

  if (status === 413) {
    return 'The file is too large for HackMD.';
  }

  if (status === 415) {
    return 'HackMD does not accept this file type.';
  }

  return `HackMD returned ${status} ${statusText}.`;
}

async function readErrorBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** A path that leaves the HackMD API, such as one with `..`, would take the token with it. */
function toUrl(baseUrl: string, path: string) {
  const { origin, pathname, href } = new URL(`${baseUrl}${path}`);
  const isAsWritten = `${origin}${pathname}` === `${baseUrl}${path.split(/[?#]/)[0]}`;
  if (!path.startsWith('/') || !isAsWritten) throw new Error('This is not a path on the HackMD API.');
  return href;
}

export function createHackmdRequest(settings: HackmdRequestSettings): HackmdRequest {
  const options = {
    baseUrl: HACKMD_API_BASE_URL,
    timeoutMs: HACKMD_TIMEOUT_MS,
    fetcher: fetch,
    readAttempts: 3,
    readBudgetMs: HACKMD_READ_BUDGET_MS,
    uploadTimeoutMs: HACKMD_UPLOAD_TIMEOUT_MS,
    ...settings,
  };

  async function sendOnce<T>({ url, init: { method, body, ifNoneMatch, signal } }: Attempt): Promise<HackmdResponse<T>> {
    const token = await options.readToken();
    signal?.throwIfAborted();
    const isForm = body instanceof FormData;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), isForm ? options.uploadTimeoutMs : options.timeoutMs);

    try {
      const response = await options.fetcher(url, {
        method,
        body: body && !isForm ? JSON.stringify(body) : body as FormData | undefined,
        signal: AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
          ...(ifNoneMatch === undefined ? {} : { 'If-None-Match': ifNoneMatch }),
        },
      });

      const etag = response.headers.get('ETag');
      if (response.status === 304) {
        return { status: response.status, etag, data: undefined };
      }

      if (!response.ok) {
        const answer = await readErrorBody(response);
        throw Object.assign(new Error(getHackmdErrorMessage(response.status, response.statusText, answer)), {
          status: response.status,
          body: answer,
          retryable: [408, 429, 500, 502, 503, 504].includes(response.status),
          retryAfterMs: retryAfterMs(response.headers.get('Retry-After')),
        });
      }

      const text = response.status === 204 ? '' : await response.text();
      return { status: response.status, etag, data: text ? JSON.parse(text) as T : undefined };
    } catch (error) {
      signal?.throwIfAborted();
      if (controller.signal.aborted) {
        throw Object.assign(new Error('HackMD took too long to respond. Please try again.'), { retryable: true, timeout: true });
      }
      if (error instanceof TypeError) {
        throw Object.assign(new Error('Unable to reach HackMD. Check your connection and try again.'), { retryable: true });
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  /** The deadline includes attempts, response bodies and backoff. */
  async function sendWithRetries<T>(asked: Attempt): Promise<HackmdResponse<T>> {
    const budget = new AbortController();
    const deadline = Date.now() + options.readBudgetMs;
    const timer = setTimeout(() => budget.abort(new Error('HackMD took too long to respond. Please try again.')), options.readBudgetMs);
    const signal = AbortSignal.any([budget.signal, ...(asked.init.signal ? [asked.init.signal] : [])]);
    try {
      for (let attempt = 1; ; attempt += 1) {
        signal.throwIfAborted();
        try {
          return await sendOnce<T>({ url: asked.url, init: { ...asked.init, signal } });
        } catch (error) {
          signal.throwIfAborted();
          const failure = error as { retryable?: boolean; retryAfterMs?: number };
          if (!failure.retryable || attempt >= options.readAttempts) throw error;
          const delay = failure.retryAfterMs ?? 250 * 4 ** (attempt - 1);
          // Never retry earlier than the server requested just to fit our budget.
          if (Date.now() + delay >= deadline) throw error;
          await wait(delay, undefined, { signal }).catch(error => {
            signal.throwIfAborted();
            throw error;
          });
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // Only reads are sent again: HackMD can have made a change that it didn't answer to.
  return async (path, init = {}) => {
    const asked = { url: toUrl(options.baseUrl, path), init };
    return init.method && init.method !== 'GET' ? sendOnce(asked) : sendWithRetries(asked);
  };
}
