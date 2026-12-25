import { BUILT_IN_MANIFESTS } from '../../../../src/core/built-in-manifests';
import type { NoteProvider, WorkspaceChange, WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type { BuiltInMainApi, CommandRun, ProposedMainApi, WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import startHackmd from '../../../../plugins/hackdesk.hackmd/main';
import startVault from '../../../../plugins/hackdesk.vault/main';

/** The built-in plugins with a `main.ts`. */
const PLUGINS = [{ id: 'hackdesk.hackmd', activate: startHackmd }, { id: 'hackdesk.vault', activate: startVault }];

type BuiltInPluginsOptions = {
  hackmd: ProposedMainApi['hackmd'];
  listFolders: ProposedMainApi['folders']['list'];
  files: ProposedMainApi['files'];
  log: (message: string, error?: unknown) => void;
};

/** Runs the `main.ts` of built-in plugins here, in HackDesk's own process. */
export function startBuiltInPlugins({ hackmd, listFolders, files, log }: BuiltInPluginsOptions) {
  const providers = new Map<string, WorkspaceProvider>();
  const notes = new Map<string, NoteProvider>();
  const listeners = new Set<(scheme: string, lists: WorkspaceLists) => void>();
  const notesListeners = new Set<(scheme: string, change: WorkspaceChange) => void>();
  const handlers = new Map<string, Parameters<ProposedMainApi['commands']['handle']>[1]>();
  const stopCallbacks: Parameters<BuiltInMainApi['onStop']>[0][] = [];

  for (const { id, activate } of PLUGINS) {
    const { commands, providers: declaredProviders } = BUILT_IN_MANIFESTS.find((manifest) => manifest.id === id)!.contributes;
    const requireDeclared = (scheme: string) => {
      if (declaredProviders.some((declared) => declared.scheme === scheme)) return;
      throw new Error(`${scheme} is not a provider in ${id}'s plugin.json.`);
    };
    activate({
      onStop: (callback) => { stopCallbacks.push(callback); },
      proposed: {
        commands: {
          handle: (commandId, handler) => {
            if (!commands.some((declared) => declared.id === commandId)) throw new Error(`${commandId} is not a command in ${id}'s plugin.json.`);
            handlers.set(commandId, handler);
          },
        },
        get hackmd() {
          if (id !== 'hackdesk.hackmd') throw new Error(`${id} can't use hd.proposed.hackmd.`);
          return hackmd;
        },
        files,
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
    runCommand: async (commandId: string, args: unknown, run: CommandRun = { signal: new AbortController().signal, progress: () => {} }) => {
      const handler = handlers.get(commandId);
      if (!handler) return null;
      try {
        return { handled: true, value: await handler(args, run) };
      } catch (error) {
        if (!run.signal.aborted) log(`${commandId} failed`, error);
        throw error;
      }
    },
    stop: () => { for (const callback of stopCallbacks) void callback(); },
  };
}

export type BuiltInPlugins = ReturnType<typeof startBuiltInPlugins>;
