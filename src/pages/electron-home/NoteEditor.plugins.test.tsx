import { act, render, screen } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadEditor } from '@/test/load-editor';

import { addExtension } from '../../../plugins/hackdesk.editor/added-extensions';
import { NoteEditor } from './NoteEditor';

beforeAll(loadEditor);

const views = () => screen.getAllByTestId('hackmd-markdown-editor')
  .map((element) => EditorView.findFromDOM(element.querySelector<HTMLElement>('.cm-editor')!)!);
const tabSizes = () => views().map((view) => view.state.tabSize);

describe('what plugins add to the editor', () => {
  it('reaches the editors that are open and those that open later, until it is taken out', () => {
    const first = render(<NoteEditor value="# One" onChange={vi.fn()} />);
    act(() => views()[0].dispatch({ changes: { from: 5, insert: '!' }, selection: { anchor: 6 } }));

    let remove = () => {};
    act(() => { remove = addExtension(EditorState.tabSize.of(7)); });
    render(<NoteEditor value="# Two" onChange={vi.fn()} />);
    expect(tabSizes()).toEqual([7, 7]);
    // The open note keeps its text and cursor.
    expect(views()[0].state.doc.toString()).toBe('# One!');
    expect(views()[0].state.selection.main.head).toBe(6);

    act(() => remove());
    expect(tabSizes()).toEqual([4, 4]);
    first.unmount();
    act(() => { addExtension(EditorState.tabSize.of(3))(); });
    expect(tabSizes()).toEqual([4]);
  });

  it('takes out only one of two that are the same', () => {
    render(<NoteEditor value="# One" onChange={vi.fn()} />);
    const extension = EditorState.tabSize.of(5);
    let removals: (() => void)[] = [];
    act(() => { removals = [addExtension(extension), addExtension(extension)]; });
    act(() => removals[0]());
    expect(tabSizes()).toEqual([5]);
    act(() => { removals[0](); removals[1](); });
    expect(tabSizes()).toEqual([4]);
  });
});
