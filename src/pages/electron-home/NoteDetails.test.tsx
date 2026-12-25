import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/components/ui/tooltip';
import type { PluginApi, PluginNote, SlotComponent } from '@/core/plugin-api';
import type { DocumentSummary } from '@/lib/electron-api';
import { expectToolbarRovingFocus } from '@/test/accessibility-contracts';
import { callFakeHackmd } from '@/test/fake-hackmd';

import { plugins, providePluginNotes } from './plugins';
import { NoteDetails } from './NoteDetails';

let stopProviding: (() => void) | undefined;
afterEach(() => stopProviding?.());

const roadmap = (workspace: string): PluginNote => ({ uri: 'hackmd://note/a', title: 'Roadmap', workspace });

function provideBacklinks(notes: PluginNote[], show = vi.fn(async (_uri: string) => undefined)) {
  const backlinks = vi.fn(async (_uri: string) => notes);
  stopProviding = providePluginNotes({ list: () => [], recent: () => [], search: async () => [], backlinks, show });
  return backlinks;
}

/** What the buttons at the top say, in order. */
function sectionButtons() {
  return within(screen.getByRole('navigation', { name: 'Note details sections' })).getAllByRole('button').map((button) => button.textContent);
}

function documentSummary(overrides: Partial<DocumentSummary> = {}): DocumentSummary {
  return {
    content: '# Hello\n\nTwo words here.',
    createdAtMillis: null,
    description: 'Old description',
    folderPaths: [],
    id: 'note-1',
    lastChangeUser: null,
    permalink: null,
    publishLink: 'https://hackmd.io/note-1',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: 'note-1',
    tags: ['old'],
    tagsUpdatedAtMillis: null,
    provider: 'hackmd',
    workspace: null,
    title: 'Hello',
    titleUpdatedAtMillis: null,
    updatedAtMillis: null,
    userPath: null,
    writePermission: 'owner',
    ...overrides,
  };
}

type NoteDetailsProps = Parameters<typeof NoteDetails>[0];

type NoteDetailsPropsOverrides = Partial<Omit<NoteDetailsProps, 'actions'>> & {
  actions?: Partial<NoteDetailsProps['actions']>;
};

function renderNoteDetails(overrides: NoteDetailsPropsOverrides = {}) {
  const document = overrides.document ?? documentSummary();
  const props: NoteDetailsProps = {
    actions: {
      onOpenNoteSettings: vi.fn(),
      onOpenShare: vi.fn(),
      onShowVersions: vi.fn(),
    },
    document,
  };
  const mergedProps: NoteDetailsProps = {
    ...props,
    ...overrides,
    actions: { ...props.actions, ...overrides.actions },
  };

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = (props: NoteDetailsProps) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <NoteDetails {...props} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const view = render(element(mergedProps));

  const rerenderWith = (next: DocumentSummary) => view.rerender(element({ ...mergedProps, document: next }));
  return { ...view, ...mergedProps, rerenderWith };
}

describe('NoteDetails', () => {
  afterEach(() => {
    delete window.hackdeskAPI;
  });

  it('offers compact header icon actions for Note settings, Share note, and Version history', async () => {
    const onOpenNoteSettings = vi.fn();
    const onOpenShare = vi.fn();
    const onShowVersions = vi.fn();

    renderNoteDetails({
      actions: { onOpenNoteSettings, onOpenShare, onShowVersions },
    });

    await expectToolbarRovingFocus('Note details actions', [
      'Note settings',
      'Share note',
      'Version history',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Note settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Share note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Version history' }));

    expect(onOpenNoteSettings).toHaveBeenCalledOnce();
    expect(onOpenShare).toHaveBeenCalledOnce();
    expect(onShowVersions).toHaveBeenCalledOnce();
  });

  it('focuses the sidebar on comments, backlinks, and quiet note data without inline forms', () => {
    const { container } = renderNoteDetails({
      content: 'One two three four five',
      document: documentSummary({ readPermission: 'signed_in' }),
    });

    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByLabelText('Description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Permissions' })).toBeNull();

    const footer = container.querySelector('[data-inspector-note-data="true"]');
    expect(footer).toHaveTextContent('5 words · 1 min read');
    expect(footer).toHaveTextContent('Signed-in read · No date');
  });

  it('offers comments open by default only with a way to show them in the note', async () => {
    const listNoteComments = vi.fn(async () => ({ comments: [], page: 1, hasNext: false }));
    window.hackdeskAPI = { providers: { call: callFakeHackmd({ listNoteComments }) } } as unknown as NonNullable<typeof window.hackdeskAPI>;

    const { unmount } = renderNoteDetails();
    expect(screen.queryByRole('button', { name: /^Comments/ })).not.toBeInTheDocument();
    expect(listNoteComments).not.toHaveBeenCalled();
    unmount();

    renderNoteDetails({ actions: { onRevealComment: vi.fn() } });
    const commentsButton = screen.getByRole('button', { name: /^Comments/ });
    expect(commentsButton).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('No comments on this note.')).toBeVisible();
    expect(commentsButton).toHaveTextContent('Comments (0)');
    expect(listNoteComments).toHaveBeenCalledWith('note-1', { page: 1 });
  });

  it('shows backlinks and local note data for a Local Vault note', async () => {
    provideBacklinks([]);
    const { container } = renderNoteDetails({
      content: 'Single',
      document: {
        ...documentSummary({ provider: 'vault', workspace: null }),
        localVaultId: 'vault-1',
        localRelativePath: 'Notes/note 1.md',
      } as DocumentSummary,
      actions: { onOpenNoteSettings: undefined, onOpenShare: undefined, onShowVersions: undefined },
    });

    expect(await screen.findByRole('heading', { name: 'Linked from · 0' })).toBeVisible();
    expect(sectionButtons()).toEqual(['Backlinks (0)']);
    expect(screen.queryByRole('toolbar')).toBeNull();
    const footer = container.querySelector('[data-inspector-note-data="true"]');
    expect(footer).toHaveTextContent('1 word · 1 min read');
    expect(footer).toHaveTextContent('Local file · No date');
  });
});

