import { net, protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { getDevServerRendererUrl, RENDERER_PROTOCOL, resolveRendererFile } from './renderer-url';
import type { WorkspaceProvider } from '../../../src/core/plugin-main-api-proposed';
import { LOCAL_IMAGE_HOST, parseLocalImageRequest } from '../../../src/lib/local-image';
import { parsePluginFileUrl } from './plugins/plugin-url';

protocol.registerSchemesAsPrivileged([
  {
    scheme: RENDERER_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      // For plugins in a window that Vite's development server serves.
      corsEnabled: true,
    },
  },
]);

let protocolRegistered = false;

type ReadImage = WorkspaceProvider['readImage'];

async function serveLocalImage(request: Request, readImage: ReadImage) {
  const headers = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
  };
  try {
    const destination = request.headers.get('sec-fetch-dest');
    if (request.method !== 'GET' || (destination && destination !== 'image')) throw new Error('Images only.');
    const { vaultId, noteId, relativePath, src } = parseLocalImageRequest(request.url);
    const { bytes, mimeType } = await readImage({ workspace: vaultId, id: noteId, path: relativePath, link: src });
    return new Response(bytes, { headers: { ...headers, 'content-type': mimeType } });
  } catch {
    // Do not expose filesystem paths or settings through an image error response.
    return new Response('Image unavailable.', { status: 404, headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' } });
  }
}

/** The code or styles of a plugin the user turned on. */
async function servePluginFile(path: string) {
  const devServerUrl = getDevServerRendererUrl();
  try {
    return new Response(await readFile(path), {
      headers: {
        'content-type': `${path.endsWith('.css') ? 'text/css' : 'text/javascript'}; charset=utf-8`,
        'x-content-type-options': 'nosniff',
        ...(devServerUrl ? { 'access-control-allow-origin': new URL(devServerUrl).origin } : {}),
      },
    });
  } catch {
    return new Response('Plugin unavailable.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}

type PluginFile = NonNullable<ReturnType<typeof parsePluginFileUrl>>;

export function registerRendererProtocol({ getPluginFile, readImage }: { getPluginFile: (file: PluginFile) => string; readImage: ReadImage }) {
  if (protocolRegistered) {
    return;
  }

  protocolRegistered = true;
  protocol.handle(RENDERER_PROTOCOL, (request) => {
    try {
      if (new URL(request.url).hostname === LOCAL_IMAGE_HOST) return serveLocalImage(request, readImage);
      const pluginFile = parsePluginFileUrl(request.url);
      if (pluginFile) return servePluginFile(getPluginFile(pluginFile));
      const filePath = resolveRendererFile(request.url);
      return net.fetch(pathToFileURL(filePath).toString()).then(async (response) => {
        const headers = new Headers(response.headers);
        headers.set(
          'content-security-policy',
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: hackdesk://vault-image; font-src 'self' data:; connect-src 'self' https://api.hackmd.io; object-src 'none'; base-uri 'none'; form-action 'none'",
        );
        return new Response(await response.arrayBuffer(), {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Blocked renderer request.';
      return new Response(message, {
        status: 400,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
  });
}
