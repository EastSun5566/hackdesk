import { app, Menu, nativeImage, Tray } from 'electron';

import { displayShortcutConfig } from '../../../src/lib/keyboard-shortcuts';
import { createTrayIcon, onAppIconChanged } from './app-icon';
import type { TrayCommand } from './plugins/tray-commands';

/** What plugins add to the menu. `shortcut` is the one that works from any app, if it has one. */
export type TrayMenuCommand = TrayCommand & { shortcut?: string };

type ApplicationTrayActions = {
  showMainWindow: () => void;
  runPluginCommand: (command: TrayCommand) => void;
};

export function createApplicationTray(actions: ApplicationTrayActions, pluginCommands: TrayMenuCommand[] = []) {
  const trayIcon = createTrayIcon();

  const tray = new Tray(trayIcon.isEmpty() ? nativeImage.createEmpty() : trayIcon);
  tray.setToolTip(app.getName());
  // The macOS menu bar uses a fixed template; elsewhere the tray shows the chosen icon and follows it.
  if (process.platform !== 'darwin') {
    const stopFollowingIcon = onAppIconChanged(() => {
      if (tray.isDestroyed()) {
        stopFollowingIcon();
        return;
      }
      const next = createTrayIcon();
      if (!next.isEmpty()) tray.setImage(next);
    });
  }
  setApplicationTrayMenu(tray, actions, pluginCommands);
  // Windows, and a Linux panel that sends a left click to the app (KDE and most others), get a click:
  // it shows HackDesk, as the menu's Show HackDesk does. The menu stays on the right button. macOS
  // opens the menu on any click.
  if (process.platform !== 'darwin') tray.on('click', () => actions.showMainWindow());

  return tray;
}

/** Builds the tray menu; called again when what plugins add, or a global shortcut, changes. */
export function setApplicationTrayMenu(
  tray: Tray,
  { showMainWindow, runPluginCommand }: ApplicationTrayActions,
  pluginCommands: TrayMenuCommand[],
) {
  if (tray.isDestroyed()) return;
  const toItem = (command: TrayMenuCommand) => {
    const keys = displayShortcutConfig(command.shortcut, process.platform);
    return {
      // A single & marks the letter after it as a key on Windows and Linux.
      label: `${command.title}${keys && ` (${keys})`}`.replaceAll('&', '&&'),
      click: () => runPluginCommand(command),
    };
  };
  const popups = pluginCommands.filter(({ popup }) => popup);
  const others = pluginCommands.filter(({ popup }) => !popup);
  tray.setContextMenu(Menu.buildFromTemplate([
    ...popups.map(toItem),
    {
      label: `Show ${app.getName()}`,
      click: showMainWindow,
    },
    { type: 'separator' },
    ...others.map(toItem),
    ...(others.length > 0 ? [{ type: 'separator' } as const] : []),
    {
      label: 'Quit',
      click: () => app.quit(),
    },
  ]));
}
