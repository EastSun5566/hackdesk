import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/**
 * Copies esbuild's program, which the app builds the user's plugins with, to where electron-builder and a
 * development build look for it. A release is packaged on the architecture it is for, so this one fits.
 */
export async function copyEsbuild() {
  const esbuild = createRequire(createRequire(import.meta.url).resolve('esbuild'));
  const [folder, name] = process.platform === 'win32' ? ['', 'esbuild.exe'] : ['bin', 'esbuild'];
  const source = join(esbuild.resolve(`@esbuild/${process.platform}-${process.arch}/package.json`), '..', folder, name);
  const target = join(root, 'build/native/esbuild', name);
  // A running HackDesk may be using it, and then it can't be replaced.
  const current = await readFile(target).catch(() => null);
  if (current?.equals(await readFile(source))) return;
  await mkdir(join(target, '..'), { recursive: true });
  await copyFile(source, target);
}
