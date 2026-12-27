import { act, render, screen, waitFor } from '@testing-library/react';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { editorAt } from '@/core/editors';
import { AGENT } from '@/core/documents/agent-edits';
import { openDocument, OTHER_WINDOW } from '@/core/documents/open-documents';

import { NoteEditor } from './NoteEditor';
import { loadEditor } from '@/test/load-editor';

beforeAll(loadEditor);

const deferredVimModule = vi.hoisted(() => {
  let resolvePromise: (module: { vim: () => never[] }) => void = () => undefined;
  const promise = new Promise<{ vim: () => never[] }>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: (module: { vim: () => never[] }) => resolvePromise(module),
  };
});

vi.mock('@replit/codemirror-vim', () => deferredVimModule.promise);

describe('the note an editor shows', () => {
  it('does not dispatch a modal extension after the editor is destroyed', async () => {
    const dispatchSpy = vi.spyOn(EditorView.prototype, 'dispatch');
    const { unmount } = render(
      <NoteEditor editorMode="vim" value="# Hello" onChange={vi.fn()} />,
    );
    const editor = screen.getByTestId('hackmd-markdown-editor');

    await waitFor(() => {
      expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-editor-mode-loading', 'true');
    });

    const editorRoot = editor.querySelector<HTMLElement>('.cm-editor')!;
    expect(editorAt(editorRoot)).not.toBeNull();
    unmount();
    expect(editorAt(editorRoot)).toBeNull();
    const dispatchCountAfterUnmount = dispatchSpy.mock.calls.length;

    deferredVimModule.resolve({ vim: () => [] });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(dispatchSpy).toHaveBeenCalledTimes(dispatchCountAfterUnmount);
    dispatchSpy.mockRestore();
  });

  it('reports what is typed, but not text its owner put in', () => {
    const onChange = vi.fn();
    const { rerender } = render(<NoteEditor value="One" onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!;

    rerender(<NoteEditor value="One more" onChange={onChange} />);
    expect(view.state.doc.toString()).toBe('One more');
    expect(onChange).not.toHaveBeenCalled();

    act(() => { view.dispatch({ changes: { from: 0, insert: '# ' } }); });
    expect(onChange.mock.calls).toEqual([['# One more']]);
  });

  it('takes a whole new text as one edit that can be undone, but only over the text it was made from', () => {
    const onChange = vi.fn();
    render(<NoteEditor value="one two three" onChange={onChange} />);
    const root = screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!;
    const view = EditorView.findFromDOM(root)!;
    const editor = editorAt(view.contentDOM)!;
    view.dispatch({ selection: { anchor: 8, head: 13 } });

    expect(editor.replaceText('older text', 'anything')).toBe(false);
    expect(onChange).not.toHaveBeenCalled();

    act(() => { expect(editor.replaceText('one two three', 'one 2 three')).toBe(true); });
    expect(onChange.mock.calls).toEqual([['one 2 three']]);
    // Only the words that differ changed, so the selection stays on its word.
    expect(editor.getSelection()).toEqual({ from: 6, to: 11, text: 'three' });
    act(() => { undo(view); });
    expect(editor.getText()).toBe('one two three');
  });

  it('opens a note with Windows line endings without reporting a change', () => {
    const onChange = vi.fn();
    render(<NoteEditor value={'One\r\nTwo'} onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.doc.toString()).toBe('One\nTwo');
    expect(onChange).not.toHaveBeenCalled();
  });

  /** Two editors of one note, whose owner never passes the text back, so only the document connects them. */
  function renderTwoEditors(value: string) {
    const onChange = vi.fn();
    const editors = (keys: string[], text = value) => (
      <>{keys.map((key, index) => <NoteEditor key={index} documentKey={key} value={text} onChange={onChange} />)}</>
    );
    const rendered = render(editors(['note:a', 'note:a']));
    const views = () => screen.getAllByTestId('hackmd-markdown-editor')
      .map((element) => EditorView.findFromDOM(element.querySelector<HTMLElement>('.cm-editor')!)!);
    return { onChange, views, rerender: (keys: string[], text?: string) => rendered.rerender(editors(keys, text)), unmount: rendered.unmount };
  }

  it('sends each edit to the note\'s other editor as a change, leaving its cursor in place', () => {
    const { onChange, views } = renderTwoEditors('one two three');
    const [left, right] = views();
    right.dispatch({ selection: { anchor: 4, head: 7 } });

    // Two places at once: a whole new text would replace all between them, the selection included.
    act(() => { left.dispatch({ changes: [{ from: 0, insert: '# ' }, { from: 13, insert: '!' }] }); });

    expect(right.state.doc.toString()).toBe('# one two three!');
    const { from, to } = right.state.selection.main;
    expect(right.state.sliceDoc(from, to)).toBe('two');
    expect(onChange.mock.calls).toEqual([['# one two three!']]);

    act(() => { right.dispatch({ changes: { from: 0, to: 2 } }); });
    expect(left.state.doc.toString()).toBe('one two three!');
  });

  it('undoes an edit made elsewhere in this window, but not one from another window', () => {
    const { views, unmount } = renderTwoEditors('text');
    const [left] = views();
    const { document, close } = openDocument('note:a', 'text', vi.fn());
    act(() => {
      left.dispatch({ changes: { from: 4, insert: ' typed' } });
      document.edit({ from: 0, insert: 'window ' }, OTHER_WINDOW);
      document.edit({ from: 0, insert: 'agent ' }, 'agent');
    });
    expect(left.state.doc.toString()).toBe('agent window text typed');
    act(() => { undo(left); });
    expect(left.state.doc.toString()).toBe('window text typed');
    act(() => { undo(left); });
    expect(left.state.doc.toString()).toBe('window text');
    expect(undo(left)).toBe(false);
    close();
    unmount();
  });

  it('undoes an agent\'s edit on its own, whatever was typed right beside it', () => {
    const { views, unmount } = renderTwoEditors('');
    const [left] = views();
    const { document, close } = openDocument('note:a', '', vi.fn());
    const type = (insert: string) => left.dispatch({ changes: { from: left.state.doc.length, insert }, userEvent: 'input.type' });
    act(() => {
      type('one');
      document.edit({ from: 3, insert: ' agent' }, AGENT);
      type(' two');
    });
    const texts = Array.from({ length: 3 }, () => {
      act(() => { undo(left); });
      return left.state.doc.toString();
    });
    expect(texts).toEqual(['one agent', 'one', '']);
    close();
    unmount();
  });

  it('keeps what was typed when the owner passes back an older text', () => {
    const { views, rerender } = renderTwoEditors('');
    const [left, right] = views();
    act(() => { left.dispatch({ changes: { from: 0, insert: 'a' } }); });
    act(() => { left.dispatch({ changes: { from: 1, insert: 'b' } }); });

    rerender(['note:a', 'note:a'], 'a');
    expect([left, right].map((view) => view.state.doc.toString())).toEqual(['ab', 'ab']);

    rerender(['note:a', 'note:a'], 'reloaded');
    expect([left, right].map((view) => view.state.doc.toString())).toEqual(['reloaded', 'reloaded']);
  });

  it('follows its note to another document, as when a new note is saved', () => {
    const { views, rerender } = renderTwoEditors('text');
    const [left, right] = views();
    rerender(['note:b', 'note:a']);
    act(() => { right.dispatch({ changes: { from: 0, insert: '# ' } }); });
    expect(left.state.doc.toString()).toBe('text');
    act(() => { left.dispatch({ changes: { from: 4, insert: '!' } }); });
    expect(right.state.doc.toString()).toBe('# text');

    rerender(['note:b', 'note:b'], 'text!');
    expect(views()).toEqual([left, right]);
    act(() => { right.dispatch({ changes: { from: 5, insert: '?' } }); });
    expect(left.state.doc.toString()).toBe('text!?');
  });

  it('forgets the document once no editor shows the note', () => {
    const { views, unmount } = renderTwoEditors('old');
    act(() => { views()[0].dispatch({ changes: { from: 0, to: 3, insert: 'typed' } }); });
    unmount();
    const reopened = openDocument('note:a', 'new', vi.fn());
    expect(reopened.document.text.toString()).toBe('new');
    reopened.close();
  });

  it('keeps the cursor when a new note is saved', () => {
    const { views, rerender } = renderTwoEditors('');
    const [view] = views();
    act(() => { view.dispatch({ changes: { from: 0, insert: 'typed' }, selection: { anchor: 5 } }); });
    rerender(['note:saved', 'note:saved'], 'typed');
    expect(view.state.doc.toString()).toBe('typed');
    expect(view.state.selection.main.head).toBe(5);
  });
});