describe('Backlinks in Note Details', () => {
  it('lists the notes that link here, with their number, and opens them', async () => {
    const show = vi.fn(async (_uri: string) => undefined);
    const backlinks = provideBacklinks([roadmap('Team: team-a')], show);
    renderNoteDetails({ actions: { onRevealComment: vi.fn() } });

    const section = await screen.findByRole('region', { name: 'Backlinks' });
    fireEvent.click(await within(section).findByRole('button', { name: /^Roadmap\s*Team: team-a/ }));
    expect(show).toHaveBeenCalledExactlyOnceWith('hackmd://note/a', undefined);
    expect(within(section).getByRole('heading', { name: 'Linked from · 1' })).toBeVisible();
    expect(sectionButtons()).toEqual([expect.stringMatching(/^Comments/), 'Backlinks (1)']);
    // Once: reporting the number must not start the search again.
    expect(backlinks.mock.calls).toEqual([['hackmd://note/note-1']]);
  });

  it('searches again for another note, without the last one\'s number', async () => {
    const backlinks = provideBacklinks([roadmap('My Workspace')]);
    const { rerenderWith } = renderNoteDetails();
    await screen.findByRole('button', { name: 'Backlinks (1)' });

    backlinks.mockReturnValue(new Promise(() => undefined));
    rerenderWith(documentSummary({ id: 'note-2' }));

    expect(await screen.findByText('Finding links…')).toBeVisible();
    expect(sectionButtons()).toEqual(['Backlinks']);
    expect(backlinks).toHaveBeenLastCalledWith('hackmd://note/note-2');
  });

  it('says when nothing links here and when it could not look', async () => {
    provideBacklinks([]);
    const { unmount } = renderNoteDetails();
    expect(await screen.findByText('No other notes link here.')).toBeVisible();
    unmount();

    provideBacklinks([]).mockRejectedValue(new Error('no index'));
    renderNoteDetails();
    expect(await screen.findByText('Could not look for links.')).toBeVisible();
    expect(sectionButtons()).toEqual(['Backlinks']);
  });

  it('scrolls to a section from its button, and to the top for the first', async () => {
    provideBacklinks([]);
    renderNoteDetails({ actions: { onRevealComment: vi.fn() } });
    const section = await screen.findByRole('region', { name: 'Backlinks' });
    section.scrollIntoView = vi.fn();
    const backlinks = await screen.findByRole('button', { name: /^Backlinks/ });

    fireEvent.click(backlinks);
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
    expect(backlinks).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: /^Comments/ }));
    expect(section.scrollIntoView).toHaveBeenCalledOnce();
    expect(backlinks).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('a plugin that comes and goes while Note Details is open', () => {
  afterEach(() => act(() => plugins.remove('acme.a')));

  const add = (Section: SlotComponent) => act(() => plugins.add([{
    folder: 'acme.a',
    manifest: { id: 'acme.a', version: '1.0.0', api: '1', title: 'A', contributes: { slots: [{ slot: 'details', id: 'acme.a.tasks', title: 'Tasks' }] } },
    builtIn: false,
    load: async () => ({ default: (hd: PluginApi) => hd.slots.register('acme.a.tasks', Section) }),
  }]));

  it('has its section, a new one after a reload, and leaves the others as they are', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const backlinks = provideBacklinks([]);
    renderNoteDetails();
    await screen.findByRole('heading', { name: 'Linked from · 0' });

    add(() => { throw new Error('boom'); });
    expect(await screen.findByText('Tasks stopped working.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));

    add(({ setCount }) => {
      useEffect(() => setCount(3), [setCount]);
      return <p>Three tasks</p>;
    });
    expect(await screen.findByText('Three tasks')).toBeVisible();
    expect(screen.queryByText('Tasks stopped working.')).toBeNull();
    expect(sectionButtons()).toEqual(['Backlinks (0)', 'Tasks (3)']);

    act(() => plugins.remove('acme.a'));
    expect(sectionButtons()).toEqual(['Backlinks (0)']);
    expect(screen.getByRole('button', { name: /^Backlinks/ })).toHaveAttribute('aria-pressed', 'true');
    expect(backlinks).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });
});
