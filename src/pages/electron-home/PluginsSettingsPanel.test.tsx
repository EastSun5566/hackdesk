import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/ui/toast';
import type { UserPlugin, UserPlugins } from '@/lib/user-plugins';

import { plugins as windowPlugins } from './plugins';
import { PluginsSettingsPanel } from './PluginsSettingsPanel';

const plugin = (more: Partial<UserPlugin> = {}): UserPlugin => ({
  id: 'acme.daily', title: 'Daily Note', description: 'Opens a note for today.', version: '0.1.0', path: '~/.hackdesk/plugins/acme.daily',
  on: true, allowed: ['notes.read'], files: { version: '0.1.0', permissions: ['notes.read'] }, canGoBack: false, changed: false, error: null, problem: null, ...more,
});

let list: UserPlugins;
let tell: () => void;
const act1 = (name: string) => vi.fn(async (...args: unknown[]) => { calls.push([name, ...args]); return list; });
let calls: unknown[][] = [];
const openFolder = vi.fn(async (): Promise<void> => undefined);
const writeClipboardText = vi.fn(async () => undefined);

beforeEach(() => {
  calls = [];
  list = { plugins: [], off: [], safeMode: null };
  window.hackdeskAPI = {
    getRuntimeEnvironment: () => 'electron',
    app: { writeClipboardText },
    plugins: {
      list: async () => list, turnOn: act1('turnOn'), turnOff: act1('turnOff'), reload: act1('reload'), goBack: act1('goBack'), remove: act1('remove'), start: act1('start'),
      openFolder, onDidChange: (callback: typeof tell) => { tell = callback; return () => undefined; },
    },
  } as unknown as typeof window.hackdeskAPI;
});
afterEach(() => { delete window.hackdeskAPI; vi.clearAllMocks(); });

async function open(shown: UserPlugin[] | UserPlugins = []) {
  list = Array.isArray(shown) ? { plugins: shown, off: [], safeMode: null } : shown;
  render(<><PluginsSettingsPanel active /><Toaster /></>);
  await act(async () => undefined);
}
const click = async (element: HTMLElement) => {
  await act(async () => { fireEvent.click(element); });
};
const button = (name: string) => screen.getByRole('button', { name });
const toggle = () => screen.getByRole('switch', { name: 'Daily Note' });

