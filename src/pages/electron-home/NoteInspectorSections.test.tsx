import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TagEditor } from './NoteInspectorSections';

function renderTagEditor(tagDraft: string) {
  const onAddTag = vi.fn();
  render(<TagEditor dispatch={vi.fn()} id="tags" onAddTag={onAddTag} onRemoveTag={vi.fn()} tagDraft={tagDraft} tags={[]} />);
  return { input: screen.getByRole('textbox', { name: 'Tags' }), onAddTag };
}

describe('TagEditor', () => {
  it('adds the draft tag with Enter or a comma', () => {
    const { input, onAddTag } = renderTagEditor('notes');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: ',' });
    expect(onAddTag).toHaveBeenNthCalledWith(1, 'notes');
    expect(onAddTag).toHaveBeenNthCalledWith(2, 'notes');
  });

  // On macOS, the Enter that picks an input method's candidate reaches the page as Enter while composing.
  it('leaves Enter to the input method while a composition is open', () => {
    const { input, onAddTag } = renderTagEditor('筆');
    expect(fireEvent.keyDown(input, { key: 'Enter', isComposing: true })).toBe(true);
    expect(onAddTag).not.toHaveBeenCalled();
  });
});
