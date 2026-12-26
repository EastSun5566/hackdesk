import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  countWordsInText, createFuzzySearch, definePlugin, fuzzySearch, minimalChange, splitFrontMatter,
  type CommandHandler, type CommandRun, type Fence, type FenceRenderer, type PickItem, type PickOptions, type PluginApi, type PluginDocument, type PluginNote,
  type PluginUser, type SlotComponent, type TextEdit, type ViewComponent, type ViewDocument, type WorkspaceFolder, type WorkspaceNote,
} from '@hackdesk/plugin';

import { greet } from './greeting';
import './ui.css';

const describeNote = ({ uri, title, workspace }: PluginNote) => ({ uri, title, workspace });
const describeListed = ({ folder, type, tags, updatedAt, keywords, ...note }: WorkspaceNote) => ({
  ...describeNote(note), folder, type, tags, keywords, hasDate: updatedAt === null || updatedAt > 0,
});
const describeFolder = ({ id, title, parent }: WorkspaceFolder) => ({ id, title, parent });

const drawFence: FenceRenderer = async ({ text, info, display }: Fence, element) => {
  await Promise.resolve();
  if (text === 'wrong') throw new Error('This sample is wrong.');
  element.className = 'sample-box';
  element.textContent = `Drawn: ${text}, ${info}, ${display}`;
};

const DeckView: ViewComponent = ({ document }) => <p>{document.uri}</p>;

/** Marks the first task as done, and adds a line at the end. */
function finish(document: ViewDocument) {
  const task = document.text.indexOf('- [ ]');
  const edits: TextEdit[] = [{ from: task + 3, to: task + 4, insert: 'x' }, { from: document.text.length, insert: '\nFinished' }];
  document.edit(edits);
}

const SampleView: ViewComponent = ({ document, state, setState }) => {
  const clicks = (state as { clicks?: number } | null | undefined)?.clicks ?? 0;
  return (
    <div className="sample-box">
      <p>{document.title}: {document.text.length} characters</p>
      <button onClick={() => finish(document)}>Finish the first task</button>
      <button onClick={() => document.edit({ from: 0, to: 2 })}>Drop the heading</button>
      <button onClick={() => document.reveal(document.text.length)}>Go to the end</button>
      <button onClick={() => setState({ clicks: clicks + 1 })}>Clicked {clicks} times</button>
    </div>
  );
};

/** What this plugin offers to others. */
export type SampleExports = { greet: (name: string) => string; greeted: () => string[] };

export default definePlugin((hd: PluginApi) => {
  const changes = { documents: 0, folders: 0, notes: 0, settings: 0, storage: 0 };
  const stopAll = [
    hd.documents.onDidChange(() => { changes.documents += 1; }),
    hd.folders.onDidChange(() => { changes.folders += 1; }),
    hd.notes.onDidChange(() => { changes.notes += 1; }),
    hd.settings.onDidChange(() => { changes.settings += 1; }),
    hd.storage.onDidChange(() => { changes.storage += 1; }),
  ];
  const timer = setInterval(() => undefined, 60_000);
  hd.onStop(() => {
    clearInterval(timer);
    for (const stop of stopAll) stop();
    document.body.dataset.sampleStopped = 'yes';
  });

  const report: CommandHandler = async () => {
    const active: PluginDocument | null = hd.documents.active();
    if (!active) throw new Error('No note is open.');
    const { uri, title, text } = await hd.documents.open(active.uri);
    const { yaml } = splitFrontMatter(text);
    const search = createFuzzySearch([{ title: 'Alpha' }, { title: 'Beta' }], { primary: ({ title: name }) => name, secondary: () => [] });
    await hd.storage.set('report', {
      isFirst: hd.storage.get('report') === undefined,
      active: { uri: active.uri, title: active.title, text: active.text },
      opened: { uri, title, text },
      yaml,
      words: countWordsInText('two words'),
      change: minimalChange('a cat', 'a cart'),
      fuzzy: [search('bta').map(({ title: name }) => name), fuzzySearch([{ title: 'Gamma' }], 'gma', { primary: ({ title: name }) => name }).length],
      list: hd.notes.list().map(describeListed),
      recent: hd.notes.recent().map(describeNote),
      backlinks: (await hd.notes.backlinks(active.uri)).map(describeNote),
      search: (await hd.notes.search('milk')).map(({ snippet, ...note }) => ({ title: note.title, snippet })),
      folders: hd.folders.list().map(describeFolder),
      folder: hd.folders.active(),
      settings: [hd.settings.get<boolean>('loud'), hd.settings.get<number>('count'), hd.settings.get<string>('name'), hd.settings.get('size')],
      changes: { ...changes },
    });
    hd.ui.notify('Reported', { description: greet('all') });
  };
  hd.commands.handle('sample.window.report', report);

  const stopEcho = hd.commands.handle('sample.window.echo', () => 'replaced');
  stopEcho();
  hd.commands.handle('sample.window.echo', (args, { signal, progress }: CommandRun) => {
    signal.throwIfAborted();
    progress('heard');
    return { echo: args };
  });

  hd.commands.handle('sample.window.go', async () => {
    const folder = hd.folders.list().find(({ title }) => title === 'Plans');
    const note = hd.notes.list().find(({ title }) => title === 'Trip');
    if (!folder || !note) throw new Error('Something is missing.');
    await hd.folders.show(folder.id);
    await hd.notes.show(note.uri, { reveal: true });
  });

  type Item = PickItem & { answer: string };
  hd.commands.handle('sample.window.pick', async () => {
    const options: PickOptions<Item> = {
      title: 'Sample List',
      label: 'Search samples',
      empty: 'No samples',
      items: [
        { id: 'one', title: 'First', detail: 'The one', keywords: ['uno'], group: 'Numbers', icon: <b>1</b>, shortcut: '⌘1', current: 'Current number', answer: '1' },
        { id: 'two', title: 'Second', group: 'Numbers', highlight: false, highlightDetail: true, answer: '2' },
        { id: 'three', title: 'Third', disabled: true, answer: '3' },
      ],
      back: { label: 'Samples', run: () => hd.ui.notify('Went back') },
    };
    const picked = await hd.ui.pick(options);
    if (picked) hd.ui.notify(`Picked ${picked.answer}`);
  });
  hd.commands.handle('sample.window.search', async () => {
    const picked = await hd.ui.pick({ title: 'Sample Search', items: (query) => [{ id: query, title: `Say ${query}` }] });
    if (picked) hd.ui.notify(picked.title);
  });

  const Section: SlotComponent = ({ uri, setCount }) => {
    useEffect(() => setCount(uri.length > 0 ? 7 : 0), [uri, setCount]);
    return <p>About {uri}</p>;
  };
  hd.slots.register('sample.window.section', Section);
  hd.slots.register('sample.window.status', () => {
    const note = useSyncExternalStore(hd.documents.onDidChange, hd.documents.active);
    const [place] = useState(() => document.body);
    return <>{note ? `On ${note.title}` : 'On nothing'}{createPortal(<i hidden data-sample-portal />, place)}</>;
  });
  hd.views.register('sample.window.view', SampleView);
  hd.views.register('sample.window.deck', DeckView);
  hd.fences.register('sample', drawFence);

  const greeted = new Set<string>();
  return (user: PluginUser): SampleExports => ({
    greet(name) {
      greeted.add(name);
      user.onStop(() => greeted.delete(name));
      return greet(name);
    },
    greeted: () => [...greeted],
  });
});
