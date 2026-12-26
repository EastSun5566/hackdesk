import { definePlugin, type CommandRunOptions } from '@hackdesk/plugin';

export default definePlugin((hd) => {
  hd.commands.handle('sample.background.start', async () => {
    const note = hd.documents.active();
    if (!note) throw new Error('No note is open.');
    // main.ts handles these two.
    await hd.commands.run('sample.background.edit', { uri: note.uri });
    const report = String(await hd.commands.run('sample.background.report'));
    const controller = new AbortController();
    const options: CommandRunOptions = { signal: controller.signal, onProgress: (by) => controller.abort(new Error(`${by} waits`)) };
    const reason = await hd.commands.run('sample.background.wait', 'ui', options).catch((error: Error) => error.message);
    hd.ui.notify(`${report}, ${reason}`);
  });
});
