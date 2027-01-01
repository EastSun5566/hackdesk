import type { PluginApi } from '@hackdesk/plugin';

const KEY = 'text';
/** Where Quick Hack kept it before it became a plugin. */
const OLD_KEY = 'hackdesk_quick_capture_buffer';

function readOld() {
  try {
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? 'null') as { version?: unknown; content?: unknown } | null;
    return old?.version === 1 && typeof old.content === 'string' ? old.content : '';
  } catch {
    return '';
  }
}

/** The text that is not a note yet, which stays when Quick Hack closes. */
export function openUnsentText(storage: PluginApi['storage']) {
  const old = readOld();
  if (old && storage.get(KEY) === undefined) {
    storage.set(KEY, old).then(() => localStorage.removeItem(OLD_KEY), () => undefined);
  }

  return {
    get: () => storage.get<string>(KEY) ?? '',
    set: (text: string) => {
      // One too long to keep is still in the popup, and capturing it is what saves it.
      storage.set(KEY, text || undefined).catch(() => undefined);
    },
  };
}