describe('the Plugins page', () => {
  it('says how to get a plugin when there is none, and what comes with HackDesk', async () => {
    await open();
    expect(screen.getByText('No plugins yet')).toBeInTheDocument();
    expect(screen.getByText('Backlinks, Command Palette, Editor, Export, HackMD, Local Vault, Markdown, Outline, Quick Hack, Quick Open, Slides')).toBeInTheDocument();
    await click(button('Open Folder'));
    expect(openFolder).toHaveBeenCalledOnce();
    openFolder.mockRejectedValueOnce(new Error('No file manager.'));
    await click(button('Open Folder'));
    expect(screen.getByText('No file manager.')).toBeInTheDocument();
  });

  it('looks at the files when it opens, and again when another window changes them', async () => {
    list = { plugins: [plugin()], off: [], safeMode: null };
    const { rerender } = render(<PluginsSettingsPanel active={false} />);
    await act(async () => undefined);
    expect(screen.queryByText('Daily Note')).toBeNull();
    rerender(<PluginsSettingsPanel active />);
    await act(async () => undefined);
    expect(toggle()).toBeChecked();
    list = { plugins: [plugin({ on: false })], off: [], safeMode: null };
    await act(async () => tell());
    expect(toggle()).not.toBeChecked();
  });

  it('asks before a new plugin runs, and passes on what the user allowed', async () => {
    await open([plugin({ on: false, allowed: null, files: { version: '0.1.0', permissions: ['notes.read', 'notes.write', 'network'] } })]);
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload Daily Note' })).toBeNull();
    await click(toggle());
    const dialog = screen.getByRole('alertdialog', { name: 'Turn on “Daily Note”?' });
    expect(dialog).toHaveTextContent('Your notes (read and change), The network');
    expect(dialog).toHaveTextContent('~/.hackdesk/plugins/acme.daily');
    await click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls).toEqual([]);
    await click(toggle());
    await click(button('Turn On'));
    expect(calls).toEqual([['turnOn', 'acme.daily', ['notes.read', 'notes.write', 'network']]]);
  });

  it('also asks about a new plugin that says it uses nothing', async () => {
    await open([plugin({ on: false, allowed: null, files: { version: '0.1.0', permissions: [] } })]);
    await click(toggle());
    expect(screen.getByRole('alertdialog')).toHaveTextContent('UsesNothing in particular');
    expect(calls).toEqual([]);
  });

  it('turns a plugin the user allowed on and off without asking', async () => {
    await open([plugin({ on: false })]);
    await click(toggle());
    list = { plugins: [plugin()], off: [], safeMode: null };
    await act(async () => tell());
    await click(toggle());
    expect(calls).toEqual([['turnOn', 'acme.daily'], ['turnOff', 'acme.daily']]);
  });

  it('asks about a new version only when its files, as they are now, use more', async () => {
    await open([plugin({ changed: true })]);
    expect(screen.getByText('Files changed')).toBeInTheDocument();
    await click(button('Reload Daily Note'));
    expect(calls).toEqual([['reload', 'acme.daily']]);

    calls = [];
    list = { plugins: [plugin({ changed: true, files: { version: '0.2.0', permissions: ['notes.read', 'notes.write', 'shell'] } })], off: [], safeMode: null };
    await click(button('Reload Daily Note'));
    const dialog = screen.getByRole('alertdialog', { name: 'Reload “Daily Note”?' });
    expect(dialog).toHaveTextContent('Version 0.2.0 uses more than 0.1.0.');
    expect(dialog).toHaveTextContent('Your notes (change), Other programs on this computer');
    await click(within(dialog).getByRole('button', { name: 'Reload' }));
    expect(calls).toEqual([['reload', 'acme.daily', ['notes.read', 'notes.write', 'shell']]]);
  });

  it('goes back to the version before, when there is one', async () => {
    await open([plugin()]);
    const name = 'Go back to the last version of Daily Note';
    expect(screen.queryByRole('button', { name })).toBeNull();
    list = { plugins: [plugin({ canGoBack: true, changed: true })], off: [], safeMode: null };
    await act(async () => tell());
    list = { plugins: [plugin({ version: '0.0.9', changed: true })], off: [], safeMode: null };
    await click(button(name));
    expect(calls).toEqual([['goBack', 'acme.daily']]);
    expect(screen.getByText('0.0.9')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name })).toBeNull();
    expect(button('Reload Daily Note')).toBeInTheDocument();
  });

  it('tries files that can\'t be read without asking, to say what is wrong with them', async () => {
    await open([plugin({ on: false, allowed: null, version: null, files: null, error: 'plugin.json is missing.' })]);
    expect(screen.getByRole('alert')).toHaveTextContent('Fix this error to turn it on.');
    await click(toggle());
    expect(calls).toEqual([['turnOn', 'acme.daily']]);
  });

  it('shows an error to fix, and copies it', async () => {
    await open([plugin({ changed: true, error: 'ui.tsx:14:9 Unexpected ";"' })]);
    expect(screen.getByRole('alert')).toHaveTextContent('The new files have an error. 0.1.0 keeps running.');
    await click(button('Copy'));
    expect(writeClipboardText).toHaveBeenCalledWith('acme.daily: ui.tsx:14:9 Unexpected ";"');
    list = { plugins: [plugin({ on: false, error: 'ui.tsx:14:9 Unexpected ";"' })], off: [], safeMode: null };
    await act(async () => tell());
    expect(screen.getByRole('alert')).toHaveTextContent('The new files have an error.');
  });

  it('says when a plugin that is on does not work in this window', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open([plugin()]);
    await act(async () => windowPlugins.add([{
      folder: 'acme.daily', builtIn: false, load: async () => { throw new Error('No weather today'); },
      manifest: { id: 'acme.daily', version: '0.1.0', api: '1', title: 'Daily Note', activation: ['startup'] },
    }]));
    expect(screen.getByRole('alert')).toHaveTextContent('It doesn’t work.Could not start: No weather today');
    await act(async () => windowPlugins.remove('acme.daily'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says when a plugin\'s main.ts does not work', async () => {
    await open([plugin({ problem: 'It stopped answering.' })]);
    expect(screen.getByRole('alert')).toHaveTextContent('It doesn’t work.It stopped answering.');
  });

  it('removes a plugin after asking', async () => {
    await open([plugin()]);
    await click(button('Remove Daily Note'));
    const dialog = screen.getByRole('alertdialog', { name: 'Remove “Daily Note”?' });
    expect(dialog).toHaveTextContent('Its folder and settings move to the Trash.');
    expect(dialog).not.toHaveTextContent('Says it uses');
    await click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(calls).toEqual([['remove', 'acme.daily']]);
  });

  it('starts the plugins again from safe mode, where the switches still work', async () => {
    await open({ plugins: [plugin()], off: [], safeMode: 'crashed' });
    expect(screen.getByText(/crashed while starting them.* Turn off the one you suspect, then start the others\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload Daily Note' })).toBeNull();
    expect(toggle()).toBeChecked();
    await click(toggle());
    await click(button('Start Plugins'));
    expect(calls).toEqual([['turnOff', 'acme.daily'], ['start']]);
  });

  it('turns AI off and on', async () => {
    const ai = () => screen.getByRole('switch', { name: 'AI' });
    await open();
    expect(ai()).toBeChecked();
    vi.mocked(window.hackdeskAPI!.plugins!.turnOff).mockImplementationOnce(async (id) => { calls.push(['turnOff', id]); return { plugins: [], off: [id], safeMode: null }; });
    await click(ai());
    expect(ai()).not.toBeChecked();
    await click(ai());
    expect(ai()).toBeChecked();
    expect(calls).toEqual([['turnOff', 'hackdesk.ai'], ['turnOn', 'hackdesk.ai']]);
  });

  it('says why a change failed', async () => {
    await open([plugin()]);
    vi.mocked(window.hackdeskAPI!.plugins!.turnOff).mockRejectedValueOnce(new Error('There is no plugin in acme.daily any more.'));
    await click(toggle());
    expect(screen.getByText('There is no plugin in acme.daily any more.')).toBeInTheDocument();
    expect(toggle()).toBeEnabled();
  });
});
