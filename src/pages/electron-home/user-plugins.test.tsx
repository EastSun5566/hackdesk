import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/ui/toast';
import type { PluginApi } from '@/core/plugin-api';
import type { BuiltInPluginApi } from '@/core/plugin-api-proposed';
import { parsePluginManifest } from '@/core/plugin-manifest';
import { PROVIDED_PACKAGES_KEY, type PluginData, type ProvidedPackage, type RunningPlugin, type RunningPlugins } from '@/lib/user-plugins';

import { pluginData } from './plugin-data';
import { plugins } from './plugins';
import { runCommandFromMain, runUserPlugins, startUserPlugin, useUserPlugins } from './user-plugins';

function running(id: string, build: string, more: Partial<RunningPlugin> = {}): RunningPlugin {
  return {
    id, build, codeUrl: `test:${id}/${build}`, styleUrl: null, packages: [], hasMain: false,
    manifest: parsePluginManifest({
      id, version: '1.0.0', api: '1', title: id, activation: ['startup'],
      contributes: { commands: [{ id: `${id}.run`, title: 'Run' }] },
    }, { builtIn: false }),
    ...more,
  };
}

/** Loads code that says which build ran, and which stopped. */
function createCode() {
  const log: string[] = [];
  const importCode = vi.fn(async (url: string) => ({
    default: (hd: PluginApi) => {
      log.push(`start ${url}`);
      hd.commands.handle(`${url.slice('test:'.length).split('/')[0]}.run`, () => url);
      hd.onStop(() => log.push(`stop ${url}`));
    },
  }));
  return { log, importCode };
}

afterEach(() => act(() => runUserPlugins([])));

describe('running the user\'s plugins in a window', () => {
  it('starts, replaces and stops them as the user changes them, and leaves the others alone', async () => {
    const { log, importCode } = createCode();
    runUserPlugins([running('acme.a', '1'), running('acme.b', '1')], importCode);
    await vi.waitFor(() => expect(log).toEqual(['start test:acme.a/1', 'start test:acme.b/1']));
    await expect(plugins.runCommand('acme.a.run')).resolves.toBe('test:acme.a/1');

    log.length = 0;
    runUserPlugins([running('acme.a', '2'), running('acme.b', '1')], importCode);
    await vi.waitFor(() => expect(log).toEqual(['stop test:acme.a/1', 'start test:acme.a/2']));

    log.length = 0;
    runUserPlugins([running('acme.b', '1')], importCode);
    expect(log).toEqual(['stop test:acme.a/2']);
    expect(plugins.manifests().map(({ id }) => id)).not.toContain('acme.a');
    await expect(plugins.runCommand('acme.b.run')).resolves.toBe('test:acme.b/1');
  });

  it('gives them HackDesk\'s packages before their code loads, but not what may still change', async () => {
    const seen: unknown[] = [];
    const packages: ProvidedPackage[] = ['react', '@hackdesk/plugin', '@codemirror/state'];
    runUserPlugins([running('acme.a', '1', { packages })], async () => {
      const provided = (globalThis as unknown as Record<string, Record<string, Record<string, unknown>>>)[PROVIDED_PACKAGES_KEY];
      seen.push(...packages.map((name) => Object.keys(provided[name]).length > 0));
      seen.push(provided.react.default === (await import('react')).default, provided['@codemirror/state'].EditorState === (await import('@codemirror/state')).EditorState);
      return { default: (hd: BuiltInPluginApi) => { void hd.proposed; } };
    });
    await vi.waitFor(() => expect(plugins.failures()).toEqual([{ plugin: 'acme.a', error: expect.stringContaining('hd.proposed') as string }]));
    expect(seen).toEqual([true, true, true, true, true]);
  });

  it('starts one now when asked, and says what is wrong with it', async () => {
    const lazy = (id: string) => {
      const plugin = running(id, '1');
      return { ...plugin, manifest: { ...plugin.manifest, activation: [] } };
    };
    const { log, importCode } = createCode();
    runUserPlugins([lazy('acme.a')], importCode);
    expect(log).toEqual([]);
    await expect(startUserPlugin('acme.a')).resolves.toBeNull();
    await expect(startUserPlugin('acme.a')).resolves.toBeNull();
    expect(log).toEqual(['start test:acme.a/1']);

    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    runUserPlugins([lazy('acme.b')], async () => { throw new Error('No luck'); });
    await expect(startUserPlugin('acme.b')).resolves.toBe('Could not start: No luck');
    await expect(startUserPlugin('acme.a')).resolves.toBe('It is not in the HackDesk window.');
  });

  it('has the styles of a plugin only while it runs', async () => {
    const styles = () => [...document.querySelectorAll('link[rel=stylesheet]')].map((link) => link.getAttribute('href'));
    const { log, importCode } = createCode();
    runUserPlugins([running('acme.a', '1', { styleUrl: 'test:a.css' })], importCode);
    await vi.waitFor(() => expect(log).toHaveLength(1));
    expect(styles()).toEqual(['test:a.css']);
    runUserPlugins([]);
    expect(styles()).toEqual([]);
  });
});

