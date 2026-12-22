import { Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

import type { FolderSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';

import { WorkbenchPicker, type WorkbenchPickerProps } from '@/pages/electron-home/WorkbenchPicker';

const folder: FolderSummary = {
  clientId: null,
  color: null,
  createdAtMillis: 1,
  description: null,
  icon: null,
  id: 'folder-alpha',
  name: 'Alpha Folder',
  parentId: null,
  updatedAtMillis: 1,
};

function note(input: Partial<NoteSummary> & Pick<NoteSummary, 'id' | 'title'>): NoteSummary {
  return {
    content: null,
    createdAtMillis: null,
    description: '',
    folderPaths: [],
    lastChangeUser: null,
    permalink: null,
    publishLink: '',
    publishedAtMillis: null,
    publishType: 'edit',
    readPermission: 'owner',
    shortId: input.id,
    tags: [],
    tagsUpdatedAtMillis: null,
    teamPath: null,
    titleUpdatedAtMillis: null,
    updatedAtMillis: null,
    userPath: null,
    writePermission: 'owner',
    ...input,
  };
}

function paletteProps(folderTree: WorkbenchPickerProps['folderTree']) {
  const props: WorkbenchPickerProps = {
    folderTree,
    onMoveNoteToFolder: () => {},
    onSelectFolder: () => {},
    onSelectNote: () => {},
    onSelectRecentNote: () => {},
    onStateChange: () => {},
    onShowCommands: () => {},
    onClosed: () => {},
    recentNotes: [
      {
        lastOpenedAtMillis: 500,
        noteId: 'exact',
        shortId: 'exact-short',
        teamPath: null,
        title: 'Alpha',
      },
      {
        lastOpenedAtMillis: 400,
        noteId: 'contains-recent',
        shortId: 'contains-recent',
        teamPath: null,
        title: 'Planning Alpha Ideas',
      },
    ],
    scope: { label: 'My Workspace', type: 'personal' },
    selectedFolderId: 'folder-alpha',
    selectedNoteId: 'exact',
    state: null,
  };

  return props;
}


const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
const root = createRoot(document.getElementById('root')!);

async function measure(count: number) {
  const tree = buildHackmdFolderTree(Array.from({ length: count }, (_, index) => note({
    id: String(index), title: `Note ${index} project planning`, tags: ['project'],
    updatedAtMillis: index, folderPaths: [folder],
  })), [folder]);
  const props = paletteProps(tree);
  const rows = [];
  // Notes are searched in Quick Open; the command list only matches commands.
  // One warmup, followed by five measured runs. Keep input references stable.
  for (let run = 0; run < 6; run++) {
    const samples = { closed: [] as number[], open: [] as number[], query: [] as number[] };
    let lastRender = 0;
    const commit = (open: boolean, search: string) => {
      lastRender = 0;
      flushSync(() => root.render(
        <Profiler id="palette" onRender={(_id, _phase, duration) => { lastRender += duration; }}>
          <WorkbenchPicker {...props} state={open ? { mode: 'quick-open', search } : null} />
        </Profiler>,
      ));
      return lastRender;
    };
    commit(false, '');
    await frames();
    for (let index = 0; index < 30; index++) samples.closed.push(commit(false, ''));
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
