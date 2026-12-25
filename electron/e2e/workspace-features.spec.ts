import { fileManagerName } from '../../src/lib/file-manager';
import { expect, primary, test } from './fixtures/hackdesk';

const NOT_AVAILABLE = 'Not available in this workspace.';

test('a workspace offers only the commands it has', async ({ hackdesk }) => {
  const { page } = await hackdesk({
    vault: { 'Alpha.md': '# Alpha\n\nAlpha body' },
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'note-beta', title: 'Beta', content: '# Beta\n\nBeta body' }],
  });
  const palette = page.getByRole('dialog', { name: 'Command Palette' });
  const check = async (commands: Record<string, boolean>) => {
    await page.keyboard.press(`${primary}+K`);
    for (const [label, available] of Object.entries(commands)) {
      await palette.getByRole('combobox').fill(label);
      const option = palette.getByRole('option', { name: new RegExp(`^${label}`) }).first();
      await expect(option).toHaveAttribute('aria-disabled', String(!available));
      if (available) await expect(option).not.toContainText(NOT_AVAILABLE);
      else await expect(option).toContainText(NOT_AVAILABLE);
    }
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  };
  const ofHackmd = ['Go to History', 'Show Trash', 'Copy Note Link', 'Open Note in HackMD', 'Share Note', 'Show Version History', 'Note Settings'];
  const commands = (inHackmd: boolean) => ({ ...Object.fromEntries(ofHackmd.map((label) => [label, inHackmd])), [`Reveal Note in ${fileManagerName(process.platform)}`]: !inHackmd });

  await expect(page.locator('.cm-content')).toContainText('Alpha body');
  await expect(page.getByTestId('sidebar-destinations')).toHaveCount(0);
  await check(commands(false));

  await page.getByRole('button', { name: 'Switch workspace, current: vault' }).click();
  await page.getByText('My Workspace', { exact: true }).first().click();
  await page.getByRole('treeitem', { name: /^Beta\b/ }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('Beta body');
  await expect(page.getByTestId('sidebar-destinations')).toBeVisible();
  await check(commands(true));
});
