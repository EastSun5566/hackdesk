import { describe, expect, it } from 'vitest';

import { getFeatures, getNoteFeatures, getWorkspaceFeatures, noteHas, workspaceHas } from './features';

describe('what a provider has', () => {
  it('goes by the workspace, or by the provider of the note', () => {
    for (const type of ['personal', 'team'] as const) expect(getWorkspaceFeatures({ type })).toBe(getFeatures('hackmd'));
    expect(getWorkspaceFeatures({ type: 'local' })).toBe(getFeatures('vault'));
    expect(getNoteFeatures({ provider: 'hackmd' })).toBe(getFeatures('hackmd'));
    expect(getNoteFeatures({ provider: 'vault' })).toBe(getFeatures('vault'));
    expect([workspaceHas({ type: 'team' }, 'history'), workspaceHas({ type: 'local' }, 'history')]).toEqual([true, false]);
    expect([noteHas({ provider: 'hackmd' }, 'files'), noteHas({ provider: 'vault' }, 'files')]).toEqual([false, true]);
  });

  it('is nothing for a provider that lists none, and for no note', () => {
    expect(getFeatures('example')).toEqual([]);
    expect(getNoteFeatures(null)).toEqual([]);
  });
});
