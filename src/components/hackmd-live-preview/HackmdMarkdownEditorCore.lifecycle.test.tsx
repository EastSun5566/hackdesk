import { act, render, screen, waitFor } from '@testing-library/react';
import { readEditorNavigationKeymap } from '@/lib/editor-navigation-keymap';
import { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';

import { HackmdMarkdownEditorCore } from './HackmdMarkdownEditorCore';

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

describe('HackmdMarkdownEditorCore lifecycle', () => {
  it('does not dispatch a modal extension after the editor is destroyed', async () => {
    const dispatchSpy = vi.spyOn(EditorView.prototype, 'dispatch');
    const { unmount } = render(
      <HackmdMarkdownEditorCore editorMode="vim" value="# Hello" onChange={vi.fn()} />,
    );
    const editor = screen.getByTestId('hackmd-markdown-editor');

    await waitFor(() => {
      expect(editor.querySelector('.cm-editor')).toHaveAttribute('data-editor-mode-loading', 'true');
    });

    const editorRoot = editor.querySelector<HTMLElement>('.cm-editor')!;
    expect(readEditorNavigationKeymap(editorRoot)).not.toBeNull();
    unmount();
    expect(readEditorNavigationKeymap(editorRoot)).toBeNull();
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
    const { rerender } = render(<HackmdMarkdownEditorCore value="One" onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!;

    rerender(<HackmdMarkdownEditorCore value="One more" onChange={onChange} />);
    expect(view.state.doc.toString()).toBe('One more');
    expect(onChange).not.toHaveBeenCalled();

    act(() => { view.dispatch({ changes: { from: 0, insert: '# ' } }); });
    expect(onChange.mock.calls).toEqual([['# One more']]);
  });

  it('opens a note with Windows line endings without reporting a change', () => {
    const onChange = vi.fn();
    render(<HackmdMarkdownEditorCore value={'One\r\nTwo'} onChange={onChange} />);
    const view = EditorView.findFromDOM(screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.doc.toString()).toBe('One\nTwo');
    expect(onChange).not.toHaveBeenCalled();
  });
});
