import { expect, it, vi } from 'vitest';

import type { NoteOpener } from '../../../../src/core/documents/open-notes';
import { createAgentOpener } from './opener';

it('keeps no copy of what it reads', async () => {
  let isKept = true;
  const read = vi.fn(async () => { expect(isKept).toBe(false); return { text: 'a', details: { title: 'Plan' } }; });
  const inner = {
    open: vi.fn(async () => { expect(isKept).toBe(false); return { title: 'Plan', text: 'a', unsaved: null }; }),
    look: async () => ({ draftKey: 'd', peek: () => null, read }),
  } satisfies Pick<NoteOpener, 'open' | 'look'>;
  const opener = createAgentOpener(() => inner, async (work) => {
    isKept = false;
    try { return await work(); } finally { isKept = true; }
  });
  await expect(opener.open('hackmd://note/n1')).resolves.toMatchObject({ text: 'a' });
  const found = await opener.look('hackmd://note/n1');
  await expect(found.read()).resolves.toMatchObject({ text: 'a' });
});
