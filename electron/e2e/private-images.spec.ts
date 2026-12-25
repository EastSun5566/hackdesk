import type { Page } from '@playwright/test';

import { expect, test, type HackDesk } from './fixtures/hackdesk';
import { LOCAL_IMAGE_PNG } from './fixtures/local-image';

const IMAGE = 'https://hackmd.io/_uploads/private.png';
const CONTENT = `---\ntype: slide\n---\n\n# Private\n\n![Upload](${IMAGE})\n\nEnd`;

/** Answers for hackmd.io, which shows the image only to requests with the token. */
async function serveImage(page: Page) {
  const tokens: Array<string | null> = [];
  await page.route('https://hackmd.io/_uploads/**', (route) => {
    const token = new URL(route.request().url()).searchParams.get('token');
    tokens.push(token);
    return token === 'fake-image-token'
      ? route.fulfill({ contentType: 'image/png', body: LOCAL_IMAGE_PNG })
      : route.fulfill({ status: 403, body: 'Forbidden' });
  });
  return tokens;
}

const openNote = ({ page }: HackDesk) => page.getByRole('treeitem', { name: /Private/ }).first().click();

test('an image in a private HackMD note shows in the editor and in slides, without its token', async ({ hackdesk }) => {
  const desk = await hackdesk({
    settings: { hackmdApiToken: 'fake-hackmd-token' },
    fakeHackmd: true,
    hackmdNotes: [{ id: 'note-private', title: 'Private', content: CONTENT }],
  });
  const { page } = desk;
  await serveImage(page);
  await openNote(desk);

  const width = (element: HTMLImageElement) => element.naturalWidth;
  const inEditor = page.locator('.cm-hackmd-image-preview img');
  await expect.poll(() => inEditor.evaluate(width)).toBe(1);
  await expect(inEditor).toHaveAttribute('src', IMAGE);

  await page.getByRole('button', { name: 'Show Slides' }).click();
  const inSlides = page.getByRole('group', { name: 'Slides' }).locator('img');
  await expect.poll(() => inSlides.evaluate(width)).toBe(1);

  const seenByPage = await page.evaluate(() => JSON.stringify([
    [...document.images].map(image => image.currentSrc),
    performance.getEntriesByType('resource').map(entry => entry.name),
  ]));
  expect(seenByPage).toContain(IMAGE);
  expect(seenByPage).not.toContain('fake-image-token');
  expect((await desk.hackmdRequests()).filter(request => request.path === '/v1/image-token')).toEqual([
    expect.objectContaining({ method: 'POST', body: { client: 'desktop' } }),
  ]);
});

test('an uploaded image is requested as it is with no account connected', async ({ hackdesk }) => {
  const { page } = await hackdesk({ vault: { 'Private.md': CONTENT, 'Other.md': '# Other' } });
  const tokens = await serveImage(page);
  await page.getByRole('treeitem', { name: /Other/ }).first().click();
  await page.getByRole('treeitem', { name: /Private/ }).first().click();
  await expect(page.locator('.cm-hackmd-image-preview').getByText('Image unavailable')).toBeVisible();
  expect(tokens).toContain(null);
  expect(new Set(tokens).size).toBe(1);
});
