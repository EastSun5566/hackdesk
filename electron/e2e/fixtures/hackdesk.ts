import { _electron as electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { defaultSettings } from '../../../src/lib/settings';
import { definedEnvironment } from './environment';
import { killApp, killProcessTree } from './process';

const repoRoot = resolve(import.meta.dirname, '../../..');
const fakeHackmdEntry = join(repoRoot, 'electron/e2e/fixtures/fake-hackmd.cjs');

export const primary = process.platform === 'darwin' ? 'Meta' : 'Control';

/** One response the fake HackMD sent, in order. */
export type FakeHackmdResponse = {
  method: string;
  path: string;
  status: number;
};

export type FakeHackmdRequest = {
  method: string;
  path: string;
  search: string;
  authorization: string | null;
  ifNoneMatch: string | null;
  body: unknown;
};

export type FakeHackmdNote = { id: string; title: string; content: string; folderId?: string; teamPath?: string; description?: string; tags?: string[] };

export type LaunchOptions = {
  /** settings.json contents; `null` starts like a fresh install, with no settings file. */
  settings?: Record<string, unknown> | null;
  /** Markdown files to create, keyed by their path inside the vault. Adds the vault to settings. */
  vault?: Record<string, string>;
  /** Runs the real main process against the in-memory HackMD in fake-hackmd.cjs. */
  fakeHackmd?: boolean;
  /** Notes the fake HackMD starts with, instead of its single default note. */
  hackmdNotes?: FakeHackmdNote[];
  /** The rest of what the fake HackMD starts with, in the shapes HackMD answers with. Needs `hackmdNotes`. */
  hackmdState?: {
    trash?: (FakeHackmdNote & { deletedAt: number; permanentDeletedAt?: number })[];
    /** The ids of the notes opened last. */
    history?: string[];
    /** By the id of the note. The newest version is first. */
    versions?: Record<string, { id: string; name: string; name_source: 'user' | 'system'; description: string | null; created_at: number; created_by: object | null; content: string }[]>;
    comments?: Record<string, object[]>;
  };
  /** Folders of My Workspace. Needs `hackmdNotes`. */
  hackmdFolders?: Array<{ id: string; name: string; parentId: string | null }>;
  /** Teams the user is in. Needs `hackmdNotes`. */
  hackmdTeams?: Array<{ id: string; path: string; name: string; visibility: string }>;
  /** More environment variables. */
  env?: Record<string, string>;
  /** More command-line arguments, such as the flag a login item starts HackDesk with. */
  args?: string[];
  /** A file to start instead of HackDesk, which then starts the real main process itself. */
  entry?: string;
};

/** Faults the fake HackMD applies to note writes while the app runs. */
export type FakeHackmdFaults = {
  /** PATCH requests for these note ids fail with a server error. */
  failPatch?: string[];
  /** PATCH requests for these note or folder ids wait this long before they are handled. */
  delayPatchMs?: Record<string, number>;
  /** Changing the order of folders fails with a server error. */
  failFolderOrder?: boolean;
  /** Requests with these methods are handled at once, and answered this much later. */
  delayAnswerMs?: Record<string, number>;
  /** POST and PATCH requests in these workspaces, a team's path or `personal`, wait while they are named here. */
  holdWrites?: string[];
  /** Uploads of images with these file names wait while they are named here. */
  holdUploads?: string[];
  /** These notes don't come back from the trash with others. */
  failRestore?: string[];
};

export type HackDesk = {
  app: ElectronApplication;
  page: Page;
  home: string;
  vault: string;
  settingsPath: string;
  readSettings: () => Promise<Record<string, unknown>>;
  hackmdRequests: () => Promise<FakeHackmdRequest[]>;
  hackmdResponses: () => Promise<FakeHackmdResponse[]>;
  setHackmdFaults: (faults: FakeHackmdFaults) => Promise<void>;
  /** Quits like a user would and starts again with the same home, vault and fake HackMD state. */
  restart: (args?: string[]) => Promise<HackDesk>;
  /** Ends HackDesk at once, as a crash would, and starts it again like `restart`. */
  crash: () => Promise<HackDesk>;
};

/** A HackDesk started without waiting for a window, which it may never open. */
export type BackgroundHackDesk = Pick<HackDesk, 'app' | 'home' | 'readSettings'>;

type Launch = ((options?: LaunchOptions) => Promise<HackDesk>) & {
  inBackground: (options?: LaunchOptions) => Promise<BackgroundHackDesk>;
};

/**
 * Quits through the app's own close flow; Playwright's `app.close()` never returns while HackDesk
 * asks to confirm closing. With unsaved drafts HackDesk keeps them for the next launch and asks
 * first, so this confirms like a user when asked and waits for the process to exit.
 */
async function quit(app: ElectronApplication, page: Page) {
  const child = app.process();
  const exited = new Promise<void>(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', () => resolve());
  });
  await app.evaluate(({ app: electronApp }) => {
    setImmediate(() => electronApp.quit());
  });
  const confirmation = page.getByRole('alertdialog', { name: /^Close HackDesk/ });
  const outcome = await Promise.race([
    exited.then(() => 'exited' as const),
    confirmation.waitFor({ state: 'visible', timeout: 15_000 }).then(
      () => 'confirmation' as const,
      // The page closing first is a normal quit; wait for the process below.
      () => 'closed' as const,
    ),
  ]);
  if (outcome === 'confirmation') {
    await confirmation.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await exited;
}

function environment(home: string, more: LaunchOptions['env']) {
  const env = { ...definedEnvironment(process.env), ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.HACKDESK_ELECTRON_DEV_SERVER_URL;
  // Local Vault uses the OS trash. On Linux that follows XDG_DATA_HOME, so trashed test files
  // stay in the test home instead of the developer's Trash.
  if (process.platform === 'linux') env.XDG_DATA_HOME = join(home, 'xdg-data');
  return env;
}

const toState = <T extends FakeHackmdNote>(note: T) => ({ tags: [], ...note, revision: 1 });

export const test = base.extend<{ hackdesk: Launch }>({
  // Playwright reads fixture dependencies from the destructured first argument; this one has none.
  // oxlint-disable-next-line no-empty-pattern
  hackdesk: async ({}, provide) => {
    const processes: ReturnType<ElectronApplication['process']>[] = [];

    const launch = async (home: string, { fakeHackmd = false, env, args = [], entry = fakeHackmd ? fakeHackmdEntry : repoRoot }: LaunchOptions) => {
      const app = await electron.launch({
        args: [entry, `--hackdesk-home=${home}`, `--user-data-dir=${join(home, 'user-data')}`, ...args],
        cwd: repoRoot,
        env: environment(home, env),
      });
      processes.push(app.process());
      return app;
    };

    const start = async (home: string, vault: string, options: LaunchOptions): Promise<HackDesk> => {
      const app = await launch(home, options);
      const page = await app.firstWindow();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const settingsPath = join(home, '.hackdesk', 'settings.json');
      return {
        app,
        page,
        home,
        vault,
        settingsPath,
        readSettings: async () => JSON.parse(await readFile(settingsPath, 'utf8')) as Record<string, unknown>,
        hackmdRequests: async () => {
          const log = await readFile(join(home, 'fake-hackmd-requests.jsonl'), 'utf8').catch(() => '');
          return log.split('\n').filter(Boolean).map(line => JSON.parse(line) as FakeHackmdRequest);
        },
        hackmdResponses: async () => {
          const log = await readFile(join(home, 'fake-hackmd-responses.jsonl'), 'utf8').catch(() => '');
          return log.split('\n').filter(Boolean).map(line => JSON.parse(line) as FakeHackmdResponse);
        },
        setHackmdFaults: (faults) => writeFile(join(home, 'fake-hackmd-faults.json'), JSON.stringify(faults)),
        restart: async (restartArgs) => {
          await quit(app, page);
          return start(home, vault, { ...options, args: restartArgs });
        },
        crash: async () => {
          await killApp(app);
          return start(home, vault, { ...options, args: undefined });
        },
      };
    };

    const prepare = async ({ settings, vault: files, hackmdNotes, hackmdFolders = [], hackmdTeams = [], hackmdState }: LaunchOptions) => {
      const home = await mkdtemp(join(tmpdir(), 'hackdesk-e2e-'));
      const vault = join(home, 'vault');
      await mkdir(join(home, '.hackdesk'), { recursive: true });
      if (files) {
        await mkdir(vault, { recursive: true });
        for (const [path, content] of Object.entries(files)) {
          await mkdir(dirname(join(vault, path)), { recursive: true });
          await writeFile(join(vault, path), content);
        }
      }
      const resolvedSettings = settings === null
        ? null
        : {
          ...defaultSettings,
          ...(files ? { localVault: { path: vault }, onboarding: { hackmdTokenSetupDeferred: true } } : {}),
          ...settings,
        };
      if (resolvedSettings) {
        await writeFile(join(home, '.hackdesk', 'settings.json'), JSON.stringify(resolvedSettings));
      }
      if (hackmdNotes) {
        // The same shape fake-hackmd.cjs persists; it reads this file instead of its default state.
        await writeFile(join(home, 'fake-hackmd.json'), JSON.stringify({
          token: 'fake-hackmd-token',
          user: { id: 'fake-user', name: 'Fake User', userPath: 'fake-user', email: null, photo: null, upgraded: false },
          nextId: 1,
          notes: hackmdNotes.map(toState),
          folders: hackmdFolders,
          teams: hackmdTeams,
          ...hackmdState,
          trash: hackmdState?.trash?.map(toState) ?? [],
        }));
      }
      return { home, vault };
    };

    const hackdesk = async (options: LaunchOptions = {}) => {
      const { home, vault } = await prepare(options);
      return start(home, vault, options);
    };
    hackdesk.inBackground = async (options: LaunchOptions = {}): Promise<BackgroundHackDesk> => {
      const { home } = await prepare(options);
      const app = await launch(home, options);
      const settingsPath = join(home, '.hackdesk', 'settings.json');
      return {
        app,
        home,
        readSettings: async () => JSON.parse(await readFile(settingsPath, 'utf8')) as Record<string, unknown>,
      };
    };
    await provide(hackdesk);

    await Promise.all(processes.map(killProcessTree));
  },
});

export { expect };

/** Changes a note on the fake HackMD, as someone else would. */
export function changeOnHackmd({ app }: Pick<HackDesk, 'app'>, id: string, content: string) {
  return app.evaluate(async (_electron, { url, body }) => {
    await fetch(url, { method: 'PATCH', headers: { Authorization: 'Bearer fake-hackmd-token' }, body });
  }, { url: `https://api.hackmd.io/v1/notes/${id}`, body: JSON.stringify({ content }) });
}

/** Opens Settings on its Plugins page. */
export async function openPluginsPage({ page }: Pick<HackDesk, 'page'>) {
  const settings = page.getByRole('dialog', { name: 'Settings' });
  // Right after launch the window can take the key before its shortcuts are listening.
  await expect(async () => {
    if (!(await settings.isVisible())) await page.keyboard.press(`${primary}+,`);
    await expect(settings).toBeVisible({ timeout: 1000 });
  }).toPass();
  await settings.getByRole('tab', { name: 'Plugins', exact: true }).click();
  return settings;
}

/** Runs a command by name from the command palette. */
export async function runCommand(page: Page, label: string) {
  // Only an open palette counts. The one closed by the previous command can still be in the page
  // while it finishes closing, and in a window without focus that can take seconds.
  const palette = page.locator('[role="dialog"]:not([data-closed])');
  const search = palette.getByRole('combobox', { name: 'Search commands' });
  // Right after launch the window can take the key before its shortcuts are listening.
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press(`${primary}+Shift+P`);
    await expect(search).toBeVisible({ timeout: 1000 });
  }).toPass();
  await search.fill(label);
  const option = palette.getByRole('option', { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).first();
  try {
    await option.click({ timeout: 10_000 });
  } catch (error) {
    const suggestions = await palette.getByRole('listbox').ariaSnapshot({ timeout: 1000 }).catch(() => '(no suggestions)');
    throw new Error(`The palette offered no "${label}" command. It showed:\n${suggestions}`, { cause: error });
  }
}
