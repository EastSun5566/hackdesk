import type { PluginManifest } from '../../../src/core/plugin-manifest';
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
};

export type ToPluginThread =
  | { type: 'command'; request: number; commandId: string; args: unknown }
  | { type: 'answer'; request: number; value?: unknown; error?: string }
  | { type: 'data'; change: PluginDataChange }
  | { type: 'stop' }
  | { type: 'ping' };

export type FromPluginThread =
  | { type: 'started' }
  /** `log` also says where in the plugin's code. */
  | { type: 'failed'; error: string; log: string }
  /** `handled` is false when the plugin has no handler for the command. */
  | { type: 'done'; request: number; handled: boolean; value?: unknown; error?: string }
  | { type: 'log'; level: PluginLogEntry['level']; text: string }
  | { type: 'notify'; message: string; description?: string }
  | { type: 'run-command'; request: number; commandId: string; args: unknown }
  | { type: 'set-data'; request: number; update: PluginDataUpdate }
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
