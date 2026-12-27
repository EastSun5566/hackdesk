import { createContext, useContext, type ReactNode } from 'react';
import { getResolvedActionShortcut } from '@/lib/electron-actions';
import type { ElectronActionId } from '@/lib/electron-api';
import { displayShortcutConfig, type ShortcutOverrides } from '@/lib/keyboard-shortcuts';

export const ActionShortcutContext = createContext<{ shortcuts?: ShortcutOverrides; platform: string; characterShortcutsEnabled: boolean }>({ platform: 'darwin', characterShortcutsEnabled: true });

export function useActionShortcut(actionId: ElectronActionId) {
  const { shortcuts, platform, characterShortcutsEnabled } = useContext(ActionShortcutContext);
  return getResolvedActionShortcut(actionId, shortcuts, platform, characterShortcutsEnabled);
}

export function ActionMenuShortcut({ actionId }: { actionId: ElectronActionId }) {
  const shortcut = useActionShortcut(actionId);
  return shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null;
}

/** The system's own shortcut for copying, which is not one of HackDesk's actions. */
export function CopyMenuShortcut() {
  const { platform } = useContext(ActionShortcutContext);
  return <MenuShortcut>{displayShortcutConfig('mod+c', platform)}</MenuShortcut>;
}

function MenuShortcut({ children }: { children: ReactNode }) {
  return <kbd aria-hidden="true" className="ml-auto pl-4 text-xs text-text-subtle">{children}</kbd>;
}
