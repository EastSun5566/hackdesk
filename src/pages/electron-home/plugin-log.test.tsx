import { Extension, StateEffect } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PLUGIN_CONSOLES_KEY, type PluginLogEntry } from '@/lib/user-plugins';

import { PluginBoundary } from './PluginBoundary';
import { reportPluginError, startPluginLogs } from './plugin-log';

const POSITION = 'hackdesk://renderer/plugins/acme.a/0d9f3a52-5c0e-4b52-9f0c-3a1f5b7a9c11/ui.js:4:29';
let sent: PluginLogEntry[];
let stop: () => void;

/** An error with a stack that has been through the plugin's code. */
function pluginError(message: string) {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at open (hackdesk://renderer/assets/index.js:1:2)\n    at helper (${POSITION})\n    at run (${POSITION.replace('4:29', '9:9')})`;
  return error;
}
const pluginConsole = (id: string) => (globalThis as unknown as Record<string, (id: string) => Console>)[PLUGIN_CONSOLES_KEY](id);

beforeEach(() => {
  sent = [];
  vi.stubGlobal('hackdeskAPI', { plugins: { log: async (entry: PluginLogEntry) => { sent.push(entry); } } });
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
  stop = startPluginLogs();
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps what a plugin writes to its console, as text, and still writes it to the window\'s', () => {
  const own = pluginConsole('acme.a');
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  own.log('opening', { day: 1, big: 2n, cause: new Error('late') }, undefined, 3, document.createElement('p'));
  own.warn(loop);
  own.error('failed:', pluginError('No title'));
  own.info('i');
  own.debug('x'.repeat(5_000));
  expect(sent).toEqual([
    { id: 'acme.a', level: 'log', text: 'opening {"day":1,"big":"2","cause":"late"} undefined 3 <p>' },
    { id: 'acme.a', level: 'warn', text: '[object Object]' },
    { id: 'acme.a', level: 'error', text: `failed: ${POSITION} No title` },
    { id: 'acme.a', level: 'log', text: 'i' },
    { id: 'acme.a', level: 'log', text: 'x'.repeat(2_000) },
  ]);
  expect(console.log).toHaveBeenCalledTimes(1);
  expect(console.warn).toHaveBeenCalledWith(loop);
  expect(own.table).toBe(console.table);
});

it('finds the plugin an error nobody caught came from, once, and leaves out HackDesk\'s own', () => {
  const error = pluginError('No luck');
  // jsdom does not call it for an error event, as a browser does.
  const throwUncaught = (thrown: Error) => window.onerror!(thrown.message, '', 1, 1, thrown);
  expect(throwUncaught(error)).toBe(false);
  reportPluginError('acme.a', error);
  throwUncaught(new Error('HackDesk\'s'));
  const rejection = (reason: unknown) => Object.assign(new Event('unhandledrejection'), { reason });
  window.dispatchEvent(rejection(pluginError('No answer')));
  window.dispatchEvent(rejection('nothing'));
  reportPluginError('hackdesk.outline', new Error('built in'));
  reportPluginError('acme.a', new Error('No start'), 'b1');
  expect(sent).toEqual([
    { id: 'acme.a', level: 'error', text: `${POSITION} No luck` },
    { id: 'acme.a', level: 'error', text: `${POSITION} No answer` },
    { id: 'acme.a', level: 'error', text: 'No start', failedBuild: 'b1' },
  ]);
});

it('has what an editor extension or a view threw', () => {
  const extension: Extension = ViewPlugin.define(() => ({ update: () => { throw pluginError('No update'); } }));
  const view = new EditorView({ extensions: extension });
  view.dispatch({ effects: StateEffect.appendConfig.of([]) });
  view.destroy();
  const Broken = () => { throw pluginError('No view'); };
  render(<PluginBoundary pluginId="acme.a" title="A"><Broken /></PluginBoundary>);
  expect(sent.map(({ text }) => text)).toEqual([`${POSITION} No update`, `${POSITION} No view`]);
});
