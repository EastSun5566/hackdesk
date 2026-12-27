import { BUILT_IN_MANIFESTS } from '../../../../src/core/built-in-manifests';
import { createPluginDataCopy } from '../../../../src/core/plugin-data-copy';
import type { NoteProvider, WorkspaceChange, WorkspaceLists } from '../../../../src/core/providers/note-provider';
import { toCommandRun } from '../../../../src/core/command-run';
import type { CommandHandler, CommandRun } from '../../../../src/core/plugin-api';
import type { BuiltInMainApi, ProposedMainApi, WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import type { PluginData, PluginDataChange, PluginDataUpdate, PluginDataUpdateResult } from '../../../../src/lib/user-plugins';
import startAi from '../../../../plugins/hackdesk.ai/main';
import startDictation from '../../../../plugins/hackdesk.dictation/main';
import startHackmd from '../../../../plugins/hackdesk.hackmd/main';
import startVault from '../../../../plugins/hackdesk.vault/main';

/** The built-in plugins with a `main.ts`. */
const PLUGINS = [
  { id: 'hackdesk.ai', activate: startAi },
  { id: 'hackdesk.dictation', activate: startDictation },
  { id: 'hackdesk.hackmd', activate: startHackmd },
  { id: 'hackdesk.vault', activate: startVault },
];

type BuiltInPluginsOptions = Pick<ProposedMainApi, 'app' | 'fetch' | 'files' | 'hackmd' | 'log' | 'microphone' | 'processes'> & {
  /** What plugins store, which windows and the user's plugins use too. */
  data: {
    readAll: () => Promise<Record<string, PluginData>>;
    set: (update: PluginDataUpdate) => Promise<PluginDataUpdateResult>;
  };
  listFolders: ProposedMainApi['folders']['list'];
};

/** Runs the `main.ts` of built-in plugins here, in HackDesk's own process. */
export function startBuiltInPlugins({ app, data, fetch, files, hackmd, listFolders, log, microphone, processes }: BuiltInPluginsOptions) {
  const providers = new Map<string, WorkspaceProvider>();
  const notes = new Map<string, NoteProvider>();
  const listeners = new Set<(scheme: string, lists: WorkspaceLists) => void>();
  const notesListeners = new Set<(scheme: string, change: WorkspaceChange) => void>();
  const handlers = new Map<string, CommandHandler>();
  const kept = createPluginDataCopy(data.set);
  let reading: Promise<void> | null = null;
  /** Changes that come while it is read. */
  let meanwhile: PluginDataChange[] | null = null;

  /** Reads what plugins store, once. Not as HackDesk starts: its settings may need repair first. */
  function readData() {
    if (reading) return reading;
    const changes: PluginDataChange[] = [];
    meanwhile = changes;
    reading = data.readAll().then((all) => {
      kept.load(all);
      for (const change of changes) kept.receive(change);
      meanwhile = null;
    });
    return reading;
  }

  /** The plugins that run, by id, each with what ends it. */
  const running = new Map<string, () => void>();

  function start({ id, activate }: typeof PLUGINS[number]) {
    const { commands, providers: declaredProviders } = BUILT_IN_MANIFESTS.find((manifest) => manifest.id === id)!.contributes;
    const requireDeclared = (scheme: string) => {
      if (declaredProviders.some((declared) => declared.scheme === scheme)) return;
      throw new Error(`${scheme} is not a provider in ${id}'s plugin.json.`);
    };
    const stopCallbacks: Parameters<BuiltInMainApi['onStop']>[0][] = [];
    const stopped = new AbortController();
    running.set(id, () => {
      running.delete(id);
      for (const { id: commandId } of commands) handlers.delete(commandId);
      stopped.abort(new Error(`${id} was turned off.`));
      for (const callback of stopCallbacks) void callback();
    });
    activate({
      onStop: (callback) => { stopCallbacks.push(callback); },
      storage: {
        get: <Value,>(key: string) => kept.store.get(id, 'storage', key) as Value | undefined,
        set: (key, value) => kept.store.set(id, 'storage', key, value),
        onDidChange: (listener) => {
          const stopListening = kept.store.onDidChange(id, 'storage', listener);
          stopCallbacks.push(stopListening);
          return stopListening;
        },
      },
      commands: {
        handle: (commandId, handler) => {
          if (!commands.some((declared) => declared.id === commandId)) throw new Error(`${commandId} is not a command in ${id}'s plugin.json.`);
          // Whoever waits for it hears that the plugin was turned off.
          const run: CommandHandler = (args, { signal: cancelled, progress }) => {
            const signal = AbortSignal.any([cancelled, stopped.signal]);
            signal.throwIfAborted();
            return handler(args, { signal, progress });
          };
          handlers.set(commandId, run);
          return () => {
            if (handlers.get(commandId) === run) handlers.delete(commandId);
          };
        },
      },
      proposed: {
        app,
        get hackmd() {
          if (id !== 'hackdesk.hackmd') throw new Error(`${id} can't use hd.proposed.hackmd.`);
          return hackmd;
        },
        fetch,
        files,
        microphone,
        processes,
        folders: { list: listFolders },
        log: (message, error) => log(`${id}: ${message}`, error),
        providers: {
          register: (scheme, provider) => {
            requireDeclared(scheme);
            providers.set(scheme, provider);
            return { changed: (lists) => { for (const listener of listeners) listener(scheme, lists); } };
          },
          registerNotes: (scheme, provider) => {
            requireDeclared(scheme);
            notes.set(scheme, provider);
            return { changed: (change) => { for (const listener of notesListeners) listener(scheme, change); } };
          },
        },
      },
    });
  }

  for (const plugin of PLUGINS) start(plugin);

  return {
    /** The Local Vault, which HackDesk's settings, search and images need by name. */
    vault: providers.get('vault')!,
    /** The other notes, by the scheme of their URIs. */
    notes: notes as ReadonlyMap<string, NoteProvider>,
    /** Hears of each change to these notes. */
    onDidChangeNotes: (listener: (scheme: string, change: WorkspaceChange) => void) => { notesListeners.add(listener); },
    /** Hears of changes to the Local Vault that HackDesk didn't make. */
    onDidChange: (listener: (scheme: string, lists: WorkspaceLists) => void) => { listeners.add(listener); },
    /** Runs a command. Null when none of these plugins handles it. */
    runCommand: async (commandId: string, args: unknown, run: CommandRun = toCommandRun()) => {
      const handler = handlers.get(commandId);
      if (!handler) return null;
      await readData();
      return { handled: true, value: await handler(args, run) };
    },
    /** Follows a change to what a plugin stores. */
    receiveData: (change: PluginDataChange) => {
      if (meanwhile) meanwhile.push(change);
      else if (reading) kept.receive(change);
    },
    /** Runs all of them except these, which the user turned off. */
    setOff: (off: readonly string[]) => {
      for (const plugin of PLUGINS) {
        if (off.includes(plugin.id)) running.get(plugin.id)?.();
        else if (!running.has(plugin.id)) start(plugin);
      }
    },
    stop: () => { for (const end of [...running.values()]) end(); },
  };
}

export type BuiltInPlugins = ReturnType<typeof startBuiltInPlugins>;
