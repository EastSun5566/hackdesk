import type { Session } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { authorizeHackmdImages } from './hackmd-images';

type Listener = (details: { url: string; statusCode?: number }, respond: (response: object) => void) => void;

const getImageToken = vi.fn<(rejected?: string) => Promise<string>>();
const webRequest = { onBeforeRequest: vi.fn(), onHeadersReceived: vi.fn() };
const image = 'https://hackmd.io/_uploads/a.png';

const ask = (event: keyof typeof webRequest, details: Parameters<Listener>[0]) => (
  new Promise<object>(resolve => { (webRequest[event].mock.calls[0]![1] as Listener)(details, resolve); })
);

describe('images uploaded to HackMD', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authorizeHackmdImages({ webRequest } as unknown as Session, getImageToken);
  });

  it('sends the token with images from HackMD\'s upload address only', () => {
    for (const event of Object.values(webRequest)) {
      expect(event).toHaveBeenCalledWith({ urls: ['https://hackmd.io/_uploads/*'], types: ['image'] }, expect.any(Function));
    }
  });

  it('adds the token once, in place of any the note has', async () => {
    getImageToken.mockResolvedValue('new');
    expect(await ask('onBeforeRequest', { url: image })).toEqual({ redirectURL: `${image}?token=new` });
    expect(await ask('onBeforeRequest', { url: `${image}?token=old` })).toEqual({ redirectURL: `${image}?token=new` });
    expect(await ask('onBeforeRequest', { url: `${image}?token=new` })).toEqual({});
  });

  it('loads the image as it is when there is no token', async () => {
    getImageToken.mockRejectedValue(new Error('HackMD API token is not configured.'));
    expect(await ask('onBeforeRequest', { url: image })).toEqual({});
    expect(await ask('onHeadersReceived', { url: image, statusCode: 401 })).toEqual({});
  });

  it('tries again with a new token when HackMD rejects one', async () => {
    getImageToken.mockResolvedValue('new');
    expect(await ask('onHeadersReceived', { url: `${image}?token=old`, statusCode: 401 })).toEqual({
      statusLine: 'HTTP/1.1 307 Temporary Redirect',
      responseHeaders: { location: [`${image}?token=new`] },
    });
    expect(getImageToken).toHaveBeenCalledWith('old');
  });

  it('gives up when there is no newer token, or the token was not the problem', async () => {
    getImageToken.mockResolvedValue('new');
    expect(await ask('onHeadersReceived', { url: `${image}?token=new`, statusCode: 401 })).toEqual({});
    getImageToken.mockClear();
    for (const statusCode of [200, 302, 403, 404]) {
      expect(await ask('onHeadersReceived', { url: `${image}?token=old`, statusCode })).toEqual({});
    }
    expect(getImageToken).not.toHaveBeenCalled();
  });
});
