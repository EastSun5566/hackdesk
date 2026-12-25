import { definePlugin } from '@hackdesk/plugin/proposed';

import { getPaletteItems, SHOW_PALETTE } from './items';

export default definePlugin((hd) => {
  hd.commands.handle(SHOW_PALETTE, async () => {
    const picked = await hd.ui.pick({
      title: 'Command Palette',
      label: 'Search commands',
      empty: 'No commands found.',
      items: (query) => getPaletteItems(hd.proposed.commands.list(), query),
    });
    if (!picked) return;

    // Escape in Quick Open leads back here.
    const args = picked.command === 'hackdesk.search.quick-open' ? { openedFrom: 'commands' } : picked.args;
    await hd.commands.run(picked.command, args);
  });
});
