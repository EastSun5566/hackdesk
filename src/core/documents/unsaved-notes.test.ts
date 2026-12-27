import { ChangeSet } from '@codemirror/state';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { toDocumentText } from './document';
import type { SavedNote } from '../providers/note-provider';
import { createUnsavedNotes, type SavedText, type UnsavedNotesMessage, type UnsavedNotesRequest } from './unsaved-notes';
import { createUnsavedNotesCopy, type Draft } from './unsaved-notes-copy';

type Save = Pick<SavedText, 'key' | 'nextKey' | 'title' | 'text'>;
/** What a window sends, with a save in its place among it. */
type Sent = UnsavedNotesRequest | { type: 'save'; start: () => void };

const note = { kind: 'hackmd', document: {} } as SavedNote;

/** Each main window with what it does in the app: its own modules, and a workspace that draws a little later. */
async function openWindows(count: number, file = 'Saved') {
  const disk = new Map([['note', file]]);
  const inbox = new Map<string, UnsavedNotesMessage[]>();
  const main = createUnsavedNotes((windowId, message) => {
    for (const [id, messages] of inbox) if (windowId === null || windowId === id) messages.push(structuredClone(message));
  });

  async function openWindow(windowId: string) {
    vi.resetModules();
    const { createUnsavedNotesCopy } = await import('./unsaved-notes-copy');
    const { openDocument } = await import('./open-documents');
    const requests: Sent[] = [];
    inbox.set(windowId, []);

    /** What this window knows of each saved note, which is what a tab without unsaved text shows. */
    const files = new Map(disk);
    let state: { tabs: string[]; drafts: Record<string, Draft> } = { tabs: [], drafts: {} };
    let updates: ((current: typeof state) => typeof state)[] = [];
    let shownTab: { key: string; opened: ReturnType<typeof openDocument> } | null = null;

    /** A tab keeps its editor while its new note is saved, so the editor can still name the new note. */
    const savedAs = new Map<string, string>();

    const update = (change: (current: typeof state) => typeof state) => { updates.push(change); };
    const setDraft = (key: string, draft: (current: Draft | undefined) => Draft | undefined) => update((current) => {
      if (!current.tabs.includes(key)) return current;
      const { [key]: before, ...others } = current.drafts;
      const next = draft(before);
      return { ...current, drafts: next ? { ...others, [key]: next } : others };
    });
    const copy = createUnsavedNotesCopy({
      windowId,
      send: (request) => { requests.push(structuredClone(request)); },
      host: {
        show: (key, draft) => setDraft(key, () => draft),
        clear: (key) => setDraft(key, () => undefined),
        saved: (saved) => reconcile(saved),
      },
    });

    function reconcile({ key, nextKey, title, text }: Save) {
      files.set(nextKey, text);
      savedAs.set(key, nextKey);
      update((current) => {
        const { [key]: draft, ...drafts } = current.drafts;
        const tabs = [...new Set(current.tabs.map((tab) => (tab === key ? nextKey : tab)))];
        const rest = draft && (draft.content !== text || draft.title !== title) ? { ...draft, baseTitle: title, baseContent: text } : undefined;
        return { tabs, drafts: rest ? { ...drafts, [nextKey]: rest } : drafts };
      });
    }

    const contentOf = (key: string) => state.drafts[key]?.content ?? files.get(key) ?? '';
    const change = (opened: string) => (content: string) => {
      const key = savedAs.get(opened) ?? opened;
      setDraft(key, (current) => ({ title: 'Note', baseTitle: 'Note', baseContent: files.get(key) ?? '', ...current, content }));
    };
    let tabToShow: string | null = null;

    const page = {
      windowId,
      copy,
      get state() { return state; },
      /** What the window shows of the note in front. */
      get text() { return shownTab?.opened.document.text.toString(); },
      get shown() { return shownTab?.opened.document; },
      get waiting() { return updates.length > 0; },
      /** Draws what was asked for since, as React does after an event. */
      draw() {
        const changes = updates;
        updates = [];
        state = changes.reduce((current, next) => next(current), state);
        const key = tabToShow !== null && state.tabs.includes(tabToShow) ? tabToShow : state.tabs[0] ?? null;
        if (shownTab?.key !== key) {
          const last = shownTab;
          shownTab = key === null ? null : { key, opened: openDocument(key, contentOf(key), change(key)) };
          last?.opened.close();
        }
        if (shownTab) shownTab.opened.takeContent(contentOf(shownTab.key));
        copy.update(new Map(state.tabs.map((tab) => [tab, state.drafts[tab]])));
        // Text that is the same as the note's is not unsaved.
        for (const [tab, draft] of Object.entries(state.drafts)) if (draft.content === files.get(tab)) page.discard(tab);
      },
      open(key: string, draft?: Draft) {
        files.set(key, disk.get(key) ?? '');
        tabToShow = key;
        update((current) => (current.tabs.includes(key) ? current : {
          tabs: [...current.tabs, key], drafts: draft ? { ...current.drafts, [key]: draft } : current.drafts,
        }));
      },
      /** Closing the last tab of a note takes its unsaved text along. */
      close: (key: string) => update((current) => ({
        tabs: current.tabs.filter((tab) => tab !== key),
        drafts: Object.fromEntries(Object.entries(current.drafts).filter(([other]) => other !== key)),
      })),
      type(insert: string, from = shownTab!.opened.document.text.length, to = from) {
        shownTab!.opened.document.edit({ from, to, insert }, 'editor');
      },
      rename: (key: string, title: string) => setDraft(key, (current) => ({ ...current!, title })),
      /** Asks for a save. The main process reads the text when that arrives, and is done writing it when told. */
      save(key = shownTab!.key, nextKey = key) {
        const draft = state.drafts[key];
        if (!draft) return () => true;
        let finish: (() => void) | null = null;
        const start = () => {
          const unsaved = main.find(key);
          finish = () => undefined;
          if (!unsaved) return;
          const { id, text, details: { title } } = unsaved;
          finish = () => {
            disk.set(nextKey, text);
            main.saved(id, { key, nextKey, title, text, details: { title, baseTitle: title, baseContent: text }, note });
          };
        };
        copy.sendAll(key, draft, undefined, () => { requests.push({ type: 'save', start }); });
        /** Gives false when the main process has not started on it. */
        return () => {
          finish?.();
          return finish !== null;
        };
      },
      discard(key = shownTab!.key) {
        copy.discard(key);
        setDraft(key, () => undefined);
      },
      /** Main hears the next thing this window sent. */
      sendOne() {
        const request = requests.shift();
        if (request?.type === 'save') request.start();
        else if (request) main.receive(windowId, request);
        return request !== undefined;
      },
      hearOne() {
        const message = inbox.get(windowId)!.shift();
        if (message) copy.receive(message);
        return message !== undefined;
      },
      leave() {
        inbox.delete(windowId);
        main.closeWindow(windowId);
      },
    };
    copy.start();
    return page;
  }

  const pages: Awaited<ReturnType<typeof openWindow>>[] = [];
  for (let index = 0; index < count; index += 1) pages.push(await openWindow(`window-${index + 1}`));
  return {
    main,
    disk,
    pages,
    openWindow,
    /** Until nothing is on its way. */
    settle(which = pages) {
      for (let moved = true; moved;) {
        moved = false;
        for (const page of which) {
          while (page.sendOne()) moved = true;
          while (page.hearOne()) moved = true;
          if (page.waiting) moved = true;
          page.draw();
        }
      }
    },
    /** The notes the main process has. */
    unsaved() {
      inbox.set('test', []);
      main.receive('test', { type: 'start', windowId: 'test' });
      const [all] = inbox.get('test')!;
      inbox.delete('test');
      return all.type === 'all' ? all.notes : [];
    },
  };
}

