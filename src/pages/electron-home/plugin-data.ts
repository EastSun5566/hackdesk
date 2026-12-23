import type { PluginDataStore } from '@/core/plugins';
import { getDesktopAPI } from '@/lib/desktop-api';
import type { PluginData, PluginDataChange, PluginDataKind } from '@/lib/user-plugins';

/**
 * This window's copy of what plugins keep, so that they can read it without waiting. The main process has the
 * original, which every window follows.
 */
const copies = new Map<string, Map<string, unknown>>();
const listeners = new Map<string, Set<() => void>>();
/** How many of this window's changes to a value the main process has not answered yet. */
const waiting = new Map<string, number>();

const nameOf = (id: string, kind: PluginDataKind) => `${kind} ${id}`;

function tell(name: string) {
  for (const listener of [...listeners.get(name) ?? []]) listener();
}

function put(name: string, key: string, value: unknown) {
  const values = copies.get(name) ?? new Map<string, unknown>();
  if (JSON.stringify(values.get(key)) === JSON.stringify(value)) return;
  if (value === undefined) values.delete(key);
  else values.set(key, value);
  copies.set(name, values);
  tell(name);
}

function toJson(value: unknown): unknown {
  if (value === undefined) return undefined;
  const text = JSON.stringify(value) as string | undefined;
  if (text === undefined) throw new TypeError('Only JSON can be stored.');
  return JSON.parse(text);
}

export const pluginData: PluginDataStore = {
  get: (id, kind, key) => copies.get(nameOf(id, kind))?.get(key),
  async set(id, kind, key, value) {
    const kept = toJson(value);
    const name = nameOf(id, kind);
    const place = `${name} ${key}`;
    put(name, key, kept);
    const api = getDesktopAPI()?.plugins;
    if (!api?.setData) return;
    waiting.set(place, (waiting.get(place) ?? 0) + 1);
    let left = 0;
    const answer = await api.setData({ id, kind, key, value: kept }).finally(() => {
      left = waiting.get(place)! - 1;
      if (left > 0) waiting.set(place, left);
      else waiting.delete(place);
    });
    // Another window may have changed it after this one, or it could not be kept.
    if (left === 0) put(name, key, answer.value);
    if (answer.error) throw new Error(answer.error);
  },
  onDidChange(id, kind, listener) {
    const name = nameOf(id, kind);
    const all = listeners.get(name) ?? new Set();
    listeners.set(name, all.add(listener));
    return () => { all.delete(listener); };
  },
};

/** Takes what the main process has, as the window opens. */
export function loadPluginData(all: Record<string, PluginData>) {
  for (const [id, data] of Object.entries(all)) {
    for (const kind of ['settings', 'storage'] as const) {
      copies.set(nameOf(id, kind), new Map(Object.entries(data[kind])));
      tell(nameOf(id, kind));
    }
  }
}

/** Follows a change, which can be this window's own. */
export function receivePluginData(change: PluginDataChange) {
  if (!('kind' in change)) {
    for (const kind of ['settings', 'storage'] as const) copies.delete(nameOf(change.id, kind));
    return;
  }
  const { id, kind, key, value } = change;
  // While one of this window's changes is on its way, the answer to that says what the value is.
  if (!waiting.has(`${nameOf(id, kind)} ${key}`)) put(nameOf(id, kind), key, value);
}
