import type { HackmdRequest } from '../../../../src/core/plugin-main-api-proposed';
import { asString } from '../../../../src/lib/json-values';

/** A token this close to its end is replaced, so it doesn't stop working during a request. */
const MARGIN_MS = 60_000;
/** The least time between requests for a token, even when HackMD refuses one or rejects it. */
const INTERVAL_MS = 30_000;

type ImageToken = { token: string; expiresAt: number };

function mapImageToken(answer: { token?: unknown; expiresAt?: unknown } | undefined): ImageToken {
  const token = asString(answer?.token);
  if (!token || typeof answer?.expiresAt !== 'number') throw new Error('HackMD did not return an image token.');
  return { token, expiresAt: answer.expiresAt };
}

/** The short-lived token that loads any image uploaded to HackMD that the user can view. */
export function createHackmdImageToken(request: HackmdRequest) {
  /** The latest one asked for, which all images share. */
  let latest: { askedAt: number; result: Promise<ImageToken> } | null = null;

  return {
    /** Pass the token HackMD rejected to get a new one; right after a request the answer is the same token, or failure, again. */
    async get(rejected?: string): Promise<string> {
      const asked = latest;
      if (asked && Date.now() - asked.askedAt >= INTERVAL_MS) {
        const known = await asked.result.catch(() => null);
        const usable = known && known.token !== rejected && known.expiresAt - Date.now() > MARGIN_MS;
        // Another image may have asked for a new one meanwhile.
        if (!usable && latest === asked) latest = null;
      }

      latest ??= {
        askedAt: Date.now(),
        result: request<{ token?: unknown; expiresAt?: unknown }>('/image-token', { method: 'POST', body: { client: 'desktop' } })
          .then(({ data }) => mapImageToken(data)),
      };
      return (await latest.result).token;
    },
    clear() {
      latest = null;
    },
  };
}