async function openOneNoteInTwo(file?: string) {
  const windows = await openWindows(2, file);
  const [one, two] = windows.pages;
  one.open('note');
  two.open('note');
  windows.settle();
  return { ...windows, one, two };
}

afterEach(() => vi.restoreAllMocks());

describe('notes with unsaved text, in several windows', () => {
  it('shows at once in every window what one of them typed', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    expect(unsaved()).toEqual([]);
    one.type(' one');
    expect(one.text).toBe('Saved one');
    settle();
    expect(two.text).toBe('Saved one');
    expect(two.state.drafts.note).toEqual({ title: 'Note', baseTitle: 'Note', baseContent: 'Saved', content: 'Saved one' });
    two.type('Two ', 0);
    settle();
    expect(one.text).toBe('Two Saved one');
    expect(unsaved()).toMatchObject([{ key: 'note', text: 'Two Saved one', windows: 2 }]);
  });

  it('keeps what both windows typed at the same time, from the first key on', async () => {
    const { one, two, settle } = await openOneNoteInTwo();
    one.type('One ', 0);
    two.type(' two');
    settle();
    expect([one.text, two.text]).toEqual(['One Saved two', 'One Saved two']);
    expect([one.state.drafts.note.content, two.state.drafts.note.content]).toEqual(['One Saved two', 'One Saved two']);
  });

  it('is saved in every window once one of them saved it', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    const done = one.save();
    settle();
    done();
    settle();
    expect([one.state.drafts, two.state.drafts, unsaved()]).toEqual([{}, {}, []]);
    expect(two.text).toBe('Saved one');
    // The next text starts from what was saved.
    two.type(' two');
    settle();
    expect(one.state.drafts.note).toMatchObject({ content: 'Saved one two', baseContent: 'Saved one' });
  });

  it('keeps what was typed while a save ran, based on the saved text', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    const done = one.save();
    one.sendOne();
    two.type(' two');
    done();
    settle();
    for (const page of [one, two]) {
      expect(page.text).toBe('Saved one two');
      expect(page.state.drafts.note).toMatchObject({ content: 'Saved one two', baseContent: 'Saved one' });
    }
    expect(unsaved()).toMatchObject([{ text: 'Saved one two', details: { baseContent: 'Saved one' }, windows: 2 }]);
  });

  it('goes back to the saved text in every window when one discards the unsaved text', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    two.discard();
    settle();
    expect([one.text, two.text]).toEqual(['Saved', 'Saved']);
    expect([one.state.drafts, two.state.drafts, unsaved()]).toEqual([{}, {}, []]);
  });

  it('does not discard what the window had not seen yet', async () => {
    const { one, two, settle } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    one.type(' more');
    one.sendOne();
    two.discard();
    settle();
    expect([one.text, two.text]).toEqual(['Saved one more', 'Saved one more']);
    expect(two.state.drafts.note.content).toBe('Saved one more');
  });

  describe('edited by an agent', () => {
    const target = { windowId: 'window-1', opened: false };
    const saved = { key: 'note', text: 'Saved', details: { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' } };

    it('shows the edit in every window, and only one of them can undo it as its own', async () => {
      const { main, one, two, settle, unsaved } = await openOneNoteInTwo();
      const origins: string[][] = [[], []];
      [one, two].forEach((page, index) => page.shown!.onDidChange(({ origin }) => origins[index].push(origin)));
      main.startForAgent(saved, { from: 5, insert: ' by an agent' }, target);
      settle();
      expect([one.text, two.text]).toEqual(['Saved by an agent', 'Saved by an agent']);
      expect(unsaved()).toMatchObject([{ text: 'Saved by an agent', windows: 2 }]);
      // The last used window is another one now, but the first goes on undoing.
      main.editForAgent(main.find('note')!.id!, { from: 0, insert: 'x' }, { ...target, windowId: 'window-2' });
      settle();
      expect(origins).toEqual([['agent', 'agent'], ['other-window', 'other-window']]);
      expect(() => main.startForAgent(saved, { from: 0, insert: 'y' }, target)).toThrow('has unsaved text');
    });

    it('keeps what is typed at the same time, and undoes only the agent’s', async () => {
      const { main, one, two, settle, unsaved } = await openOneNoteInTwo();
      one.type('One ', 0);
      main.startForAgent(saved, { from: 5, insert: ' agent' }, target);
      settle();
      two.type('!');
      settle();
      expect([one.text, two.text]).toEqual(['One Saved agent!', 'One Saved agent!']);
      expect(main.compareAgentEdits('note')).toEqual({ before: 'One Saved!', after: 'One Saved agent!' });
      expect(main.undoAgentEdits('note', 'window-2')).toEqual({ isPartlyChanged: false });
      settle();
      expect([one.text, two.text]).toEqual(['One Saved!', 'One Saved!']);
      expect(main.compareAgentEdits('note')).toBeNull();
      expect(unsaved()).toMatchObject([{ text: 'One Saved!' }]);
    });

    it('is the saved note again once all is undone, and not before', async () => {
      const { main, one, settle, unsaved } = await openOneNoteInTwo();
      main.startForAgent(saved, { from: 5, insert: ' agent' }, target);
      // This window doesn't know of the agent's text yet, so it can't discard it.
      main.receive('window-1', { type: 'discard', id: main.find('note')!.id!, replicaId: 'r', version: 0 });
      settle();
      expect(one.text).toBe('Saved agent');
      main.undoAgentEdits('note', null);
      settle();
      expect([one.text, one.state.drafts, unsaved()]).toEqual(['Saved', {}, []]);
    });

    it('stays marked when it is made while a save runs', async () => {
      const { main, one, settle } = await openOneNoteInTwo();
      one.type('!');
      settle();
      const done = one.save();
      settle();
      main.editForAgent(main.find('note')!.id!, { from: 0, insert: 'An ' }, target);
      done();
      settle();
      expect(one.text).toBe('An Saved!');
      expect(main.compareAgentEdits('note')).toEqual({ before: 'Saved!', after: 'An Saved!' });
    });

    it('is no longer marked once a save wrote it, also when the user typed meanwhile', async () => {
      const { main, one, settle } = await openOneNoteInTwo();
      main.startForAgent(saved, { from: 5, insert: ' agent' }, { ...target, opened: true });
      settle();
      const done = one.save();
      settle();
      one.type('!');
      settle();
      expect(main.compareAgentEdits('note')).toEqual({ before: 'Saved!', after: 'Saved agent!' });
      done();
      settle();
      expect(one.state.drafts.note).toMatchObject({ content: 'Saved agent!', baseContent: 'Saved agent' });
      expect(main.compareAgentEdits('note')).toBeNull();
    });

    it('keeps the base it was made on when a save of closed text ends after it', () => {
      const main = createUnsavedNotes(() => undefined);
      main.receive('window', { type: 'open', id: 'closed', key: 'note', text: 'Typed', details: saved.details });
      main.find('note');
      main.receive('window', { type: 'discard', id: 'closed', replicaId: 'r', version: 0 });
      main.startForAgent(saved, { from: 5, insert: ' agent' }, target);
      main.saved('closed', { key: 'note', nextKey: 'note', title: 'Note', text: 'Typed', details: { ...saved.details, baseContent: 'Typed' }, note });
      // So its own save finds that the note has changed.
      expect(main.find('note')).toMatchObject({ text: 'Saved agent', details: { baseContent: 'Saved' } });
      expect(main.compareAgentEdits('note')).toEqual({ before: 'Saved', after: 'Saved agent' });
    });

    it('is told to the windows until it is saved or kept, and after a restart', async () => {
      const told: string[][] = [];
      const hear = (_id: string | null, message: UnsavedNotesMessage) => { if (message.type === 'agent-edited') told.push(message.keys); };
      const main = createUnsavedNotes(hear);
      main.startForAgent(saved, { from: 5, insert: ' agent' }, { ...target, opened: true });
      const id = main.find('note')!.id!;
      main.editForAgent(id, { from: 0, insert: 'An ' }, target);
      expect([told, main.countOpenedForAgent()]).toEqual([[['note']], 1]);

      const kept = main.read(id)!;
      const later = createUnsavedNotes(hear);
      later.restore([{ id, ...kept }]);
      later.receive('window', { type: 'start', windowId: 'window' });
      expect([told, later.countOpenedForAgent()]).toEqual([[['note'], ['note']], 1]);
      expect(later.compareAgentEdits('note')).toEqual({ before: 'Saved', after: 'An Saved agent' });
      later.dismissAgentEdits('note');
      expect([told.at(-1), later.countOpenedForAgent(), later.read(id)!.agent]).toEqual([[], 0, undefined]);

      main.saved(id, { key: 'note', nextKey: 'note', title: 'Note', text: 'An Saved agent', details: { title: 'Note' }, note });
      expect([told.at(-1), main.countOpenedForAgent()]).toEqual([[], 0]);
    });
  });

  it('gives a window that opens the note later the unsaved text, over an older one it kept', async () => {
    const { pages: [one, two], settle } = await openWindows(2);
    one.open('note');
    settle();
    one.type(' one');
    settle();
    two.open('note', { title: 'Note', baseTitle: 'Note', baseContent: 'Saved', content: 'Saved o' });
    settle();
    expect([one.text, two.text]).toEqual(['Saved one', 'Saved one']);
  });

  it('reaches a tab behind another one, which can then be closed without losing anything', async () => {
    const { pages: [one, two], settle, unsaved } = await openWindows(2);
    one.open('note');
    settle();
    one.open('other');
    two.open('note');
    settle();
    expect(one.copy.isOpenElsewhere('note')).toBe(false);
    two.type(' two');
    settle();
    expect(one.state.drafts.note.content).toBe('Saved two');
    expect([one.copy.isOpenElsewhere('note'), two.copy.isOpenElsewhere('note')]).toEqual([true, true]);
    two.close('note');
    settle();
    expect(unsaved()).toMatchObject([{ text: 'Saved two', windows: 1 }]);
    expect([one.copy.isOpenElsewhere('note'), two.copy.isOpenElsewhere('note')]).toEqual([false, true]);
    one.open('note');
    settle();
    expect(one.text).toBe('Saved two');
    one.close('note');
    settle();
    expect(unsaved()).toEqual([]);
  });

  it('keeps the text once the last window with the note is gone, for the next one that opens it', async () => {
    const { one, two, settle, unsaved, openWindow } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    one.leave();
    settle([two]);
    expect(two.text).toBe('Saved one');
    expect(two.copy.isOpenElsewhere('note')).toBe(false);
    two.leave();
    expect(unsaved()).toMatchObject([{ key: 'note', text: 'Saved one', windows: 0 }]);
    const later = await openWindow('later');
    later.open('note');
    settle([later]);
    expect(later.text).toBe('Saved one');
    expect(unsaved()).toMatchObject([{ text: 'Saved one', windows: 1 }]);
    later.close('note');
    settle([later]);
    expect(unsaved()).toEqual([]);
  });

  it.each([
    ['a saved note with its saved text', { title: 'Note', baseTitle: 'Note', baseContent: 'Saved\r\ntext' }, 'Saved\ntext'],
    ['a new note without text', { title: 'Untitled' }, ' \n'],
  ])('does not keep %s', (_name, details, text) => {
    const heard: UnsavedNotesMessage[] = [];
    const changed = vi.fn();
    const main = createUnsavedNotes((_id, message) => heard.push(message), changed);
    main.receive('one', { type: 'start', windowId: 'one' });
    main.receive('one', { type: 'open', id: 'a', key: 'note', text, details });
    expect(main.read('a')).toBeNull();
    main.receive('one', { type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [text.length, [0, '!']], origin: 'editor' });
    expect(main.read('a')).toEqual({ key: 'note', text: `${text}!`, details });
    main.receive('one', { type: 'edit', id: 'a', replicaId: 'r', version: 1, changes: [text.length, [1]], origin: 'editor' });
    expect(changed.mock.calls).toEqual([['a'], ['a'], ['a']]);
    main.closeWindow('one');
    expect(heard.at(-1)).toEqual({ type: 'closed', id: 'a' });
    expect(changed).toHaveBeenCalledTimes(4);
  });

  it('is told of a new title and of a save', () => {
    const changed = vi.fn();
    const main = createUnsavedNotes(() => undefined, changed);
    const details = { title: 'Note', baseTitle: 'Note', baseContent: 'Saved' };
    main.receive('one', { type: 'open', id: 'a', key: 'note', text: 'One two', details });
    main.receive('one', { type: 'details', id: 'a', details: { ...details, title: 'New' } });
    expect([changed.mock.calls.length, main.read('a')?.details.title]).toEqual([2, 'New']);
    const saved = { key: 'note', nextKey: 'note', title: 'New', details: { title: 'New', baseTitle: 'New', baseContent: 'One' }, note };
    main.saved('a', { ...saved, text: 'One' });
    expect([changed.mock.calls.length, main.read('a')]).toEqual([3, { key: 'note', text: 'One two', details: saved.details }]);
    main.saved('a', { ...saved, text: 'One two' });
    expect([changed.mock.calls.length, main.read('a')]).toEqual([4, null]);
  });

  it('starts with what was kept, and tells which notes could not be', () => {
    const heard: UnsavedNotesMessage[] = [];
    const main = createUnsavedNotes((_id, message) => heard.push(message));
    main.restore([{ id: 'a', key: 'note', text: 'Text', details: { title: 'Note' } }]);
    main.setNotKept(['a', 'gone']);
    main.receive('one', { type: 'start', windowId: 'one' });
    expect(heard).toEqual([
      { type: 'not-kept', keys: ['note'] },
      { type: 'all', notes: [{ id: 'a', key: 'note', text: 'Text', version: 0, details: { title: 'Note' }, windows: 0 }] },
      { type: 'not-kept', keys: ['note'] },
    ]);
  });

  it('turns a new note into the saved one everywhere, with what was typed since', async () => {
    const { pages: [one, two], settle, unsaved } = await openWindows(2);
    const draft = { title: 'Note', content: 'New' };
    for (const page of [one, two]) page.open('draft', draft);
    settle();
    expect([one.text, two.text]).toEqual(['New', 'New']);
    const done = one.save('draft', 'note-2');
    two.type(' two');
    settle();
    done();
    one.type(' one');
    settle();
    for (const page of [one, two]) {
      expect(page.state.tabs).toEqual(['note-2']);
      expect(page.text).toBe('New two one');
      expect(page.state.drafts['note-2']).toMatchObject({ content: 'New two one', baseContent: 'New' });
    }
    expect(unsaved()).toMatchObject([{ key: 'note-2', text: 'New two one', windows: 2 }]);
  });

  it('shares the title', async () => {
    const { one, two, settle } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    two.rename('note', 'Two');
    settle();
    expect(one.state.drafts.note).toMatchObject({ title: 'Two', content: 'Saved one' });
    one.rename('note', 'One');
    two.rename('note', 'Later');
    settle();
    expect(one.state.drafts.note.title).toBe(two.state.drafts.note.title);
  });

  it('starts over from the main process when a window lost track', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    const wrong = { type: 'edited', version: 99, changes: [9], origin: 'editor', replicaId: null } as const;
    two.copy.receive({ ...wrong, id: 'saved since' });
    expect(error).not.toHaveBeenCalled();
    two.copy.receive({ ...wrong, id: unsaved()[0].id });
    expect(error).toHaveBeenCalledOnce();
    one.type(' two');
    settle();
    expect([one.text, two.text]).toEqual(['Saved one two', 'Saved one two']);
    two.type('Two ', 0);
    settle();
    expect(one.text).toBe('Two Saved one two');

    // Edits already on their way are refused along with the first one. That counts as once.
    for (let time = 0; time < 9; time += 1) two.copy.restart();
    settle();
    two.copy.restart();
    settle();
    one.type(' now');
    settle();
    expect(two.text).toBe('Two Saved one two now');

    // When that doesn't help, the window goes on alone rather than trying for ever.
    for (let time = 0; time < 9; time += 1) {
      two.copy.restart();
      settle();
    }
    one.type(' three');
    settle();
    expect(two.text).toBe('Two Saved one two now');
  });

  it('keeps what is typed while it starts over', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    two.type(' sent');
    two.sendOne();
    two.type(' refused');
    two.copy.restart();
    two.type(' two');
    two.draw();
    one.type('One ', 0);
    settle();
    expect([one.text, two.text]).toEqual(['One Saved one sent refused two', 'One Saved one sent refused two']);
    expect(two.state.drafts.note.content).toBe(two.text);
    expect(unsaved()).toMatchObject([{ text: two.text, windows: 2 }]);
  });

  it('keeps what is typed before a window that opens has heard from the main process', async () => {
    const { pages: [one], openWindow, pages, settle } = await openWindows(1);
    one.open('note');
    settle();
    one.type(' one');
    settle();
    for (const [title, draft, text] of [
      ['clean', undefined, 'Two Saved one'],
      ['older', { title: 'Note', baseTitle: 'Note', baseContent: 'Saved', content: 'Saved o' }, 'Two Two Saved one'],
    ] as const) {
      const late = await openWindow(title);
      pages.push(late);
      late.open('note', draft);
      late.draw();
      late.type('Two ', 0);
      late.draw();
      settle();
      expect(pages.map((page) => page.text)).toEqual(pages.map(() => text));
    }
  });

  it('tells of a save and of a closed tab while it starts over', async () => {
    const { one, two, settle, unsaved } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    two.copy.restart();
    const done = two.save();
    settle();
    done();
    settle();
    expect([one.state.drafts, two.state.drafts, unsaved()]).toEqual([{}, {}, []]);

    one.type(' more');
    settle();
    two.copy.restart();
    two.close('note');
    two.draw();
    settle();
    expect(unsaved()).toMatchObject([{ windows: 1 }]);
  });

  it.each([0, 1, 2])('ends with one title when both windows change it, whichever is first (%i)', async (order) => {
    const { one, two, settle } = await openOneNoteInTwo();
    one.type(' one');
    settle();
    one.rename('note', 'One');
    two.rename('note', 'Two');
    one.draw();
    two.draw();
    if (order > 0) (order === 1 ? one : two).sendOne();
    one.rename('note', 'One more');
    one.draw();
    settle(order === 1 ? [two, one] : [one, two]);
    expect(one.state.drafts.note.title).toBe(two.state.drafts.note.title);
  });

  it('ends with one text whatever comes in which order', async () => {
    let seed = 7;
    const pick = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    const errors = vi.spyOn(console, 'error');
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => { now += 60_000; return now; });
    for (let run = 0; run < 200; run += 1) {
      const windows = await openWindows(3, 'One\nTwo 中文\nThree');
      let saves: (() => boolean)[] = [];
      let typed = 0;
      for (const page of windows.pages) page.open('note');
      windows.settle();
      for (let step = 0; step < 80; step += 1) {
        const page = windows.pages[pick(3)];
        const kind = pick(15);
        if (kind < 5 && page.text !== undefined) {
          const from = pick(page.text.length + 1);
          page.type(['a', 'BC', '\n', '中文', ''][pick(5)], from, pick(3) ? from : Math.min(page.text.length, from + pick(5)));
          typed += 1;
        } else if (kind < 7) page.sendOne();
        else if (kind < 9) page.hearOne();
        else if (kind < 11) page.draw();
        else if (kind === 11 && saves.length === 0) saves.push(page.save('note'));
        else if (kind === 12) saves = saves.filter((done) => !done());
        else if (kind === 14) page.copy.restart();
        else if (kind === 13) (page.state.tabs.includes('note') ? page.close : page.open)('note');
      }
      windows.settle();
      saves.forEach((done) => done());
      windows.settle();
      for (const page of windows.pages) page.open('note');
      windows.settle();

      const [unsaved] = windows.unsaved();
      const expected = unsaved ? unsaved.text : windows.disk.get('note');
      expect(typed).toBeGreaterThan(0);
      expect(windows.pages.map((page) => page.text), `run ${run}`).toEqual([expected, expected, expected]);
      expect(windows.pages.map((page) => page.state.drafts.note?.content), `run ${run}`).toEqual([unsaved?.text, unsaved?.text, unsaved?.text]);
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('loses nothing that was typed, whatever comes in which order', async () => {
    let seed = 11;
    const pick = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => { now += 60_000; return now; });
    for (let run = 0; run < 300; run += 1) {
      const windows = await openWindows(2, '....');
      for (const page of windows.pages) page.open('note');
      if (pick(2)) windows.settle();
      else for (const page of windows.pages) page.draw();
      let typed = '';
      for (let step = 0; step < 6 + (run % 30); step += 1) {
        if (step === 12) {
          const late = await windows.openWindow('late');
          windows.pages.push(late);
          late.open('note');
          late.draw();
        }
        const page = windows.pages[pick(windows.pages.length)];
        const kind = pick(12);
        if (kind < 4) {
          const character = String.fromCharCode(0x4e00 + step);
          typed += character;
          page.type(character, pick(page.text!.length + 1));
        } else if (kind < 6) page.sendOne();
        else if (kind < 8) page.hearOne();
        else if (kind < 11) page.draw();
        else page.copy.restart();
      }
      windows.settle();
      const [text, ...others] = windows.pages.map((page) => page.text!);
      expect(others, `run ${run}`).toEqual(others.map(() => text));
      expect([...text.replaceAll('.', '')].sort().join(''), `run ${run}`).toBe(typed);
    }
  });
});

