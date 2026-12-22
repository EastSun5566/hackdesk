import { render, screen, waitFor } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { MarkdownEditor } from '@/components/MarkdownEditor';
import { loadEditor } from '@/test/load-editor';
import type { EditorMode } from '@/lib/settings';

import { readActiveEditorSelection } from './agent-editor-snapshot';
import { collectNavigationTargets, safeNavigationLetters } from './keyboard-navigation';

beforeAll(loadEditor);

/** What the workbench asks of the editor, asked of the real one. */
function renderPane({ value = '# Plan\n\nShip it', editorMode = 'standard', active = true }: { value?: string; editorMode?: EditorMode; active?: boolean } = {}) {
  render(
    <section data-document-pane-id="left" data-active-pane={active} data-navigation-editor-id="tab-a">
      <section data-hackdesk-focus="editor">
        <MarkdownEditor editorMode={editorMode} value={value} onChange={vi.fn()} />
      </section>
    </section>,
  );
  const root = screen.getByTestId('hackmd-markdown-editor').querySelector<HTMLElement>('.cm-editor')!;
  return { root, view: EditorView.findFromDOM(root)! };
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 30));
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the editor as the workbench sees it', () => {
  it('gives the selection in the active pane, while its text is the one asked about', () => {
    const { view } = renderPane();
    view.dispatch({ selection: { anchor: 12, head: 8 } });
    expect(readActiveEditorSelection('# Plan\n\nShip it')).toEqual({ from: 8, to: 12, text: 'Ship' });
    expect(readActiveEditorSelection('# Plan')).toBeNull();
  });

  it('gives no selection from a pane that is not active', () => {
    expect(readActiveEditorSelection('')).toBeNull();
    renderPane({ active: false });
    expect(readActiveEditorSelection('# Plan\n\nShip it')).toBeNull();
  });

  it('is one place to go to, where typing goes', () => {
    const { view } = renderPane();
    expect(collectNavigationTargets({}, 'darwin', true)).toEqual([
      expect.objectContaining({ id: 'editor:left:tab-a', element: view.contentDOM, activate: false }),
    ]);
  });

  it('keeps the letters of its own shortcuts from navigation codes', () => {
    const { root } = renderPane();
    const free = safeNavigationLetters('darwin', {}, true, null);
    // Mod-g finds the next match, Mod-i selects the syntax around and Mod-u undoes a selection.
    for (const letter of 'giu') expect(free).toContain(letter);
    expect(safeNavigationLetters('darwin', {}, true, root)).not.toMatch(/[giu]/);
    expect(safeNavigationLetters('darwin', {}, true, root)).not.toBe('');
  });

  it('keeps every letter with Ctrl in a modal mode, and while a mode is loading', async () => {
    const { root } = renderPane({ editorMode: 'vim' });
    expect(safeNavigationLetters('darwin', {}, true, root)).toBe('');
    await waitFor(() => expect(root).not.toHaveAttribute('data-editor-mode-loading'));
    expect(safeNavigationLetters('darwin', {}, true, root)).not.toBe('');
    expect(safeNavigationLetters('win32', {}, true, root)).toBe('');
  });
});
