import { createRef, StrictMode, type RefObject } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { redo, undo } from '@codemirror/commands';

import { revealInitialSelection } from '../../../plugins/hackdesk.editor/hfm-decoration-ranges';
import { hfmFixtures } from '../../../plugins/hackdesk.editor/hfm-fixtures';
import { formatMarkdownImage } from '@/lib/markdown-image';
import { editorOf, type Editor } from '@/core/editors';

import { NoteEditor } from './NoteEditor';
import { ActionShortcutContext } from './ActionShortcutContext';
import { ThemeProvider, useTheme } from '@/components/theme-provider';

function ThemedEditorHarness({ editorRef }: { editorRef: RefObject<Editor> }) {
  const { cancelPreview, previewTheme, typography } = useTheme();

  return (
    <>
      <button type="button" onClick={() => previewTheme({ theme: 'dark' })}>Preview dark</button>
      <button type="button" onClick={() => previewTheme({
        typography: { ...typography, uiFontSize: 16, editorFontSize: 20 },
      })}>Preview font sizes</button>
      <button type="button" onClick={cancelPreview}>Cancel preview</button>
      <NoteEditor ref={editorRef} editorMode="vim" value="# Hello" onChange={vi.fn()} />
    </>
  );
}

describe('NoteEditor', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('formats markdown image insertion with escaped alt text', () => {
    expect(formatMarkdownImage('selected].png', 'attachments/selected.png')).toBe('![selected\\].png](attachments/selected.png)');
    expect(formatMarkdownImage('', 'attachments/image.png')).toBe('![image](attachments/image.png)');
  });

  it('mounts a single CodeMirror editor with raw markdown as the source', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value="# Hello" onChange={vi.fn()} />);

    const editor = await screen.findByTestId('hackmd-markdown-editor', {}, { timeout: 5_000 });

    await waitFor(() => expect(ref.current?.getText()).toBe('# Hello'));
    expect(editor.querySelector('.cm-content')).toHaveTextContent('# Hello');
  });

  it('publishes a ready content DOM so the initial ref callback can open search', async () => {
    let contentAtReady: HTMLElement | null = null;
    render(<NoteEditor value="# Hello" onChange={vi.fn()} ref={handle => {
      if (!handle) return;
      contentAtReady = document.querySelector<HTMLElement>('.cm-content');
      handle.openSearch();
    }} />);
    await waitFor(() => expect(document.querySelector('.cm-search')).toBeInTheDocument());
    expect(contentAtReady).not.toBeNull();
    expect(contentAtReady!.isConnected).toBe(true);
  });

  it('keeps one live CodeMirror instance through the StrictMode setup and cleanup cycle', async () => {
    const ref = createRef<Editor>();
    const { unmount } = render(
      <StrictMode>
        <NoteEditor ref={ref} value="# Hello" onChange={vi.fn()} />
      </StrictMode>,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe('# Hello'));
    expect(editor.querySelectorAll('.cm-editor')).toHaveLength(1);

    const codeMirror = editor.querySelector('.cm-editor');
    unmount();

    expect(codeMirror).not.toBeNull();
    expect(codeMirror?.isConnected).toBe(false);
    expect(document.querySelector('.cm-editor')).toBeNull();
  });

  it('hides editor gutters so notes read as a writing surface', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value={'# Hello\n\nBody'} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe('# Hello\n\nBody'));
    expect(editor.querySelector('.cm-gutters')).toBeNull();
    expect(editor.querySelector('.cm-lineNumbers')).toBeNull();
    expect(editor.querySelector('.cm-foldGutter')).toBeNull();
  });

  it('focuses the CodeMirror content through the imperative handle', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value="# Hello" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    act(() => {
      ref.current?.focus();
    });

    await waitFor(() => expect(document.activeElement).toBe(editor.querySelector('.cm-content')));
  });

  it('writes imperative editor changes back to React state without converting markdown', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();

    render(<NoteEditor ref={ref} value="# Hello" onChange={onChange} />);
    await waitFor(() => expect(ref.current).not.toBeNull());

    act(() => {
      ref.current?.insertText('Intro\n');
    });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('Intro\n# Hello'));
    expect(ref.current?.getText()).toBe('Intro\n# Hello');
  });

  it('syncs external value changes into the editor', async () => {
    const ref = createRef<Editor>();
    const { rerender } = render(<NoteEditor ref={ref} value="# First" onChange={vi.fn()} />);

    await waitFor(() => expect(ref.current?.getText()).toBe('# First'));
    const codeMirror = screen.getByTestId('hackmd-markdown-editor').querySelector('.cm-editor');

    rerender(<NoteEditor ref={ref} value="# Second" onChange={vi.fn()} />);

    await waitFor(() => expect(ref.current?.getText()).toBe('# Second'));
    expect(screen.getByTestId('hackmd-markdown-editor').querySelector('.cm-editor')).toBe(codeMirror);
  });

  it('does not undo into the previous document after the editor identity changes', async () => {
    const ref = createRef<Editor>();
    const { rerender } = render(
      <NoteEditor key="tab-a" ref={ref} value="# First note" onChange={vi.fn()} />,
    );

    await waitFor(() => expect(ref.current?.getText()).toBe('# First note'));
    act(() => {
      ref.current?.insertText('Edited ');
    });
    await waitFor(() => expect(ref.current?.getText()).toBe('Edited # First note'));

    rerender(<NoteEditor key="tab-b" ref={ref} value="# Second note" onChange={vi.fn()} />);
    await waitFor(() => expect(ref.current?.getText()).toBe('# Second note'));

    const content = screen.getByTestId('hackmd-markdown-editor').querySelector('.cm-content');
    expect(content).not.toBeNull();
    fireEvent.keyDown(content as Element, { code: 'KeyZ', ctrlKey: true, key: 'z' });

    await waitFor(() => expect(ref.current?.getText()).toBe('# Second note'));
  });

  it('exposes an imperative text reveal command', async () => {
    const ref = createRef<Editor>();
    const markdown = ['Alpha', 'Beta reveal target', 'Gamma'].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    expect(ref.current?.revealText('missing target')).toBe(false);
    expect(ref.current?.revealText('Beta reveal target')).toBe(true);

    await waitFor(() => expect(editor.querySelector('.cm-hackmd-initial-reveal-match')).toHaveTextContent('Beta reveal target'));
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('reveals a saved range, or the first match when the range no longer holds the text', async () => {
    const ref = createRef<Editor>();
    const markdown = ['Alpha target', 'Beta target'].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    const matchLine = () => editor.querySelector('.cm-hackmd-initial-reveal-match')?.closest('.cm-line')?.textContent;

    const second = markdown.lastIndexOf('target');
    expect(ref.current?.revealRange(second, second + 'target'.length, 'target')).toBe(true);
    await waitFor(() => expect(matchLine()).toBe('Beta target'));

    expect(ref.current?.revealRange(0, 5, 'target')).toBe(true);
    await waitFor(() => expect(matchLine()).toBe('Alpha target'));

    expect(ref.current?.revealRange(0, 5, 'missing')).toBe(false);
  });

  it('puts the cursor at a position without taking the keyboard, and is found by its note', async () => {
    const ref = createRef<Editor>();
    const key = `note:${crypto.randomUUID()}`;
    const { unmount } = render(<NoteEditor ref={ref} documentKey={key} value={'one\ntwo'} onChange={vi.fn()} />);
    await waitFor(() => expect(ref.current).not.toBeNull());
    ref.current!.setCursor(4);
    expect(ref.current!.getSelection()).toEqual({ from: 4, to: 4, text: '' });
    expect(document.body).toHaveFocus();
    expect(editorOf(key)).toBe(ref.current);
    expect(editorOf('note:other')).toBeNull();
    unmount();
    expect(editorOf(key)).toBeNull();
  });

  it('uses the latest change and attachment callbacks without remounting CodeMirror', async () => {
    const ref = createRef<Editor>();
    const firstOnChange = vi.fn();
    const latestOnChange = vi.fn();
    const firstOnAttachImage = vi.fn(async () => ({ link: 'https://assets.example/first.png' }));
    const latestOnAttachImage = vi.fn(async () => ({ link: 'https://assets.example/latest.png' }));
    const { rerender } = render(
      <NoteEditor
        ref={ref}
        value=""
        onAttachImage={firstOnAttachImage}
        onChange={firstOnChange}
      />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const codeMirror = editor.querySelector('.cm-editor');

    rerender(
      <NoteEditor
        ref={ref}
        value=""
        onAttachImage={latestOnAttachImage}
        onChange={latestOnChange}
      />,
    );

    act(() => ref.current?.insertText('Updated'));
    await waitFor(() => expect(latestOnChange).toHaveBeenCalledWith('Updated'));

    const file = new File(['image-bytes'], 'latest.png', { type: 'image/png' });
    fireEvent.paste(editor.querySelector('.cm-content') as Element, {
      clipboardData: {
        files: [file],
        getData: () => '',
      },
    });

    await waitFor(() => expect(latestOnAttachImage).toHaveBeenCalledWith(file, expect.stringContaining('Uploading image')));
    expect(firstOnChange).not.toHaveBeenCalled();
    expect(firstOnAttachImage).not.toHaveBeenCalled();
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
  });

  it('inserts a unique placeholder per pasted image and leaves completion to the owner', async () => {
    const ref = createRef<Editor>();
    const onAttachImage = vi.fn(async () => undefined);
    const onChange = vi.fn();

    const { rerender } = render(
      <NoteEditor
        ref={ref}
        value=""
        onAttachImage={onAttachImage}
        onChange={onChange}
      />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');
    const files = ['first.png', 'second.png'].map((name) => new File(['image-bytes'], name, { type: 'image/png' }));

    expect(content).not.toBeNull();
    fireEvent.paste(content as Element, {
      clipboardData: {
        files,
        getData: () => '',
      },
    });

    await waitFor(() => expect(onAttachImage).toHaveBeenCalledTimes(2));
    const [first, second] = onAttachImage.mock.calls.map((call) => (call as unknown as [File, string])[1]);
    expect(first).toMatch(/^!\[Uploading image [0-9a-f]{8}\.\.\.\]\(\)$/);
    expect(second).not.toBe(first);
    expect(ref.current?.getText()).toBe(`${first}${second}`);
    expect(onChange).toHaveBeenLastCalledWith(`${first}${second}`);

    // The owner replaces one placeholder; the editor applies only that span.
    act(() => ref.current?.insertText(' typed'));
    rerender(
      <NoteEditor
        ref={ref}
        value={`${formatMarkdownImage('first.png', 'https://assets.example/first.png')}${second} typed`}
        onAttachImage={onAttachImage}
        onChange={onChange}
      />,
    );
    expect(ref.current?.getText()).toBe(`![first.png](https://assets.example/first.png)${second} typed`);
    act(() => ref.current?.insertText('!'));
    expect(ref.current?.getText()).toBe(`![first.png](https://assets.example/first.png)${second} typed!`);
  });

  it('keeps the cursor when the value changes outside the editor', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const { rerender } = render(<NoteEditor ref={ref} value="" onChange={onChange} />);
    await screen.findByTestId('hackmd-markdown-editor');
    act(() => ref.current?.insertText('Head'));
    rerender(<NoteEditor ref={ref} value="Head ![Uploading image 12345678...]() tail" onChange={onChange} />);
    rerender(<NoteEditor ref={ref} value="Head ![image](https://assets.example/a.png) tail" onChange={onChange} />);
    act(() => ref.current?.insertText('!'));
    expect(ref.current?.getText()).toBe('Head! ![image](https://assets.example/a.png) tail');
  });

  it('does not attach non-image pasted files', async () => {
    const ref = createRef<Editor>();
    const onAttachImage = vi.fn(async () => ({ link: 'https://assets.example/file.txt' }));

    render(
      <NoteEditor
        ref={ref}
        value=""
        onAttachImage={onAttachImage}
        onChange={vi.fn()}
      />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    expect(content).not.toBeNull();
    fireEvent.paste(content as Element, {
      clipboardData: {
        files: [file],
        getData: () => '',
      },
    });

    expect(onAttachImage).not.toHaveBeenCalled();
    expect(ref.current?.getText()).toBe('');
  });

  it('shows a subtle affordance only while image files are dragged over the editor', async () => {
    render(<NoteEditor value="" onAttachImage={vi.fn()} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    fireEvent.dragEnter(editor, {
      dataTransfer: {
        items: [{ kind: 'file', type: 'text/plain' }],
      },
    });
    expect(screen.queryByTestId('markdown-editor-image-drop-affordance')).not.toBeInTheDocument();

    fireEvent.dragEnter(editor, {
      dataTransfer: {
        items: [{ kind: 'file', type: 'image/png' }],
      },
    });
    expect(screen.getByTestId('markdown-editor-image-drop-affordance')).toHaveTextContent('Drop image to attach');

    fireEvent.drop(editor, {
      dataTransfer: {
        items: [{ kind: 'file', type: 'image/png' }],
      },
    });
    expect(screen.queryByTestId('markdown-editor-image-drop-affordance')).not.toBeInTheDocument();
  });

  it('opens CodeMirror search through the imperative handle', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value={'# First\nSecond first'} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    act(() => {
      ref.current?.openSearch();
    });

    const searchPanel = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackdesk-search-panel');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    expect(within(searchPanel).getByRole('textbox', { name: 'Find in note' })).toHaveAttribute('autocomplete', 'off');
    expect(within(searchPanel).getByRole('button', { name: 'Previous match' })).toHaveAttribute('type', 'button');
    expect(within(searchPanel).getByRole('button', { name: 'Next match' })).toHaveAttribute('type', 'button');
    expect(within(searchPanel).getByRole('button', { name: 'Close search' })).toHaveAttribute('type', 'button');
    expect(getComputedStyle(searchPanel)).toMatchObject({ position: 'absolute', borderRadius: '6px' });
    expect(getComputedStyle(within(searchPanel).getByRole('textbox', { name: 'Find in note' }))).toMatchObject({
      height: '26px',
    });
    expect(getComputedStyle(within(searchPanel).getByRole('button', { name: 'Next match' }))).toMatchObject({
      height: '26px',
      width: '26px',
    });
    expect(searchPanel).not.toHaveTextContent(/replace/i);
    expect(searchPanel).not.toHaveTextContent(/match case/i);
    expect(searchPanel).not.toHaveTextContent(/regex/i);
    expect(searchPanel).not.toHaveTextContent(/by word/i);
  });

  it('opens CodeMirror search from the native keyboard shortcut', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value="# First" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    act(() => {
      ref.current?.focus();
    });
    fireEvent.keyDown(content as Element, { key: 'f', code: 'KeyF', ctrlKey: true });

    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-search-panel')).not.toBeNull());
  });

  it('runs Vim mode with a visible status panel', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} editorMode="vim" value="# Hello" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('NORMAL'));
    expect(getComputedStyle(editor.querySelector('.cm-vim-panel') as Element).minHeight).toBe('32px');
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-editor-mode', 'vim');
    expect(editor.querySelector('.cm-editor')).not.toHaveAttribute('data-editor-mode-loading');

    act(() => ref.current?.focus());
    fireEvent.keyDown(content as Element, { key: 'i', code: 'KeyI' });
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('INSERT'));

    fireEvent.keyDown(content as Element, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('NORMAL'));
  });

  it('runs Helix mode with visible mode and command panels', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} editorMode="helix" value="# Hello" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent('NOR'));
    const commandPanel = editor.querySelector('.cm-hx-command-panel');
    expect(commandPanel).not.toBeNull();
    expect(commandPanel).not.toBeVisible();
    expect(getComputedStyle(editor.querySelector('.cm-hx-status-panel') as Element).minHeight).toBe('32px');
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-editor-mode', 'helix');
    expect(editor.querySelector('.cm-editor')).not.toHaveAttribute('data-editor-mode-loading');

    act(() => ref.current?.focus());
    fireEvent.keyDown(content as Element, { key: 'i', code: 'KeyI' });
    await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent('INS'));

    fireEvent.keyDown(content as Element, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent('NOR'));

    fireEvent.keyDown(content as Element, { key: ':', code: 'Semicolon', shiftKey: true });
    await waitFor(() => expect(editor.querySelector('.cm-hx-command-input')).not.toBeNull());
    expect(commandPanel).toBeVisible();
    expect(getComputedStyle(editor.querySelector('.cm-hx-command-input') as Element)).toMatchObject({
      height: '26px',
      borderRadius: '6px',
    });
  });

  it('shows Helix pending keys in the status line, not in a second bar (#423)', async () => {
    const ref = createRef<Editor>();

    const { rerender } = render(<NoteEditor ref={ref} editorMode="helix" value="# Hello" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content') as Element;
    await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent('NOR'));
    const commandPanel = editor.querySelector('.cm-hx-command-panel');

    act(() => ref.current?.focus());
    fireEvent.keyDown(content, { key: ' ', code: 'Space' });
    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-hx-pending')).toHaveTextContent('<space>'));
    expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent(/NOR.*<space>.*1:1/);
    expect(commandPanel).not.toBeVisible();

    fireEvent.keyDown(content, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-hx-pending')).toBeEmptyDOMElement());

    rerender(<NoteEditor ref={ref} editorMode="standard" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toBeNull());
    expect(editor.querySelector('.cm-hackdesk-hx-pending')).toBeNull();
  });

  it.each(['helix', 'kakoune'] as const)('keeps selection and undo history when switching to %s', async editorMode => {
    const ref = createRef<Editor>();
    const { rerender } = render(<NoteEditor ref={ref} value="alpha beta" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const root = editor.querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(root)!;
    act(() => { view.dispatch({ changes: { from: view.state.doc.length, insert: '!' }, selection: { anchor: 1, head: 4 } }); });
    rerender(<NoteEditor ref={ref} editorMode={editorMode} value="alpha beta!" onChange={vi.fn()} />);
    await waitFor(() => expect(root).toHaveAttribute('data-editor-mode', editorMode));
    expect(editor.querySelector('.cm-editor')).toBe(root);
    expect(view.state.selection.main).toMatchObject({ anchor: 1, head: 4 });
    act(() => { expect(undo(view)).toBe(true); });
    expect(view.state.doc.toString()).toBe('alpha beta');
    act(() => { expect(redo(view)).toBe(true); });
    expect(view.state.doc.toString()).toBe('alpha beta!');
  });

  it('runs Emacs movement keys without opening HackDesk search', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} editorMode="emacs" value="abc" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    await waitFor(() => expect(editor.querySelector('.cm-scroller')).toHaveClass('cm-emacsMode'));
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-editor-mode', 'emacs');
    expect(editor.querySelector('.cm-editor')).not.toHaveAttribute('data-editor-mode-loading');
    expect(editor.querySelector('.cm-kakoune-status-panel')).toBeNull();

    act(() => ref.current?.focus());
    fireEvent.keyDown(content as Element, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(editor.querySelector('.cm-hackdesk-search-panel')).toBeNull();

    act(() => ref.current?.insertText('X'));
    expect(ref.current?.getText()).toBe('aXbc');

    fireEvent.keyDown(content as Element, { key: 'b', code: 'KeyB', ctrlKey: true });
    act(() => ref.current?.insertText('Y'));
    expect(ref.current?.getText()).toBe('aYXbc');

    fireEvent.keyDown(content as Element, { key: 'e', code: 'KeyE', ctrlKey: true });
    act(() => ref.current?.insertText('Z'));
    expect(ref.current?.getText()).toBe('aYXbcZ');

    fireEvent.keyDown(content as Element, { key: 'a', code: 'KeyA', ctrlKey: true });
    act(() => ref.current?.insertText('Q'));
    expect(ref.current?.getText()).toBe('QaYXbcZ');
  });

  it('runs experimental Kakoune select and insert modes with a compact status panel', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} editorMode="kakoune" value="abc" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    const statusPanel = await waitFor(() => {
      const panel = editor.querySelector<HTMLElement>('.cm-kakoune-status-panel');
      expect(panel).toHaveTextContent('SEL');
      return panel as HTMLElement;
    });
    expect(statusPanel).toHaveAttribute('role', 'status');
    expect(statusPanel).toHaveAccessibleName('Kakoune mode');
    expect(getComputedStyle(statusPanel).minHeight).toBe('32px');
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-kakoune-mode', 'select');

    act(() => ref.current?.focus());
    expect(fireEvent.keyDown(content as Element, { key: 'x', code: 'KeyX' })).toBe(false);

    fireEvent.keyDown(content as Element, { key: 'i', code: 'KeyI' });
    await waitFor(() => expect(statusPanel).toHaveTextContent('INS'));
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-kakoune-mode', 'insert');
    expect(fireEvent.keyDown(content as Element, { key: 'x', code: 'KeyX' })).toBe(true);

    fireEvent.keyDown(content as Element, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(statusPanel).toHaveTextContent('SEL'));
    expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-kakoune-mode', 'select');
  });

  it('scrolls Kakoune selections by half and full pages ahead of the bundled keymaps', async () => {
    const ref = createRef<Editor>();
    const value = Array.from({ length: 80 }, (_, index) => `line ${index + 1}`).join('\n');

    render(<NoteEditor ref={ref} editorMode="kakoune" value={value} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content') as Element;
    await waitFor(() => expect(editor.querySelector('.cm-kakoune-status-panel')).toHaveTextContent('SEL'));
    const view = EditorView.findFromDOM(editor.querySelector('.cm-editor') as HTMLElement)!;
    const headLine = () => view.state.doc.lineAt(view.state.selection.main.head).number;
    const press = (init: KeyboardEventInit) => fireEvent.keyDown(content, init);

    act(() => ref.current?.focus());
    // jsdom has no layout, so a page falls back to 20 lines: 18 per page, 9 per half page.
    act(() => { view.dispatch({ selection: { anchor: 0, head: 3 } }); });

    press({ key: 'd', code: 'KeyD', ctrlKey: true });
    expect(headLine()).toBe(10);
    // Both ends move, so the selection keeps its shape like Kakoune's own scroll.
    expect(view.state.selection.main.head - view.state.selection.main.anchor).toBe(3);

    press({ key: 'u', code: 'KeyU', ctrlKey: true });
    expect(headLine()).toBe(1);

    press({ key: 'PageDown', code: 'PageDown' });
    expect(headLine()).toBe(19);

    press({ key: 'b', code: 'KeyB', ctrlKey: true });
    expect(headLine()).toBe(1);

    // Counts still reach Kakoune's processor: 2<c-d> scrolls two half pages, then j moves one line.
    press({ key: '2', code: 'Digit2' });
    press({ key: 'd', code: 'KeyD', ctrlKey: true });
    expect(headLine()).toBe(19);
    press({ key: 'j', code: 'KeyJ' });
    expect(headLine()).toBe(20);

    expect(ref.current?.getText()).toBe(value);
    expect(view.state.selection.ranges).toHaveLength(1);
  });

  it('keeps Mod-f as HackDesk search and leaves scroll chords to insert mode in Kakoune', async () => {
    const ref = createRef<Editor>();
    const value = Array.from({ length: 80 }, (_, index) => `line ${index + 1}`).join('\n');

    render(<NoteEditor ref={ref} editorMode="kakoune" value={value} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content') as Element;
    const statusPanel = await waitFor(() => {
      const panel = editor.querySelector<HTMLElement>('.cm-kakoune-status-panel');
      expect(panel).toHaveTextContent('SEL');
      return panel as HTMLElement;
    });
    const view = EditorView.findFromDOM(editor.querySelector('.cm-editor') as HTMLElement)!;

    act(() => ref.current?.focus());
    fireEvent.keyDown(content, { key: 'i', code: 'KeyI' });
    await waitFor(() => expect(statusPanel).toHaveTextContent('INS'));
    act(() => { view.dispatch({ selection: { anchor: 0 } }); });
    fireEvent.keyDown(content, { key: 'u', code: 'KeyU', ctrlKey: true });
    expect(view.state.selection.main.head).toBe(0);

    fireEvent.keyDown(content, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(statusPanel).toHaveTextContent('SEL'));
    // jsdom is not macOS, so Mod-f is Ctrl-f: the app-wide search reservation wins over <c-f>.
    fireEvent.keyDown(content, { key: 'f', code: 'KeyF', ctrlKey: true });
    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-search-panel')).not.toBeNull());
  });

  it('frees Ctrl-f for Kakoune once Find in Note is given another shortcut', async () => {
    const ref = createRef<Editor>();
    const value = Array.from({ length: 80 }, (_, index) => `line ${index + 1}`).join('\n');
    const shortcutContext = { shortcuts: { 'find-in-note': 'mod+shift+f' }, platform: 'linux', characterShortcutsEnabled: true };

    render(
      <ActionShortcutContext.Provider value={shortcutContext}>
        <NoteEditor ref={ref} editorMode="kakoune" value={value} onChange={vi.fn()} />
      </ActionShortcutContext.Provider>,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content') as Element;
    await waitFor(() => expect(editor.querySelector('.cm-kakoune-status-panel')).toHaveTextContent('SEL'));
    const view = EditorView.findFromDOM(editor.querySelector('.cm-editor') as HTMLElement)!;

    act(() => ref.current?.focus());
    fireEvent.keyDown(content, { key: 'f', code: 'KeyF', ctrlKey: true });
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(19);
    expect(editor.querySelector('.cm-hackdesk-search-panel')).toBeNull();

    fireEvent.keyDown(content, { key: 'F', code: 'KeyF', keyCode: 70, ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-search-panel')).not.toBeNull());
  });

  it('ignores native menu shortcuts only while a non-macOS Emacs editor is focused', async () => {
    const ref = createRef<Editor>();
    const setMenuShortcutsIgnored = vi.fn(async () => undefined);
    window.hackdeskAPI = {
      platform: 'linux',
      app: { setMenuShortcutsIgnored },
    } as unknown as typeof window.hackdeskAPI;

    const { rerender } = render(
      <NoteEditor ref={ref} editorMode="emacs" value="abc" onChange={vi.fn()} />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(editor.querySelector('.cm-scroller')).toHaveClass('cm-emacsMode'));
    act(() => ref.current?.focus());
    await waitFor(() => expect(setMenuShortcutsIgnored).toHaveBeenCalledWith(true));

    rerender(<NoteEditor ref={ref} editorMode="standard" value="abc" onChange={vi.fn()} />);
    await waitFor(() => expect(setMenuShortcutsIgnored).toHaveBeenLastCalledWith(false));
  });

  it('switches editor modes without remounting CodeMirror or duplicating panels', async () => {
    const ref = createRef<Editor>();
    const { rerender } = render(
      <NoteEditor ref={ref} editorMode="standard" value="# Hello" onChange={vi.fn()} />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const codeMirror = editor.querySelector('.cm-editor');
    const content = editor.querySelector('.cm-content');

    expect(codeMirror).not.toBeNull();
    expect(content).not.toBeNull();
    expect(editor.querySelector('.cm-vim-panel')).toBeNull();
    expect(editor.querySelector('.cm-hx-status-panel')).toBeNull();
    act(() => ref.current?.focus());
    expect(document.activeElement).toBe(content);

    rerender(<NoteEditor ref={ref} editorMode="vim" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelectorAll('.cm-vim-panel')).toHaveLength(1));
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);

    rerender(<NoteEditor ref={ref} editorMode="helix" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toBeNull());
    expect(editor.querySelectorAll('.cm-hx-status-panel')).toHaveLength(1);
    expect(editor.querySelectorAll('.cm-hx-command-panel')).toHaveLength(1);
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);

    rerender(<NoteEditor ref={ref} editorMode="emacs" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelector('.cm-scroller')).toHaveClass('cm-emacsMode'));
    expect(editor.querySelector('.cm-hx-status-panel')).toBeNull();
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);

    rerender(<NoteEditor ref={ref} editorMode="kakoune" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelectorAll('.cm-kakoune-status-panel')).toHaveLength(1));
    expect(editor.querySelector('.cm-scroller')).not.toHaveClass('cm-emacsMode');
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);

    rerender(<NoteEditor ref={ref} editorMode="standard" value="# Hello" onChange={vi.fn()} />);
    await waitFor(() => expect(editor.querySelector('.cm-kakoune-status-panel')).toBeNull());
    expect(editor.querySelector('.cm-hx-command-panel')).toBeNull();
    expect(editor.querySelector('.cm-scroller')).not.toHaveClass('cm-emacsMode');
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(document.activeElement).toBe(content);
  });

  it('reconfigures light and dark themes without remounting or resetting Vim and focus state', async () => {
    localStorage.clear();
    const ref = createRef<Editor>();

    render(
      <ThemeProvider defaultTheme="light">
        <ThemedEditorHarness editorRef={ref} />
      </ThemeProvider>,
    );

    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const codeMirror = editor.querySelector('.cm-editor');
    const content = editor.querySelector('.cm-content');

    expect(codeMirror).not.toBeNull();
    expect(content).not.toBeNull();
    await waitFor(() => expect(codeMirror).toHaveAttribute('data-theme-mode', 'light'));
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('NORMAL'));
    act(() => ref.current?.focus());
    fireEvent.keyDown(content as Element, { key: 'i', code: 'KeyI' });
    await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('INSERT'));

    fireEvent.click(screen.getByRole('button', { name: 'Preview dark' }));

    await waitFor(() => expect(codeMirror).toHaveAttribute('data-theme-mode', 'dark'));
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);
    expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('INSERT');

    fireEvent.click(screen.getByRole('button', { name: 'Preview font sizes' }));

    await waitFor(() => {
      expect(document.getElementById('hackdesk-theme')?.textContent).toContain('--font-size-ui: 1rem');
      expect(document.getElementById('hackdesk-theme')?.textContent).toContain('--font-size-editor: 1.25rem');
    });
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(ref.current?.getText()).toBe('# Hello');
    expect(document.activeElement).toBe(content);
    expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('INSERT');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel preview' }));

    await waitFor(() => expect(codeMirror).toHaveAttribute('data-theme-mode', 'light'));
    expect(document.getElementById('hackdesk-theme')?.textContent).toContain('--font-size-ui: 0.875rem');
    expect(document.getElementById('hackdesk-theme')?.textContent).toContain('--font-size-editor: 0.9375rem');
    expect(editor.querySelector('.cm-editor')).toBe(codeMirror);
    expect(document.activeElement).toBe(content);
    expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('INSERT');
  });

  it('does not apply stale modal engines after quickly switching back to standard', async () => {
    const ref = createRef<Editor>();
    const { rerender } = render(
      <NoteEditor ref={ref} editorMode="standard" value="# Hello" onChange={vi.fn()} />,
    );
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const codeMirror = editor.querySelector('.cm-editor');

    expect(codeMirror).not.toBeNull();
    expect(editor.querySelector('.cm-vim-panel')).toBeNull();

    rerender(<NoteEditor ref={ref} editorMode="vim" value="# Hello" onChange={vi.fn()} />);
    expect(codeMirror).toHaveAttribute('data-editor-mode', 'vim');

    rerender(<NoteEditor ref={ref} editorMode="helix" value="# Hello" onChange={vi.fn()} />);
    expect(codeMirror).toHaveAttribute('data-editor-mode', 'helix');

    rerender(<NoteEditor ref={ref} editorMode="standard" value="# Hello" onChange={vi.fn()} />);

    await waitFor(() => {
      expect(codeMirror).toHaveAttribute('data-editor-mode', 'standard');
      expect(codeMirror).not.toHaveAttribute('data-editor-mode-loading');
      expect(editor.querySelector('.cm-vim-panel')).toBeNull();
      expect(editor.querySelector('.cm-hx-status-panel')).toBeNull();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(editor.querySelector('.cm-vim-panel')).toBeNull();
    expect(editor.querySelector('.cm-hx-status-panel')).toBeNull();
  });

  it.each(['vim', 'helix'] as const)('keeps HackDesk search on Ctrl+F in %s mode', async (editorMode) => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} editorMode={editorMode} value="# First" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector('.cm-content');

    expect(content).not.toBeNull();
    if (editorMode === 'vim') {
      await waitFor(() => expect(editor.querySelector('.cm-vim-panel')).toHaveTextContent('NORMAL'));
    } else {
      await waitFor(() => expect(editor.querySelector('.cm-hx-status-panel')).toHaveTextContent('NOR'));
    }
    act(() => ref.current?.focus());
    fireEvent.keyDown(content as Element, { key: 'f', code: 'KeyF', ctrlKey: true });

    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-search-panel')).not.toBeNull());
  });

  it('closes the compact search panel with Escape and returns focus to the editor', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value="# First" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    act(() => {
      ref.current?.openSearch();
    });

    const searchInput = await waitFor(() => within(editor).getByRole('textbox', { name: 'Find in note' }));

    fireEvent.keyDown(searchInput, { key: 'Escape', code: 'Escape' });

    await waitFor(() => expect(editor.querySelector('.cm-hackdesk-search-panel')).toBeNull());
    expect(document.activeElement).toBe(editor.querySelector('.cm-content'));
  });

  it('keeps the search panel open when Escape only cancels an input method composition', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value="# First" onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    act(() => {
      ref.current?.openSearch();
    });

    const searchInput = await waitFor(() => within(editor).getByRole('textbox', { name: 'Find in note' }));
    fireEvent.keyDown(searchInput, { key: 'Escape', code: 'Escape', isComposing: true });

    expect(editor.querySelector('.cm-hackdesk-search-panel')).not.toBeNull();
  });

  it('hides common markdown syntax on inactive lines while preserving source text', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value={'# Heading\n\n**Bold**'} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe('# Heading\n\n**Bold**'));
    await waitFor(() => {
      const text = editor.querySelector('.cm-content')?.textContent ?? '';
      expect(text).toContain('# Heading');
      expect(text).toContain('Bold');
      expect(text).not.toContain('**Bold**');
    });
  });

  it('reveals raw markdown syntax on the active line', async () => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value={'# Heading\n\n**Bold**'} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(editor.querySelector('.cm-content')?.textContent ?? '').toContain('# Heading'));
    await waitFor(() => expect(editor.querySelector('.cm-content')?.textContent ?? '').not.toContain('**Bold**'));
    expect(ref.current?.getText()).toBe('# Heading\n\n**Bold**');
  });

  it('renders inactive horizontal rules as a rule and reveals raw source on the active line', async () => {
    const inactiveRef = createRef<Editor>();

    render(<NoteEditor ref={inactiveRef} value={'Intro\n\n---\nOutro'} onChange={vi.fn()} />);
    const inactiveEditor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(inactiveEditor.querySelector('.cm-hackmd-hr')).not.toBeNull());
    expect(inactiveEditor.querySelector('.cm-content')).not.toHaveTextContent('---');
    expect(inactiveRef.current?.getText()).toBe('Intro\n\n---\nOutro');

    const activeRef = createRef<Editor>();
    render(<NoteEditor ref={activeRef} value={'---\n\nOutro'} onChange={vi.fn()} />);
    const editors = await screen.findAllByTestId('hackmd-markdown-editor');
    const activeEditor = editors.at(-1);

    expect(activeEditor).toBeDefined();
    await waitFor(() => expect(activeEditor?.querySelector('.cm-content')).toHaveTextContent('---'));
    expect(activeEditor?.querySelector('.cm-hackmd-hr')).toBeNull();
    expect(activeRef.current?.getText()).toBe('---\n\nOutro');
  });

  it('hides inactive container markers and reveals them when the block is active', async () => {
    const inactiveRef = createRef<Editor>();

    render(<NoteEditor ref={inactiveRef} value={'Intro\n\n:::info\n:bulb: Free users can upload images.\n:::'} onChange={vi.fn()} />);
    const inactiveEditor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(inactiveEditor.querySelector('.cm-hackmd-container-block-info')).not.toBeNull());
    expect(inactiveEditor.querySelector('.cm-content')).toHaveTextContent('Free users can upload images.');
    expect(inactiveEditor.querySelector('.cm-content')).not.toHaveTextContent(':::info');
    expect(inactiveRef.current?.getText()).toBe('Intro\n\n:::info\n:bulb: Free users can upload images.\n:::');

    const activeRef = createRef<Editor>();
    render(<NoteEditor ref={activeRef} value={':::info\n:bulb: Free users can upload images.\n:::'} onChange={vi.fn()} />);
    const editors = await screen.findAllByTestId('hackmd-markdown-editor');
    const activeEditor = editors.at(-1);

    expect(activeEditor).toBeDefined();
    await waitFor(() => expect(activeEditor?.querySelector('.cm-content')).toHaveTextContent(':::info'));
    expect(activeEditor?.querySelector('.cm-content')).toHaveTextContent(':::');
    expect(activeRef.current?.getText()).toBe(':::info\n:bulb: Free users can upload images.\n:::');
  });

  it('hides inactive alert markers and reveals them when the block is active', async () => {
    const inactiveRef = createRef<Editor>();

    render(<NoteEditor ref={inactiveRef} value={'Intro\n\n> [!note]\n> A useful note.'} onChange={vi.fn()} />);
    const inactiveEditor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(inactiveEditor.querySelector('.cm-hackmd-alert-block-note')).not.toBeNull());
    expect(inactiveEditor.querySelector('.cm-hackmd-alert-heading-note')).not.toBeNull();
    expect(inactiveEditor.querySelector('.cm-hackmd-alert-heading-note')).toHaveTextContent('Note');
    expect(inactiveEditor.querySelector('.cm-content')).toHaveTextContent('A useful note.');
    expect(inactiveEditor.querySelector('.cm-content')).not.toHaveTextContent('[!note]');
    expect(inactiveRef.current?.getText()).toBe('Intro\n\n> [!note]\n> A useful note.');

    const activeRef = createRef<Editor>();
    render(<NoteEditor ref={activeRef} value={'> [!note]\n> A useful note.'} onChange={vi.fn()} />);
    const editors = await screen.findAllByTestId('hackmd-markdown-editor');
    const activeEditor = editors.at(-1);

    expect(activeEditor).toBeDefined();
    await waitFor(() => expect(activeEditor?.querySelector('.cm-content')).toHaveTextContent('[!note]'));
    expect(activeEditor?.querySelector('.cm-content')).toHaveTextContent('A useful note.');
    expect(activeRef.current?.getText()).toBe('> [!note]\n> A useful note.');
  });

  it('renders the alert types hackmd.io renders, with stable heading and rail classes', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '> [!note]',
      '> Note body',
      '',
      '> [!tip]',
      '> Tip body',
      '',
      '> [!IMPORTANT]',
      '> Important body',
      '',
      '> [!warning]',
      '> Warning body',
      '',
      '> [!caution]',
      '> Caution body',
      '',
      '> [!danger]',
      '> Not an alert on hackmd.io',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    for (const variant of ['note', 'tip', 'important', 'warning', 'caution']) {
      expect(editor.querySelector(`.cm-hackmd-alert-block-${variant}`)).not.toBeNull();
      expect(editor.querySelector(`.cm-hackmd-alert-heading-${variant}`)).not.toBeNull();
    }
    expect(editor.querySelector('.cm-hackmd-alert-heading-important')).toHaveTextContent('Important');
    // Any other `[!word]` is an ordinary quote that shows its source.
    expect(editor.querySelector('.cm-hackmd-alert-block-danger')).toBeNull();
    expect(editor.querySelector('.cm-content')).toHaveTextContent('[!danger]');
  });

  it('shows text after an alert marker as the title in place of the default one', async () => {
    const ref = createRef<Editor>();
    const markdown = 'Intro\n\n> [!TIP] Ship on Fridays\n> Body.';
    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(editor.querySelector('.cm-hackmd-alert-heading-tip')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-alert-heading-tip')).not.toHaveTextContent('Tip');
    expect(editor.querySelector('.cm-hackmd-alert-custom-title')).toHaveTextContent('Ship on Fridays');
    expect(editor.querySelector('.cm-content')).not.toHaveTextContent('[!TIP]');
    expect(ref.current?.getText()).toBe(markdown);
  });

  it.each([
    ['nested bullets', '- Max\n    - 08/31\n        - Child', []],
    ['nested ordered lists and tasks', '1. Parent\n    1. Child\n        - [ ] Task', []],
    ['list continuation', '- Parent\n    continued text', []],
    ['top-level code', '    first code\n      second code', ['    first code', '      second code']],
    ['code inside a list', '- Parent\n\n      nested code', ['      nested code']],
    ['tab-indented code', '\tcode', ['\tcode']],
    ['fenced code', '```\n    code\n```', []],
  ] as const)('styles only parsed indented code in %s', async (_name, markdown, expected) => {
    const ref = createRef<Editor>();
    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    const codeLines = [...editor.querySelectorAll('.cm-hackmd-indented-code')];
    expect(codeLines.map(line => line.textContent)).toEqual(expected);
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('previews unordered list markers with atomic-style hanging indent', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '- First',
      '- Second',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    const marker = await waitFor(() => {
      const node = editor.querySelector<HTMLElement>('.cm-hackmd-list-marker:not(.cm-hackmd-ordered-list-marker)');
      // The dot is drawn in CSS, so the marker has no text of its own.
      expect(node).toHaveClass('cm-hackmd-bullet', 'cm-hackmd-bullet-disc');
      expect(node?.textContent).toBe('');
      return node;
    });
    const listLine = marker?.closest<HTMLElement>('.cm-hackmd-list-line');

    expect(marker).toHaveClass('cm-hackmd-list-marker');
    expect(listLine?.style.paddingLeft).toBe('2em');
    expect(listLine?.style.textIndent).toBe('-1.2em');
  });

  it('previews ordered list markers as sequential numbers without changing source', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '1. First',
      '1. Second',
      '1. Third',
      '',
      '57. Offset',
      '1. Continue offset',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => {
      expect([...editor.querySelectorAll('.cm-hackmd-ordered-list-marker')].map((node) => node.textContent)).toEqual([
        '2.',
        '3.',
        '57.',
        '58.',
      ]);
    });
    const orderedMarker = editor.querySelector<HTMLElement>('.cm-hackmd-ordered-list-marker');
    const listLine = orderedMarker?.closest<HTMLElement>('.cm-hackmd-list-line');

    expect(orderedMarker).toHaveClass('cm-hackmd-list-marker');
    expect(listLine?.style.paddingLeft).toBe('2em');
    expect(listLine?.style.textIndent).toBe('-1.2em');
  });

  it('renders tables as editable source-preserving table widgets', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const markdown = [
      'Intro',
      '',
      '| Option | Description |',
      '| :----- | ----------: |',
      '| data | path |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={onChange} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const table = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    expect(table.querySelector('table')).not.toBeNull();
    expect(table.querySelector('caption')).toHaveTextContent('Markdown table');
    expect(table.querySelectorAll('th')).toHaveLength(2);
    expect(table.querySelectorAll('td')).toHaveLength(2);
    expect(table.querySelector('th')).toHaveAttribute('scope', 'col');

    const tableCells = table.querySelectorAll<HTMLElement>('.cm-hackmd-table-cell-source');
    expect(tableCells[0]).toHaveAttribute('role', 'textbox');
    expect(tableCells[0]).toHaveAccessibleName('Table header 1');
    expect(tableCells[3]).toHaveAccessibleName('Table cell 1, 2');
    tableCells[0].focus();
    fireEvent.keyDown(tableCells[0], { key: 'Tab' });
    expect(document.activeElement).toBe(tableCells[1]);
    fireEvent.keyDown(tableCells[1], { key: 'Enter', shiftKey: true });
    expect(document.activeElement).toBe(tableCells[0]);
    expect(onChange).not.toHaveBeenCalled();

    const dataCell = tableCells[3];
    dataCell.textContent = 'file path';
    fireEvent.input(dataCell);

    await waitFor(() => expect(ref.current?.getText()).toContain('| data | file path |'));
    expect(editor.querySelector('.cm-hackmd-table')).toBe(table);
    expect(onChange).toHaveBeenCalledWith([
      'Intro',
      '',
      '| Option | Description |',
      '| :----- | ----------: |',
      '| data | file path |',
    ].join('\n'));
  });

  it('renders table cell inline markdown without changing the source', async () => {
    const ref = createRef<Editor>();
    const onOpenLink = vi.fn();
    const markdown = [
      'Intro',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| **strong** | *em* ~~gone~~ `code` [docs](https://example.com/docs) |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const table = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    expect(table.querySelector('.cm-hackmd-table-cell-strong')).toHaveTextContent('strong');
    expect(table.querySelector('.cm-hackmd-table-cell-em')).toHaveTextContent('em');
    expect(table.querySelector('.cm-hackmd-table-cell-strike')).toHaveTextContent('gone');
    expect(table.querySelector('.cm-hackmd-table-cell-inline-code')).toHaveTextContent('code');
    const link = table.querySelector<HTMLElement>('.cm-hackmd-table-cell-link');
    expect(link).toHaveTextContent('[docs](https://example.com/docs)');
    const openButton = link?.querySelector<HTMLElement>('.cm-hackmd-link-open');
    expect(openButton).not.toBeNull();

    fireEvent.click(openButton as HTMLElement);

    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs');
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('opens a table cell link on Ctrl-click of its text, and only then', async () => {
    const onOpenLink = vi.fn();
    const markdown = ['Intro', '', '| Name | Link |', '| --- | --- |', '| a | [docs](https://example.com/docs) |'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.click(link);
    expect(onOpenLink).not.toHaveBeenCalled();
    fireEvent.click(link, { ctrlKey: true, metaKey: true });
    expect(onOpenLink).not.toHaveBeenCalled();

    fireEvent.click(link, { ctrlKey: true });
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs');
  });

  it('opens a table cell link only for a Ctrl-click, not a Ctrl-drag or a late Ctrl', async () => {
    const onOpenLink = vi.fn();
    const markdown = ['Intro', '', '| Name | Link |', '| --- | --- |', '| a | [docs](https://example.com/docs) |'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.pointerDown(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    fireEvent.click(link, { ctrlKey: true, clientX: 40, clientY: 0, detail: 1 });
    expect(onOpenLink).not.toHaveBeenCalled();

    // Ctrl pressed only after the button went down is not a Ctrl-click either.
    fireEvent.pointerDown(link, { clientX: 0, clientY: 0 });
    fireEvent.click(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    expect(onOpenLink).not.toHaveBeenCalled();

    fireEvent.pointerDown(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    fireEvent.click(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    expect(onOpenLink).toHaveBeenCalledOnce();

    // Ctrl held at the press counts, even if let go before the release.
    fireEvent.pointerDown(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    fireEvent.click(link, { clientX: 0, clientY: 0 });
    expect(onOpenLink).toHaveBeenCalledTimes(2);

    // A right-click's press, which never clicks, does not count against a later keyboard click.
    fireEvent.pointerDown(link, { button: 2, clientX: 500, clientY: 300 });
    fireEvent.click(link.querySelector('.cm-hackmd-link-open') as HTMLElement, { detail: 0 });
    expect(onOpenLink).toHaveBeenCalledTimes(3);

    // A Ctrl press released outside the table does not make a later keyboard click a Ctrl-click.
    fireEvent.pointerDown(link, { ctrlKey: true, clientX: 0, clientY: 0 });
    fireEvent.pointerUp(document.body);
    fireEvent.click(link, { detail: 0 });
    expect(onOpenLink).toHaveBeenCalledTimes(3);
  });

  it('keeps every press on a table link\'s open button for the button', async () => {
    const markdown = ['Intro', '', '| Name | Link |', '| --- | --- |', '| a | [docs](https://example.com/docs) |'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} onOpenLink={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const button = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-link .cm-hackmd-link-open');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    // fireEvent returns false once a handler cancels the event.
    expect(fireEvent.pointerDown(button, { button: 0 })).toBe(false);
    expect(fireEvent.pointerDown(button, { button: 1 })).toBe(false);
    expect(fireEvent.pointerDown(button, { button: 2 })).toBe(false);
  });

  it('opens a table cell link with Cmd-click on macOS, where Ctrl-click is a right-click', async () => {
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    onTestFinished(() => platform.mockRestore());
    const onOpenLink = vi.fn();
    const markdown = ['Intro', '', '| Name | Link |', '| --- | --- |', '| a | [docs](https://example.com/docs) |'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.click(link, { ctrlKey: true });
    expect(onOpenLink).not.toHaveBeenCalled();
    fireEvent.click(link, { metaKey: true });
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs');
  });

  it('opens a relative note link in a table cell, as in a paragraph', async () => {
    const onOpenLink = vi.fn();
    const markdown = ['Intro', '', '| Name | Link |', '| --- | --- |', '| a | [Plan](./plan.md) |'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.click(link, { ctrlKey: true });
    expect(onOpenLink).toHaveBeenCalledWith('./plan.md');
  });

  it('commits table cell composition only after IME composition ends', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const markdown = [
      'Intro',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| city | Tokyo |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={onChange} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const valueCell = await waitFor(() => {
      const cells = editor.querySelectorAll<HTMLElement>('.cm-hackmd-table-cell-source');
      expect(cells[3]).toBeDefined();
      return cells[3];
    });

    fireEvent.compositionStart(valueCell);
    valueCell.textContent = '東京';
    fireEvent.input(valueCell, { isComposing: true });

    expect(onChange).not.toHaveBeenCalled();
    expect(ref.current?.getText()).toBe(markdown);

    fireEvent.compositionEnd(valueCell);

    await waitFor(() => expect(ref.current?.getText()).toContain('| city | 東京 |'));
    expect(onChange).toHaveBeenLastCalledWith([
      'Intro',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| city | 東京 |',
    ].join('\n'));
  });

  it('flattens pasted table cell text and escapes pipes', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const markdown = [
      'Intro',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| field |  |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={onChange} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const valueCell = await waitFor(() => {
      const cells = editor.querySelectorAll<HTMLElement>('.cm-hackmd-table-cell-source');
      expect(cells[3]).toBeDefined();
      return cells[3];
    });

    valueCell.focus();
    const range = document.createRange();
    range.selectNodeContents(valueCell);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    fireEvent.paste(valueCell, {
      clipboardData: {
        getData: () => 'two\nlines | pipe',
      },
    });

    await waitFor(() => expect(ref.current?.getText()).toContain('| field | two lines \\| pipe |'));
    expect(onChange).toHaveBeenLastCalledWith([
      'Intro',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| field | two lines \\| pipe |',
    ].join('\n'));
  });

  it('keeps column alignment and cells beyond the header when a table cell is edited', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '| Name | Value |',
      '| :--- | ---: |',
      '| a | 1 | extra | more |',
      '| b | 2 |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const valueCell = await waitFor(() => {
      const cells = editor.querySelectorAll<HTMLElement>('.cm-hackmd-table-cell-source');
      expect(cells[5]).toBeDefined();
      return cells[5];
    });

    valueCell.textContent = '22';
    fireEvent.input(valueCell);

    await waitFor(() => expect(ref.current?.getText()).toBe([
      'Intro',
      '',
      '| Name | Value |',
      '| :--- | ---: |',
      '| a | 1 | extra | more |',
      '| b | 22 |',
    ].join('\n')));
  });

  it('keeps column alignment and cells beyond the header when Tab appends a table row', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '| Name | Value |',
      '| :--- | ---: |',
      '| a | 1 | extra | more |',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const lastCell = await waitFor(() => {
      const cells = editor.querySelectorAll<HTMLElement>('.cm-hackmd-table-cell-source');
      expect(cells[3]).toBeDefined();
      return cells[3];
    });

    lastCell.focus();
    fireEvent.keyDown(lastCell, { key: 'Tab' });

    await waitFor(() => expect(ref.current?.getText()).toBe([
      'Intro',
      '',
      '| Name | Value |',
      '| :--- | ---: |',
      '| a | 1 | extra | more |',
      '|  |  |',
    ].join('\n')));
  });

  it('does not rewrite markdown when preview affordances are only focused or clicked', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const markdown = [
      'Intro',
      '',
      '> [!note]',
      '> Alert body',
      '',
      '1. First',
      '1. Second',
      '',
      '| Name | Value |',
      '| --- | --- |',
      '| field | value |',
      '',
      '<i class="fa fa-pencil"></i>',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={onChange} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const alertHeading = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-alert-heading-note');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    const listMarker = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-ordered-list-marker');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    const tableCell = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-table-cell-source');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    const fontAwesomeIcon = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-rich-icon');
      expect(target?.querySelector('i')).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.mouseDown(alertHeading);
    fireEvent.mouseDown(listMarker);
    fireEvent.pointerDown(tableCell);
    fireEvent.mouseDown(fontAwesomeIcon);
    tableCell.focus();

    expect(onChange).not.toHaveBeenCalled();
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('shows [name=] and [time=] tags with icons and paints the quote bar with [color=]', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '> Quote body.',
      '> [name=Michael] [time=Today] [color=#907bf7]',
      '',
      '- Item by [name=Ada]',
      '',
      'Outside a quote [name=Nobody] is text.',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const lines = () => Array.from(editor.querySelectorAll<HTMLElement>('.cm-line'));

    await waitFor(() => expect(editor.querySelector('.cm-hackmd-metadata-tag-name')).not.toBeNull());
    expect(Array.from(lines()[3]!.querySelectorAll('.cm-hackmd-metadata-tag'), (tag) => tag.textContent)).toEqual(['Michael', 'Today']);
    expect(lines()[3]!.querySelectorAll('.cm-hackmd-metadata-tag svg')).toHaveLength(2);
    expect(lines()[3]).not.toHaveTextContent('#907bf7');
    expect(lines()[2]!.style.getPropertyValue('--cm-quote-bar')).toBe('#907bf7');
    expect(lines()[3]!.style.getPropertyValue('--cm-quote-bar')).toBe('#907bf7');
    expect(lines()[5]!.querySelector('.cm-hackmd-metadata-tag-name')).toHaveTextContent('Ada');
    expect(lines()[7]).toHaveTextContent('Outside a quote [name=Nobody] is text.');
    expect(lines()[7]!.querySelector('.cm-hackmd-metadata-tag')).toBeNull();
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('shows a tag\'s source on the cursor line', async () => {
    const ref = createRef<Editor>();
    const markdown = '> [name=Michael] [color=red]\n> Quote body.';
    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    act(() => ref.current?.focus());

    await waitFor(() => expect(editor.querySelector('.cm-hackmd-metadata-tag-source')).not.toBeNull());
    expect(editor.querySelector('.cm-content')).toHaveTextContent('[name=Michael] [color=red]');
    expect(editor.querySelector('.cm-hackmd-metadata-tag')).toBeNull();
  });

  it('toggles task checkbox widgets without converting surrounding markdown', async () => {
    const ref = createRef<Editor>();
    const onChange = vi.fn();

    render(<NoteEditor ref={ref} value={'Intro\n- [ ] Task'} onChange={onChange} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const checkbox = await waitFor(() => {
      const target = editor.querySelector<HTMLInputElement>('input.cm-hackmd-task-checkbox');
      expect(target).not.toBeNull();
      return target as HTMLInputElement;
    });

    fireEvent.click(checkbox);

    await waitFor(() => expect(ref.current?.getText()).toBe('Intro\n- [x] Task'));
    expect(onChange).toHaveBeenLastCalledWith('Intro\n- [x] Task');
  });

  it('does not crash on multi-line link and image titles', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '[label](https://example.com "first line',
      'second line")',
      '',
      '![alt](https://example.com/x.png "first',
      'second")',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
  });

  it('opens safe markdown links from the preview affordance only', async () => {
    const ref = createRef<Editor>();
    const onOpenLink = vi.fn();
    const markdown = 'Intro\n\n[Docs](https://example.com/docs)';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    const openButton = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-link-open');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    expect(editor.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(1);

    fireEvent.click(link, { clientX: -100, clientY: 0 });
    expect(onOpenLink).not.toHaveBeenCalled();

    fireEvent.click(openButton);

    expect(onOpenLink).toHaveBeenCalledWith('https://example.com/docs');
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('keeps bare URLs visible as autolinks and opens them from the affordance', async () => {
    const ref = createRef<Editor>();
    const onOpenLink = vi.fn();
    const markdown = 'Intro\n\nVisit https://google.com for search.';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const autolink = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-autolink');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    const openButton = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-link-open');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    expect(editor.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(1);

    expect(autolink).toHaveTextContent('https://google.com');
    fireEvent.click(openButton);

    expect(onOpenLink).toHaveBeenCalledWith('https://google.com/');
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('does not open unsafe markdown link schemes', async () => {
    const onOpenLink = vi.fn();

    render(<NoteEditor value="[Bad](javascript:alert(1))" onChange={vi.fn()} onOpenLink={onOpenLink} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const link = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-link');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.click(link, { clientX: 0, clientY: 0 });

    expect(onOpenLink).not.toHaveBeenCalled();
  });

  it('shows a reduced image preview without modifying the source line', async () => {
    const ref = createRef<Editor>();
    const markdown = 'Intro\n![Diagram](https://example.com/diagram.png =320x180)';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(editor.querySelector('.cm-hackmd-image-preview img')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-image-preview img')).toHaveAttribute('src', 'https://example.com/diagram.png');
    expect(editor.querySelector('.cm-hackmd-image-preview img')).toHaveAttribute('width', '320');
    expect(editor.querySelector('.cm-hackmd-image-preview img')).toHaveAttribute('height', '180');
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('caches loaded image dimensions so remounted previews reserve stable height', async () => {
    const markdown = 'Intro\n![Diagram](https://example.com/cached-dimensions.png)';
    const firstRef = createRef<Editor>();
    const firstRender = render(<NoteEditor ref={firstRef} value={markdown} onChange={vi.fn()} />);
    const firstEditor = await screen.findByTestId('hackmd-markdown-editor');

    const firstImage = await waitFor(() => {
      const target = firstEditor.querySelector<HTMLImageElement>('.cm-hackmd-image-preview img');
      expect(target).not.toBeNull();
      return target as HTMLImageElement;
    });
    Object.defineProperty(firstImage, 'naturalWidth', { configurable: true, value: 640 });
    Object.defineProperty(firstImage, 'naturalHeight', { configurable: true, value: 360 });
    fireEvent.load(firstImage);
    firstRender.unmount();

    const secondRef = createRef<Editor>();
    render(<NoteEditor ref={secondRef} value={markdown} onChange={vi.fn()} />);
    const secondEditor = await screen.findByTestId('hackmd-markdown-editor');

    const secondImage = await waitFor(() => {
      const target = secondEditor.querySelector<HTMLImageElement>('.cm-hackmd-image-preview img');
      expect(target).not.toBeNull();
      return target as HTMLImageElement;
    });
    expect(secondImage).toHaveAttribute('width', '640');
    expect(secondImage).toHaveAttribute('height', '360');
    expect(secondRef.current?.getText()).toBe(markdown);
  });

  it('updates a local image context without replacing the editor, source, selection or undo history', async () => {
    const markdown = 'Intro\n![Local](<my image.png>)';
    const ref = createRef<Editor>();
    const onChange = vi.fn();
    const context = { vaultId: 'vault-a', noteId: 'note-a', relativePath: 'notes/Note.md' };
    const { rerender } = render(<NoteEditor ref={ref} value={markdown} onChange={onChange} localImageContext={context} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-image-preview img')).toHaveAttribute('src', expect.stringContaining('hackdesk://vault-image/vault-a/note-a')));
    const view = EditorView.findFromDOM(editor.querySelector('.cm-editor')!)!;
    act(() => view.dispatch({ changes: { from: 0, insert: 'Draft ' }, selection: { anchor: 6 } }));
    const content = view.state.doc.toString();
    const calls = onChange.mock.calls.length;
    for (const next of [{ ...context, relativePath: 'moved/Note.md' }, { ...context, vaultId: 'vault-b' }]) {
      rerender(<NoteEditor ref={ref} value={content} onChange={onChange} localImageContext={next} />);
      await waitFor(() => {
        const url = new URL(editor.querySelector<HTMLImageElement>('.cm-hackmd-image-preview img')!.src);
        expect(url.searchParams.get('notePath')).toBe(next.relativePath);
        expect(url.pathname).toContain(next.vaultId);
      });
      expect(EditorView.findFromDOM(editor.querySelector('.cm-editor')!)).toBe(view);
      expect(view.state.selection.main.anchor).toBe(6);
      expect(ref.current?.getText()).toBe(content);
    }
    expect(onChange).toHaveBeenCalledTimes(calls);
    act(() => { expect(undo(view)).toBe(true); });
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('keeps failed image source and alt text with an unobtrusive unavailable message', async () => {
    const markdown = 'Intro\n![Diagram](image.png)';
    const ref = createRef<Editor>();
    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} localImageContext={{ vaultId: 'a', noteId: 'b', relativePath: 'Note.md' }} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const image = await waitFor(() => {
      const image = editor.querySelector('.cm-hackmd-image-preview img');
      expect(image).not.toBeNull();
      return image!;
    });
    fireEvent.error(image);
    expect(within(editor).getByText('Image unavailable')).toBeVisible();
    expect(within(editor).getByText('Diagram', { selector: 'figcaption' })).toBeVisible();
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('focuses the image source line when the image preview is clicked', async () => {
    const ref = createRef<Editor>();
    const markdown = 'Intro\n![Diagram](https://example.com/diagram.png =320x180)';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const preview = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('.cm-hackmd-image-preview');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });

    fireEvent.mouseDown(preview);

    await waitFor(() => {
      const activeLine = editor.querySelector('.cm-activeLine');
      expect(activeLine).toHaveTextContent('![Diagram](https://example.com/diagram.png =320x180)');
    });
  });

  it('keeps recognized HFM blocks as low-noise styled source without fallback labels', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      '',
      '{%youtube 1G4isv_Fylg %}',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-fenced-code')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-external-youtube')).not.toBeNull();
    expect(editor.querySelector('.cm-hackmd-fallback-block')).toBeNull();
    expect(editor).not.toHaveTextContent('Mermaid diagram block');
    expect(editor).not.toHaveTextContent('YouTube embed');
  });

  it('keeps HackMD-looking text inside fenced code as raw code source', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '```markdown',
      '> ya',
      '',
      ':::info',
      'yo',
      ':::',
      '| A | B |',
      '| --- | --- |',
      '$$',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-fenced-code')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-alert-block')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-container-block')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-blockquote')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-table')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-math-block-line')).toBeNull();
    expect(editor).toHaveTextContent('> ya');
    expect(editor).toHaveTextContent(':::info');
    expect(editor).toHaveTextContent(':::');
    expect(editor).toHaveTextContent('| A | B |');
    expect(editor).toHaveTextContent('$$');
  });

  it('keeps HackMD code fence options in the editable source instead of showing a fallback panel', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '```javascript=101 [102-103]',
      'const value = 1;',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    expect(editor.querySelector('.cm-hackmd-fallback-block')).toBeNull();
    expect(editor).not.toHaveTextContent('HackMD code fence options');
  });

  it('renders emoji shortcodes and safe Font Awesome icon tags on inactive lines', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      'Ship it :rocket: <i class="fa fa-pencil fa-fw"></i>',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-rich-emoji')).toHaveTextContent('🚀'));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-rich-icon i')).toHaveClass('fa-pencil'));
    expect(editor.querySelector('.cm-content')).not.toHaveTextContent(':rocket:');
    expect(editor.querySelector('.cm-content')).not.toHaveTextContent('<i class="fa fa-pencil fa-fw"></i>');
  });

  it('does not render unsafe raw HTML as a Font Awesome widget', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '<i onclick="alert(1)" class="fa fa-pencil"></i>',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    expect(editor.querySelector('.cm-hackmd-rich-icon')).toBeNull();
    expect(editor.querySelector('.cm-content')).toHaveTextContent('onclick');
  });

  it('renders csvpreview fences as read-only table previews without changing source', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '```csvpreview header="true" delimiter=";"',
      'Name;Value',
      'alpha;"two;parts"',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const table = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('[data-fence="csvpreview"] table');
      expect(target).not.toBeNull();
      return target as HTMLElement;
    });
    expect(table.querySelectorAll('th')).toHaveLength(2);
    expect(table.querySelectorAll('td')).toHaveLength(2);
    expect(table).toHaveTextContent('Name');
    expect(table).toHaveTextContent('two;parts');
    expect(table.querySelector('[contenteditable="true"]')).toBeNull();
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('renders inline and block KaTeX previews without changing markdown', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      'Inline math $x^2 + y^2 = z^2$ works.',
      '',
      '$$',
      '\\frac{1}{x}',
      '$$',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => {
      expect(editor.querySelector('.cm-hackmd-rich-math-inline .katex')).not.toBeNull();
    }, { timeout: 8000 });
    await waitFor(() => {
      expect(editor.querySelector('[data-fence="math"] .katex')).not.toBeNull();
    }, { timeout: 8000 });
    expect(editor.querySelector('.cm-content')).not.toHaveTextContent('$x^2 + y^2 = z^2$');
    expect(ref.current?.getText()).toBe(markdown);
  }, 15000);

  it.each([
    { name: 'bare', opener: '```' },
    { name: 'typed', opener: '```ts' },
  ])('does not render math previews inside $name code fences', async ({ opener }) => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      opener,
      '$$',
      '\\frac{1}{x}',
      '$$',
      'Inline $x^2$ should stay raw here.',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    expect(editor.querySelector('[data-fence="math"]')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-rich-math-inline')).toBeNull();
    expect(editor).toHaveTextContent('Inline $x^2$ should stay raw here.');
  });

  it('reveals raw math source on the active line', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Inline math $x^2$ should be raw while active.',
      '',
      '$$',
      '\\frac{1}{x}',
      '$$',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    expect(editor.querySelector('.cm-hackmd-rich-math-inline')).toBeNull();
    expect(editor).toHaveTextContent('Inline math $x^2$ should be raw while active.');
  });

  it('renders Mermaid fences as sanitized diagram previews without changing source', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      '```mermaid',
      'graph TD',
      'A[Start] --> B[Done]',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const diagram = await waitFor(() => {
      const target = editor.querySelector<HTMLElement>('[data-fence="mermaid"]');
      expect(target).not.toBeNull();
      expect(target?.querySelector('svg')).not.toBeNull();
      return target as HTMLElement;
    }, { timeout: 8000 });
    expect(diagram.innerHTML).not.toMatch(/<script|onload=/i);
    expect(ref.current?.getText()).toBe(markdown);
  });

  it.each([
    { source: '```math\nx\n```', display: true },
    { source: '```tex\nx\n```', display: true },
    { source: '```LaTeX\nx\n```', display: true },
    { source: '$$\nx\n$$', display: true },
    { source: 'In a line: $$x$$.', display: true },
    { source: 'In a line: $x$.', display: false },
  ])('renders $source as math', async ({ source, display }) => {
    render(<NoteEditor value={`Intro\n\n${source}`} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(editor.querySelectorAll('.katex')).toHaveLength(1), { timeout: 8000 });
    expect(editor.querySelectorAll('.katex-display')).toHaveLength(display ? 1 : 0);
  }, 15000);

  it('says in place of a diagram why it cannot be drawn', async () => {
    const markdown = ['Intro', '', '```mermaid', 'graph TD', 'A -->', '```'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    const message = await within(editor).findByText(/line 2/, undefined, { timeout: 8000 });
    expect(message.closest('.cm-hackmd-rich-render-error')).not.toBeNull();
    expect(editor).not.toHaveTextContent('Rendering');
  }, 15000);

  it('puts the cursor in the source of a rendered block that is clicked', async () => {
    const markdown = ['Intro', '', '```csvpreview', 'alpha,beta', '```', '', 'End'].join('\n');

    render(<NoteEditor value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const cell = await within(editor).findByRole('cell', { name: 'alpha' });
    expect(within(editor).queryByRole('columnheader')).toBeNull();
    fireEvent.mouseDown(cell);

    await waitFor(() => expect(editor.querySelector('.cm-content')).toHaveTextContent('```csvpreview'));
    expect(within(editor).queryByRole('cell')).toBeNull();
    expect(editor).toHaveTextContent('alpha,beta');
  });

  it('reveals rich preview source when keyboard navigation enters the block', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Before',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      'After',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const content = editor.querySelector<HTMLElement>('.cm-content');

    await waitFor(() => expect(editor.querySelector('[data-fence="mermaid"]')).not.toBeNull());
    act(() => {
      ref.current?.focus();
    });
    fireEvent.keyDown(content ?? editor, { key: 'ArrowDown' });

    await waitFor(() => expect(editor.querySelector('[data-fence="mermaid"]')).toBeNull());
    expect(editor.querySelector('.cm-content')).toHaveTextContent('```mermaid');
    expect(editor.querySelector('.cm-content')).toHaveTextContent('A-->B');
  });

  it('styles JavaScript fenced code through CodeMirror without a reader renderer', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '```javascript',
      'const value = "readerless";',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-fenced-code')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-fallback-block')).toBeNull();
  });

  it('keeps unsupported code fences editable without fallback widgets', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '```python',
      'print("still editable")',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-fenced-code')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-fallback-block')).toBeNull();
  });

  it('keeps an unclosed container opener and colons at the end of text visible', async () => {
    const ref = createRef<Editor>();
    const markdown = ['Intro', '', ':::warning', 'Body ends with:::', 'More'].join('\n');
    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const lines = () => Array.from(editor.querySelectorAll<HTMLElement>('.cm-line'));

    await waitFor(() => expect(lines()[2]!.classList.contains('cm-hackmd-container-block-warning')).toBe(true));
    // Away from the cursor: the opener still shows, as does a `:::` that only ends a line of text.
    expect(lines()[2]).toHaveTextContent(':::warning');
    expect(lines()[3]).toHaveTextContent('Body ends with:::');
    // As on hackmd.io, the unclosed container runs to the end of the note.
    expect(lines()[4]!.classList.contains('cm-hackmd-container-block-warning')).toBe(true);
  });

  it('shows spoilers with their summary, as hackmd.io shows the collapsed section', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      ':::spoiler Click to **expand**',
      'Hidden body.',
      ':::',
      '',
      ':::spoiler {state="open"} Open by default',
      'Body.',
      ':::',
      '',
      ':::spoiler',
      'No summary.',
      ':::',
      '',
      'A ||secret|| word.',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    const lines = () => Array.from(editor.querySelectorAll<HTMLElement>('.cm-line'));

    await waitFor(() => expect(editor.querySelectorAll('.cm-hackmd-spoiler-disclosure')).toHaveLength(3));
    expect(lines()[2]).toHaveTextContent(/^Click to expand$/);
    expect(lines()[2]!.querySelector('.cm-hackmd-spoiler-summary .cm-hackmd-strong')).toHaveTextContent('expand');
    expect(lines()[6]).toHaveTextContent(/^Open by default$/);
    expect(lines()[6]!.querySelector('.cm-hackmd-spoiler-disclosure-open')).not.toBeNull();
    expect(lines()[10]).toHaveTextContent(/^Details$/);
    expect(lines()[14]!.querySelector('.cm-hackmd-inline-spoiler')).toHaveTextContent(/^secret$/);
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('shows bracketed text as a link only when a definition gives it a URL', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      'Intro',
      '',
      'See [Docs] and [the guide][Docs], not [Draft] or [text][missing].',
      '',
      '[docs]: https://hackmd.io/docs',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(editor.querySelectorAll('.cm-hackmd-link')).toHaveLength(2));
    const line = Array.from(editor.querySelectorAll<HTMLElement>('.cm-line'))[2]!;
    expect(Array.from(line.querySelectorAll('.cm-hackmd-link'), (link) => link.textContent)).toEqual(['Docs', 'the guide[Docs]']);
    expect(line).toHaveTextContent('not [Draft] or [text][missing].');
  });

  it('shows front matter as a metadata panel without reading its YAML as markdown', async () => {
    const ref = createRef<Editor>();
    const markdown = ['---', 'title: Hello', 'tags: [a, b] :smile:', '---', '', 'Body'].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    const lines = () => Array.from(editor.querySelectorAll<HTMLElement>('.cm-line'));

    await waitFor(() => expect(lines()[0]).toHaveTextContent('Metadata'));
    expect(lines().slice(0, 4).every((line) => line.classList.contains('cm-hackmd-frontmatter'))).toBe(true);
    expect(lines()[1].querySelector('.cm-hackmd-frontmatter-key')).toHaveTextContent('title:');
    // Not a link, not an emoji, and the closing --- does not make the line above a heading.
    expect(lines()[2]).toHaveTextContent('tags: [a, b] :smile:');
    expect(lines()[2].querySelector('.cm-hackmd-link, .cm-hackmd-rich-emoji')).toBeNull();
    expect(editor.querySelector('.cm-hackmd-h2')).toBeNull();
    expect(ref.current?.getText()).toBe(markdown);
  });

  it('reveals only the link under the cursor, not every link on its line', async () => {
    const ref = createRef<Editor>();
    const markdown = 'See [one](https://one.example) and [two](https://two.example) here.';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');
    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    const view = EditorView.findFromDOM(editor.querySelector('.cm-editor')!)!;
    const line = () => editor.querySelector('.cm-line')!.textContent;

    act(() => view.dispatch({ effects: revealInitialSelection.of(), selection: { anchor: markdown.indexOf('two') + 1 } }));
    await waitFor(() => expect(line()).toContain('(https://two.example)'));
    expect(line()).not.toContain('https://one.example');
    // The other link keeps its open button; the one being edited drops it.
    expect(editor.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(1);

    act(() => view.dispatch({ selection: { anchor: markdown.indexOf('here') } }));
    await waitFor(() => expect(line()).not.toContain('https://two.example'));
    expect(line()).toContain('See one and two here.');
    await waitFor(() => expect(editor.querySelectorAll('.cm-hackmd-link-open')).toHaveLength(2));
  });

  it('decorates active autolinks as source-safe links', async () => {
    const ref = createRef<Editor>();
    const markdown = 'Autoconverted link https://hackmd.io/features';

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-autolink')).not.toBeNull());
  });

  it('keeps CSV fence options as raw fenced code source', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      '```csvpreview {header="true" delimiter="."}',
      'firstName.lastName',
      'Jane.Doe',
      '```',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-fenced-code')).not.toBeNull());
    expect(editor.querySelector('.cm-hackmd-fence-meta')).toBeNull();
    expect(editor).toHaveTextContent('{header="true" delimiter="."}');
  });

  it('decorates HFM syntax outside the initial active line', async () => {
    const ref = createRef<Editor>();
    const markdown = [
      ...Array.from({ length: 18 }, (_, index) => `Plain line ${index + 1}`),
      ':::warning',
      'Late warning container',
      ':::',
    ].join('\n');

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);
    const editor = await screen.findByTestId('hackmd-markdown-editor');

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
    await waitFor(() => expect(editor.querySelector('.cm-hackmd-container-warning')).not.toBeNull());
  });

  it.each(hfmFixtures)('keeps HFM fixture editable and byte-preserved: $name', async ({ markdown }) => {
    const ref = createRef<Editor>();

    render(<NoteEditor ref={ref} value={markdown} onChange={vi.fn()} />);

    await waitFor(() => expect(ref.current?.getText()).toBe(markdown));
  });
});
