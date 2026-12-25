import { createHackmdAccount } from './account';
import { createHackmdCache } from './cache';
import { createHackmdNotes } from './notes';
import { createHackmdRequest, type HackmdRequestSettings } from './request';

/** HackMD, as the signed-in account sees it. */
export function createHackmd(settings: HackmdRequestSettings) {
  const cache = createHackmdCache();
  return {
    account: createHackmdAccount(settings, cache),
    notes: createHackmdNotes(createHackmdRequest(settings), cache),
    /** Forgets every answer, as for another account. */
    clearCache: cache.clear,
    setDurableFallback: cache.setDurable,
  };
}
