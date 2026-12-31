import { type ComponentType, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useParams } from 'react-router';

import type { PopupProps } from '@/core/plugin-api-proposed';
import { displayShortcutConfig, matchShortcutConfig, parseShortcutConfig } from '@/lib/keyboard-shortcuts';

import { openPopup } from './open-popup';

/** A shortcut as `aria-keyshortcuts` has it, such as `Meta+Shift+P`. */
function toAriaShortcut(config: string, platform: string) {
  const [shortcut] = parseShortcutConfig(config, platform);
  if (!shortcut) return null;
  const modifiers = [
    shortcut.ctrl && 'Control',
    shortcut.alt && 'Alt',
    shortcut.shift && 'Shift',
    shortcut.meta && 'Meta',
  ].filter(Boolean);
  const key = shortcut.key.length === 1
    ? shortcut.key.toUpperCase()
    : shortcut.key.replace(/^(arrow)?(\w)/, (_, arrow: string | undefined, letter: string) => `${arrow ? 'Arrow' : ''}${letter.toUpperCase()}`);
  return [...modifiers, key].join('+');
}

/** The window of a popup that a plugin draws. */
export function Popup() {
  const { popupId } = useParams();
  const api = window.hackdeskPopupAPI!;
  const [popup] = useState(() => openPopup(popupId!, api));
  const { title, runCommand } = popup;
  // Not with `lazy`: React waits up to half a second before it shows what a second `Suspense` waited for.
  const [loaded, setLoaded] = useState<{ Component: ComponentType<PopupProps> } | { error: unknown } | null>(null);
  useEffect(() => {
    popup.component.then((Component) => setLoaded({ Component }), (error: unknown) => setLoaded({ error }));
  }, [popup]);
  if (loaded && 'error' in loaded) throw loaded.error;
  const { open, shortcuts } = useSyncExternalStore(popup.onStateChange, popup.getState);
  const isMac = navigator.userAgent.includes('Mac');
  const platform = isMac ? 'darwin' : 'win32';
  const keys = useMemo(() => Object.fromEntries(Object.entries(shortcuts).flatMap(([commandId, config]) => {
    const aria = toAriaShortcut(config, platform);
    return aria ? [[commandId, { label: displayShortcutConfig(config, platform), aria }]] : [];
  })), [shortcuts, platform]);

  const close = () => {
    // It may be gone already, and what is in front now should stay there.
    if (popup.getState().open) void api.close();
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // An Escape that cancels an input method's composition is the input method's.
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        void api.close();
        return;
      }

      // Before the plugin sees them: these keys win over those of an editor in the popup.
      const pressed = Object.entries(shortcuts).find(([, config]) => matchShortcutConfig(config, event, platform));
      if (!pressed) return;
      event.preventDefault();
      event.stopPropagation();
      runCommand(pressed[0]);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [api, platform, runCommand, shortcuts]);

  return (
    <main className="flex h-dvh flex-col bg-background-default text-text-default">
      {isMac ? (
        <header className="relative flex h-10 shrink-0 items-center justify-center app-region-drag">
          <h1 className="max-w-56 truncate text-xs font-medium text-text-subtle">{title}</h1>
        </header>
      ) : (
        <h1 className="sr-only">{title}</h1>
      )}
      {loaded ? <loaded.Component open={open} close={close} keys={keys} /> : null}
    </main>
  );
}
