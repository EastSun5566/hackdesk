import { useSyncExternalStore } from 'react';

import { getHackDeskAPI } from '@/lib/electron-api';
import { trySetStorageItem } from '@/lib/storage';
import { isWindowTranslucency, WINDOW_TRANSLUCENCY_LEVELS, type WindowTranslucency } from '@/lib/window-translucency';

/**
 * How much of the desktop shows through the window frame and sidebar (macOS only, where the window
 * has a vibrancy material behind it; see src/lib/window-translucency.ts). Off by default; kept on
 * this computer. Notes stay opaque unless the editor option below is on.
 */
export const SIDEBAR_TRANSLUCENCY_KEY = 'hackdesk_sidebar_translucency';

export const SIDEBAR_TRANSLUCENCY_LEVELS = WINDOW_TRANSLUCENCY_LEVELS;
export type SidebarTranslucency = WindowTranslucency;

export const SIDEBAR_TRANSLUCENCY_LABELS: Record<SidebarTranslucency, string> = {
  off: 'Off',
  subtle: 'Subtle',
  medium: 'Medium',
  clear: 'Clear',
};

export const isSidebarTranslucency = isWindowTranslucency;

/** Lets the material show through the note cards too, under a tint of the note background. Off by default. */
export const EDITOR_TRANSLUCENCY_KEY = 'hackdesk_editor_translucency';

const listeners = new Set<() => void>();

export function readSidebarTranslucency(): SidebarTranslucency {
  if (typeof window === 'undefined') return 'off';
  try {
    const stored = window.localStorage.getItem(SIDEBAR_TRANSLUCENCY_KEY);
    return isSidebarTranslucency(stored) ? stored : 'off';
  } catch {
    return 'off';
  }
}

/**
 * The page clears its frame through a root attribute (see styles.css), and the main process picks
 * the window material for the level and keeps the window itself transparent. The level only takes
 * effect alongside data-window-vibrancy, which the app sets where the window has a material.
 */
export function applySidebarTranslucency(level = readSidebarTranslucency()) {
  if (typeof document === 'undefined') return;
  if (level === 'off') delete document.documentElement.dataset.sidebarTranslucency;
  else document.documentElement.dataset.sidebarTranslucency = level;
  void getHackDeskAPI()?.app.setWindowTranslucency?.(level);
}

/** Marks the window as having a vibrancy material behind it (macOS), which translucency needs. */
export function applyWindowVibrancy(platform: string) {
  if (typeof document === 'undefined') return;
  if (platform === 'darwin') document.documentElement.dataset.windowVibrancy = '';
  else delete document.documentElement.dataset.windowVibrancy;
}

export function setSidebarTranslucency(level: SidebarTranslucency) {
  trySetStorageItem(window.localStorage, SIDEBAR_TRANSLUCENCY_KEY, level);
  applySidebarTranslucency(level);
  listeners.forEach((listener) => listener());
}

export function readEditorTranslucency(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(EDITOR_TRANSLUCENCY_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Takes effect only while the frame is translucent too (styles.css). */
export function applyEditorTranslucency(enabled = readEditorTranslucency()) {
  if (typeof document === 'undefined') return;
  if (enabled) document.documentElement.dataset.editorTranslucency = '';
  else delete document.documentElement.dataset.editorTranslucency;
}

export function setEditorTranslucency(enabled: boolean) {
  trySetStorageItem(window.localStorage, EDITOR_TRANSLUCENCY_KEY, String(enabled));
  applyEditorTranslucency(enabled);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSidebarTranslucency() {
  return useSyncExternalStore(subscribe, readSidebarTranslucency, () => 'off' as const);
}

export function useEditorTranslucency() {
  return useSyncExternalStore(subscribe, readEditorTranslucency, () => false);
}
