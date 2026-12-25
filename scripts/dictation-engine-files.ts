import { copyFile, cp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'esbuild';

const root = resolve(import.meta.dirname, '..');

/** The builds of transcribe.cpp that HackDesk ships. macOS has a speech recognizer of its own. */
const NATIVE_PACKAGES: Record<string, string> = {
  'linux-x64': '@transcribe-cpp/linux-x64-cpu-vulkan',
  'linux-arm64': '@transcribe-cpp/linux-arm64-cpu-vulkan',
  'win32-x64': '@transcribe-cpp/win32-x64-cpu-vulkan',
};

/**
 * What the Windows builds need of the Visual C++ runtime, 14.40 or later. Many computers have none or an
 * older one, with which they crash, so it comes along: Windows looks beside a DLL's program first.
 */
export const WINDOWS_RUNTIME = ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll'];

function hasDictationEngine(target = `${process.platform}-${process.arch}`) {
  return target in NATIVE_PACKAGES;
}

/** The folders of the native packages, which only the packages that depend on them can resolve. */
function locate(target: string) {
  const fromEngine = createRequire(fileURLToPath(import.meta.resolve('transcribe-cpp')));
  const fromKoffi = createRequire(fromEngine.resolve('koffi'));
  return {
    native: dirname(fromEngine.resolve(`${NATIVE_PACKAGES[target]!}/package.json`)),
    koffiNative: dirname(fromKoffi.resolve(`@koromix/koffi-${target}/package.json`)),
  };
}

/**
 * Copies the speech recognizer's libraries for this computer to where electron-builder and a development
 * build look for them. The Vulkan backend stays behind: it is two thirds of the size, and depends on
 * graphics drivers that HackDesk can't test.
 */
export async function copyDictationEngine(output = join(root, 'build/native/dictation-engine')) {
  const target = `${process.platform}-${process.arch}`;
  await rm(output, { recursive: true, force: true });
  if (!hasDictationEngine(target)) return;
  const { native, koffiNative } = locate(target);
  await mkdir(output, { recursive: true });
  for (const name of await readdir(native)) {
    if (/\.(so|dll)$/.test(name) && !name.includes('vulkan')) await copyFile(join(native, name), join(output, name));
  }
  // ggml and the other code in these libraries, which the notices of the npm packages leave out.
  await cp(join(native, 'licenses'), join(output, 'licenses'), { recursive: true });
  await copyFile(join(koffiNative, target.replace('-', '_'), 'koffi.node'), join(output, 'koffi.node'));
  if (process.platform !== 'win32') return;
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  for (const name of WINDOWS_RUNTIME) await copyFile(join(system, name), join(output, name));
}

/**
 * Bundles transcribe-cpp and koffi, which look for files beside their own code. Their native parts come from
 * the folder above, which the engine process is given in TRANSCRIBE_LIBRARY and HACKDESK_KOFFI.
 */
export const dictationEnginePlugin: Plugin = {
  name: 'dictation-engine',
  setup(api) {
    api.onResolve({ filter: /^koffi$/ }, ({ resolveDir }) => ({ path: createRequire(join(resolveDir, 'x.js')).resolve('koffi') }));
    api.onLoad({ filter: /[\\/]koffi[\\/]src[\\/]koffi[\\/]src[\\/]static\.cjs$/ }, () => ({
      contents: "module.exports.loadStatic = () => require('node:module').createRequire(__filename)(process.env.HACKDESK_KOFFI);",
      loader: 'js',
    }));
    api.onLoad({ filter: /[\\/]transcribe-cpp[\\/]dist[\\/]version\.js$/ }, async ({ path }) => {
      const { version } = JSON.parse(await readFile(join(path, '../../package.json'), 'utf8')) as { version: string };
      const source = await readFile(path, 'utf8');
      const read = 'baseVersion(readPackageVersion())';
      if (!source.includes(read)) throw new Error('transcribe-cpp reads its version another way; update dictation-engine-files.ts.');
      return { contents: source.replace(read, JSON.stringify(version)), loader: 'js' };
    });
  },
};
