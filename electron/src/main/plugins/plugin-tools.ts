import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What HackDesk ships to build and check plugins with (`scripts/plugin-tools.ts` makes it). */
export type PluginTools = {
  /** esbuild's program. */
  esbuild: string;
  /** TypeScript's program. */
  typescript: string;
  /** The folder with the types a plugin's code can use, and with the guide. */
  types: string;
};

/** Where the packaged app has them, and a development build the ones `pnpm build` makes. */
export function locatePluginTools(app: { isPackaged: boolean; getAppPath: () => string }): PluginTools {
  const folder = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build', 'native');
  const extension = process.platform === 'win32' ? '.exe' : '';
  return {
    esbuild: join(folder, 'esbuild', `esbuild${extension}`),
    typescript: join(folder, 'typescript', `tsc${extension}`),
    types: join(folder, 'plugin-types'),
  };
}

const VERSION = 'version.txt';
const readVersion = (folder: string) => readFile(join(folder, VERSION), 'utf8').catch(() => null);

/**
 * Puts a copy of the types where the `tsconfig.json` of the user's plugins looks for them, for their code
 * editor. HackDesk itself reads the ones it ships.
 */
export async function copyPluginTypes(types: string, target: string) {
  const version = await readVersion(types);
  if (version === null) throw new Error(`The types for plugins are missing: ${types}`);
  if (version === await readVersion(target)) return;
  await rm(target, { recursive: true, force: true });
  // The version goes last, so a copy that was interrupted is made again.
  await cp(types, target, { recursive: true, filter: (source) => !source.endsWith(VERSION) });
  await writeFile(join(target, VERSION), version);
}
