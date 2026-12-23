import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { BuildFailure, BuildOptions, Message, Plugin, SameShape } from 'esbuild';

import { parsePluginManifest, type PluginManifest } from '../../../../src/core/plugin-manifest';
import { PLUGIN_CONSOLES_KEY, PROVIDED_PACKAGES, PROVIDED_PACKAGES_KEY, type ProvidedPackage } from '../../../../src/lib/user-plugins';

export type BuiltPlugin = {
  manifest: PluginManifest;
  code: string;
  styles: string | null;
  packages: ProvidedPackage[];
  /** A hash of each file it was built from, by its path in the plugin's folder. */
  inputs: Record<string, string>;
};

const MANIFEST = 'plugin.json';
const ENTRIES = ['ui.tsx', 'ui.ts'];
const MAX_MESSAGES = 5;
const CONSOLE = 'hackdesk:console';

const providedPackages: ReadonlySet<string> = new Set(PROVIDED_PACKAGES);

function hash(contents: Uint8Array) {
  return createHash('sha256').update(contents).digest('hex');
}

/** The file a plugin's code starts in, in its folder. */
export function findEntry(root: string) {
  const entry = ENTRIES.find((name) => existsSync(join(root, name)));
  if (!entry) throw new Error('It has no ui.tsx or ui.ts.');
  return entry;
}

/** esbuild's API is bundled with HackDesk, so it has to be told where its program is before it loads. */
async function loadEsbuild(program?: string) {
  if (!program) return import('esbuild');
  process.env.ESBUILD_BINARY_PATH = program;
  try {
    return await import('esbuild');
  } finally {
    delete process.env.ESBUILD_BINARY_PATH;
  }
}

let lastBuild: Promise<unknown> = Promise.resolve();

/**
 * Runs one build at a time. esbuild's program would wait for the next one until HackDesk quits, so it is
 * stopped after each, and that would end the others.
 */
function runAlone<Options extends BuildOptions>(program: string | undefined, options: SameShape<BuildOptions, Options>) {
  const result = lastBuild.then(async () => {
    const { build, stop } = await loadEsbuild(program);
    return build<Options>(options).finally(() => { void stop(); });
  });
  lastBuild = result.catch(() => undefined);
  return result;
}

/** Reads and checks the `plugin.json` in a plugin's folder. The error says what to fix. */
export async function readPluginManifest(folder: string, id: string): Promise<PluginManifest> {
  let text: string;
  try {
    text = await readFile(join(folder, MANIFEST), 'utf8');
  } catch (error) {
    throw new Error((error as NodeJS.ErrnoException).code === 'ENOENT'
      ? `${MANIFEST} is missing.`
      : `${MANIFEST} can't be read: ${(error as Error).message}`);
  }
  try {
    const manifest = parsePluginManifest(JSON.parse(text), { builtIn: false });
    if (manifest.id !== id) throw new Error(`id: ${manifest.id} must match its folder, ${id}.`);
    return manifest;
  } catch (error) {
    throw new Error(`${MANIFEST}: ${(error as Error).message}`);
  }
}

function describe({ text, location }: Message) {
  const hint = /^Could not resolve "[^./]/.test(text) ? ' Install it in the plugin’s folder.' : '';
  // esbuild counts columns from 0, editors from 1.
  return `${location ? `${location.file}:${location.line}:${location.column + 1} ` : ''}${text}${text.endsWith('.') || !hint ? '' : '.'}${hint}`;
}

/** Gives the plugin the packages of the window it runs in. */
function providePackages(used: Set<ProvidedPackage>): Plugin {
  return {
    name: 'hackdesk-packages',
    setup(api) {
      api.onResolve({ filter: /^[@a-z]/ }, ({ path }) => {
        if (!providedPackages.has(path)) return undefined;
        used.add(path as ProvidedPackage);
        return { path, namespace: 'hackdesk' };
      });
      api.onLoad({ filter: /.*/, namespace: 'hackdesk' }, ({ path }) => ({
        contents: `module.exports = globalThis[${JSON.stringify(PROVIDED_PACKAGES_KEY)}][${JSON.stringify(path)}];`,
        loader: 'js',
      }));
    },
  };
}

/** Makes `console` in the plugin's code its own, which keeps a log. */
function provideConsole(id: string): Plugin {
  return {
    name: CONSOLE,
    setup(api) {
      api.onResolve({ filter: /^hackdesk:console$/ }, ({ path }) => ({ path, namespace: CONSOLE }));
      api.onLoad({ filter: /.*/, namespace: CONSOLE }, () => ({
        // Pure, so that it is left out when nothing uses it.
        contents: `export const console = /* @__PURE__ */ globalThis[${JSON.stringify(PLUGIN_CONSOLES_KEY)}](${JSON.stringify(id)});`,
        loader: 'js',
      }));
    },
  };
}

/**
 * Bundles the plugin in `folder` into one script, and one stylesheet when it has styles. Nothing of the
 * plugin runs here. Throws an error with a line such as `ui.tsx:14:9 Expected ";"` for each mistake.
 */
export async function buildPlugin(folder: string, id: string, { esbuildPath }: { esbuildPath?: string } = {}): Promise<BuiltPlugin> {
  const manifest = await readPluginManifest(folder, id);
  // A plugin's folder can be a link to where its author keeps it; esbuild names files by their real path.
  const root = await realpath(folder);
  const entry = findEntry(root);

  const packages = new Set<ProvidedPackage>();
  const result = await runAlone(esbuildPath, {
    absWorkingDir: root,
    entryPoints: [entry],
    outfile: 'ui.js',
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
    target: 'esnext',
    charset: 'utf8',
    sourcemap: 'inline',
    jsx: 'automatic',
    // Only for the author's editor: every plugin is built in the same way, whatever its tsconfig.json says.
    tsconfigRaw: {},
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.gif': 'dataurl', '.jpg': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'dataurl', '.woff2': 'dataurl' },
    logLevel: 'silent',
    inject: [CONSOLE],
    plugins: [providePackages(packages), provideConsole(id)],
  }).catch((error: BuildFailure) => {
    if (!error.errors?.length) throw error;
    const lines = error.errors.slice(0, MAX_MESSAGES).map(describe);
    if (error.errors.length > MAX_MESSAGES) lines.push(`…and ${error.errors.length - MAX_MESSAGES} more.`);
    throw new Error(lines.join('\n'));
  });

  const output = (extension: string) => result.outputFiles.find(({ path }) => path.endsWith(extension))?.text ?? null;
  const inputs = await Promise.all([MANIFEST, ...Object.keys(result.metafile.inputs)].map(async (path) => {
    const contents = await readFile(join(root, path)).catch(() => null);
    // Some inputs are not files, such as HackDesk's packages.
    return contents ? [[path, hash(contents)] as const] : [];
  }));
  return {
    manifest,
    code: output('.js')!,
    styles: output('.css'),
    packages: [...packages].sort(),
    inputs: Object.fromEntries(inputs.flat()),
  };
}

/** Whether a file the plugin was built from is now different or gone. */
export async function hasChanged(folder: string, inputs: BuiltPlugin['inputs']) {
  const root = await realpath(folder);
  const same = await Promise.all(Object.entries(inputs).map(async ([path, before]) => (
    readFile(join(root, path)).then((contents) => hash(contents) === before, () => false)
  )));
  return same.includes(false);
}
