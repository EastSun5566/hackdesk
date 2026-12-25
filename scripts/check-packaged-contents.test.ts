import { createRequire } from 'node:module';
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkPackagedContents, PACKAGED_APP_ICON_FILES, packagedCommandFiles, packagedDictationEngineFiles } from './check-packaged-contents';

const packagerRequire = createRequire(createRequire(import.meta.resolve('electron-builder')).resolve('app-builder-lib'));
const { createPackage, getRawHeader } = packagerRequire('@electron/asar') as {
  createPackage(source: string, destination: string): Promise<void>;
  getRawHeader(archive: string): { headerSize: number };
};
const temporary: string[] = [];
afterEach(async () => { await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

const program = process.platform === 'win32' ? '.exe' : '';
const PLUGIN_TOOLS = [
  `esbuild/esbuild${program}`, `typescript/tsc${program}`, 'typescript/lib.esnext.d.ts', 'plugin-types/tsconfig.json', 'plugin-types/README.md',
];

async function fixture(extra: Record<string, string> = {}, omit?: string) {
  const root = await mkdtemp(join(tmpdir(), 'hackdesk-asar-'));
  temporary.push(root);
  const source = join(root, 'source');
  const resources = join(root, 'resources');
  const files = {
    'electron/dist/main.cjs': 'main', 'electron/dist/preload.cjs': 'preload',
    'electron/dist/quick-capture-preload.cjs': 'quick', 'electron/dist/presentation-preload.cjs': 'present',
    'electron/dist/plugin-host.cjs': 'host', 'electron/dist/plugin-thread.cjs': 'thread',
    'electron/dist/dictation-engine.cjs': 'engine',
    'dist/index.html': '<html></html>',
    'electron/dist/third-party/packages.json': JSON.stringify([{ name: 'example', version: '1', files: ['example/LICENSE'] }]),
    'electron/dist/third-party/example/LICENSE': 'Original license', LICENSE: 'Project license', ...extra,
  };
  let payloadBytes = 0;
  for (const [name, value] of Object.entries(files)) {
    if (name === omit) continue;
    payloadBytes += Buffer.byteLength(value);
    await mkdir(dirname(join(source, name)), { recursive: true });
    await writeFile(join(source, name), value);
  }
  await mkdir(join(resources, 'assets/app-icons'), { recursive: true });
  for (const name of PACKAGED_APP_ICON_FILES) await writeFile(join(resources, 'assets/app-icons', name), 'icon');
  await mkdir(join(resources, 'bin'));
  for (const name of packagedCommandFiles(process.platform)) await writeFile(join(resources, name), '#!/bin/sh\n', { mode: 0o755 });
  for (const name of PLUGIN_TOOLS) {
    await mkdir(dirname(join(resources, name)), { recursive: true });
    await writeFile(join(resources, name), '', { mode: 0o755 });
  }
  await mkdir(join(resources, 'native/dictation-engine'), { recursive: true });
  for (const platform of ['win32', 'linux'] as const) {
    for (const name of packagedDictationEngineFiles(platform)) await writeFile(join(resources, 'native/dictation-engine', name), '');
  }
  const archive = join(resources, 'app.asar');
  await createPackage(source, archive);
  // createPackage resolves before its write stream flushes, so wait for the whole archive.
  const size = 8 + getRawHeader(archive).headerSize + payloadBytes;
  for (let attempt = 0; attempt < 200 && (await stat(archive)).size < size; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return resources;
}

it('reads a real ASAR and verifies bundles, renderer, icon and licenses', async () => {
  const result = await checkPackagedContents(await fixture());
  expect(result.files).toBe(11);
  expect(result.nodeModulesBytes).toBe(0);
  expect(result.asarBytes).toBeGreaterThan(result.payloadBytes);
});
it('requires every runtime app icon', async () => {
  const resources = await fixture();
  await rm(join(resources, 'assets/app-icons/nightly-square.png'));
  await expect(checkPackagedContents(resources)).rejects.toThrow('Missing packaged app icon: nightly-square.png');
});
it('requires the hackdesk command, executable where that means something', async () => {
  const resources = await fixture();
  await rm(join(resources, 'bin/hackdesk.cmd'), { force: true });
  await expect(checkPackagedContents(resources, { platform: 'win32' })).rejects.toThrow('Missing packaged command: bin/hackdesk.cmd');
  if (process.platform !== 'win32') {
    await chmod(join(resources, 'bin/hackdesk'), 0o644);
    await expect(checkPackagedContents(resources, { platform: 'darwin' })).rejects.toThrow('Missing packaged command: bin/hackdesk');
  }
});
it.each(PLUGIN_TOOLS)('requires what plugins are built and checked with: %s', async (name) => {
  const resources = await fixture();
  if (process.platform !== 'win32' && !name.includes('.')) {
    await chmod(join(resources, name), 0o644);
    await expect(checkPackagedContents(resources)).rejects.toThrow(`Missing packaged plugin tool: ${name}`);
  }
  await rm(join(resources, name));
  await expect(checkPackagedContents(resources)).rejects.toThrow(`Missing packaged plugin tool: ${name}`);
});
it('requires every executable native helper when asked to', async () => {
  const resources = await fixture();
  await mkdir(join(resources, 'native'));
  for (const name of ['native/hackdesk-speech', 'native/hackdesk-foundation-models']) {
    await expect(checkPackagedContents(resources, { requireNativeHelpers: true })).rejects.toThrow(`Missing packaged native helper: ${name}`);
    await writeFile(join(resources, name), '#!/bin/sh\n', { mode: 0o755 });
  }
  await expect(checkPackagedContents(resources, { requireNativeHelpers: true })).resolves.toMatchObject({ files: expect.any(Number) });
});
it.each([['win32', 'vcruntime140.dll'], ['linux', 'libtranscribe.so']] as const)('requires the dictation engine on %s, and not on macOS', async (platform, name) => {
  const resources = await fixture();
  // What the other platforms need, so that only the engine is missing.
  for (const file of ['bin/hackdesk.cmd', 'bin/hackdesk.ps1', 'bin/hackdesk', 'esbuild/esbuild.exe', 'typescript/tsc.exe', 'esbuild/esbuild', 'typescript/tsc']) {
    await writeFile(join(resources, file), '', { mode: 0o755 });
  }
  await rm(join(resources, 'native/dictation-engine', name));
  await expect(checkPackagedContents(resources, { platform })).rejects.toThrow(`Missing packaged dictation engine file: ${name}`);
  await expect(checkPackagedContents(resources, { platform: 'darwin' })).resolves.toBeDefined();
});

it('rejects copied npm files even when all bundles exist', async () => {
  await expect(checkPackagedContents(await fixture({ 'node_modules/example/index.js': 'duplicate' }))).rejects.toThrow('duplicate bundled dependencies');
});
it('rejects missing bundles and original license files', async () => {
  await expect(checkPackagedContents(await fixture({}, 'electron/dist/preload.cjs'))).rejects.toThrow('Missing packaged file');
  await expect(checkPackagedContents(await fixture({}, 'electron/dist/third-party/example/LICENSE'))).rejects.toThrow('Missing license');
});
it('also rejects npm files stored outside the ASAR', async () => {
  const resources = await fixture();
  await mkdir(join(resources, 'app.asar.unpacked/node_modules/example'), { recursive: true });
  await expect(checkPackagedContents(resources)).rejects.toThrow('Unpacked npm dependencies');
});
