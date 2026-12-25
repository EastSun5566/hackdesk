import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toast, Toaster } from '@/components/ui/toast';
import type { PluginApi } from '@/core/plugin-api';

import { plugins } from './plugins';

afterEach(() => {
  act(() => {
    plugins.remove('acme.a');
    toast.dismiss();
  });
  vi.restoreAllMocks();
  window.hackdeskAPI = undefined;
});

async function start() {
  let hd!: PluginApi;
  act(() => plugins.add([{
    folder: 'acme.a',
    builtIn: false,
    manifest: { id: 'acme.a', version: '1.0.0', api: '1', title: 'A', contributes: { commands: [{ id: 'acme.a.run', title: 'Run' }] } },
    load: async () => ({ default: (api: PluginApi) => { hd = api; api.commands.handle('acme.a.run', () => undefined); } }),
  }]));
  await act(() => plugins.runCommand('acme.a.run'));
  return hd;
}

describe('hd.ui.notify', () => {
  async function notify({ focused, answer }: { focused: boolean; answer: () => Promise<boolean> }) {
    const system = vi.fn(answer);
    window.hackdeskAPI = { app: { notify: system } } as unknown as NonNullable<typeof window.hackdeskAPI>;
    vi.spyOn(document, 'hasFocus').mockReturnValue(focused);
    render(<Toaster />);
    const hd = await start();
    await act(async () => { hd.ui.notify('Time for a break', { description: '25 minutes' }); });
    return system;
  }

  it('shows it in the window while the user looks at it', async () => {
    const system = await notify({ focused: true, answer: async () => true });
    expect(screen.getByText('Time for a break')).toBeInTheDocument();
    expect(system).not.toHaveBeenCalled();
  });

  it('uses the system\'s notifications when the user looks elsewhere', async () => {
    const system = await notify({ focused: false, answer: async () => true });
    expect(system).toHaveBeenCalledExactlyOnceWith({ title: 'Time for a break', body: '25 minutes' });
    expect(screen.queryByText('Time for a break')).not.toBeInTheDocument();
  });

  it.each([
    ['another window is in front', async () => false],
    ['the system has none', async () => { throw new Error('No handler'); }],
  ])('shows it in the window when %s', async (_why, answer) => {
    await notify({ focused: false, answer });
    expect(screen.getByText('Time for a break')).toBeInTheDocument();
  });
});

it('has no notes, and says so when asked for one, while no workspace is open', async () => {
  const hd = await start();
  expect(hd.documents.active()).toBeNull();
  expect(hd.notes.list()).toEqual([]);
  expect(hd.notes.list()).toBe(hd.notes.list());
  expect(hd.notes.recent()).toEqual([]);
  expect(hd.folders.list()).toEqual([]);
  expect(hd.folders.active()).toBeNull();
  await expect(hd.notes.show('hackmd://note/a')).rejects.toThrow('No workspace is open.');
  await expect(hd.notes.search('a')).rejects.toThrow('No workspace is open.');
  await expect(hd.folders.show('a')).rejects.toThrow('No workspace is open.');
});
