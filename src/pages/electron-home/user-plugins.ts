import { useEffect, useLayoutEffect, useRef } from 'react';

import { toast } from '@/components/ui/toast';
import { providePackages } from '@/core/provided-packages';
import type { PluginSource } from '@/core/plugins';
import { getDesktopAPI } from '@/lib/desktop-api';
import { stripIpcErrorPrefix } from '@/lib/note-errors';
import type { RunningPlugin, RunningPlugins, SafeMode } from '@/lib/user-plugins';

import { loadPluginData, receivePluginData } from './plugin-data';
import { startPluginLogs } from './plugin-log';
import { plugins } from './plugins';

/** Plugins that let a window run this long have started. */
const STARTED_AFTER_MS = 5_000;

/** The build of each of the user's plugins that this window runs. */
let builds = new Map<string, string>();
/** Ends when a window that has just opened knows its plugins, or that it can't. */
let opening: Promise<void> = Promise.resolve();

/** Runs any command for the main process, also as the window opens. */
export async function runCommandFromMain(commandId: string, args: unknown) {
  await opening;
  return plugins.runAnyCommand(commandId, args);
}

function addStyles(url: string) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  document.head.append(link);
  return () => link.remove();
}

async function runInBackground(commandId: string, args: unknown) {
  try {
    return await getDesktopAPI()?.plugins?.runInBackground?.(commandId, args);
  } catch (error) {
    throw new Error(error instanceof Error ? stripIpcErrorPrefix(error.message) : String(error), { cause: error });
  }
}

function toSource({ id, build, manifest, codeUrl, styleUrl, packages, hasMain }: RunningPlugin, importCode: (url: string) => Promise<unknown>): PluginSource {
  return {
    folder: id,
    manifest,
    builtIn: false,
    build,
    ...(hasMain ? { runInBackground } : {}),
    load: codeUrl === null ? undefined : async () => {
      await providePackages(packages);
      const { default: setup } = await importCode(codeUrl) as { default?: unknown };
      if (typeof setup !== 'function' || !styleUrl) return { default: setup };
      return {
        default: (hd: { onStop: (callback: () => void) => void }) => {
          hd.onStop(addStyles(styleUrl));
          return setup(hd) as unknown;
        },
      };
    },
  };
}

/** Makes this window run these plugins of the user. One whose build is the same keeps running. */
export function runUserPlugins(running: RunningPlugin[], importCode = (url: string): Promise<unknown> => import(/* @vite-ignore */ url)) {
  const next = new Map(running.map(({ id, build }) => [id, build]));
  for (const id of builds.keys()) {
    if (!next.has(id)) plugins.remove(id);
  }
  const changed = running.filter(({ id, build }) => builds.get(id) !== build);
  if (changed.length > 0) plugins.add(changed.map((plugin) => toSource(plugin, importCode)));
  builds = next;
}

/** Starts the code of one of the user's plugins now. Gives what is wrong with it, or null. */
export async function startUserPlugin(id: string) {
  await opening;
  await plugins.start(id).catch(() => undefined);
  const failure = plugins.failures().find(({ plugin }) => plugin === id);
  if (failure) return failure.error;
  return plugins.manifests().some((manifest) => manifest.id === id) ? null : 'It is not in the HackDesk window.';
}

/** Why the user's plugins are not running. */
export const SAFE_MODE_TEXT: Record<SafeMode, string> = {
  crashed: 'HackDesk crashed while starting them.',
  asked: 'HackDesk started in safe mode.',
};

/** Runs the plugins the user turned on, and follows what they change on the Plugins page of any window. */
export function useUserPlugins(openPluginsPage: () => void) {
  const openPage = useRef(openPluginsPage);
  useLayoutEffect(() => { openPage.current = openPluginsPage; });

  useEffect(() => {
    const api = getDesktopAPI()?.plugins;
    if (!api) return;
    const stopLogs = startPluginLogs();
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopData = api.onDidChangeData?.(receivePluginData);
    // A plugin can read its settings as soon as it starts.
    const ready = (api.readData?.() ?? Promise.resolve({})).then(loadPluginData, (error: unknown) => {
      console.error('What plugins keep could not be read.', error);
    });
    const run = ({ plugins: running }: RunningPlugins) => ready.then(() => {
      if (closed) return;
      runUserPlugins(running);
      clearTimeout(timer);
      timer = setTimeout(() => { void api.confirmStarted(); }, STARTED_AFTER_MS);
    });
    const stopListening = api.onDidChange((running) => { void run(running); });
    opening = api.open().then(async (opened) => {
      await run(opened);
      if (closed || !opened.safeMode) return;
      const notice = toast.info('Your plugins are not running', {
        description: SAFE_MODE_TEXT[opened.safeMode],
        duration: 15_000,
        action: { label: 'Review', onClick: () => { toast.dismiss(notice); openPage.current(); } },
      });
    }).catch((error: unknown) => {
      console.error('The plugins could not start.', error);
    });
    return () => {
      closed = true;
      stopLogs();
      stopData?.();
      clearTimeout(timer);
      stopListening();
    };
  }, []);
}
