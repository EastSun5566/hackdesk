import { definePlugin } from '@hackdesk/plugin/proposed';

export default definePlugin((hd) => {
  /** Exports the note `uri` names, or the active one. */
  hd.commands.handle('hackdesk.export.markdown', async (args) => {
    const { uri } = (args ?? {}) as { uri?: string };
    const note = uri ? await hd.documents.open(uri) : hd.documents.active();
    if (!note) return;

    const path = await hd.proposed.files.save({
      name: note.title,
      text: note.text,
      filters: [
        { name: 'Markdown', extensions: ['md'] },
        { name: 'Text', extensions: ['txt'] },
      ],
    });
    if (path) hd.ui.notify('Note exported.', { description: path });
  });
});
