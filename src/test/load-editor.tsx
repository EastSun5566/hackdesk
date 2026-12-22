import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import { MarkdownEditor } from '@/components/MarkdownEditor';

/** Loads the editor's code, so that the editors a test renders afterwards are there at once. */
export async function loadEditor() {
  const { unmount } = render(<MarkdownEditor value="" onChange={vi.fn()} />);
  await screen.findByTestId('hackmd-markdown-editor', {}, { timeout: 5_000 });
  unmount();
}
