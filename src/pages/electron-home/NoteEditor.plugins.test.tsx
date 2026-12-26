import { act, render, renderHook, screen } from '@testing-library/react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PluginApi } from '@/core/plugin-api';
import { loadEditor } from '@/test/load-editor';

import type { EditorApi } from '../../../plugins/hackdesk.editor/api';
import { addExtension } from '../../../plugins/hackdesk.editor/added-extensions';
import { NoteEditor } from './NoteEditor';
import { plugins, runPluginCommand, usePluginContributions } from './plugins';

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

describe('a plugin that comes and goes while a note is open', () => {
  afterEach(() => act(() => plugins.remove('acme.a')));

  function add(contributes: object, setup: (hd: PluginApi) => void) {
    act(() => plugins.add([{
      folder: 'acme.a',
      manifest: { id: 'acme.a', version: '1.0.0', api: '1', title: 'A', requires: ['hackdesk.editor'], contributes },
      builtIn: false,
      load: async () => ({ default: setup }),
    }]));
  }

  it('leaves what other plugins show as it is', () => {
    const { result } = renderHook(usePluginContributions);
    const { detailsSections: [backlinks], documentViews: [view], fences } = result.current;
    add({}, () => undefined);
    expect(result.current.detailsSections[0]).toBe(backlinks);
    expect(result.current.documentViews[0]).toBe(view);
    expect(result.current.fences.get('mermaid')).toBe(fences.get('mermaid'));
    expect(fences.get('mermaid')?.title).toBe('Mermaid');
  });

  it('takes what it added to the editor with it', async () => {
    render(<NoteEditor value="# One" onChange={vi.fn()} />);
    const addTabSize = (size: number) => add({ commands: [{ id: 'acme.a.run', title: 'Run' }] }, (hd) => {
      hd.commands.handle('acme.a.run', () => {
        hd.plugins.get<EditorApi>('hackdesk.editor').addExtension(EditorState.tabSize.of(size));
      });
    });
    addTabSize(7);
    runPluginCommand('acme.a.run');
    await vi.waitFor(() => expect(tabSizes()).toEqual([7]));
    addTabSize(5);
    expect(tabSizes()).toEqual([4]);
    runPluginCommand('acme.a.run');
    await vi.waitFor(() => expect(tabSizes()).toEqual([5]));
    act(() => plugins.remove('acme.a'));
    expect(tabSizes()).toEqual([4]);
  });

  it('finds the editor that has the focus', async () => {
    const seen: (EditorView | string)[] = [];
    add({ commands: [{ id: 'acme.a.run', title: 'Run' }] }, (hd) => {
      const editor = hd.plugins.get<EditorApi>('hackdesk.editor');
      hd.commands.handle('acme.a.run', () => {
        try {
          seen.push(editor.focusedView());
        } catch (error) {
          seen.push((error as Error).message);
        }
      });
    });
    render(<><NoteEditor value="# One" onChange={vi.fn()} /><NoteEditor value="# Two" onChange={vi.fn()} /></>);
    const [first, second] = views();
    for (const focus of [() => second.focus(), () => first.focus(), () => first.contentDOM.blur()]) {
      act(focus);
      await plugins.runCommand('acme.a.run');
    }
    expect(seen).toEqual([second, first, 'Put the cursor in a note first.']);
  });

  it('has its fences drawn, and shown as code again', async () => {
    render(<NoteEditor value={'end\n\n```chart\n1\n```'} onChange={vi.fn()} />);
    expect(views()[0].dom).toHaveTextContent('1');
    const addChart = (text: string) => add({ fences: [{ language: 'chart', title: 'Chart' }] }, (hd) => {
      hd.fences.register('chart', (_fence, element) => { element.textContent = text; });
    });
    addChart('a chart');
    await vi.waitFor(() => expect(views()[0].dom).toHaveTextContent('a chart'));
    addChart('a better chart');
    await vi.waitFor(() => expect(views()[0].dom).toHaveTextContent('a better chart'));
    act(() => plugins.remove('acme.a'));
    expect(views()[0].dom).not.toHaveTextContent('chart a');
    expect(views()[0].dom.querySelector('.cm-hackmd-rich-block')).toBeNull();
  });
});
