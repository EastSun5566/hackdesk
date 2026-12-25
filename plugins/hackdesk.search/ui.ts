import { definePlugin } from '@hackdesk/plugin';

import { createQuickOpen } from './items';

export default definePlugin((hd) => {
  hd.commands.handle('hackdesk.search.quick-open', async (args) => {
    const { openedFrom } = (args ?? {}) as { openedFrom?: unknown };
    const picked = await hd.ui.pick({
      title: 'Quick Open',
      label: 'Search notes and folders',
      empty: 'No notes or folders found.',
      items: createQuickOpen(hd),
      back: openedFrom === 'commands' ? { label: 'Commands', run: () => void hd.commands.run('hackdesk.palette.show') } : undefined,
    });
    if (!picked) return;

    if (picked.folder) await hd.folders.show(picked.folder);
    if (picked.note) await hd.notes.show(picked.note, { reveal: true });
  });
});
