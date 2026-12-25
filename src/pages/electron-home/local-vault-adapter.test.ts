import { describe, expect, it, vi } from 'vitest';

import type { HackDeskElectronAPI } from '@/lib/electron-api';
import type { LocalVaultSnapshot } from '@/lib/local-vault';

import { localDocumentRepositoryValue, readVaultDocument } from './local-vault-adapter';

const snapshot = (...paths: string[]): LocalVaultSnapshot => ({
  vaultId: 'vault-1',
  rootPath: '/notes',
  folders: [],
  notes: paths.map((relativePath) => ({
    id: 'note', title: 'File name', relativePath, parentPath: null, createdAtMillis: 1, updatedAtMillis: 2, revision: 'listed',
  })),
});

describe('a note of the Local Vault', () => {
  it('has the text it was read with, where its folder has the file now', async () => {
    const call = vi.fn(async () => ({ title: 'Plan', content: 'Text', revision: 'read' }));
    const api = { providers: { call } } as unknown as HackDeskElectronAPI;
    const document = await readVaultDocument(api, { provider: 'vault', workspace: null, id: 'note' }, snapshot('Old.md'));
    expect(document).toMatchObject({ title: 'Plan', content: 'Text', localRevision: 'read', localVaultId: 'vault-1', localRelativePath: 'Old.md' });
    expect(localDocumentRepositoryValue(document, snapshot('New.md'))?.data)
      .toMatchObject({ title: 'Plan', content: 'Text', localRevision: 'read', localRelativePath: 'New.md' });
    // Its file is gone: the window still shows where it was.
    expect(localDocumentRepositoryValue(document, snapshot())?.data).toMatchObject({ content: 'Text', localRelativePath: 'Old.md' });
  });
});
