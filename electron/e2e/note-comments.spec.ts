import { expect, test } from './fixtures/hackdesk';

const content = ['# Roadmap', '', 'The ship date moves to Q4.', '', 'Teh launch checklist is ready.'].join('\n');
const anchor = (excerpt: string) => ({ offset: content.indexOf(excerpt), length: excerpt.length });
const open = { status: 'open', reason: null };
const comment = (id: string, threadId: string, displayName: string, body: string, excerpt: string, createdAt: number) => ({
  id, threadId, actor: { kind: 'user', displayName }, body, commentState: open, isThreadHead: true, threadState: open,
  anchor: anchor(excerpt), currentAnchor: anchor(excerpt), excerpt, createdAt, updatedAt: createdAt,
});
const [question, typo] = ['11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333333'];

test('shows comments, jumps to their text, and resolves and reopens threads', async ({ hackdesk }) => {
  const { page, hackmdRequests } = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'roadmap', title: 'Roadmap', content }],
    hackmdState: {
      comments: {
        roadmap: [
          comment(question, 't-1', 'Ada', 'Should this be Q4?', 'ship date', Date.UTC(2026, 9, 15, 12)),
          {
            ...comment('22222222-2222-4222-8222-222222222222', 't-1', 'Bob', 'Yes, moved it.', 'ship date', Date.UTC(2026, 9, 15, 13)),
            isThreadHead: false, threadState: null, excerpt: null,
          },
          { ...comment(typo, 't-2', 'Ada', 'Typo: "The".', 'Teh launch', Date.UTC(2026, 9, 14, 12)), threadState: { status: 'hidden', reason: 'resolved' } },
        ],
      },
    },
  });
  await page.getByRole('treeitem', { name: 'Roadmap', exact: true }).dblclick();
  await expect(page.locator('.cm-content')).toContainText('ship date');
  await page.getByRole('button', { name: 'Expand note details' }).click();
  await expect(page.getByRole('button', { name: /^Comments/ })).toHaveAttribute('aria-pressed', 'true');

  const opened = page.getByRole('list', { name: 'Open comments' });
  await expect(opened).toContainText('Should this be Q4?');
  await expect(opened.getByRole('list', { name: 'Replies' })).toContainText('Yes, moved it.');
  await expect(page.getByRole('button', { name: /^Resolved \(1\)/ })).toBeVisible();

  await opened.getByRole('button', { name: 'Show “ship date” in note' }).click();
  await expect(page.locator('.cm-hackmd-initial-reveal-match')).toHaveText('ship date');

  await opened.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByText('No open comments.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Resolved \(2\)/ })).toBeVisible();

  await page.getByRole('button', { name: /^Resolved \(2\)/ }).click();
  const resolved = page.getByRole('list', { name: 'Resolved comments' });
  await resolved.getByRole('listitem').filter({ hasText: 'Typo' }).getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('list', { name: 'Open comments' })).toContainText('Typo: "The".');
  expect((await hackmdRequests()).filter(({ path }) => path.endsWith('/resolution')).map(({ method, path }) => `${method} ${path}`)).toEqual([
    `PUT /v1/notes/roadmap/comments/${question}/resolution`, `DELETE /v1/notes/roadmap/comments/${typo}/resolution`,
  ]);
});
