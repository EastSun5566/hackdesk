import { describe, expect, it } from 'vitest';

import { LOCAL_VAULT_TEAM_PATH } from '@/lib/local-vault';

import { getFeatures, getNoteFeatures, getWorkspaceFeatures, noteHas, workspaceHas } from './features';

describe('what a provider has', () => {
  it('goes by the workspace, or by the place that keeps the note', () => {
    for (const type of ['personal', 'team'] as const) expect(getWorkspaceFeatures({ type })).toBe(getFeatures('hackmd'));
    expect(getWorkspaceFeatures({ type: 'local' })).toBe(getFeatures('vault'));
    for (const teamPath of [null, 'design']) expect(getNoteFeatures({ workspace: teamPath })).toBe(getFeatures('hackmd'));
    expect(getNoteFeatures({ workspace: LOCAL_VAULT_TEAM_PATH })).toBe(getFeatures('vault'));
    expect([workspaceHas({ type: 'team' }, 'history'), workspaceHas({ type: 'local' }, 'history')]).toEqual([true, false]);
    expect([noteHas({ workspace: null }, 'files'), noteHas({ workspace: LOCAL_VAULT_TEAM_PATH }, 'files')]).toEqual([false, true]);
  });

  it('is nothing for a provider that lists none, and for no note', () => {
    expect(getFeatures('example')).toEqual([]);
    expect(getNoteFeatures(null)).toEqual([]);
  });
});