describe('a window that wants a note saved', () => {
  const details = { title: 'Note', baseTitle: 'Note', baseContent: '' };
  const draft = (content: string) => ({ ...details, content });
  const stop: (() => void)[] = [];
  afterEach(() => { for (const end of stop.splice(0)) end(); });

  /** One window whose requests arrive when told. */
  function setup() {
    const arriving: UnsavedNotesRequest[] = [];
    const main = createUnsavedNotes((_id, message) => copy.receive(message));
    const host = { show: vi.fn(), clear: vi.fn(), saved: vi.fn() };
    const copy = createUnsavedNotesCopy({ windowId: 'one', send: (request) => arriving.push(request), host });
    stop.push(copy.stop);
    copy.start();
    const deliver = (count = Infinity) => { for (let i = 0; i < count && arriving.length > 0; i += 1) main.receive('one', arriving.shift()!); };
    const write = (content: string, key = 'note') => copy.update(new Map([[key, draft(content)]]));
    /** Gives what the main process would save by then. */
    const save = (content: string, key = 'note') => {
      const done = vi.fn();
      copy.sendAll(key, draft(content), undefined, () => {
        // What was sent before the request arrives before it.
        done(arriving.reduce((text, request) => (request.type === 'edit' ? ChangeSet.fromJSON(request.changes).apply(toDocumentText(text)).toString()
          : request.type === 'open' ? request.text : text), main.find(key)?.text ?? ''));
      });
      return done;
    };
    return { arriving, copy, deliver, main, save, write };
  }

  it('waits for the text that waits for an earlier edit to come back', () => {
    const { deliver, save, write } = setup();
    deliver();
    write('1');
    deliver();
    write('12');
    write('123');
    write('1234');
    // The tab can be a moment behind.
    const done = save('123');
    expect(done).not.toHaveBeenCalled();
    deliver();
    expect(done).toHaveBeenCalledExactlyOnceWith('1234');
  });

  it('needs not wait when everything has been sent', () => {
    const { deliver, save, write } = setup();
    deliver();
    write('1');
    write('12');
    expect(save('1')).toHaveBeenCalledExactlyOnceWith('12');
  });

  it('does not bring back text that has just been saved', () => {
    const { arriving, deliver, main, save, write } = setup();
    deliver();
    write('1');
    deliver();
    main.saved(main.find('note')!.id!, { key: 'note', nextKey: 'note', title: 'Note', text: '1', details: { ...details, baseContent: '1' }, note });
    // The tab still has it until it draws again.
    expect(save('1')).toHaveBeenCalledOnce();
    expect([arriving, main.find('note')]).toEqual([[], null]);
  });

  it('waits until the main process has told of the notes', () => {
    const { deliver, save } = setup();
    const done = save('1');
    expect(done).not.toHaveBeenCalled();
    deliver();
    expect(done).toHaveBeenCalledExactlyOnceWith('1');
  });

  it('goes on when it has to start over', () => {
    const { arriving, copy, deliver, save, write } = setup();
    deliver();
    write('1');
    deliver();
    write('12');
    write('123');
    const done = save('123');
    // The first edit is lost.
    arriving.length = 0;
    copy.restart();
    expect(done).not.toHaveBeenCalled();
    deliver();
    expect(done).toHaveBeenCalledExactlyOnceWith('123');
  });

  it('goes on when it no longer shares', () => {
    const { copy, deliver, save, write } = setup();
    deliver();
    write('1');
    deliver();
    write('12');
    write('123');
    const done = save('123');
    copy.stop();
    expect(done).toHaveBeenCalledOnce();
  });

  it('goes on when another window was first with the note', () => {
    const { arriving, copy, deliver, save, write } = setup();
    deliver();
    write('1');
    write('12');
    write('123');
    const done = save('123');
    expect(done).not.toHaveBeenCalled();
    arriving.length = 0;
    copy.receive({ type: 'opened', note: { id: 'theirs', key: 'note', text: '', version: 0, details, windows: 1 } });
    expect(done).toHaveBeenCalledExactlyOnceWith('123');
  });
});

