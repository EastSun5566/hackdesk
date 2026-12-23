import { afterEach, describe, expect, it } from 'vitest';

import {
  clearEditorStatus,
  getEditorStatusSnapshot,
  publishEditorStatus,
} from './editor-status-store';

describe('editor status store', () => {
  afterEach(() => {
    clearEditorStatus();
  });

  it('publishes snapshots for subscribers', () => {
    publishEditorStatus({
      active: true,
      editorMode: 'vim',
      vimMode: 'NORMAL',
      kakouneMode: null,
      line: 2,
      column: 5,
      wordCount: 10,
    });
    expect(getEditorStatusSnapshot()).toMatchObject({ line: 2, column: 5, vimMode: 'NORMAL' });
    clearEditorStatus();
    expect(getEditorStatusSnapshot().active).toBe(false);
  });
});
