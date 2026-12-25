import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useWorkbenchEditorRequests, type EditorRequestTarget } from './useWorkbenchEditorRequests';

const target: EditorRequestTarget = { scopeKey: 'local:A', paneId: 'pane-a', tabId: 'tab-a', documentId: 'note-a' };

describe('useWorkbenchEditorRequests', () => {
  it('captures the command target and consumes each request once', () => {
    const { result } = renderHook(() => useWorkbenchEditorRequests(target));
    act(() => {
      result.current.requestEditorFocus();
      result.current.bumpEditorSearchRequest();
      result.current.bumpAttachImageRequest();
    });
    expect(result.current.editorRequests).toEqual(['focus', 'search', 'attach-image'].map((kind, i) => ({ ...target, kind, id: i + 1 })));
    act(() => result.current.consumeEditorRequest(2));
    expect(result.current.editorRequests.map(request => request.kind)).toEqual(['focus', 'attach-image']);
    act(() => result.current.consumeEditorRequest(1));
    act(() => result.current.consumeEditorRequest(3));
    expect(result.current.editorRequests).toEqual([]);
  });

  it.each(['scopeKey', 'paneId', 'tabId', 'documentId'] as const)('cancels pending requests across a %s change and does not replay on return', field => {
    const { result, rerender } = renderHook(({ destination }) => useWorkbenchEditorRequests(destination), { initialProps: { destination: target } });
    const originalHandler = result.current.bumpEditorSearchRequest;
    act(() => result.current.bumpEditorSearchRequest());
    const nextTarget = { ...target, [field]: 'other' };
    rerender({ destination: nextTarget });
    expect(result.current.editorRequests).toEqual([]);
    act(() => originalHandler());
    expect(result.current.editorRequests).toEqual([]);
    act(() => result.current.bumpEditorSearchRequest());
    expect(result.current.editorRequests).toEqual([{ ...nextTarget, kind: 'search', id: 3 }]);
    rerender({ destination: target });
    expect(result.current.editorRequests).toEqual([]);
  });

  describe('focus on a note being opened', () => {
    const opened: EditorRequestTarget = { scopeKey: 'local:A', paneId: 'pane-a', tabId: 'tab-b', documentId: 'note-b' };
    const destination = { scopeKey: 'local:A', paneId: 'pane-a', documentId: 'note-b' };

    it('focuses once, when the target becomes the note, and not again on later renders', () => {
      const { result, rerender } = renderHook(({ current }) => useWorkbenchEditorRequests(current), { initialProps: { current: target as EditorRequestTarget | null } });
      act(() => result.current.requestEditorFocusOn(destination));
      expect(result.current.editorRequests).toEqual([]);
      rerender({ current: opened });
      expect(result.current.editorRequests).toEqual([{ ...opened, kind: 'focus', id: 1 }]);
      act(() => result.current.consumeEditorRequest(1));
      rerender({ current: opened });
      expect(result.current.editorRequests).toEqual([]);
    });

    it('waits from no target at all (nothing was open)', () => {
      const { result, rerender } = renderHook(({ current }) => useWorkbenchEditorRequests(current), { initialProps: { current: null as EditorRequestTarget | null } });
      act(() => result.current.requestEditorFocusOn(destination));
      rerender({ current: opened });
      expect(result.current.editorRequests.map(request => request.kind)).toEqual(['focus']);
    });

    it('focuses at once when the note is already the target', () => {
      const { result } = renderHook(() => useWorkbenchEditorRequests(opened));
      act(() => result.current.requestEditorFocusOn(destination));
      expect(result.current.editorRequests).toEqual([{ ...opened, kind: 'focus', id: 1 }]);
    });

    it.each([
      ['another pane', { ...opened, paneId: 'pane-b' }],
      ['another workspace', { ...opened, scopeKey: 'local:B' }],
      ['another note', { ...opened, documentId: 'note-c' }],
    ])('drops the focus when %s becomes the target, and does not replay it on return', (_, elsewhere) => {
      const { result, rerender } = renderHook(({ current }) => useWorkbenchEditorRequests(current), { initialProps: { current: target as EditorRequestTarget | null } });
      act(() => result.current.requestEditorFocusOn(destination));
      rerender({ current: elsewhere });
      expect(result.current.editorRequests).toEqual([]);
      rerender({ current: opened });
      expect(result.current.editorRequests).toEqual([]);
    });
  });

  it('says when the editor is shown, to everyone who waits for it', async () => {
    const { result } = renderHook(() => useWorkbenchEditorRequests(target));
    const shown = vi.fn();
    act(() => {
      void result.current.showEditor().then(shown);
      void result.current.showEditor().then(shown);
      result.current.requestEditorFocus();
    });
    const [editor, focus] = result.current.editorRequests;
    expect(result.current.editorRequests.map(({ kind }) => kind)).toEqual(['editor', 'focus']);
    await act(async () => result.current.consumeEditorRequest(focus!.id));
    expect(shown).not.toHaveBeenCalled();
    await act(async () => result.current.consumeEditorRequest(editor!.id));
    expect(shown).toHaveBeenCalledTimes(2);
  });

  it('fails to show the editor without a note, or when another takes its place first', async () => {
    const { result, rerender } = renderHook(({ destination }) => useWorkbenchEditorRequests(destination), { initialProps: { destination: null as EditorRequestTarget | null } });
    await expect(result.current.showEditor()).rejects.toThrow('Open a note first.');
    rerender({ destination: target });
    let shown!: Promise<void>;
    act(() => { shown = result.current.showEditor(); });
    rerender({ destination: { ...target, documentId: 'note-b' } });
    await expect(shown).rejects.toThrow('The note was closed.');
  });

  it('does not enqueue work without a ready target', () => {
    const { result } = renderHook(() => useWorkbenchEditorRequests(null));
    act(() => result.current.bumpAttachImageRequest());
    expect(result.current.editorRequests).toEqual([]);
  });
});
