import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parsePluginManifest } from '../../../../src/core/plugin-manifest';
import { createTrayCommandRunner, listTrayCommands } from './tray-commands';

const plugin = (id: string, slots: object[]) => parsePluginManifest({
  id, version: '1.0.0', api: '1', title: id,
  contributes: { commands: [{ id: `${id}.start`, title: 'Start' }, { id: `${id}.stop`, title: 'Stop' }], slots },
}, { builtIn: false });

describe('listTrayCommands', () => {
  it('lists the commands plugins put in the tray, by their titles and in their order', () => {
    expect(listTrayCommands([
      plugin('me.timer', [
        { slot: 'menu.tray', command: 'me.timer.stop' },
        { slot: 'statusLine', id: 'me.timer.status', title: 'Timer', command: 'me.timer.start' },
        { slot: 'menu.tray', command: 'me.timer.start' },
      ]),
      plugin('me.other', []),
    ])).toEqual([{ id: 'me.timer.stop', title: 'Stop' }, { id: 'me.timer.start', title: 'Start' }]);
  });
});

describe('createTrayCommandRunner', () => {
  const steps: string[] = [];
  const runInBackground = vi.fn(async (): Promise<unknown> => null);
  const runInWindow = vi.fn(async (id: string): Promise<unknown> => { steps.push(`run ${id}`); return null; });
  const onError = vi.fn();
  const command = { id: 'me.timer.start', title: 'Start' };
  const run = createTrayCommandRunner({ runInBackground, showWindow: () => steps.push('show'), runInWindow, onError });

  beforeEach(() => {
    vi.clearAllMocks();
    steps.length = 0;
  });

  it('leaves the windows alone when main.ts handles the command', async () => {
    runInBackground.mockResolvedValueOnce({ handled: true });
    await run(command);
    expect(runInBackground).toHaveBeenCalledWith('me.timer.start', undefined);
    expect(steps).toEqual([]);
  });

  it('shows a window first for any other command', async () => {
    await run(command);
    expect(steps).toEqual(['show', 'run me.timer.start']);
    expect(onError).not.toHaveBeenCalled();
  });

  it('says why a command failed', async () => {
    const error = new Error('No.');
    runInBackground.mockRejectedValueOnce(error);
    await run(command);
    expect(steps).toEqual([]);
    runInWindow.mockRejectedValueOnce(error);
    await run(command);
    expect(onError.mock.calls).toEqual([[command, error], [command, error]]);
  });
});
