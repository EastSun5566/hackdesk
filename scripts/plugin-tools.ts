import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const requireHere = createRequire(import.meta.url);
const executable = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name);

/** The folder of the package with a tool's program for this computer. A release is packaged on the architecture it is for. */
function platformPackage(tool: string, scope: string) {
  const fromTool = createRequire(requireHere.resolve(`${tool}/package.json`));
  return dirname(fromTool.resolve(`${scope}${process.platform}-${process.arch}/package.json`));
}

async function copyProgram(source: string, target: string) {
  // A running HackDesk may be using it, and then it can't be replaced.
  const current = await readFile(target).catch(() => null);
  if (current?.equals(await readFile(source))) return;
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
}

async function copyDeclarations(from: string, to: string) {
  for (const name of await readdir(from, { recursive: true })) {
    // Older versions of TypeScript read those in a folder such as `ts5.0`.
    if (!/\.d\.[cm]?ts$/.test(name) || /(^|[\\/])(node_modules|ts\d[^\\/]*)[\\/]/.test(name)) continue;
    await mkdir(dirname(join(to, name)), { recursive: true });
    await copyFile(join(from, name), join(to, name));
  }
}

async function copyEsbuild(output: string) {
  const folder = platformPackage('esbuild', '@esbuild/');
  await copyProgram(join(folder, process.platform === 'win32' ? '' : 'bin', executable('esbuild')), join(output, 'esbuild', executable('esbuild')));
}

/** TypeScript's program needs the types of the language and the browser beside it. */
async function copyTypeScript(output: string) {
  const folder = join(platformPackage('typescript', '@typescript/typescript-'), 'lib');
  const target = join(output, 'typescript');
  await copyProgram(join(folder, executable('tsc')), join(target, executable('tsc')));
  await copyDeclarations(folder, target);
}

/** The packages whose types a plugin sees. Those they need themselves come with them. */
const TYPED_PACKAGES = [
  '@types/node',
  '@types/react',
  '@types/react-dom',
  '@codemirror/autocomplete',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/highlight',
];

/** Extends `tsconfig.json` in a plugin's folder, for the author's editor. HackDesk checks with it as well. */
const TSCONFIG = {
  compilerOptions: {
    target: 'esnext',
    lib: ['esnext', 'dom', 'dom.iterable'],
    module: 'esnext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    // For `main.ts`. HackDesk checks `ui.tsx` without them.
    types: ['node'],
    typeRoots: ['./packages'],
    paths: {
      '@hackdesk/plugin': ['./hackdesk/src/core/plugin-api.d.ts'],
      '@hackdesk/plugin/main': ['./hackdesk/src/core/plugin-main-api.d.ts'],
      '@hackdesk/plugin/editor': ['./hackdesk/plugins/hackdesk.editor/api.d.ts'],
      // A package that is not here comes from the plugin's own `node_modules`.
      '*': ['./packages/*'],
    },
  },
};

/** What HackDesk's build makes of a file a plugin imports, besides code. */
const ASSETS = [
  "declare module '*.css';",
  ...['gif', 'jpg', 'png', 'svg', 'webp', 'woff2'].map((extension) => `declare module '*.${extension}' { const url: string; export default url; }`),
].join('\n');

/** Writes the types of `@hackdesk/plugin`, with no more of HackDesk than they refer to. */
async function emitApiTypes(typescript: string, target: string) {
  const work = await mkdtemp(join(tmpdir(), 'hackdesk-plugin-types-'));
  try {
    const config = join(work, 'tsconfig.json');
    await writeFile(config, JSON.stringify({
      extends: join(root, 'tsconfig.json'),
      compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: root, outDir: target, types: [], typeRoots: [join(root, 'node_modules/@types')] },
      files: [join(root, 'src/core/plugin-api.ts'), join(root, 'src/core/plugin-main-api.ts'), join(root, 'plugins/hackdesk.editor/api.ts')],
      include: [],
    }));
    execFileSync(typescript, ['-p', config], { stdio: 'inherit' });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  for (const name of await readdir(target, { recursive: true })) {
    if (!name.endsWith('.d.ts')) continue;
    const file = join(target, name);
    const text = await readFile(file, 'utf8');
    const source = relative(dirname(file), join(target, 'src')).replaceAll('\\', '/');
    await writeFile(file, text.replace(/(from |import\()(['"])@\//g, `$1$2${source}/`));
  }
  const api = join(target, 'src/core/plugin-api.d.ts');
  await writeFile(join(target, 'assets.d.ts'), `${ASSETS}\n`);
  await writeFile(api, `/// <reference path="../../assets.d.ts" />\n${await readFile(api, 'utf8')}`);
}

async function copyPackageTypes(target: string) {
  const done = new Set<string>();
  const copy = async (name: string, from: NodeJS.Require) => {
    if (done.has(name)) return;
    done.add(name);
    const file = await realpath(from.resolve.paths(name)!.map((folder) => join(folder, name, 'package.json')).find((path) => existsSync(path))!);
    const { version, types, typings, dependencies = {} } = JSON.parse(await readFile(file, 'utf8')) as {
      version: string; types?: string; typings?: string; dependencies?: Record<string, string>;
    };
    const folder = join(target, name.replace(/^@types\//, ''));
    await copyDeclarations(dirname(file), folder);
    await writeFile(join(folder, 'package.json'), `${JSON.stringify({ name, version, types: types ?? typings ?? 'dist/index.d.ts' }, null, 2)}\n`);
    for (const needed of Object.keys(dependencies)) await copy(needed, createRequire(file));
  };
  for (const name of TYPED_PACKAGES) await copy(name, requireHere);
}

/** The folder with all the types a plugin's code can use, a `tsconfig.json` that finds them, and the guide. */
async function buildPluginTypes(output: string) {
  const target = join(output, 'plugin-types');
  await rm(target, { recursive: true, force: true });
  await emitApiTypes(join(output, 'typescript', executable('tsc')), join(target, 'hackdesk'));
  await copyPackageTypes(join(target, 'packages'));
  await writeFile(join(target, 'tsconfig.json'), `${JSON.stringify(TSCONFIG, null, 2)}\n`);
  await copyFile(join(root, 'docs/plugin-api.md'), join(target, 'README.md'));
  // HackDesk keeps a copy for the user's editor, and replaces it when this is another one.
  const hash = createHash('sha256');
  for (const name of (await readdir(target, { recursive: true })).sort()) {
    const contents = await readFile(join(target, name)).catch(() => null);
    if (contents) hash.update(name).update(contents);
  }
  await writeFile(join(target, 'version.txt'), `${hash.digest('hex')}\n`);
}

/**
 * Makes what the app builds and checks the user's plugins with. `output` is where electron-builder and a
 * development build look for it.
 */
export async function buildPluginTools(output = join(root, 'build/native')) {
  await Promise.all([copyEsbuild(output), copyTypeScript(output).then(() => buildPluginTypes(output))]);
}
