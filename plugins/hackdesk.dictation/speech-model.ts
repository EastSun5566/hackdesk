import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';

/** Qwen3-ASR 0.6B (Apache 2.0) as 8-bit GGUF, at a fixed revision. */
const QWEN3_ASR = {
  file: 'Qwen3-ASR-0.6B-Q8_0.gguf',
  url: 'https://huggingface.co/handy-computer/Qwen3-ASR-0.6B-gguf/resolve/e4e16599b900eb0cb36e524514756bb92eb092b7/Qwen3-ASR-0.6B-Q8_0.gguf',
  bytes: 850_423_456,
  sha256: 'f081b2d5e23bd669d92cc331d722a8a0681943b8e6f34b48996fd5c319b5acd8',
};

/** Left free on the disk after a download. */
const SPARE_BYTES = 200_000_000;
/** A download that gets nothing for this long has failed; the next one goes on from there. */
const STALL_MS = 30_000;

export type SpeechModel = ReturnType<typeof createSpeechModel>;

async function sizeOf(path: string) {
  return stat(path).then(file => file.size, () => 0);
}

async function sha256(path: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The speech recognition model on this computer: downloaded when asked for, and deleted when asked to. */
export function createSpeechModel({ folder, override = null, fetch, source = QWEN3_ASR, stallMs = STALL_MS }: {
  folder: string;
  /** A stand-in for tests and development, always installed. */
  override?: string | null;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  source?: typeof QWEN3_ASR;
  stallMs?: number;
}) {
  const path = join(folder, source.file);
  const partial = `${path}.partial`;
  let downloading = false;

  async function receive(signal: AbortSignal, onProgress: (fraction: number) => void) {
    let received = await sizeOf(partial);
    if (received > source.bytes) {
      await rm(partial, { force: true });
      received = 0;
    }
    if (received === source.bytes) return;

    const disk = await statfs(folder);
    if (disk.bavail * disk.bsize < source.bytes - received + SPARE_BYTES) {
      throw new Error('There is not enough free disk space for the speech model.');
    }
    const stalled = new AbortController();
    let timer = setTimeout(() => stalled.abort(), stallMs);
    const isAlive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), stallMs);
    };
    try {
      const response = await fetch(source.url, {
        signal: AbortSignal.any([signal, stalled.signal]),
        headers: received ? { range: `bytes=${received}-` } : {},
      });
      if (!response.ok || !response.body) throw new Error(`The speech model could not be downloaded (HTTP ${response.status}).`);
      // A server that ignores the range sends the whole file.
      if (response.status !== 206) received = 0;
      const file = await open(partial, received ? 'a' : 'w');
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          isAlive();
          await file.write(chunk);
          received += chunk.length;
          if (received > source.bytes) break;
          onProgress(received / source.bytes);
        }
      } finally {
        await file.close();
      }
    } catch (error) {
      if (stalled.signal.aborted) throw new Error('The download stopped. Check your connection, then download again to go on from there.', { cause: error });
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (received < source.bytes) throw new Error('The download ended early. Download again to go on from there.');
  }

  return {
    bytes: source.bytes,

    /** Where the model is, or null when it isn't installed. */
    async getPath(): Promise<string | null> {
      if (override) return override;
      return (await sizeOf(path)) === source.bytes ? path : null;
    },

    /** Resolves true once installed, or false when cancelled. What was downloaded by then is kept. */
    async install(signal: AbortSignal, onProgress: (fraction: number) => void): Promise<boolean> {
      if (await this.getPath()) return true;
      if (downloading) throw new Error('The speech model is already being downloaded.');
      downloading = true;
      let shown = -1;
      try {
        await mkdir(folder, { recursive: true });
        await receive(signal, (fraction) => {
          const percent = Math.floor(fraction * 100);
          if (percent !== shown) onProgress(fraction);
          shown = percent;
        });
        if (await sha256(partial, signal) !== source.sha256) {
          await rm(partial, { force: true });
          throw new Error('The downloaded speech model is damaged. Download it again.');
        }
        await rename(partial, path);
        return true;
      } catch (error) {
        if (signal.aborted) return false;
        throw error;
      } finally {
        downloading = false;
      }
    },

    async remove() {
      if (downloading) throw new Error('Cancel the download first.');
      await Promise.all([path, partial].map(file => rm(file, { force: true })));
    },
  };
}
