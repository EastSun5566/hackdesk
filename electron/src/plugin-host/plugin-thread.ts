import { followRun, toCommandRun } from '../../../src/core/command-run';
import type { OpenedText } from '../../../src/core/documents/open-notes';
import { readTextEdits } from '../../../src/core/documents/text-edits';
import type { CommandHandler, CommandRunOptions, PluginDocument, TextEdit } from '../../../src/core/plugin-api';
import { createPluginDataCopy } from '../../../src/core/plugin-data-copy';
import { createLoggedConsole, describeForLog } from '../../../src/core/plugin-log-text';
import * as mainApi from '../../../src/core/plugin-main-api';
import { readDeclaredSetting } from '../../../src/core/plugin-settings';
import { MAX_PLUGIN_LOG_TEXT, PROVIDED_PACKAGES_KEY, type PluginDataKind, type PluginDataUpdateResult } from '../../../src/lib/user-plugins';
import type { FromPluginThread, NoteEvent, PluginThreadData, ToPluginThread } from '../shared/plugin-host';

const REQUIRED_METHODS = ['list', 'read', 'write'] as const;
const PROVIDER_METHODS = [...REQUIRED_METHODS, 'create', 'delete', 'moveNote', 'createFolder', 'updateFolder', 'moveFolder', 'deleteFolder'] as const;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs a plugin's `main.ts` with its `hd`. All of it ends with the thread, so nothing here is taken away again. */
export function createPluginThread({ id, url, manifest, data }: PluginThreadData, { send, importCode }: {
  send: (message: FromPluginThread) => void;
  importCode: (url: string) => Promise<unknown>;
}) {
  const handlers = new Map<string, CommandHandler>();
  const noteListeners: { event: NoteEvent; listener: (note: PluginDocument) => unknown }[] = [];
  const providers = new Map<string, mainApi.Provider>();
  const stopCallbacks: (() => void | Promise<void>)[] = [];
  /** What waits for an answer of the main process. */
  const asked = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; onProgress?: (value: unknown) => void }>();
  /** The commands someone waits for, by the request of the main process. */
  const running = new Map<number, AbortController>();
  let lastRequest = 0;

  function ask(make: (request: number) => FromPluginThread, { signal, onProgress }: CommandRunOptions = {}) {
    const answered = new AbortController();
    return new Promise<unknown>((resolve, reject) => {
      lastRequest += 1;
      // First, because what a plugin gives may be something that can't be sent.
      send(make(lastRequest));
      const request = lastRequest;
      asked.set(request, { resolve, reject, onProgress });
      signal?.addEventListener('abort', () => {
        if (asked.delete(request)) send({ type: 'cancel', request });
      }, { once: true, signal: answered.signal });
      // One signal may be for many commands.
    }).finally(() => { answered.abort(); });
  }

  const log = (level: 'log' | 'warn' | 'error', text: string) => send({ type: 'log', level, text: text.slice(0, MAX_PLUGIN_LOG_TEXT) });
  const logError = (error: unknown) => log('error', describeForLog(error));

  const kept = createPluginDataCopy((update) => ask((request) => ({ type: 'set-data', request, update })) as Promise<PluginDataUpdateResult>);
  kept.load({ [id]: data });
  const watch = (kind: PluginDataKind) => (listener: () => void) => kept.store.onDidChange(id, kind, () => {
    try {
      listener();
    } catch (error) {
      logError(error);
    }
  });

  const listenTo = (event: NoteEvent) => (listener: (note: PluginDocument) => unknown) => {
    const entry = { event, listener };
    const tell = () => send({ type: 'listen', events: [...new Set(noteListeners.map((added) => added.event))] });
    noteListeners.push(entry);
    tell();
    return () => {
      const index = noteListeners.indexOf(entry);
      if (index === -1) return;
      noteListeners.splice(index, 1);
      tell();
    };
  };

  const toOpenedNote = (uri: string, opened: OpenedText): mainApi.OpenedNote => ({
    uri,
    title: opened.title,
    text: opened.text,
    edit: async (edits) => {
      const checked = readTextEdits(edits, opened.text.length);
      return toOpenedNote(uri, await ask((request) => ({ type: 'edit-note', request, uri, opened, edits: checked })) as OpenedText);
    },
  });

  const hd: mainApi.PluginMainApi = {
    commands: {
      handle: (commandId, handler) => {
        if (!manifest.contributes.commands.some((command) => command.id === commandId)) {
          throw new Error(`${commandId} is not declared in ${id}'s plugin.json.`);
        }
        handlers.set(commandId, handler);
        return () => {
          if (handlers.get(commandId) === handler) handlers.delete(commandId);
        };
      },
      run: (commandId, args, options) => followRun(async (followed) => {
        const handler = handlers.get(commandId);
        return handler
          ? handler(args, toCommandRun(followed))
          : ask((request) => ({ type: 'run-command', request, commandId, args }), followed);
      }, options),
    },
    documents: {
      open: async (uri) => toOpenedNote(uri, await ask((request) => ({ type: 'open-note', request, uri: String(uri) })) as OpenedText),
      onWillSave: listenTo('will-save'),
      onDidSave: listenTo('did-save'),
    },
    onStop: (callback) => { stopCallbacks.push(callback); },
    providers: {
      register: (scheme, provider) => {
        if (!manifest.contributes.providers.some((declared) => declared.scheme === scheme)) {
          throw new Error(`${scheme} is not a provider in ${id}'s plugin.json.`);
        }
        const missing = REQUIRED_METHODS.find((method) => typeof provider[method] !== 'function');
        if (missing) throw new Error(`The provider of ${scheme} needs ${missing}.`);
        providers.set(scheme, provider);
        send({ type: 'provides', scheme, methods: PROVIDER_METHODS.filter((method) => typeof provider[method] === 'function') });
      },
    },
    secrets: {
      get: async (name) => {
        const { settings } = manifest.contributes;
        if (!Object.hasOwn(settings, name) || settings[name].type !== 'secret') throw new Error(`${name} is not a secret in ${id}'s plugin.json.`);
        return ask((request) => ({ type: 'get-secret', request, name })) as Promise<string | null>;
      },
    },
    settings: {
      get: <Value,>(name: string) => readDeclaredSetting(manifest, name, kept.store.get(id, 'settings', name)) as Value,
      onDidChange: watch('settings'),
    },
    storage: {
      get: <Value,>(key: string) => kept.store.get(id, 'storage', key) as Value | undefined,
      set: (key, value) => kept.store.set(id, 'storage', key, value),
      onDidChange: watch('storage'),
    },
    ui: {
      notify: (message, options) => send({ type: 'notify', message: String(message), description: options?.description }),
    },
  };

  async function activate() {
    const module = await importCode(url) as { default?: unknown };
    if (typeof module.default !== 'function') throw new Error('main.ts must export a default function.');
    await (module.default as (hd: mainApi.PluginMainApi) => unknown)(hd);
  }

  async function runCommand({ request, commandId, args }: Extract<ToPluginThread, { type: 'command' }>) {
    const handler = handlers.get(commandId);
    if (!handler) {
      send({ type: 'done', request, handled: false });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    running.set(request, controller);
    try {
      const value = await handler(args, { signal, progress: (reported) => { if (running.has(request)) send({ type: 'progress', request, value: reported }); } });
      send({ type: 'done', request, handled: true, value });
    } catch (error) {
      // One that was cancelled did what it was told.
      if (!signal.aborted) logError(error);
      send({ type: 'done', request, handled: true, error: messageOf(error) });
    } finally {
      running.delete(request);
    }
  }

  async function callProvider({ request, scheme, method, args }: Extract<ToPluginThread, { type: 'provider' }>) {
    try {
      const provider = providers.get(scheme);
      if (!provider) throw new Error(`${id} did not register ${scheme} as it started.`);
      if (typeof provider[method] !== 'function') throw new Error(`${id} has no ${method} for ${scheme}.`);
      const answer = await (provider[method] as (...args: unknown[]) => unknown)(...args);
      send({ type: 'done', request, handled: true, value: answer });
    } catch (error) {
      logError(error);
      send({ type: 'done', request, handled: true, error: messageOf(error) });
    }
  }

  async function runNoteListeners({ request, event, note }: Extract<ToPluginThread, { type: 'note-event' }>) {
    const edits: TextEdit[] = [];
    let error: string | undefined;
    for (const { listener } of noteListeners.filter((added) => added.event === event)) {
      try {
        const result = await listener({ ...note });
        if (event === 'will-save') edits.push(...readTextEdits(result, note.text.length));
      } catch (failure) {
        logError(failure);
        error ??= messageOf(failure);
      }
    }
    send({ type: 'done', request, handled: true, value: edits, ...(error === undefined ? {} : { error }) });
  }

  return {
    /** What the plugin's code finds in `globalThis`. */
    globals: {
      console: createLoggedConsole(log),
      [PROVIDED_PACKAGES_KEY]: { '@hackdesk/plugin/main': mainApi },
    },
    logError,
    async start() {
      try {
        await activate();
        send({ type: 'started' });
      } catch (error) {
        send({ type: 'failed', error: messageOf(error), log: describeForLog(error) });
      }
    },
    async receive(message: ToPluginThread) {
      switch (message.type) {
        case 'command':
          await runCommand(message);
          return;
        case 'cancel':
          running.get(message.request)?.abort();
          running.delete(message.request);
          return;
        case 'progress':
          asked.get(message.request)?.onProgress?.(message.value);
          return;
        case 'note-event':
          await runNoteListeners(message);
          return;
        case 'provider':
          await callProvider(message);
          return;
        case 'answer': {
          const waiting = asked.get(message.request);
          asked.delete(message.request);
          if (message.error === undefined) waiting?.resolve(message.value);
          else waiting?.reject(new Error(message.error));
          return;
        }
        case 'data':
          kept.receive(message.change);
          return;
        case 'ping':
          send({ type: 'pong' });
          return;
        case 'stop':
          for (const callback of stopCallbacks.splice(0).reverse()) {
            try {
              await callback();
            } catch (error) {
              logError(error);
            }
          }
          send({ type: 'stopped' });
      }
    },
  };
}
