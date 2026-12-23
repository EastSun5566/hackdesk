import { Notification } from 'electron';

/** Held until clicked or closed: on Windows a notification nobody references can lose its click. */
const shown = new Set<Notification>();

/** Shows a notification of the system. Returns false where the desktop can't show one. */
export function showNotification({ title, body, onClick }: { title: string; body?: string; onClick: () => void }) {
  if (!Notification.isSupported()) return false;
  const notification = new Notification({ title, body });
  shown.add(notification);
  notification.on('click', () => {
    shown.delete(notification);
    onClick();
  });
  notification.on('close', () => { shown.delete(notification); });
  notification.show();
  return true;
}

/** How long a second window may say the same: a window in the background can be a minute behind. */
const SAME_WORDS_MS = 60_000;

/**
 * Passes on what windows tell the user. A plugin runs in every window, so the same words can come from
 * several of them; only the first window's are shown.
 */
export function createWindowNotifier({ isInFront, show }: {
  /** Whether the user looks at one of the windows, which then shows its messages itself. */
  isInFront: () => boolean;
  show: (windowId: number, message: { title: string; body?: string }) => boolean;
}) {
  const last = new Map<string, { windowId: number; at: number }>();
  /** Returns false when the window has to show the message itself. */
  return (windowId: number, message: { title: string; body?: string }) => {
    if (isInFront()) return false;
    const now = Date.now();
    for (const [words, { at }] of last) if (now - at > SAME_WORDS_MS) last.delete(words);
    const words = JSON.stringify([message.title, message.body]);
    const before = last.get(words);
    if (before && before.windowId !== windowId) return true;
    if (!show(windowId, message)) return false;
    last.set(words, { windowId, at: now });
    return true;
  };
}
