import type { WorkspaceLists } from '../../../../src/core/providers/note-provider';
import type { BuiltInMainApi, ProposedMainApi, WorkspaceProvider } from '../../../../src/core/plugin-main-api-proposed';
import vaultManifest from '../../../../plugins/hackdesk.vault/plugin.json';
import startVault from '../../../../plugins/hackdesk.vault/main';

/** The built-in plugins with a `main.ts`. */
const PLUGINS = [{ manifest: vaultManifest, activate: startVault }];

type BuiltInPluginsOptions = {
  listFolders: ProposedMainApi['folders']['list'];
  files: ProposedMainApi['files'];
  log: (message: string, error?: unknown) => void;
};

/** Runs the `main.ts` of built-in plugins here, in HackDesk's own process. */
export function startBuiltInPlugins({ listFolders, files, log }: BuiltInPluginsOptions) {
  const providers = new Map<string, WorkspaceProvider>();
  const listeners = new Set<(scheme: string, lists: WorkspaceLists) => void>();
  const stopCallbacks: Parameters<BuiltInMainApi['onStop']>[0][] = [];

  for (const { manifest, activate } of PLUGINS) {
    activate({
      onStop: (callback) => { stopCallbacks.push(callback); },
      proposed: {
        files,
        folders: { list: listFolders },
        log: (message, error) => log(`${manifest.id}: ${message}`, error),
        resources: {
          registerProvider: (scheme, provider) => {
            if (!manifest.contributes.providers.some((declared) => declared.scheme === scheme)) {
              throw new Error(`${scheme} is not a provider in ${manifest.id}'s plugin.json.`);
            }
            providers.set(scheme, provider);
            return { changed: (lists) => { for (const listener of listeners) listener(scheme, lists); } };
          },
        },
      },
    });
  }

  return {
    /** The Local Vault, which HackDesk's settings, search and images need by name. */
    vault: providers.get('vault')!,
    /** Hears of changes that HackDesk didn't make. */
    onDidChange: (listener: (scheme: string, lists: WorkspaceLists) => void) => { listeners.add(listener); },
    stop: () => { for (const callback of stopCallbacks) void callback(); },
  };
}

export type BuiltInPlugins = ReturnType<typeof startBuiltInPlugins>;
