import { Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

import type { WorkspaceNote } from '@/core/plugin-api';
import { PickerDialog } from '@/pages/electron-home/PickerDialog';

import { createQuickOpen } from '@plugins/hackdesk.search/items';

const folders = [{ id: 'root', title: 'Root', parent: null }, { id: 'folder-alpha', title: 'Alpha Folder', parent: null }];
const recent = ['Note 1 project planning', 'Note 2 project planning'].map((title, index) => (
  { uri: `hackmd://note/${index + 1}`, title, workspace: 'My Workspace' }
));
const none = () => {};

const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const root = createRoot(document.getElementById('root')!);

async function measure(count: number) {
  const notes = Array.from({ length: count }, (_, index): WorkspaceNote => ({
    uri: `hackmd://note/${index}`, title: `Note ${index} project planning`, workspace: 'My Workspace',
    folder: 'folder-alpha', type: 'note', tags: ['project'], updatedAt: index, keywords: [String(index)],
  }));
  const hd = {
    documents: { active: () => null },
    folders: { list: () => folders, active: () => 'folder-alpha' },
    notes: { list: () => notes, recent: () => recent },
  } as unknown as Parameters<typeof createQuickOpen>[0];
  const rows = [];
  // One warmup, followed by five measured runs. Keep input references stable.
  for (let run = 0; run < 6; run++) {
    const samples = { closed: [] as number[], open: [] as number[], query: [] as number[] };
    let lastRender = 0;
    let search = createQuickOpen(hd);
    const Picker = ({ open, query }: { open: boolean; query: string }) => (
      <PickerDialog
        open={open} pickerKey={open ? 'quick-open' : 'closed'} title="Quick Open" label="Search notes and folders" empty="None"
        search={query} items={open ? search(query) : []} onSearchChange={none} onPick={none} onClose={none} onClosed={none}
      />
    );
    const commit = (open: boolean, query: string) => {
      lastRender = 0;
      flushSync(() => root.render(
        <Profiler id="palette" onRender={(_id, _phase, duration) => { lastRender += duration; }}>
          <Picker open={open} query={query} />
        </Profiler>,
      ));
      return lastRender;
    };
    commit(false, '');
    await frames();
    for (let index = 0; index < 30; index++) samples.closed.push(commit(false, ''));
    search = createQuickOpen(hd);
    samples.open.push(commit(true, ''));
    await frames();
    for (let index = 0; index < 30; index++) {
      samples.query.push(commit(true, ['note', 'project', 'plan', 'not', 'planning', 'note 99'][index % 6]));
      await frames();
    }
    commit(false, '');
    await frames();
    if (run) rows.push(samples);
  }
  return { count, rows };
}

Object.assign(window, { paletteBenchmark: { measure } });
