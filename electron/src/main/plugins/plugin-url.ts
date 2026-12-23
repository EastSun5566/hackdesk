import { RENDERER_HOST, RENDERER_PROTOCOL } from '../renderer-url';

const PATH = /^\/plugins\/([a-z0-9-]+\.[a-z0-9-]+)\/([0-9a-f-]{36})\/(ui\.js|ui\.css)$/;

/** Where windows load a plugin's build from: the address HackDesk's own scripts have, which is all its pages may run. */
export function getPluginFileUrl(id: string, build: string, file: 'ui.js' | 'ui.css') {
  return `${RENDERER_PROTOCOL}://${RENDERER_HOST}/plugins/${id}/${build}/${file}`;
}

export function parsePluginFileUrl(url: string) {
  const { host, pathname } = new URL(url);
  const match = host === RENDERER_HOST ? PATH.exec(pathname) : null;
  return match && { id: match[1], build: match[2], file: match[3] };
}
