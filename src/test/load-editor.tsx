import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import { NoteEditor } from '@/pages/electron-home/NoteEditor';

/** Loads the editor's code, so that the editors a test renders afterwards are there at once. */
export async function loadEditor() {
  const { unmount } = render(<NoteEditor value="" onChange={vi.fn()} />);
  await screen.findByTestId('hackmd-markdown-editor', {}, { timeout: 5_000 });
  unmount();
}
