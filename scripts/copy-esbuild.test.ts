import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { version } from 'esbuild';
import { expect, it } from 'vitest';

import { copyEsbuild } from './copy-esbuild';

it('puts esbuild\'s program for this computer where the app looks for it', async () => {
  await copyEsbuild();
  const program = join(resolve(import.meta.dirname, '..'), 'build/native/esbuild', process.platform === 'win32' ? 'esbuild.exe' : 'esbuild');
  expect(execFileSync(program, ['--version'], { encoding: 'utf8' }).trim()).toBe(version);
});
