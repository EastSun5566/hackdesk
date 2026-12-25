import type { PluginManifest } from '../../../../src/core/plugin-manifest';

/** A plugin's command in the menu of the tray icon. */
export type TrayCommand = { id: string; title: string };

export function listTrayCommands(manifests: PluginManifest[]): TrayCommand[] {
  return manifests.flatMap(({ contributes }) => contributes.slots.flatMap((entry) => {
    if (entry.slot !== 'menu.tray') return [];
    return contributes.commands.filter(({ id }) => id === entry.command).map(({ id, title }) => ({ id, title }));
  }));
}

type TrayCommandOptions = {
  /** Gives null when no `main.ts` handles the command. */
  runInBackground: (commandId: string, args: unknown) => Promise<unknown>;
  /** Brings a window to the front, and opens one when there is none. */
  showWindow: () => void;
  runInWindow: (commandId: string, args: unknown) => Promise<unknown>;
  onError: (command: TrayCommand, error: unknown) => void;
};

/** Runs a command from the tray: in its `main.ts` without a window, or else in a window the user then sees. */
export function createTrayCommandRunner({ runInBackground, showWindow, runInWindow, onError }: TrayCommandOptions) {
  return async (command: TrayCommand) => {
    try {
      if (await runInBackground(command.id, undefined)) return;
      showWindow();
      await runInWindow(command.id, undefined);
    } catch (error) {
      onError(command, error);
    }
  };
}
