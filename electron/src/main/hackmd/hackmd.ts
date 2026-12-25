import { createHackmdAccount } from './account';
import { createHackmdCache } from './cache';
import { createHackmdImageToken } from './image-token';
import { createHackmdNotes } from './notes';
import { createHackmdRequest, type HackmdRequestSettings } from './request';

/** HackMD, as the signed-in account sees it. */
export function createHackmd(settings: HackmdRequestSettings) {
  const cache = createHackmdCache();
  const request = createHackmdRequest(settings);
  const imageToken = createHackmdImageToken(request);
  return {
    account: createHackmdAccount(settings, cache),
    notes: createHackmdNotes(request, cache),
    getImageToken: imageToken.get,
    /** Forgets every answer, as for another account. */
    clearCache() {
      cache.clear();
      imageToken.clear();
    },
    setDurableFallback: cache.setDurable,
  };
}

export type Hackmd = ReturnType<typeof createHackmd>;
