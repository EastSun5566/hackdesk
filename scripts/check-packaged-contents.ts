import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { access, constants, readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { APP_ICON_VARIANT_IDS } from '../src/lib/app-icons.ts';
import { WINDOWS_RUNTIME } from './dictation-engine-files.ts';

// Read archives with the same library/version as our installed packager.
const builderRequire = createRequire(import.meta.resolve('electron-builder'));
const packagerRequire = createRequire(builderRequire.resolve('app-builder-lib'));
const asar = packagerRequire('@electron/asar') as { listPackage(path: string): string[]; statFile(path: string, name: string, followLinks?: boolean): { files?: unknown; link?: string; size: number }; extractFile(path: string, name: string): Buffer };

export function inspectArchive(archive: string) {
  let payloadBytes = 0;
  let nodeModulesBytes = 0;
  const files: string[] = [];
  for (const path of asar.listPackage(archive)) {
    // ASAR's reader expects native separators, but reports use portable paths.
    const nativePath = path.replace(/^[/\\]/, '');
    const entry = asar.statFile(archive, nativePath, false);
    if ('files' in entry || 'link' in entry) continue;
    const name = nativePath.split(sep).join('/');
    payloadBytes += entry.size;
    if (name.split('/').includes('node_modules')) nodeModulesBytes += entry.size;
    files.push(name);
  }
  return { files, payloadBytes, nodeModulesBytes };
}

/**
 * `requireNativeHelpers` is for macOS packages: electron-builder only warns when a native
 * helper is missing, so the artifact itself is checked.
 */
/** Every icon the running app can switch to, and the macOS menu bar template. */
export const PACKAGED_APP_ICON_FILES = [
  ...APP_ICON_VARIANT_IDS.flatMap(id => [`${id}.png`, `${id}-square.png`]),
  'trayTemplate.png',
  'trayTemplate@2x.png',
];

/** The hackdesk command each platform ships in resources/bin (see build/bin). */
export function packagedCommandFiles(platform: NodeJS.Platform) {
  return platform === 'win32' ? ['bin/hackdesk.cmd', 'bin/hackdesk.ps1'] : ['bin/hackdesk'];
}

/** What speech recognition can't start without on Windows and Linux; the libraries for each processor come on top. */
export function packagedDictationEngineFiles(platform: NodeJS.Platform) {
  return ['koffi.node', ...(platform === 'win32'
    ? ['transcribe.dll', 'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', ...WINDOWS_RUNTIME]
    : ['libtranscribe.so', 'libggml.so', 'libggml-base.so'])];
}

export async function checkPackagedContents(resources: string, { requireNativeHelpers = false, platform = process.platform } = {}) {
  const archive = join(resources, 'app.asar');
  const contents = inspectArchive(archive);
  assert(!contents.files.some(name => name.split('/').includes('node_modules')), 'Packaged npm files duplicate bundled dependencies');
  for (const file of ['electron/dist/main.cjs', 'electron/dist/preload.cjs', 'electron/dist/quick-capture-preload.cjs', 'electron/dist/presentation-preload.cjs', 'electron/dist/plugin-host.cjs', 'electron/dist/plugin-thread.cjs', 'electron/dist/dictation-engine.cjs', 'dist/index.html', 'electron/dist/third-party/packages.json', 'LICENSE']) {
    assert(contents.files.includes(file), `Missing packaged file: ${file}`);
  }
  const notices = JSON.parse(asar.extractFile(archive, join('electron', 'dist', 'third-party', 'packages.json')).toString());
  assert(notices.length > 0, 'Third-party notices must not be empty');
  for (const pkg of notices) {
    for (const file of pkg.files) assert(contents.files.includes(`electron/dist/third-party/${file}`), `Missing license: ${file}`);
  }
  async function checkUnpacked(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    })) {
      assert(entry.name !== 'node_modules', 'Unpacked npm dependencies are not allowed');
      if (entry.isDirectory()) await checkUnpacked(join(directory, entry.name));
    }
  }
  await checkUnpacked(`${archive}.unpacked`);
  for (const name of PACKAGED_APP_ICON_FILES) {
    await access(join(resources, 'assets/app-icons', name)).catch(() => {
      throw new Error(`Missing packaged app icon: ${name}`);
    });
  }
  for (const name of packagedCommandFiles(platform)) {
    // On Windows, X_OK means only that the file exists.
    await access(join(resources, name), constants.X_OK).catch(() => {
      throw new Error(`Missing packaged command: ${name}`);
    });
  }
  const program = platform === 'win32' ? '.exe' : '';
  for (const name of [`esbuild/esbuild${program}`, `typescript/tsc${program}`]) {
    await access(join(resources, name), constants.X_OK).catch(() => {
      throw new Error(`Missing packaged plugin tool: ${name}`);
    });
  }
  for (const name of ['typescript/lib.esnext.d.ts', 'plugin-types/tsconfig.json', 'plugin-types/README.md']) {
    await access(join(resources, name)).catch(() => {
      throw new Error(`Missing packaged plugin tool: ${name}`);
    });
  }
  // macOS recognizes speech through the helper below.
  for (const name of platform === 'darwin' ? [] : packagedDictationEngineFiles(platform)) {
    await access(join(resources, 'native/dictation-engine', name)).catch(() => {
      throw new Error(`Missing packaged dictation engine file: ${name}`);
    });
  }
  if (requireNativeHelpers) {
    for (const name of ['native/hackdesk-speech', 'native/hackdesk-foundation-models']) {
      await access(join(resources, name), constants.X_OK).catch(() => {
        throw new Error(`Missing packaged native helper: ${name}`);
      });
    }
  }
  return { asarBytes: (await stat(archive)).size, payloadBytes: contents.payloadBytes, nodeModulesBytes: contents.nodeModulesBytes, files: contents.files.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(import.meta.dirname, '..');
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const folder = process.platform === 'darwin'
    ? join(process.arch === 'arm64' ? 'mac-arm64' : 'mac', `${pkg.productName}.app`, 'Contents', 'Resources')
    : join(process.platform === 'win32' ? 'win-unpacked' : process.arch === 'arm64' ? 'linux-arm64-unpacked' : 'linux-unpacked', 'resources');
  const resources = process.argv[2] ?? join(root, pkg.build.directories.output, folder);
  console.log('Packaged contents verified:', await checkPackagedContents(resources, { requireNativeHelpers: process.platform === 'darwin' }));
}
