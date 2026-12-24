import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { HackDeskElectronAPI } from '@/lib/electron-api';

import { useElectronHackmdQueries } from './useElectronHackmdQueries';

const note = { id: 'note-1', teamPath: null };

function renderQueries() {
  const getNote = vi.fn(async () => ({ source: 'remote', data: { id: 'note-1', title: 'Alpha', content: '# Alpha' } }));
  // Every other HackMD read resolves to nothing; only the note matters here.
  const hackmd = new Proxy({ getNote, onDidChange: () => () => undefined } as Record<string, unknown>, {
    get: (target, key) => (key === 'cancelRequest' ? undefined : target[key as string] ??= vi.fn(async () => undefined)),
  });
  const api = { hackmd } as unknown as HackDeskElectronAPI;
  const settingsQuery = { data: { hasHackmdApiToken: true }, isFetching: false, isLoading: false, refetch: vi.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useElectronHackmdQueries({
    api,
    settingsQuery: settingsQuery as unknown as Parameters<typeof useElectronHackmdQueries>[0]['settingsQuery'],
    scope: { type: 'personal', label: 'My Workspace' },
    selectedNote: note,
  }), { wrapper });
}

describe('useElectronHackmdQueries', () => {
  it('keeps the open documents\' maps while their queries are unchanged', async () => {
    const { result, rerender } = renderQueries();
    await waitFor(() => expect(result.current.document).toMatchObject({ title: 'Alpha' }));
    const { byKey, documentsByKey } = result.current.documentQueries;

    rerender();

    // Effects that depend on these maps run when a document's query changes, not on every render.
    expect(result.current.documentQueries.byKey).toBe(byKey);
    expect(result.current.documentQueries.documentsByKey).toBe(documentsByKey);
  });
});
