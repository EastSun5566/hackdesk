import { describe, expect, it, vi } from 'vitest';

import type { DocumentSummary } from '@/lib/electron-api';
import type { LocalVaultDocumentMutationResult } from '@/lib/local-vault';

import { createHackmdProvider, type HackmdNotes } from './hackmd-provider';
import { createVaultProvider, type VaultNotes } from './vault-provider';

/** How they save and read is tested with the notes: `documents/save-notes.test.ts` and `open-notes.test.ts`. */

const LOCAL = '__hackdesk_local_vault__';

describe('the HackMD provider', () => {
  const create = vi.fn<HackmdNotes['create']>(async (teamPath, { title }) => ({ id: 'made', teamPath, title }) as DocumentSummary);
  const hackmd = createHackmdProvider({ read: vi.fn(), readIfChanged: vi.fn(), write: vi.fn(), create });

  it.each([
    ['hackmd://note/1', { id: '1', teamPath: null }],
    ['hackmd://team/core/note/1', { id: '1', teamPath: 'core' }],
  ])('names the note at %s', async (uri, note) => {
    expect(await hackmd.find(uri)).toEqual(note);
    expect(await hackmd.getUri(note)).toBe(uri);
  });

  it('knows only its own notes', async () => {
    expect(await hackmd.find('vault://v/A.md')).toBeNull();
  });

  it('gives what it wrote when HackMD answers without the text', async () => {
    const written = await hackmd.create({ workspace: null, folder: null }, { title: 'Plan', content: 'Text' });
    expect(create).toHaveBeenCalledExactlyOnceWith(null, { title: 'Plan', content: 'Text' });
    expect(written).toMatchObject({ uri: 'hackmd://note/made', title: 'Plan', saved: { document: { content: 'Text' } } });
  });
});

describe('the Local Vault provider', () => {
  const vault = {
    find: vi.fn<VaultNotes['find']>(async ({ vaultId, relativePath }) => (vaultId === 'v' && relativePath === 'Plans/A b.md' ? 'n1' : null)),
    locate: vi.fn<VaultNotes['locate']>(async (id) => (id === 'n1' ? { vaultId: 'v', relativePath: 'Plans/A b.md' } : null)),
    read: vi.fn<VaultNotes['read']>(),
    write: vi.fn<VaultNotes['write']>(),
    create: vi.fn<VaultNotes['create']>(async () => ({}) as LocalVaultDocumentMutationResult),
  };
  const provider = createVaultProvider(vault);

  it('names the note in a file', async () => {
    expect(await provider.find('vault://v/Plans/A%20b.md')).toEqual({ id: 'n1', teamPath: LOCAL });
    expect(await provider.getUri({ id: 'n1', teamPath: LOCAL })).toBe('vault://v/Plans/A%20b.md');
    expect(await provider.find('vault://v/Gone.md')).toBeNull();
    expect(await provider.getUri({ id: 'gone', teamPath: LOCAL })).toBeNull();
    expect(await provider.find('hackmd://note/n1')).toBeNull();
  });

  it('makes no note without a folder to put it in', async () => {
    await expect(provider.create({ workspace: null, folder: null }, { title: 'Plan', content: '' })).rejects.toThrow('needs its folder');
    expect(vault.create).not.toHaveBeenCalled();
  });
});
