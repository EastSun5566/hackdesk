import { displayShortcutConfig } from '../../../src/lib/keyboard-shortcuts';

type TrayHintOptions = {
  /** The stored Quick Hack settings: whether the hint was shown, and the hotkey to name in it. */
  readSettings: () => Promise<{ trayHintShown: boolean; toggleShortcut: string }>;
  /** Records that the hint was shown, so it never shows again. */
  markShown: () => Promise<unknown>;
  /** Shows a desktop notification, where the desktop can show one. */
  notify: (title: string, body: string) => void;
  platform?: NodeJS.Platform;
};

export function trayHintText(toggleShortcut: string, platform: NodeJS.Platform = process.platform) {
  const shortcut = displayShortcutConfig(toggleShortcut, platform);
  const quickHack = shortcut ? `Press ${shortcut} for Quick Hack, or quit` : 'Quit';
  return {
    title: 'HackDesk is still running',
    body: `Closed windows leave HackDesk in the tray. ${quickHack} from the tray icon's menu.`,
  };
}

/**
 * The first time HackDesk stays in the tray with no window open, a notification says it is still
 * running, so closing the window does not look like a quit that left something behind.
 */
export function createTrayHint({ readSettings, markShown, notify, platform = process.platform }: TrayHintOptions) {
  let running: Promise<void> | null = null;
  let shown = false;

  async function show() {
    const settings = await readSettings();
    if (settings.trayHintShown) {
      shown = true;
      return;
    }
    const { title, body } = trayHintText(settings.toggleShortcut, platform);
    // A desktop that cannot show notifications never will, so the hint is not tried again either way.
    notify(title, body);
    shown = true;
    await markShown();
  }

  return () => {
    if (shown) return Promise.resolve();
    running ??= show().finally(() => {
      running = null;
    });
    return running;
  };
}
