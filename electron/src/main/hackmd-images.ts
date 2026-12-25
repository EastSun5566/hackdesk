import type { Session } from 'electron';

/** HackMD serves uploads from this host only, not from the API's. */
const UPLOADED_IMAGES: Electron.WebRequestFilter = { urls: ['https://hackmd.io/_uploads/*'], types: ['image'] };

function withToken(imageUrl: string, token: string) {
  const url = new URL(imageUrl);
  url.searchParams.set('token', token);
  return url.href;
}

/**
 * Loads images uploaded to private HackMD notes, wherever a window shows them: the editor, slides
 * or a plugin's view. An `<img>` can't send the API token, so HackMD takes an image token in the
 * address. It is added here, on the way to the network, so that pages never see it.
 */
export function authorizeHackmdImages({ webRequest }: Session, getImageToken: (rejected?: string) => Promise<string>) {
  // Without a token, such as with no account connected, public images still load.
  const tokenOrNull = (rejected?: string) => getImageToken(rejected).catch(() => null);

  webRequest.onBeforeRequest(UPLOADED_IMAGES, ({ url }, respond) => {
    void tokenOrNull().then((token) => {
      const isAuthorized = new URL(url).searchParams.get('token') === token;
      respond(token && !isAuthorized ? { redirectURL: withToken(url, token) } : {});
    });
  });

  webRequest.onHeadersReceived(UPLOADED_IMAGES, ({ url, statusCode }, respond) => {
    const rejected = new URL(url).searchParams.get('token');
    if (statusCode !== 401 || !rejected) {
      respond({});
      return;
    }
    void tokenOrNull(rejected).then((token) => {
      respond(token && token !== rejected
        ? { statusLine: 'HTTP/1.1 307 Temporary Redirect', responseHeaders: { location: [withToken(url, token)] } }
        : {});
    });
  });
}
