import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ELECTRON_RECENT_NOTES_STORAGE_KEY } from '@/lib/electron-recent-notes';
import { HACKMD_NOTE_NOT_FOUND_MESSAGE } from '@/lib/note-errors';
import type { WorkspaceLists } from '@/core/providers/note-provider';
import { LAST_WORKSPACE_SCOPE_KEY } from './electron-home/ui-preferences';
import {
  useHomeTestLifecycle,
  note,
  document,
  folder,
  team,
  renderHome,
  findRenderedNoteTitle,
  editNote,
  queryNoteRow,
  getNoteRow,
  findNoteRow,
  selectCurrentFolderScope,
  createSafeSettings,
  createApi,
} from './Home.test-utils';

vi.setConfig({ testTimeout: 15_000 });

describe('Home quick open, recent notes and workspace switching', () => {
  useHomeTestLifecycle();

  it('does not auto-select a folder note over a dirty current tab', async () => {
    const rootNote = { ...note, id: 'root-note', title: 'Root Note', shortId: 'root-note', folderPaths: [], updatedAtMillis: 3000 };
    const folderNote = { ...note, id: 'folder-note', title: 'Folder Note', shortId: 'folder-note', folderPaths: [folder], updatedAtMillis: 2000 };
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: [rootNote, folderNote] })),
        listFolders: vi.fn(async () => ({ source: 'remote' as const, data: [folder] })),
      },
      hackmd: {
        ...createApi().hackmd,
        getNote: vi.fn(async (noteId: string) => ({
          source: 'remote' as const,
          data: {
            ...document,
            id: noteId,
            title: noteId === 'folder-note' ? 'Folder Note' : 'Root Note',
            content: noteId === 'folder-note' ? '# Folder Note' : '# Root Note',
            folderPaths: noteId === 'folder-note' ? [folder] : [],
          },
        })),
      },
      app: {
        confirm: vi.fn(async () => ({ confirmed: false })),
        exportDebugLogs: vi.fn(async () => '/tmp/hackdesk-debug'),
        recordFatalRendererError: vi.fn(async () => undefined),
        onCommand: vi.fn(() => () => undefined),
      },
    });

    renderHome(api);
    await findRenderedNoteTitle('Root Note');
    await editNote();
    await screen.findByRole('status', { name: 'Sync state: Unsaved' });
    fireEvent.click((await screen.findAllByText('Projects'))[0].closest('button')!);

    expect(api.app.confirm).not.toHaveBeenCalled();
    expect((await findRenderedNoteTitle('Root Note'))).toBeInTheDocument();
  });

  it('quick-opens another note without discarding a dirty current tab', async () => {
    const notes = [
      { ...note, id: 'note-product', title: 'Product Plan', shortId: 'product', updatedAtMillis: 3000 },
      { ...note, id: 'note-design', title: 'Design Spec', shortId: 'design', updatedAtMillis: 2000 },
    ];
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
      },
      hackmd: {
        ...createApi().hackmd,
        getNote: vi.fn(async (noteId: string) => ({
          source: 'remote' as const,
          data: {
            ...document,
            id: noteId,
            title: noteId === 'note-design' ? 'Design Spec' : 'Product Plan',
            content: noteId === 'note-design' ? '# Design Spec' : '# Product Plan',
          },
        })),
      },
      app: {
        confirm: vi.fn(async () => ({ confirmed: false })),
        exportDebugLogs: vi.fn(async () => '/tmp/hackdesk-debug'),
        recordFatalRendererError: vi.fn(async () => undefined),
        onCommand: vi.fn(() => () => undefined),
      },
    });

    renderHome(api);
    await findRenderedNoteTitle('Product Plan');
    await editNote();
    await screen.findByRole('status', { name: 'Sync state: Unsaved' });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.change(within(palette).getByPlaceholderText('Search notes and folders…'), { target: { value: 'design' } });
    fireEvent.click(await within(palette).findByRole('option', { name: /^Design Spec/ }));

    expect(await findRenderedNoteTitle('Design Spec')).toBeInTheDocument();
    expect(api.app.confirm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('tab', { name: /^Product Plan(?:, .+)?$/ }));
    expect(await findRenderedNoteTitle('Product Plan')).toBeInTheDocument();
  });

  it('closes Quick Open opened with Cmd+P on Escape instead of showing the commands', async () => {
    renderHome(createApi());
    await findNoteRow(note.title);

    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.keyDown(within(palette).getByRole('combobox'), { key: 'Escape' });

    // Focus going back to the note is covered in electron/e2e/dialog-focus.spec.ts.
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('quick-opens a folder', async () => {
    const folderNote = { ...note, id: 'folder-note', title: 'Folder Note', shortId: 'folder-note', folderPaths: [folder] };
    const rootNote = { ...note, id: 'root-note', title: 'Root Note', shortId: 'root-note', folderPaths: [] };
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: [folderNote, rootNote] })),
        listFolders: vi.fn(async () => ({ source: 'remote' as const, data: [folder] })),
      },
    });

    renderHome(api);
    await findNoteRow('Folder Note');
    fireEvent.keyDown(window, { key: 'p', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.change(within(palette).getByPlaceholderText('Search notes and folders…'), { target: { value: 'Projects' } });
    fireEvent.click(await within(palette).findByRole('option', { name: /^Projects/ }));
    await waitFor(() => expect(palette).not.toBeInTheDocument());

    await selectCurrentFolderScope();
    // The scope narrows a search; on its own it leaves the tree.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search notes' }), { target: { value: 'Note' } });

    await screen.findByText('1 result');
    expect(getNoteRow('Folder Note')).toBeInTheDocument();
    expect(queryNoteRow('Root Note')).not.toBeInTheDocument();
  });

  it('quick-opens the Root folder', async () => {
    const folderNote = { ...note, id: 'folder-note', title: 'Folder Note', shortId: 'folder-note', folderPaths: [folder] };
    const rootNote = { ...note, id: 'root-note', title: 'Root Note', shortId: 'root-note', folderPaths: [] };
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: [folderNote, rootNote] })),
        listFolders: vi.fn(async () => ({ source: 'remote' as const, data: [folder] })),
      },
    });

    renderHome(api);
    await findNoteRow('Root Note');
    fireEvent.keyDown(window, { key: 'p', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.change(within(palette).getByPlaceholderText('Search notes and folders…'), { target: { value: 'Root' } });
    const folders = await within(palette).findByRole('group', { name: 'Folders' });
    fireEvent.click(within(folders).getByRole('option', { name: /^Root/ }));
    await waitFor(() => expect(palette).not.toBeInTheDocument());

    await selectCurrentFolderScope();
    // The scope narrows a search; on its own it leaves the tree.
    fireEvent.change(screen.getByRole('textbox', { name: 'Search notes' }), { target: { value: 'Note' } });

    await screen.findByText('1 result');
    expect(getNoteRow('Root Note')).toBeInTheDocument();
    expect(queryNoteRow('Folder Note')).not.toBeInTheDocument();
  });

  it('says where each result of Quick Open is, and which one is open', async () => {
    const archive = { ...folder, id: 'archive', name: 'Archive', parentId: folder.id };
    const notes = [
      { ...note, id: 'plan', title: 'Alpha Plan', shortId: 'plan', tags: ['work', 'q3', 'later'], folderPaths: [folder, archive], workspace: 'design', updatedAtMillis: 3000 },
      { ...note, id: 'deck', title: 'Alpha Deck', shortId: 'deck', tags: [], folderPaths: [folder], workspace: 'design', publishType: 'slide' as const, updatedAtMillis: 2000 },
      { ...note, id: 'loose', title: 'Alpha Loose', shortId: 'loose', tags: [], folderPaths: [], workspace: 'design', updatedAtMillis: 1000 },
    ];
    window.localStorage.setItem(LAST_WORKSPACE_SCOPE_KEY, JSON.stringify({ type: 'team', label: 'Old Name', teamPath: 'design' }));
    renderHome(createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
        listFolders: vi.fn(async () => ({ source: 'remote' as const, data: [folder, archive] })),
      },
      hackmd: {
        ...createApi().hackmd,
        listTeams: vi.fn(async () => ({ source: 'remote' as const, data: [{ ...team, path: 'design', name: 'Design Team' }] })),
        getNote: vi.fn(async (noteId: string) => ({ source: 'remote' as const, data: { ...document, id: noteId, title: 'Alpha Loose', content: '# Alpha Loose', workspace: 'design' } })),
      },
    }));
    fireEvent.click(await findNoteRow('Alpha Loose', { timeout: 5_000 }));
    await findRenderedNoteTitle('Alpha Loose');

    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Quick Open' });
    const search = (value: string) => fireEvent.change(within(dialog).getByRole('combobox', { name: 'Search notes and folders' }), { target: { value } });
    const rows = (group: string) => within(within(dialog).getByRole('group', { name: group })).getAllByRole('option').map((row) => row.textContent);

    expect(rows('Recent notes')).toEqual(['Alpha LooseTeam: designCurrent note']);
    search('alpha');
    expect(rows('Notes')).toEqual([
      'Alpha LooseDesign Team · RootCurrent note',
      'Alpha PlanDesign Team · Projects / Archive · work, q3',
      'Alpha DeckDesign Team · Projects',
    ]);
    const isDeck = (name: RegExp) => Boolean(within(dialog).getByRole('option', { name }).querySelector('.lucide-presentation'));
    expect([isDeck(/^Alpha Deck/), isDeck(/^Alpha Plan/)]).toEqual([true, false]);
    search('projects');
    expect(rows('Folders')).toEqual(['ProjectsProjects · 2 notes', 'ArchiveProjects / Archive · 1 note']);
    search('nothing like it');
    expect(dialog).toHaveTextContent('No notes or folders found.');
  });

  it('shows notes in Quick Open that were still loading when it opened', async () => {
    let load = (_notes: (typeof note)[]) => {};
    const listNotes = vi.fn(() => new Promise<{ source: 'remote'; data: (typeof note)[] }>((resolve) => {
      load = (data) => resolve({ source: 'remote', data });
    }));
    renderHome(createApi({ providers: { listNotes } }));
    await waitFor(() => expect(listNotes).toHaveBeenCalled());
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const dialog = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'late' } });
    expect(within(dialog).queryByRole('option')).not.toBeInTheDocument();

    await act(async () => load([{ ...note, id: 'late', title: 'Late Note', shortId: 'late' }]));

    expect(await within(dialog).findByRole('option', { name: /^Late Note/ })).toBeInTheDocument();
  });

  it('applies the command palette query to Note Finder results', async () => {
    const notes = [
      { ...note, id: 'note-product', title: 'Product Plan', shortId: 'product', tags: ['product'], updatedAtMillis: 3000 },
      { ...note, id: 'note-design', title: 'Design Spec', shortId: 'design', tags: ['design'], updatedAtMillis: 2000 },
    ];
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
      },
    });

    renderHome(api);
    await findNoteRow('Product Plan');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Command Palette' });
    fireEvent.change(within(palette).getByPlaceholderText('Search commands…'), { target: { value: 'Design' } });
    fireEvent.click(await within(palette).findByText('Show Finder Results for “Design”'));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command Palette' })).not.toBeInTheDocument());
    expect(screen.getByPlaceholderText('Search notes')).toHaveValue('Design');
    await screen.findByText('1 result');
    expect(getNoteRow('Design Spec')).toBeInTheDocument();
    expect(queryNoteRow('Product Plan')).not.toBeInTheDocument();
  });

  it('records selected notes and shows them in Quick Open recent notes', async () => {
    const notes = [
      { ...note, id: 'note-product', title: 'Product Plan', shortId: 'product', updatedAtMillis: 3000 },
      { ...note, id: 'note-design', title: 'Design Spec', shortId: 'design', updatedAtMillis: 2000 },
    ];
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
      },
    });

    renderHome(api);
    fireEvent.click(await findNoteRow('Product Plan', { timeout: 5_000 }));

    expect(JSON.parse(window.localStorage.getItem(ELECTRON_RECENT_NOTES_STORAGE_KEY) ?? '[]')[0]).toMatchObject({
      noteId: 'note-product',
      title: 'Product Plan',
      shortId: 'product',
      provider: 'hackmd',
      workspace: null,
    });

    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });

    expect(Array.from(palette.querySelectorAll('[cmdk-group-heading]')).map((heading) => heading.textContent)).toEqual([
      'Recent notes',
    ]);
    expect(within(palette).getAllByText('Product Plan')).toHaveLength(1);
  });

  it('quick-opens a recent note from the loaded workspace', async () => {
    window.localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify([{
      noteId: 'note-design',
      teamPath: null,
      title: 'Design Spec',
      shortId: 'design',
      lastOpenedAtMillis: 3000,
    }]));
    const notes = [
      { ...note, id: 'note-product', title: 'Product Plan', shortId: 'product', updatedAtMillis: 3000 },
      { ...note, id: 'note-design', title: 'Design Spec', shortId: 'design', updatedAtMillis: 2000 },
    ];
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
      },
      hackmd: {
        ...createApi().hackmd,
        getNote: vi.fn(async (noteId: string) => ({
          source: 'remote' as const,
          data: {
            ...document,
            id: noteId,
            title: noteId === 'note-design' ? 'Design Spec' : 'Product Plan',
          },
        })),
      },
    });

    renderHome(api);
    await findNoteRow('Product Plan', { timeout: 5_000 });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    const recentGroup = within(palette).getByText('Recent notes').closest('[cmdk-group]')!;
    fireEvent.click(within(recentGroup as HTMLElement).getByRole('option', { name: /Design Spec/ }));

    expect(await findRenderedNoteTitle('Design Spec')).toBeInTheDocument();
  });

  it('quick-opens a recent note without discarding a dirty current tab', async () => {
    window.localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify([{
      noteId: 'note-design',
      teamPath: null,
      title: 'Design Spec',
      shortId: 'design',
      lastOpenedAtMillis: 3000,
    }]));
    const notes = [
      { ...note, id: 'note-product', title: 'Product Plan', shortId: 'product', updatedAtMillis: 3000 },
      { ...note, id: 'note-design', title: 'Design Spec', shortId: 'design', updatedAtMillis: 2000 },
    ];
    const api = createApi({
      providers: {
        listNotes: vi.fn(async () => ({ source: 'remote' as const, data: notes })),
      },
      hackmd: {
        ...createApi().hackmd,
        getNote: vi.fn(async (noteId: string) => ({
          source: 'remote' as const,
          data: {
            ...document,
            id: noteId,
            title: noteId === 'note-design' ? 'Design Spec' : 'Product Plan',
            content: noteId === 'note-design' ? '# Design Spec' : '# Product Plan',
          },
        })),
      },
      app: {
        confirm: vi.fn(async () => ({ confirmed: false })),
        exportDebugLogs: vi.fn(async () => '/tmp/hackdesk-debug'),
        recordFatalRendererError: vi.fn(async () => undefined),
        onCommand: vi.fn(() => () => undefined),
      },
    });

    renderHome(api);
    await findRenderedNoteTitle('Product Plan');
    await editNote();
    await screen.findByRole('status', { name: 'Sync state: Unsaved' });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.click(within(palette).getAllByText('Design Spec')[0]);

    expect(await findRenderedNoteTitle('Design Spec')).toBeInTheDocument();
    expect(api.app.confirm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('tab', { name: /^Product Plan(?:, .+)?$/ }));
    expect(await findRenderedNoteTitle('Product Plan')).toBeInTheDocument();
  });

  it('quick-opens someone else\'s recent note, and stops offering one that HackMD says is gone', async () => {
    window.localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify(['Shared', 'Offline', 'Gone'].map((title) => (
      { noteId: `note-${title}`, teamPath: null, title, shortId: title, lastOpenedAtMillis: 3000 }
    ))));
    const api = createApi({
      hackmd: {
        ...createApi().hackmd,
        getNote: vi.fn(async (noteId: string) => {
          if (noteId === 'note-Gone') return { source: 'error' as const, error: HACKMD_NOTE_NOT_FOUND_MESSAGE };
          if (noteId === 'note-Offline') return { source: 'error' as const, error: 'Could not reach HackMD.' };
          return { source: 'remote' as const, data: { ...document, id: noteId, title: 'Shared', content: '# Shared' } };
        }),
      },
    });
    const recentTitles = () => (JSON.parse(window.localStorage.getItem(ELECTRON_RECENT_NOTES_STORAGE_KEY)!) as { title: string }[]).map(({ title }) => title);
    const open = async (title: string) => {
      fireEvent.keyDown(window, { key: 'p', metaKey: true });
      const quickOpen = await screen.findByRole('dialog', { name: 'Quick Open' });
      fireEvent.click(within(quickOpen).getByText(title));
      await waitFor(() => expect(quickOpen).not.toBeInTheDocument());
    };

    renderHome(api);
    await findRenderedNoteTitle(note.title);
    await open('Shared');
    expect(await findRenderedNoteTitle('Shared')).toBeInTheDocument();
    expect(recentTitles()).toContain('Shared');

    await open('Offline');
    expect(await screen.findByText(/The original note could not be loaded/)).toBeInTheDocument();
    await open('Gone');
    expect(await screen.findByText(/The original note is no longer available/)).toBeInTheDocument();
    await waitFor(() => expect(recentTitles()).not.toContain('Gone'));
    expect(recentTitles()).toEqual(expect.arrayContaining(['Shared', 'Offline']));
  });

  it('waits for the Local Vault identity before showing and restoring a legacy local recent note', async () => {
    window.localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify([{
      noteId: 'local-note',
      teamPath: '__hackdesk_local_vault__',
      title: 'Local Recent',
      shortId: 'Local Recent.md',
      lastOpenedAtMillis: 3000,
    }]));
    const localNote = {
      id: 'local-note',
      title: 'Local Recent',
      path: 'Local Recent.md',
      folder: null,
      createdAtMillis: 1,
      updatedAtMillis: 2,
      revision: 'local-hash',
    };
    const listed = Promise.withResolvers<WorkspaceLists>();
    const listFolder = vi.fn(() => listed.promise);
    const readNote = vi.fn(async () => ({ title: 'Local Recent', text: '# Local Recent', revision: 'local-hash' }));
    const api = createApi({
      settings: {
        get: vi.fn(async () => createSafeSettings({
          hasLocalVault: true,
          localVault: { vaults: [{ id: 'vault-tmp', path: '/tmp/vault' }], activeVaultId: 'vault-tmp', workspaces: [], activeWorkspaceId: null },
        })),
      },
    }, { list: listFolder, read: readNote });

    renderHome(api);
    await waitFor(() => expect(listFolder).toHaveBeenCalledOnce());
    fireEvent.keyDown(window, { key: 'p', metaKey: true });
    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    expect(within(palette).queryByText('Local Recent')).not.toBeInTheDocument();

    expect(JSON.parse(window.localStorage.getItem(ELECTRON_RECENT_NOTES_STORAGE_KEY) ?? '[]')).toEqual([
      expect.objectContaining({ noteId: 'local-note', teamPath: '__hackdesk_local_vault__' }),
    ]);
    expect(readNote).not.toHaveBeenCalled();

    await act(async () => {
      listed.resolve({ workspace: 'vault-1', folders: [], notes: [localNote], skippedFiles: [] });
      await listed.promise;
    });

    fireEvent.click(await within(palette).findByText('Local Recent'));
    expect(await findRenderedNoteTitle('Local Recent')).toBeInTheDocument();
    expect(readNote).toHaveBeenCalledWith('local-note');
  });

  it('switches to a team workspace and opens a pending team recent note', async () => {
    window.localStorage.setItem(ELECTRON_RECENT_NOTES_STORAGE_KEY, JSON.stringify([{
      noteId: 'team-note',
      teamPath: team.path,
      title: 'Team Recent',
      shortId: 'team-note',
      lastOpenedAtMillis: 3000,
    }]));
    const api = createApi({
      providers: {
        listNotes: vi.fn(async (_scheme, workspace) => ({ source: 'remote' as const, data: workspace === null ? [note] : [{
          ...note,
          id: 'team-note',
          title: 'Team Recent',
          shortId: 'team-note',
          workspace: team.path,
          userPath: null,
        }] })),
        listFolders: vi.fn(async () => ({ source: 'remote' as const, data: [] })),
      },
      hackmd: {
        ...createApi().hackmd,
        getCurrentUser: vi.fn(async () => ({
          source: 'remote' as const,
          data: {
            id: 'user-1',
            email: 'michael@example.com',
            name: 'Michael',
            username: 'michael',
            photo: null,
            upgraded: false,
            teams: [team],
          },
        })),
        listTeams: vi.fn(async () => ({ source: 'remote' as const, data: [team] })),
        getNote: vi.fn(async (noteId: string) => ({
          source: 'remote' as const,
          data: {
            ...document,
            id: noteId,
            title: 'Team Recent',
            shortId: 'team-note',
            workspace: team.path,
            userPath: null,
          },
        })),
      },
    });

    renderHome(api);
    await findNoteRow('Test note', { timeout: 5_000 });
    fireEvent.keyDown(window, { key: 'p', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Quick Open' });
    fireEvent.click(within(palette).getByText('Team Recent'));

    await waitFor(() => expect(api.providers.listNotes).toHaveBeenCalledWith('hackmd', 'team-workspace'));
    expect(await findRenderedNoteTitle('Team Recent')).toBeInTheDocument();
  });

  it('switches workspaces from the switcher that Cmd+Shift+O opens', async () => {
    const api = createApi({
      hackmd: {
        ...createApi().hackmd,
        getCurrentUser: vi.fn(async () => ({
          source: 'remote' as const,
          data: {
            id: 'user-1',
            email: 'michael@example.com',
            name: 'Michael',
            username: 'michael',
            photo: null,
            upgraded: false,
            teams: [team],
          },
        })),
        listTeams: vi.fn(async () => ({ source: 'remote' as const, data: [team] })),
      },
    });

    renderHome(api);
    await findNoteRow('Test note', { timeout: 5_000 });
    fireEvent.keyDown(window, { key: 'o', metaKey: true, shiftKey: true });

    const switcher = await screen.findByRole('dialog', { name: 'Workspaces' });
    fireEvent.click(await within(switcher).findByText('Team Workspace'));

    await waitFor(() => expect(api.providers.listNotes).toHaveBeenCalledWith('hackmd', 'team-workspace'));
    expect(JSON.parse(window.localStorage.getItem(LAST_WORKSPACE_SCOPE_KEY) ?? '{}')).toMatchObject({
      type: 'team',
      teamPath: 'team-workspace',
    });
  });

  it('opens History from the shared command palette action', async () => {
    const api = createApi({
      hackmd: {
        ...createApi().hackmd,
        listHistory: vi.fn(async () => ({ source: 'remote' as const, data: [] })),
      },
    });

    renderHome(api);
    await findRenderedNoteTitle();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });

    const palette = await screen.findByRole('dialog', { name: 'Command Palette' });
    fireEvent.change(within(palette).getByPlaceholderText('Search commands…'), { target: { value: 'history' } });
    fireEvent.click(await within(palette).findByRole('option', { name: /^Go to History/ }));

    await waitFor(() => expect(api.hackmd.listHistory).toHaveBeenCalledWith(40));
    expect(await screen.findByText('No matching recent notes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch workspace, current: My Workspace' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to notes' })).toBeInTheDocument();
  });
});
