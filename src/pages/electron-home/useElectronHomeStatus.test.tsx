import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { RepositoryValue } from '@/lib/electron-api';

import { useElectronHomeStatus } from './useElectronHomeStatus';

const query = (data?: RepositoryValue<unknown>) => ({ data, isLoading: false, isFetching: false });
const mutation = { isPending: false };

function getStatus(scope: { type: string; provider?: string }, notes: RepositoryValue<unknown>) {
  const { result } = renderHook(() => useElectronHomeStatus({
    canCreate: true, features: ['newNotes'], finderActive: false, hasLocalVault: true, hasToken: true, selectedFolder: null,
    scope: { label: 'Box', ...scope },
    mutations: { createNoteMutation: mutation, createFolderMutation: mutation, moveFolderMutation: mutation, moveNoteMutation: mutation },
    queries: { notesQuery: query(notes), foldersQuery: query(), userQuery: query(), teamsQuery: query() },
  } as unknown as Parameters<typeof useElectronHomeStatus>[0]));
  const { emptyState, navigatorStatus } = result.current;
  return [emptyState.title, navigatorStatus.couldNotLoad];
}

describe('useElectronHomeStatus', () => {
  it.each([{ type: 'plugin', provider: 'box' }, { type: 'personal' }])('tells a workspace without notes from one that could not be read: $type', (scope) => {
    expect(getStatus(scope, { source: 'remote', data: [] })).toEqual(['No notes in this workspace', false]);
    expect(getStatus(scope, { source: 'error', error: 'Log in first.' })).toEqual(['Could not load notes', true]);
    // Offline, with the list from last time.
    expect(getStatus(scope, { source: 'error', data: [], error: 'Offline' })).toEqual(['No notes in this workspace', false]);
  });
});
