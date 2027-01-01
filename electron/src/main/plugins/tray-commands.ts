import type { PluginManifest, PluginPopup } from '../../../../src/core/plugin-manifest';

/** A plugin's command in the menu of the tray icon, and the popup it opens, if it does. */
export type TrayCommand = { id: string; title: string; popup?: PluginPopup };

export function listTrayCommands(manifests: PluginManifest[]): TrayCommand[] {
  return manifests.flatMap(({ contributes }) => contributes.slots.flatMap((entry) => {
    if (entry.slot !== 'menu.tray') return [];
    const popup = contributes.popups.find(({ id }) => id === entry.command);
    if (popup) return [{ id: popup.id, title: popup.title, popup }];
    return contributes.commands.filter(({ id }) => id === entry.command).map(({ id, title }) => ({ id, title }));
  }));
}

type TrayCommandOptions = {
  /** Gives null when no `main.ts` handles the command. */
  runInBackground: (commandId: string, args: unknown) => Promise<unknown>;
  /** Brings a window to the front, and opens one when there is none. */
  showWindow: () => void;
  runInWindow: (commandId: string, args: unknown) => Promise<unknown>;
  showPopup: (popup: PluginPopup) => void;
  onError: (command: TrayCommand, error: unknown) => void;
};

/** Runs a command from the tray: in its `main.ts` without a window, or else in a window the user then sees. */
export function createTrayCommandRunner({ runInBackground, showWindow, runInWindow, showPopup, onError }: TrayCommandOptions) {
  return async (command: TrayCommand) => {
    if (command.popup) {
      showPopup(command.popup);
      return;
    }
    try {
      if (await runInBackground(command.id, undefined)) return;
      showWindow();
      await runInWindow(command.id, undefined);
    } catch (error) {
      onError(command, error);
    }
  };
}
