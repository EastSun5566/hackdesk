import type { ProposedMainApi } from '../../../../src/core/plugin-main-api-proposed';
import { createHackmdAccount } from './account';
import { createHackmdCache } from './cache';
import { createHackmdImageToken } from './image-token';
import { createHackmdRequest, type HackmdRequestSettings } from './request';

/** What HackDesk itself keeps of HackMD: signing in, the token, and what is there to read offline. */
export function createHackmd(settings: HackmdRequestSettings) {
  const { clear, setDurable, ...cache } = createHackmdCache();
  const request = createHackmdRequest(settings);
  const imageToken = createHackmdImageToken(request);
  const api: ProposedMainApi['hackmd'] = { request, cache };
  return {
    account: createHackmdAccount(settings, cache),
    /** For `hackdesk.hackmd`, which has the notes. */
    api,
    getImageToken: imageToken.get,
    /** Forgets every answer, as for another account. */
    clearCache() {
      clear();
      imageToken.clear();
    },
    setDurableFallback: setDurable,
  };
}

export type Hackmd = ReturnType<typeof createHackmd>;
