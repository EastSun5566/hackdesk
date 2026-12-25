import type { NoteProvider, WorkspaceChange, WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type { BuiltInMainApi, ProposedMainApi, WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import hackmdManifest from '../../../../plugins/hackdesk.hackmd/plugin.json';
import startHackmd from '../../../../plugins/hackdesk.hackmd/main';
import vaultManifest from '../../../../plugins/hackdesk.vault/plugin.json';
import startVault from '../../../../plugins/hackdesk.vault/main';

/** The built-in plugins with a `main.ts`. */
const PLUGINS = [{ manifest: hackmdManifest, activate: startHackmd }, { manifest: vaultManifest, activate: startVault }];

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
  const stopCallbacks: Parameters<BuiltInMainApi['onStop']>[0][] = [];

  for (const { manifest, activate } of PLUGINS) {
    const requireDeclared = (scheme: string) => {
      if (manifest.contributes.providers.some((declared) => declared.scheme === scheme)) return;
      throw new Error(`${scheme} is not a provider in ${manifest.id}'s plugin.json.`);
    };
    activate({
      onStop: (callback) => { stopCallbacks.push(callback); },
      proposed: {
        get hackmd() {
          if (manifest.id !== hackmdManifest.id) throw new Error(`${manifest.id} can't use hd.proposed.hackmd.`);
          return hackmd;
        },
        files,
        folders: { list: listFolders },
        log: (message, error) => log(`${manifest.id}: ${message}`, error),
        resources: {
          registerProvider: (scheme, provider) => {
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
    stop: () => { for (const callback of stopCallbacks) void callback(); },
  };
}

export type BuiltInPlugins = ReturnType<typeof startBuiltInPlugins>;
