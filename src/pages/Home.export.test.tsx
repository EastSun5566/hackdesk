import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@/components/ui/toast';
import type { HackDeskCommandPaletteCommand } from '@/lib/electron-api';
import {
  useHomeTestLifecycle,
  note,
  document,
  renderHome,
  editNote,
  findNoteRow,
  findRenderedNoteTitle,
  createApi,
} from './Home.test-utils';

vi.setConfig({ testTimeout: 15_000 });

const MARKDOWN_FILTERS = [
  { name: 'Markdown', extensions: ['md'] },
  { name: 'Text', extensions: ['txt'] },
];

/** Two notes in the sidebar, with `Test note` open. */
async function setup({ saveTextFile = vi.fn(async (): Promise<string | null> => '/tmp/note.md') } = {}) {
  let command: ((command: HackDeskCommandPaletteCommand) => void) | null = null;
  const other = { ...document, id: 'note-2', shortId: 'note-2', title: 'Other: note', content: '# Other\n' };
  const api = createApi({
    app: {
      onCommand: vi.fn((handler) => {
        command = handler;
        return () => undefined;
      }),
      saveTextFile,
    },
    providers: {
      listNotes: vi.fn(async () => ({ source: 'remote' as const, data: [note, { ...other, content: null }] })),
    },
    hackmd: {
      ...createApi().hackmd,
      getNote: vi.fn(async (id: string) => ({ source: 'remote' as const, data: id === 'note-2' ? other : document })),
    },
  });
  renderHome(api);
  const row = await findNoteRow('Test note');
  // It may open by itself, as the most recent note.
  if (!screen.queryByRole('tab', { name: /Test note/ })) fireEvent.click(row);
  await findRenderedNoteTitle();
  return { api, exportFromMenuBar: () => act(() => command?.({ type: 'hackdesk.export.markdown' })) };
}

async function exportFromSidebar(name: string) {
  fireEvent.contextMenu(await findNoteRow(name));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Export Markdown' }));
}

describe('Home Export Markdown', () => {
  useHomeTestLifecycle();
  const success = vi.spyOn(toast, 'success');
  const error = vi.spyOn(toast, 'error');
  beforeEach(() => {
    success.mockClear();
    error.mockClear();
  });

  it('exports the active note from the menu bar, unsaved text included, and says where', async () => {
    const { api, exportFromMenuBar } = await setup();
    await editNote('# Typed');
    exportFromMenuBar();

    await waitFor(() => expect(api.app.saveTextFile).toHaveBeenCalledWith({
      defaultFileName: 'Test note.md', content: expect.stringContaining('# Typed'), filters: MARKDOWN_FILTERS,
    }));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Note exported.', { description: '/tmp/note.md' }));
  });

  it('exports a note that is not open from the sidebar', async () => {
    const { api } = await setup();
    await exportFromSidebar('Other: note');

    await waitFor(() => expect(api.app.saveTextFile).toHaveBeenCalledWith({
      defaultFileName: 'Other- note.md', content: '# Other\n', filters: MARKDOWN_FILTERS,
    }));
  });

  it('exports the unsaved text of the open note from the sidebar', async () => {
    const { api } = await setup();
    await editNote('# Typed');
    await exportFromSidebar('Test note');
    await waitFor(() => expect(api.app.saveTextFile).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('# Typed') }),
    ));
  });

  it('says nothing when the save dialog is cancelled', async () => {
    const saveTextFile = vi.fn(async () => null);
    const { exportFromMenuBar } = await setup({ saveTextFile });
    exportFromMenuBar();
    await waitFor(() => expect(saveTextFile).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(success).not.toHaveBeenCalled();
  });

  it('shows why an export failed', async () => {
    const { exportFromMenuBar } = await setup({ saveTextFile: vi.fn(async () => { throw new Error('The disk is full.'); }) });
    exportFromMenuBar();
    await waitFor(() => expect(error).toHaveBeenCalledWith('The disk is full.'));
  });

  it('shows why a note could not be read', async () => {
    const { api } = await setup();
    vi.mocked(api.hackmd.getNote).mockResolvedValue({ source: 'error', error: 'HackMD is not answering.' });
    await exportFromSidebar('Other: note');
    await waitFor(() => expect(error).toHaveBeenCalledWith('HackMD is not answering.'));
    expect(api.app.saveTextFile).not.toHaveBeenCalled();
  });

  it('is in the command palette once', async () => {
    await setup();
    fireEvent.keyDown(window, { key: 'p', metaKey: true, shiftKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Command Palette' });
    fireEvent.change(within(palette).getByRole('combobox'), { target: { value: 'markdown export' } });
    await waitFor(() => expect(within(palette).getAllByRole('option', { name: /Export.*Markdown/ })).toHaveLength(1));
  });
});
