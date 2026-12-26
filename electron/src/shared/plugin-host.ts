import type { OpenedText } from '../../../src/core/documents/open-notes';
import type { PluginDocument, TextEdit } from '../../../src/core/plugin-api';
import type { PluginManifest } from '../../../src/core/plugin-manifest';
import type { ProviderMethod } from '../../../src/core/providers/plugin-provider';
import type { PluginData, PluginDataChange, PluginDataUpdate, PluginLogEntry } from '../../../src/lib/user-plugins';

/**
 * What HackDesk's main process and the plugin host say to each other. The host is a process of its own that
 * runs each plugin's `main.ts` in a thread. `key` names one start of a plugin: a reloaded one has another.
 */

/** What a thread needs to run a plugin. */
export type PluginThreadData = {
  id: string;
  /** The address of the plugin's built `main.ts`. */
  url: string;
  manifest: PluginManifest;
  data: PluginData;
  /** The `PATH` it gets, if not HackDesk's own. */
  path: string | null;
};

/** `will-save` is before a note is saved, and `did-save` after it. */
export type NoteEvent = 'will-save' | 'did-save';

export type ToPluginThread =
  | { type: 'command'; request: number; commandId: string; args: unknown }
  /** Nobody waits for that command any more. */
  | { type: 'cancel'; request: number }
  | { type: 'provider'; request: number; scheme: string; method: ProviderMethod; args: unknown[] }
  /** The answer to `will-save` has what to change in the note. */
  | { type: 'note-event'; request: number; event: NoteEvent; note: PluginDocument }
  | { type: 'answer'; request: number; value?: unknown; error?: string }
  /** What the command the plugin runs reports before it is done. */
  | { type: 'progress'; request: number; value: unknown }
  | { type: 'data'; change: PluginDataChange }
  | { type: 'stop' }
  | { type: 'ping' };

export type FromPluginThread =
  | { type: 'started' }
  /** `log` also says where in the plugin's code. */
  | { type: 'failed'; error: string; log: string }
  /** `handled` is false when the plugin has no handler for the command. */
  | { type: 'done'; request: number; handled: boolean; value?: unknown; error?: string }
  /** What a command reports before it is done. */
  | { type: 'progress'; request: number; value: unknown }
  /** The plugin registered a provider, and what it can do. */
  | { type: 'provides'; scheme: string; methods: ProviderMethod[] }
  /** The events the plugin wants now. */
  | { type: 'listen'; events: NoteEvent[] }
  | { type: 'log'; level: PluginLogEntry['level']; text: string }
  | { type: 'notify'; message: string; description?: string }
  | { type: 'run-command'; request: number; commandId: string; args: unknown }
  /** The plugin doesn't wait for that command any more. */
  | { type: 'cancel'; request: number }
  /** The answer to both is an `OpenedText`. */
  | { type: 'open-note'; request: number; uri: string }
  | { type: 'edit-note'; request: number; uri: string; opened: OpenedText; edits: TextEdit[] }
  | { type: 'set-data'; request: number; update: PluginDataUpdate }
  | { type: 'get-secret'; request: number; name: string }
  | { type: 'pong' }
  | { type: 'stopped' };

export type ToPluginHost =
  | { key: number; start: PluginThreadData }
  | { key: number; end: true }
  | { key: number; message: ToPluginThread };

export type FromPluginHost =
  | { key: number; message: FromPluginThread }
  /** The thread is gone, and why when nobody asked for that. */
  | { key: number; ended: string | null };
