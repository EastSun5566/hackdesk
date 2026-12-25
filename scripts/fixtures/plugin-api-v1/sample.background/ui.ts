import { definePlugin } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('sample.background.start', async () => {
    const note = hd.documents.active();
    if (!note) throw new Error('No note is open.');
    // main.ts handles these two.
    await hd.commands.run('sample.background.edit', { uri: note.uri });
    hd.ui.notify(String(await hd.commands.run('sample.background.report')));
  });
});
