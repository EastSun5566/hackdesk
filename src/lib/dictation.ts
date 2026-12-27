export const MAX_DICTATION_LOCALE_LENGTH = 35;

const DICTATION_SETTINGS_CHANGED_EVENT = 'hackdesk:dictation-settings-changed';

/** Settings › Dictation saves through IPC on its own; open notes listen for this to pick up the change. */
export function notifyDictationSettingsChanged() {
  window.dispatchEvent(new Event(DICTATION_SETTINGS_CHANGED_EVENT));
}

export function onDictationSettingsChanged(listener: () => void) {
  window.addEventListener(DICTATION_SETTINGS_CHANGED_EVENT, listener);
  return () => window.removeEventListener(DICTATION_SETTINGS_CHANGED_EVENT, listener);
}