describe('the main process', () => {
  it('has nothing to save of a note that is the saved one again', () => {
    const main = createUnsavedNotes(vi.fn());
    const details = { title: 'Note', baseTitle: 'Note', baseContent: 'One\r\nTwo' };
    main.restore([{ id: 'a', key: 'same', text: 'One\nTwo', details }, { id: 'b', key: 'renamed', text: 'One\nTwo', details: { ...details, title: 'New' } }]);
    expect(main.find('same')).toBeNull();
    expect(main.find('gone')).toBeNull();
    expect(main.find('renamed')).toEqual({ id: 'b', text: 'One\r\nTwo', details: { ...details, title: 'New' } });
  });

  it('answers a save of a note it knows nothing of, so the other windows hear of it', () => {
    const send = vi.fn();
    const main = createUnsavedNotes(send);
    const saved: SavedText = { key: 'note', nextKey: 'note', title: 'Note', text: 'Text', details: { title: 'Note' }, note };
    main.saved(null, saved);
    expect(send.mock.calls).toEqual([[null, { type: 'saved', id: null, saved, rest: null }]]);
  });

  it('refuses an edit that does not fit the text', () => {
    const main = createUnsavedNotes(vi.fn());
    main.receive('one', { type: 'open', id: 'a', key: 'note', text: 'Text', details: { title: 'Note' } });
    expect(() => main.receive('one', { type: 'edit', id: 'a', replicaId: 'r', version: 0, changes: [99], origin: 'editor' })).toThrow(RangeError);
    expect(() => main.receive('one', { type: 'edit', id: 'a', replicaId: 'r', version: 5, changes: [4, [0, 'x']], origin: 'editor' })).toThrow(RangeError);
  });
});
