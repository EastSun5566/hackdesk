import { startWatch } from './fixtures/agent';
import { expect, primary, test } from './fixtures/hackdesk';

const vault = { 'Weekly.md': '# Weekly\n\nThe offline plan ships first.\n' };

test('an agent follows what the user does, until access is off', async ({ hackdesk }) => {
  test.slow(process.platform === 'win32', 'PowerShell takes seconds to start.');
  const { page, home } = await hackdesk({ vault, settings: { agentBridge: { enabled: true } } });
  await expect(page.getByRole('treeitem', { name: /^Weekly/ }).first()).toBeVisible();
  const watch = await startWatch(home);
  await expect.poll(watch.lines).toHaveLength(1);
  expect(watch.lines()[0]).toMatchObject({ window: true, workspace: expect.stringMatching(/^local:/) });

  await page.getByRole('treeitem', { name: /^Weekly/ }).first().click();
  await expect.poll(watch.now).toMatchObject({ note: { title: 'Weekly', unsaved: false } });
  await page.locator('[data-active-pane="true"] .cm-content').click();
  await page.keyboard.press(`${primary}+End`);
  await page.keyboard.type('Typed.');
  await page.keyboard.press('Shift+Home');
  await expect.poll(watch.now).toMatchObject({ note: { unsaved: true }, selection: { line: 4, text: 'Typed.' } });
  // Only what changed.
  expect(watch.lines().slice(1).every((line) => !('workspace' in line))).toBe(true);

  await page.keyboard.press(`${primary}+,`);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: /^AI/ }).click();
  await settings.getByRole('switch', { name: 'Let coding agents use HackDesk' }).click();
  expect(await watch.exit).toEqual({ code: 1, error: expect.stringContaining('HackDesk has closed, or agent access is off now.') });
});
