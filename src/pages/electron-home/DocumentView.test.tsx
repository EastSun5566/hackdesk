import { createRef, useLayoutEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { NoteEditor } from './NoteEditor';
import { loadEditor } from '@/test/load-editor';
import type { TextEdit, ViewComponent, ViewDocument } from '@/core/plugin-api';

import { DocumentView } from './DocumentView';

beforeAll(loadEditor);

/** Shows its note's text; the test edits through the documents it was given. */
function createView() {
  const seen: ViewDocument[] = [];
  const Component: ViewComponent = ({ document }) => {
    if (seen.at(-1) !== document) seen.push(document);
    return <pre>{document.text}</pre>;
  };
  return {
    entry: { id: 'acme.a.board', pluginId: 'acme.a', title: 'Board', Component },
    seen,
    current: () => seen.at(-1)!,
    edit: (edits: TextEdit | TextEdit[], document = seen.at(-1)!) => act(() => document.edit(edits)),
  };
}

/** A note in a view and, when `withEditor`, in an editor beside it, as two panes show it. */
function openNote(text: string, { withEditor = false, key = `draft:${crypto.randomUUID()}` } = {}) {
  const view = createView();
  const onContentChange = vi.fn();
  const onReveal = vi.fn();
  const panes = (content: string, documentKey: string) => (
    <>
      <DocumentView
        frameRef={createRef<HTMLDivElement>()}
        view={view.entry}
        note={{ uri: 'draft://d1', title: 'Note', text: content }}
        documentKey={documentKey}
        state={undefined}
        onContentChange={onContentChange}
        onReveal={onReveal}
        onStateChange={vi.fn()}
      />
      {withEditor ? <NoteEditor documentKey={documentKey} value={content} onChange={onContentChange} /> : null}
    </>
  );
  const rendered = render(panes(text, key));
  return {
    ...view,
    onContentChange,
    onReveal,
    editor: () => EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!,
    /** The workspace passes the note's text back, or a new one. */
    pass: (content: string, documentKey = key) => rendered.rerender(panes(content, documentKey)),
    unmount: rendered.unmount,
  };
}

describe('a note in a view', () => {
  it('is edited like typing: the view shows the edit and the workspace hears the new text once', () => {
    const { current, edit, onContentChange, pass } = openNote('- [ ] Ship');
    expect(current()).toMatchObject({ uri: 'draft://d1', title: 'Note', text: '- [ ] Ship' });

    edit({ from: 3, to: 4, insert: 'x' });
    expect(current().text).toBe('- [x] Ship');
    expect(onContentChange.mock.calls).toEqual([['- [x] Ship']]);

    pass('- [x] Ship');
    expect(current().text).toBe('- [x] Ship');
    expect(onContentChange).toHaveBeenCalledTimes(1);
  });

  it('shares its text with the note\'s editor, both ways, before the workspace passes it back', () => {
    const { current, edit, editor, onContentChange } = openNote('# One\n\n# Two', { withEditor: true });
    act(() => editor().dispatch({ selection: { anchor: 12 } }));

    edit({ from: 2, to: 5, insert: 'First' });
    expect(editor().state.doc.toString()).toBe('# First\n\n# Two');
    // The cursor stays where it was in the text.
    expect(editor().state.selection.main.head).toBe(14);

    act(() => editor().dispatch({ changes: { from: 14, insert: '!' } }));
    expect(current().text).toBe('# First\n\n# Two!');
    expect(onContentChange.mock.calls).toEqual([['# First\n\n# Two'], ['# First\n\n# Two!']]);
  });

  it('can be edited as the view opens', () => {
    const onContentChange = vi.fn();
    const Normalizer: ViewComponent = ({ document }) => {
      useLayoutEffect(() => {
        if (!document.text.startsWith('# ')) document.edit({ from: 0, insert: '# ' });
      }, [document]);
      return <pre>{document.text}</pre>;
    };
    render(
      <DocumentView
        frameRef={createRef<HTMLDivElement>()}
        view={{ id: 'acme.a.normalizer', pluginId: 'acme.a', title: 'Normalizer', Component: Normalizer }}
        note={{ uri: 'draft://d1', title: 'Note', text: 'Plan' }}
        documentKey={null}
        state={undefined}
        onContentChange={onContentChange}
        onReveal={vi.fn()}
        onStateChange={vi.fn()}
      />,
    );
    expect(screen.getByRole('region', { name: 'Normalizer' })).toHaveTextContent('# Plan');
    expect(onContentChange.mock.calls).toEqual([['# Plan']]);
  });

  it('edits the place it was drawn with, though the note has changed since', () => {
    const { current, edit, editor } = openNote('one two three', { withEditor: true });
    const drawn = current();
    act(() => editor().dispatch({ changes: { from: 0, insert: '# ' } }));

    // Two sections swap places: both edits have positions in the text as drawn.
    edit([{ from: 0, to: 3, insert: 'two' }, { from: 4, to: 7, insert: 'one' }], drawn);
    expect(current().text).toBe('# two one three');
    edit({ from: 8, to: 13, insert: '3' }, drawn);
    expect(editor().state.doc.toString()).toBe('# two one 3');
  });

  it('shows a text the workspace puts in, such as a reload, without reporting it', () => {
    const { current, onContentChange, pass } = openNote('old');
    pass('new\r\nlines');
    // Lines end the same way whatever the file has, so positions mean the same in every view.
    expect(current().text).toBe('new\nlines');
    expect(onContentChange).not.toHaveBeenCalled();
  });

  it('keeps editing when a new note is saved and gets another name', () => {
    const { current, edit, onContentChange, pass, seen } = openNote('text');
    const before = current();
    pass('text', 'note:n1');
    expect(seen.at(-1)).not.toBe(before);
    edit({ from: 4, insert: '!' });
    expect(current().text).toBe('text!');
    expect(onContentChange.mock.calls).toEqual([['text!']]);
  });

  it('starts from the workspace\'s text when the note opens again', () => {
    const key = 'note:again';
    const first = openNote('old', { key });
    first.edit({ from: 3, insert: ', unsaved' });
    first.unmount();
    expect(openNote('old', { key }).current().text).toBe('old');
  });

  it('refuses an edit outside the text, or after the view closes', () => {
    const { current, edit, onContentChange, unmount } = openNote('text');
    expect(() => edit({ from: 9, insert: '!' })).toThrow(RangeError);
    const last = current();
    unmount();
    expect(() => last.edit({ from: 0, insert: '!' })).toThrow('The view is closed, so it can no longer use its note.');
    expect(onContentChange).not.toHaveBeenCalled();
  });

  it('takes back what the view did with the editor\'s undo keys, and makes it again', () => {
    const { current, edit, editor } = openNote('one two', { withEditor: true });
    const press = (key: string, modifiers: object = { ctrlKey: true }) => (
      fireEvent.keyDown(screen.getByRole('region', { name: 'Board' }), { key, ...modifiers })
    );
    edit({ from: 0, insert: '# ' });
    act(() => editor().dispatch({ changes: { from: 9, insert: '!' } }));
    expect(press('z')).toBe(false);
    expect(current().text).toBe('one two!');
    expect(editor().state.doc.toString()).toBe('one two!');
    press('Z', { ctrlKey: true, shiftKey: true });
    expect(current().text).toBe('# one two!');
    press('z', { metaKey: true });
    press('y');
    expect(current().text).toBe('# one two!');
    press('z', { ctrlKey: true, altKey: true });
    expect(current().text).toBe('# one two!');
  });

  it('leaves the undo keys to a text field in the view, and to a view that took them', () => {
    const { current, edit } = openNote('text');
    edit({ from: 0, insert: '# ' });
    const region = screen.getByRole('region', { name: 'Board' });
    const field = globalThis.document.createElement('input');
    region.querySelector('pre')!.after(field);
    expect(fireEvent.keyDown(field, { key: 'z', ctrlKey: true })).toBe(true);
    const own = region.querySelector('pre')!;
    own.addEventListener('keydown', (event) => event.preventDefault());
    fireEvent.keyDown(own, { key: 'z', ctrlKey: true });
    expect(current().text).toBe('# text');
    field.remove();
  });

  it('lets an editor beside it take back what the view did', () => {
    const { current, edit, editor } = openNote('one two', { withEditor: true });
    edit({ from: 0, insert: '# ' });
    act(() => void undo(editor()));
    expect(current().text).toBe('one two');
  });

  it('shows the line of a position in the editor, until it closes', () => {
    const { current, onReveal, unmount } = openNote('one\n## two\nthree');
    current().reveal(6);
    expect(onReveal.mock.calls).toEqual([[{ from: 4, to: 10, text: '## two' }]]);
    expect(() => current().reveal(99)).toThrow(RangeError);
    const last = current();
    unmount();
    expect(() => last.reveal(0)).toThrow('The view is closed');
  });
});
