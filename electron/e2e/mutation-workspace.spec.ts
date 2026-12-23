import type { Page } from '@playwright/test';

import { defaultSettings } from '../../src/lib/settings';
import { expect, primary, test } from './fixtures/hackdesk';
import { readUnsavedNotes } from './fixtures/unsaved-notes';

async function switchWorkspace(page: Page, name: string) {
  const list = page.getByRole('dialog', { name: 'Workspaces' });
  if (!(await list.isVisible())) await page.getByRole('button', { name: /^Switch workspace, current: / }).click();
  await list.getByRole('button', { name, exact: true }).click();
  await expect(list).toBeHidden();
}

for (const origin of ['personal', 'team-a']) {
  test(`delayed ${origin} create and save preserve the originating draft and leave Team B alone`, async ({ hackdesk }) => {
    const { page, home, hackmdRequests, setHackmdFaults } = await hackdesk({
      settings: { ...defaultSettings, hackmdApiToken: 'fake-hackmd-token', workspaceNavigation: { pinnedTeamIds: ['team-a', 'team-b'] } },
      fakeHackmd: true,
      hackmdNotes: [],
      hackmdTeams: ['a', 'b'].map((id) => ({ id: `team-${id}`, path: `team-${id}`, name: `Team ${id.toUpperCase()}`, visibility: 'private' })),
    });
    const writes = async (workspace: string, method: string) => (await hackmdRequests()).filter((request) => (
      request.method === method && request.path.startsWith(workspace === 'personal' ? '/v1/notes' : `/v1/teams/${workspace}/notes`)
    )).length;
    await setHackmdFaults({ holdWrites: [origin, 'team-b'] });
    await page.getByRole('button', { name: /^Switch workspace, current: / }).click();
    await expect(page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: 'Team B, private', exact: true })).toBeVisible();
    // The tabs of a workspace, whose key ends with the HackMD account.
    const scopeKeyOf = (workspace: string) => (workspace === 'personal' ? 'personal@' : `team:${workspace}@`);
    const storedTabs = (workspace: string) => page.evaluate((prefix) => (
      Object.entries(localStorage).find(([key]) => key.startsWith(`hackdesk_note_workspace:${prefix}`))?.[1] ?? ''
    ), scopeKeyOf(workspace));
    const unsavedIn = async (workspace: string) => (await readUnsavedNotes(home)).filter(({ scopeKey }) => scopeKey.startsWith(scopeKeyOf(workspace)));
    const originButton = origin === 'personal' ? 'My Workspace' : 'Team A, private';
    await switchWorkspace(page, originButton);
    await page.keyboard.press(`${primary}+n`);
    const editor = page.locator('.cm-content');
    await editor.fill('# Origin submitted');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => writes(origin, 'POST')).toBe(1);
    await editor.fill('# Origin later');
    await switchWorkspace(page, 'Team B, private');
    await page.keyboard.press(`${primary}+n`);
    await editor.fill('B untouched');
    // A pending create must not block the same shortcut in B. Returning to A
    // while both are pending must still prevent a duplicate submission.
    await page.keyboard.press(`${primary}+s`);
    await expect.poll(() => writes('team-b', 'POST')).toBe(1);
    await switchWorkspace(page, originButton);
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await switchWorkspace(page, 'Team B, private');
    await setHackmdFaults({ holdWrites: [origin] });
    await expect.poll(() => storedTabs('team-b')).toContain('B untouched');
    await expect(page.getByRole('tab', { name: /^B untouched(?:, .+)?$/ })).toHaveCount(1);
    await expect.poll(() => unsavedIn('team-b')).toEqual([]);
    const destination = await storedTabs('team-b');
    await setHackmdFaults({});
    await expect.poll(() => storedTabs(origin)).toContain('note-2');
    await expect(editor).toContainText('B untouched');
    await expect(page.getByRole('tab', { name: /^Origin submitted(?:, .+)?$/ })).toHaveCount(0);
    expect(await storedTabs('team-b')).toBe(destination);
    await switchWorkspace(page, originButton);
    await expect(editor).toContainText('# Origin later');
    await setHackmdFaults({ holdWrites: [origin] });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => writes(origin, 'PATCH')).toBe(1);
    await editor.fill('# Origin even later');
    await switchWorkspace(page, 'Team B, private');
    await setHackmdFaults({});
    await expect.poll(async () => (await unsavedIn(origin)).map(({ details }) => details.baseContent)).toEqual(['# Origin later']);
    await expect(editor).toContainText('B untouched');
    await page.reload();
    await switchWorkspace(page, originButton);
    await expect(editor).toContainText('# Origin even later');
    await expect(page.getByRole('tab', { name: /^Origin submitted(?:, .+)?$/ })).toHaveCount(1);
  });
}
