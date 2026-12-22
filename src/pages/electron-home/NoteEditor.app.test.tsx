import { act, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { getEditorStatusSnapshot } from '@/lib/editor-status-store';
import { loadEditor } from '@/test/load-editor';

import { setFocusEditorOnOpen } from './note-focus-preference';
import { NoteEditor } from './NoteEditor';
import { setSplitStatusLine } from './split-status-line-preference';
import { setStatusLineVisible } from './status-line-preference';

beforeAll(loadEditor);
afterEach(() => {
  delete window.hackdeskAPI;
  act(() => {
    setFocusEditorOnOpen(true);
    setSplitStatusLine(false);
    setStatusLineVisible(true);
  });
});

const views = () => screen.getAllByTestId('hackmd-markdown-editor')
  .map((element) => EditorView.findFromDOM(element.querySelector<HTMLElement>('.cm-editor')!)!);

describe('the editor and the app around it', () => {
  it('tells the status line about the editor used last, then the one that is left, then none', async () => {
    const first = render(<NoteEditor value={'One\ntwo three'} onChange={vi.fn()} />);
    expect(getEditorStatusSnapshot()).toMatchObject({ active: true, editorMode: 'standard', line: 1, column: 1, wordCount: 3 });

    const second = render(<NoteEditor value="你好" onChange={vi.fn()} />);
    expect(getEditorStatusSnapshot().wordCount).toBe(3);
    act(() => {
      views()[1].focus();
      views()[1].dispatch({ selection: { anchor: 1 } });
    });
    expect(getEditorStatusSnapshot()).toMatchObject({ line: 1, column: 2, wordCount: 2 });
    act(() => views()[1].dispatch({ changes: { from: 2, insert: ' word' } }));
    await waitFor(() => expect(getEditorStatusSnapshot().wordCount).toBe(3));

    second.unmount();
    expect(getEditorStatusSnapshot()).toMatchObject({ active: true, line: 1, column: 1, wordCount: 3 });
    act(() => views()[0].dispatch({ selection: { anchor: 6 } }));
    expect(getEditorStatusSnapshot()).toMatchObject({ line: 2, column: 3 });
    first.unmount();
    expect(getEditorStatusSnapshot().active).toBe(false);
  });

  it('shows the mode itself, unless the split status line does', async () => {
    render(<NoteEditor editorMode="vim" value="One" onChange={vi.fn()} />);
    const modeBar = () => document.querySelector('.cm-vim-panel');
    await waitFor(() => expect(modeBar()).toBeInTheDocument());
    act(() => setSplitStatusLine(true));
    await waitFor(() => expect(modeBar()).not.toBeInTheDocument());
    act(() => setStatusLineVisible(false));
    await waitFor(() => expect(modeBar()).toBeInTheDocument());
  });

  it('opens a note rendered throughout when opening does not put the cursor in it', () => {
    const { unmount } = render(<NoteEditor value="# Title" onChange={vi.fn()} />);
    expect(views()[0].contentDOM).toHaveTextContent('# Title');
    unmount();
    act(() => setFocusEditorOnOpen(false));
    render(<NoteEditor value="# Title" onChange={vi.fn()} />);
    expect(views()[0].contentDOM.textContent).toBe('Title');
  });

  it('leaves the menus their keys on macOS', () => {
    const setMenuShortcutsIgnored = vi.fn();
    window.hackdeskAPI = { platform: 'darwin', app: { setMenuShortcutsIgnored } } as unknown as typeof window.hackdeskAPI;
    render(<NoteEditor editorMode="emacs" value="One" onChange={vi.fn()} />);
    act(() => views()[0].focus());
    expect(setMenuShortcutsIgnored).not.toHaveBeenCalled();
  });
});