describe('useUserPlugins', () => {
  let tell: (running: RunningPlugins) => void;
  const stopListening = vi.fn();
  const confirmStarted = vi.fn(async () => undefined);

  function provide(opened: RunningPlugins) {
    window.hackdeskAPI = {
      getRuntimeEnvironment: () => 'electron',
      plugins: {
        open: async () => opened,
        confirmStarted,
        onDidChange: (callback: typeof tell) => { tell = callback; return stopListening; },
      },
    } as unknown as typeof window.hackdeskAPI;
  }

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    vi.useRealTimers();
    delete window.hackdeskAPI;
  });
  const ids = (author = 'acme.') => plugins.manifests().map(({ id }) => id).filter((id) => id.startsWith(author));

  it('runs what is on, follows changes, and says when they have run for a while', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    provide({ plugins: [running('acme.a', '1')], off: [], safeMode: null });
    const { unmount } = renderHook(() => useUserPlugins(() => undefined));
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(ids()).toEqual(['acme.a']);
    await act(async () => tell({ plugins: [running('acme.b', '1')], off: [], safeMode: null }));
    expect(ids()).toEqual(['acme.b']);
    // The new one gets as long as the first.
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(confirmStarted).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(confirmStarted).toHaveBeenCalledOnce();
    unmount();
    expect(stopListening).toHaveBeenCalledOnce();
  });

  it('runs those that come with HackDesk, except the ones that are off', async () => {
    const hasAi = () => ids('hackdesk.').includes('hackdesk.ai');
    const all = ids('hackdesk.');
    expect(hasAi()).toBe(true);
    provide({ plugins: [], off: ['hackdesk.ai'], safeMode: null });
    renderHook(() => useUserPlugins(() => undefined));
    await act(async () => undefined);
    expect(hasAi()).toBe(false);
    await expect(plugins.runCommand('hackdesk.ai.menu')).rejects.toThrow();
    // The others are needed.
    await act(async () => tell({ plugins: [], off: ['hackdesk.ai', 'hackdesk.editor'], safeMode: null }));
    expect(ids('hackdesk.')).toHaveLength(all.length - 1);
    await act(async () => tell({ plugins: [], off: [], safeMode: null }));
    expect(ids('hackdesk.').sort()).toEqual(all.sort());
  });

  it('lets a plugin read what is kept for it as soon as it starts', async () => {
    let answer!: (data: Record<string, PluginData>) => void;
    provide({ plugins: [running('acme.a', '1')], off: [], safeMode: null });
    Object.assign(window.hackdeskAPI!.plugins!, { readData: () => new Promise((resolve) => { answer = resolve; }) });
    renderHook(() => useUserPlugins(() => undefined));
    await act(async () => undefined);
    expect(ids()).toEqual([]);
    await act(async () => answer({ 'acme.a': { settings: {}, storage: { done: 3 } } }));
    expect(ids()).toEqual(['acme.a']);
    expect(pluginData.get('acme.a', 'storage', 'done')).toBe(3);
  });

  it('runs a command that comes as the window opens once it has its plugins', async () => {
    let answer!: (running: RunningPlugins) => void;
    provide({ plugins: [], off: [], safeMode: null });
    Object.assign(window.hackdeskAPI!.plugins!, { open: () => new Promise((resolve) => { answer = resolve; }) });
    renderHook(() => useUserPlugins(() => undefined));
    const runInBackground = vi.fn(async () => 'done');
    Object.assign(window.hackdeskAPI!.plugins!, { runInBackground });
    const ran = runCommandFromMain('acme.a.run', { times: 2 });
    const started = startUserPlugin('acme.a');
    await act(async () => answer({ plugins: [running('acme.a', '1', { codeUrl: null, hasMain: true })], off: [], safeMode: null }));
    await expect(ran).resolves.toBe('done');
    await expect(started).resolves.toBeNull();
    expect(runInBackground).toHaveBeenCalledExactlyOnceWith('acme.a.run', { times: 2 }, undefined);
  });

  it('runs one that comes when they could not start, too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    provide({ plugins: [], off: [], safeMode: null });
    Object.assign(window.hackdeskAPI!.plugins!, { open: async () => { throw new Error('No.'); } });
    renderHook(() => useUserPlugins(() => undefined));
    vi.spyOn(plugins, 'runAnyCommand').mockResolvedValueOnce('ran');
    await expect(runCommandFromMain('new-note', undefined)).resolves.toBe('ran');
  });

  it('says why they are not running, and opens the page to do something about it', async () => {
    provide({ plugins: [], off: [], safeMode: 'crashed' });
    const openPage = vi.fn();
    render(<Toaster />);
    renderHook(() => useUserPlugins(openPage));
    expect(await screen.findByText('Your plugins are not running')).toBeInTheDocument();
    expect(screen.getByText(/crashed while starting them/)).toBeInTheDocument();
    act(() => screen.getByRole('button', { name: 'Review' }).click());
    expect(openPage).toHaveBeenCalledOnce();
  });
});
