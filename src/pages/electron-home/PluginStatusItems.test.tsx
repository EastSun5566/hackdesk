import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerEditor } from '@/core/editors';
import type { PluginApi } from '@/core/plugin-api';
import type { ElectronActionContext } from '@/lib/electron-actions';
import { createFakeEditor } from '@/test/fake-editor';

import { KeyHintBar } from './KeyHintBar';
import { plugins } from './plugins';

const ID = 'acme.timer';
const actionContext = { canCreate: true, hasToken: true, openTabCount: 1, paneCount: 1, workspaceFeatures: [], noteFeatures: [] } as unknown as ElectronActionContext;
const onRunCommand = vi.fn();

function add(setup: (hd: PluginApi) => void) {
  plugins.add([{
    folder: ID, builtIn: false, load: async () => ({ default: setup }),
    manifest: {
      id: ID, version: '0.1.0', api: '1', title: 'Timer',
      contributes: {
        commands: [{ id: `${ID}.toggle`, title: 'Toggle Timer' }],
        slots: [
          { slot: 'statusLine', id: `${ID}.time`, title: 'Time left', command: `${ID}.toggle` },
          { slot: 'statusLine', id: `${ID}.done`, title: 'Done today' },
        ],
      },
    },
  }]);
}
const show = (props: Partial<Parameters<typeof KeyHintBar>[0]> = {}) => (
  <>
    <div ref={(element) => { if (element) registerEditor(element, createFakeEditor()); }}><div role="textbox" tabIndex={0} /></div>
    <KeyHintBar actionContext={actionContext} shortcuts={undefined} platform="darwin" characterShortcutsEnabled
      onOpenShortcuts={() => undefined} onRunCommand={onRunCommand} sidebarWidth={280} {...props} />
  </>
);

afterEach(() => { act(() => plugins.remove(ID)); vi.clearAllMocks(); });

describe('what plugins show in the status line', () => {
  it('is there until the plugin goes, as a button when it has a command', async () => {
    render(show());
    await act(async () => add((hd) => {
      hd.slots.register(`${ID}.time`, () => '24:31');
      hd.slots.register(`${ID}.done`, () => '3 done');
    }));
    const time = await screen.findByRole('button', { name: '24:31' });
    expect(time).toHaveAccessibleDescription('Time left');
    fireEvent.click(time);
    expect(onRunCommand).toHaveBeenCalledWith(`${ID}.toggle`);
    // The focus stays in the note.
    const press = createEvent.mouseDown(time);
    fireEvent(time, press);
    expect(press.defaultPrevented).toBe(true);
    expect(screen.getByText('3 done').closest('button')).toBeNull();
    act(() => plugins.remove(ID));
    expect(screen.queryByText('3 done')).toBeNull();
  });

  it('stays while the user types, and goes on when the line changes around it', async () => {
    let mounted = 0;
    add((hd) => {
      hd.slots.register(`${ID}.time`, () => { const [count] = useState(() => { mounted += 1; return mounted; }); return `Mounted ${count}`; });
      hd.slots.register(`${ID}.done`, () => null);
    });
    const { rerender } = render(show());
    const item = await screen.findByRole('button', { name: 'Mounted 1' });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'a' });
    expect(screen.getByTestId('key-hints')).toHaveClass('opacity-0');
    expect(item.closest('.opacity-0')).toBeNull();

    rerender(show({ leader: { path: [], items: [] } as unknown as Parameters<typeof KeyHintBar>[0]['leader'] }));
    rerender(show({ splitStatusLine: true }));
    expect(screen.getByTestId('key-hint-half-right')).toBeInTheDocument();
    rerender(show({ keyHintsVisible: false }));
    expect(screen.getByRole('button', { name: 'Mounted 1' })).toBe(item);
    // Only the keys are hidden.
    expect(screen.queryByTestId('key-hints')).toBeNull();
    expect(screen.queryByRole('button', { name: /Shortcuts/ })).toBeNull();
  });

  it('says when an item fails, and keeps the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    add((hd) => {
      hd.slots.register(`${ID}.time`, () => { throw new Error('No clock'); });
      hd.slots.register(`${ID}.done`, () => '3 done');
    });
    render(show());
    expect(await screen.findByRole('alert')).toHaveTextContent('Time left stopped working.');
    expect(screen.getByText('3 done')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('leaves no line when there is nothing to show', () => {
    render(show({ keyHintsVisible: false }));
    expect(screen.queryByRole('note')).toBeNull();
  });
});
