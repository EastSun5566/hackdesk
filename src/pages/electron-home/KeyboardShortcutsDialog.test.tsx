import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KeyboardShortcutsDialog } from './KeyboardShortcutsDialog';
import { plugins } from './plugins';

function fixture(extra = {}) {
  return render(<KeyboardShortcutsDialog open region="tabs" returnFocus={null} platform="darwin" characterShortcutsEnabled onOpenChange={vi.fn()} onCustomize={vi.fn()} {...extra} />);
}
describe('keyboard shortcuts help', () => {
  it('opens search and distinguishes widget keys, current region and all actions', async () => {
    fixture();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search keyboard shortcuts' })).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Current Region: Tabs' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Move tab focus')).toBeInTheDocument();
    expect(screen.queryByText('New Folder')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All Actions' }));
    expect(screen.getByText('New Folder')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'half page' } });
    expect(screen.getByText('Scroll Half Page Down')).toBeInTheDocument();
    expect(screen.queryByText('New Folder')).not.toBeInTheDocument();
  });
  it('shows actual custom keys and disabled status, and opens customization', () => {
    const onCustomize = vi.fn();
    fixture({ shortcuts: { 'show-keyboard-shortcuts': 'mod+e', 'focus-next-tab': 'none' }, characterShortcutsEnabled: false, onCustomize });
    expect(screen.getByText('⌘E')).toBeInTheDocument();
    expect(screen.queryByText('⌃Tab')).not.toBeInTheDocument();
    expect(screen.getAllByText('Disabled').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Customize in Settings' }));
    expect(onCustomize).toHaveBeenCalledOnce();
  });
  it('lists a global shortcut once, with the keys the user chose', () => {
    fixture({ shortcuts: { 'hackdesk.quick-hack.popup': 'control+alt+j' } });
    fireEvent.click(screen.getByRole('button', { name: 'All Actions' }));
    expect(screen.getByText('Quick Hack').closest('li')).toHaveTextContent('Quick HackFrom any app⌃⌥J');
  });
  it('lists the command of a plugin while it is there', () => {
    fixture();
    fireEvent.click(screen.getByRole('button', { name: 'All Actions' }));
    act(() => plugins.add([{
      folder: 'acme.board',
      manifest: {
        id: 'acme.board', version: '1.0.0', api: '1', title: 'Board',
        contributes: {
          commands: [{ id: 'acme.board.tidy', title: 'Tidy Board' }],
          keybindings: [{ command: 'acme.board.tidy', key: 'mod+alt+8' }],
        },
      },
      builtIn: false,
    }]));
    expect(screen.getByText('Tidy Board').closest('li')).toHaveTextContent('⌥⌘8');
    act(() => plugins.remove('acme.board'));
    expect(screen.queryByText('Tidy Board')).toBeNull();
  });
});
