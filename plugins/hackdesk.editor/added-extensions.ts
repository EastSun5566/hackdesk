import type { Extension } from '@codemirror/state';

import type { EditorApi } from './api';

/** What other plugins have added, for every editor. A new list each time, so an editor can compare. */
let added: readonly Extension[] = [];
const listeners = new Set<() => void>();

function change(next: readonly Extension[]) {
  added = next;
  listeners.forEach((listener) => listener());
}

export const addExtension: EditorApi['addExtension'] = (extension) => {
  // An entry of its own, so adding the same extension twice and removing one leaves the other.
  const entry: Extension = [extension];
  change([...added, entry]);
  return () => change(added.filter((other) => other !== entry));
};

export function getAddedExtensions() {
  return added;
}

export function onAddedExtensionsChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
