import { execFile } from 'node:child_process';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getCommandInfo, installCommand, removeCommand, type CommandInstallOptions } from './command-install';

const SCRIPT = resolve(import.meta.dirname, '../../../../build/bin/hackdesk');

let root: string;
let options: CommandInstallOptions;
const target = () => join(options.home, '.local', 'bin', 'hackdesk');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hackdesk-command-'));
  const bundledFolder = join(root, 'HackDesk.app', 'Contents', 'Resources', 'bin');
  await mkdir(bundledFolder, { recursive: true });
  await copyFile(SCRIPT, join(bundledFolder, 'hackdesk'));
  await mkdir(join(root, 'home'));
  options = { home: join(root, 'home'), platform: 'darwin', bundledFolder };
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('the hackdesk command on macOS and Linux', () => {
  it('links ~/.local/bin/hackdesk to the script inside HackDesk, and removes it', async () => {
    await expect(getCommandInfo(options)).resolves.toEqual({ method: 'link', location: target(), installed: false, outdated: false, conflict: false, blocked: null });
    await expect(installCommand(options)).resolves.toMatchObject({ installed: true });
    expect(await readlink(target())).toBe(join(options.bundledFolder, 'hackdesk'));
    await expect(removeCommand(options)).resolves.toMatchObject({ installed: false, outdated: false });
    await expect(lstat(target())).rejects.toThrow();
  });

  it('replaces the command of a HackDesk that moved, gone or not', async () => {
    const old = join(root, 'Old.app', 'Contents', 'Resources', 'bin');
    await mkdir(old, { recursive: true });
    await copyFile(SCRIPT, join(old, 'hackdesk'));
    await mkdir(join(options.home, '.local', 'bin'), { recursive: true });
    await symlink(join(old, 'hackdesk'), target());
    await expect(getCommandInfo(options)).resolves.toMatchObject({ installed: false, outdated: true });
    await rm(join(root, 'Old.app'), { recursive: true });
    await expect(getCommandInfo(options)).resolves.toMatchObject({ outdated: true, conflict: false });
    await expect(installCommand(options)).resolves.toMatchObject({ installed: true, outdated: false });
  });

  it('leaves another program’s hackdesk alone', async () => {
    await mkdir(join(options.home, '.local', 'bin'), { recursive: true });
    await writeFile(target(), '#!/bin/sh\necho mine\n');
    await expect(getCommandInfo(options)).resolves.toMatchObject({ installed: false, conflict: true });
    await expect(installCommand(options)).rejects.toThrow('HackDesk left it alone');
    await removeCommand(options);
    expect(await readFile(target(), 'utf8')).toBe('#!/bin/sh\necho mine\n');
  });

  it('copies the script with the AppImage’s path in it, since the AppImage’s files come and go', async () => {
    const appImage = join(root, "Hack'Desk $&.AppImage");
    await writeFile(appImage, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(join(root, 'opened.txt'))}\n`, { mode: 0o755 });
    const linux = { ...options, platform: 'linux' as const, appImage };
    await expect(installCommand(linux)).resolves.toMatchObject({ installed: true });
    const info = await lstat(target());
    expect(info.isFile()).toBe(true);
    expect((await stat(target())).mode & 0o111).toBe(0o111);
    // The installed copy starts the AppImage with the folder, quoting and all.
    await promisify(execFile)(target(), [root], { env: { PATH: process.env.PATH, HOME: options.home } });
    await expect.poll(() => readFile(join(root, 'opened.txt'), 'utf8').catch(() => '')).toMatch(/hackdesk-command-/);
    // Another AppImage (an update under a new name) makes it outdated.
    await expect(getCommandInfo({ ...linux, appImage: join(root, 'New.AppImage') })).resolves.toMatchObject({ installed: false, outdated: true });
    await expect(removeCommand(linux)).resolves.toMatchObject({ installed: false });
  });

  it('refuses to link a copy of HackDesk that macOS runs from a temporary place', async () => {
    const translocated = join(root, 'AppTranslocation', 'ABC', 'd', 'HackDesk.app', 'Contents', 'Resources', 'bin');
    await mkdir(translocated, { recursive: true });
    await copyFile(SCRIPT, join(translocated, 'hackdesk'));
    const fromDownloads = { ...options, bundledFolder: translocated };
    await expect(getCommandInfo(fromDownloads)).resolves.toMatchObject({ installed: false, blocked: expect.stringContaining('Move HackDesk to your Applications folder') });
    await expect(installCommand(fromDownloads)).rejects.toThrow('temporary copy');
    await expect(lstat(target())).rejects.toThrow();
    // Linux has no such copies.
    await expect(getCommandInfo({ ...fromDownloads, platform: 'linux' })).resolves.toMatchObject({ blocked: null });
  });

  it('offers nothing when this build has no command', async () => {
    await expect(getCommandInfo({ ...options, bundledFolder: join(root, 'nowhere') })).resolves.toBeNull();
  });
});

describe('the hackdesk command on Windows', () => {
  const windows = (envPath: string): CommandInstallOptions => ({ ...options, platform: 'win32', envPath });

  it('asks the user to add the folder to PATH, and sees when they did', async () => {
    await writeFile(join(options.bundledFolder, 'hackdesk.cmd'), '@echo off\r\n');
    await expect(getCommandInfo(windows('C:\\Windows'))).resolves.toEqual({ method: 'path', location: options.bundledFolder, installed: false, outdated: false, conflict: false, blocked: null });
    const listed = process.platform === 'win32' ? `C:\\Windows;"${options.bundledFolder.toUpperCase()}\\"` : `C:\\Windows;${options.bundledFolder}/`;
    await expect(getCommandInfo(windows(listed))).resolves.toMatchObject({ installed: true });
    await expect(installCommand(windows(''))).rejects.toThrow('add HackDesk’s command folder to PATH');
  });
});
