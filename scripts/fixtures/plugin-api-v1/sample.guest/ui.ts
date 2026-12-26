import { definePlugin } from '@hackdesk/plugin';

type SampleExports = { greet: (name: string) => string; greeted: () => string[] };

export default definePlugin((hd) => {
  document.body.dataset.sampleGuest = 'started';
  const { greet, greeted } = hd.plugins.get<SampleExports>('sample.window');
  hd.commands.handle('sample.guest.greet', async () => {
    const reported: unknown[] = [];
    const { echo } = await hd.commands.run('sample.window.echo', { text: 'hi', times: 2 }, {
      onProgress: (value) => reported.push(value),
    }) as { echo: { text: string; times: number } };
    hd.ui.notify(`${greet('guest')}, ${greeted().length} greeted, ${reported.join()} ${echo.text} ${echo.times}`);
  });
});
