import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { MAX_AGENT_NOTE_LENGTH } from '../../../../src/lib/agent-bridge';
import {
  createAgentBridgeToken,
  removeAgentBridgeCredentials,
  removeLeftoverAgentBridgeCredentials,
  writeAgentBridgeCredentials,
} from './credentials';
import { handleAgentBridgeRequest, type AgentBridgeDependencies } from './router';

type RunningBridge = { server: Server; port: number; token: string };

/** Enough for a proposal's two longest texts, in UTF-8, with room for the JSON around them. */
const MAX_BODY_BYTES = 8 * MAX_AGENT_NOTE_LENGTH + 1024;

/** The body as text, or null once it passes the limit; the rest is drained, not kept. */
function readBody(request: IncomingMessage) {
  return new Promise<string | null>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    request.on('end', () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

/**
 * HackDesk's local API for coding agents. It listens only on 127.0.0.1, on a port the system picks,
 * and only while the setting is on; each start writes a new token to the credentials file, and
 * stopping closes every connection and removes that file.
 */
export function createAgentBridge({ credentialsPath, log, ...dependencies }: AgentBridgeDependencies & {
  credentialsPath: string;
  log: (message: string, error?: unknown) => void;
}) {
  let running: RunningBridge | null = null;
  let disposed = false;
  // Starts and stops run one at a time, in the order the setting changed.
  let transition = Promise.resolve();

  async function start() {
    if (running || disposed) return;
    const token = createAgentBridgeToken();
    let port = 0;
    const server = createServer((request, response) => {
      const send = ({ status, body }: { status: number; body: unknown }) => {
        response.writeHead(status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        response.end(JSON.stringify(body));
      };
      void readBody(request).then((body) => {
        if (body === null) {
          send({ status: 413, body: { error: { code: 'too_large', message: 'The request body is too large.' } } });
          return;
        }
        return handleAgentBridgeRequest({
          method: request.method ?? 'GET',
          url: request.url ?? '/',
          headers: request.headers,
          body,
        }, { port, token }, dependencies).then(send);
      }).catch((error: unknown) => {
        log('Agent bridge: request failed.', error);
        if (!response.headersSent) send({ status: 500, body: { error: { code: 'failed', message: 'HackDesk could not answer.' } } });
        else response.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    port = (server.address() as AddressInfo).port;
    try {
      await writeAgentBridgeCredentials(credentialsPath, { version: 1, port, token, pid: process.pid });
    } catch (error) {
      server.close();
      throw error;
    }
    running = { server, port, token };
    // The app quit while this start was still under way.
    if (disposed) {
      stopNow();
      return;
    }
    log(`Agent bridge: listening on 127.0.0.1:${port}.`);
  }

  function stopNow() {
    if (!running) {
      // Not running here, so a file is left from a run that did not quit cleanly, or is another
      // instance's.
      try {
        removeLeftoverAgentBridgeCredentials(credentialsPath);
      } catch (error) {
        log('Agent bridge: could not remove old credentials.', error);
      }
      return;
    }
    const { server, token } = running;
    running = null;
    removeAgentBridgeCredentials(credentialsPath, token);
    server.close();
    server.closeAllConnections();
    log('Agent bridge: stopped.');
  }

  return {
    /** Starts or stops the bridge to match the setting; resolves once it has. */
    setEnabled(enabled: boolean) {
      transition = transition
        .then(() => (enabled ? start() : stopNow()))
        .catch(error => log('Agent bridge: could not start.', error));
      return transition;
    },
    /** Stops and starts again with a new token, when it is running. */
    restart() {
      transition = transition
        .then(async () => {
          if (!running) return;
          stopNow();
          await start();
        })
        .catch(error => log('Agent bridge: could not start.', error));
      return transition;
    },
    /** Resolves once every start and stop asked for so far has happened. */
    settled() {
      return transition;
    },
    /** The port it listens on, or null while it is off. */
    getPort() {
      return running?.port ?? null;
    },
    /** Stops at once, for quitting; a start still under way stops as soon as it finishes. */
    dispose() {
      disposed = true;
      stopNow();
    },
  };
}
