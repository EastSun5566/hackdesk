const NAMES: Record<string, string> = { darwin: 'Finder', win32: 'File Explorer' };

/** What the app calls the system's file manager. */
export function fileManagerName(platform: string | undefined) {
  return NAMES[platform ?? ''] ?? 'File Manager';
}

// The main process has no window, and the page has no process.
const platform = (typeof window === 'undefined' ? undefined : window.hackdeskAPI?.platform)
  ?? (typeof process === 'undefined' ? undefined : process.platform);

export const FILE_MANAGER = fileManagerName(platform);
