import { expect, it, vi } from 'vitest';

import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import { createAgentCommands } from './commands';

const args = { type: 'object', properties: { times: { type: 'integer' } }, required: ['times'] };
const manifest = parsePluginManifest({
  id: 'me.journal', version: '0.1.0', api: '1', title: 'Journal',
  contributes: { commands: [{ id: 'me.journal.add', title: 'Add', description: 'Adds a line.', args }, { id: 'me.journal.show', title: 'Show', when: 'note' }] },
}, { builtIn: false });

function setup() {
  const runCommand = vi.fn<(id: string, args: unknown) => Promise<unknown>>();
  return { runCommand, ...createAgentCommands({ listPlugins: async () => [manifest], runCommand }) };
}

it('lists the commands with what they take', async () => {
  expect(await setup().list()).toEqual([
    { id: 'me.journal.add', title: 'Add', plugin: 'Journal', description: 'Adds a line.', args },
    { id: 'me.journal.show', title: 'Show', plugin: 'Journal', when: 'note' },
  ]);
});

it('runs one with checked arguments', async () => {
  const { run, runCommand } = setup();
  await run('me.journal.add', { times: '2' });
  await run('me.journal.show', {});
  expect(runCommand.mock.calls).toEqual([['me.journal.add', { times: 2 }], ['me.journal.show', undefined]]);
  await expect(run('me.journal.add', {})).rejects.toThrow('me.journal.add needs the argument times.');
  // One of HackDesk's own, and one that is not there.
  for (const id of ['delete-note', 'me.other.run']) await expect(run(id, {})).rejects.toThrow(`No plugin that is on has a command ${id}.`);
  expect(runCommand).toHaveBeenCalledTimes(2);
});

it.each([['Added.', 'Added.'], [{ count: 2 }, '{"count":2}'], [3, '3'], [undefined, ''], [null, 'null']])('gives %j as text', async (value, text) => {
  const { run, runCommand } = setup();
  runCommand.mockResolvedValue(value);
  expect(await run('me.journal.show', {})).toBe(text);
});
