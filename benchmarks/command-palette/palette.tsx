import { Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { ComponentProps } from 'react';

import type { ElectronActionContext } from '@/lib/electron-actions';
import type { FolderSummary, NoteSummary } from '@/lib/electron-api';
import { buildHackmdFolderTree } from '@/lib/hackmd-folders';
import { HACKDESK_THEME_PRESETS } from '@/lib/themes';

import { CommandPaletteDialog } from '@/pages/electron-home/CommandPaletteDialog';

const context: ElectronActionContext = {
  activePaneTabCount: 1,
  activePaneTabsToLeftCount: 0,
  activePaneTabsToRightCount: 0,
  activeTabIsDraft: false,
  bookContentsHidden: false,
  bookOpen: false,
  canCreate: true,
  canModifySelectedFolder: true,
  editorMode: 'standard',
  hasLocalVault: true,
  hasToken: true,
  inspectorCollapsed: true,
  isSavingNote: false,
  keyHintsVisible: false,
  navigationBackCount: 0,
  navigationForwardCount: 0,
  navigatorCollapsed: false,
  noteDirty: false,
  openTabCount: 1,
  paneCount: 1,
  recentlyClosedTabCount: 0,
  scopeType: 'personal',
  selectedFolderId: 'folder-alpha',
  selectedNoteId: 'exact',
};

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

type CommandPaletteDialogProps = ComponentProps<typeof CommandPaletteDialog>;

function paletteProps(folderTree: CommandPaletteDialogProps['folderTree']) {
  const props: CommandPaletteDialogProps = {
    context,
    folderTree,
    onMoveNoteToFolder: () => {},
    onOpenSettingsTab: () => {},
    onRunAction: () => {},
    onConnectHackmd: () => {},
    onRequestDisconnectHackmd: () => {},
    onSelectFolder: () => {},
    onSelectNote: () => {},
    onSelectRecentNote: () => {},
    onShowFinderResults: () => {},
    onStateChange: () => {},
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
    hasHackmdApiToken: true,
    platform: 'darwin',
    state: { mode: 'quick-open', open: true, search: '' },
    themeMode: 'system',
    themePresetId: 'hackmd-neo',
    themePresets: HACKDESK_THEME_PRESETS,
    onSelectThemeMode: () => {},
    onSelectThemePreset: () => {},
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
          <CommandPaletteDialog {...props} state={{ mode: 'quick-open', open, search }} />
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
