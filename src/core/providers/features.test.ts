import { afterEach, describe, expect, it } from 'vitest';

import { getFeatures, getMethodFeatures, getNoteFeatures, getProviderName, getWorkspaceFeatures, getWorkspaceProvider, noteHas, setPluginProviders, workspaceHas } from './features';

describe('what a provider has', () => {
  afterEach(() => setPluginProviders([]));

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

  it('is what the plugin can do for one of a plugin, once it has started', () => {
    expect(getMethodFeatures(['list', 'read', 'write'])).toEqual([]);
    expect(getMethodFeatures(['create', 'moveNote', 'delete', 'createFolder', 'updateFolder', 'moveFolder', 'deleteFolder']))
      .toEqual(['newNotes', 'moveNotes', 'deleteNotes', 'newFolders', 'renameFolders', 'moveFolders', 'deleteFolders']);
    const box = { type: 'plugin', provider: 'box' } as const;
    setPluginProviders([{ scheme: 'box', title: 'Box', features: null }]);
    expect([getWorkspaceProvider(box), getWorkspaceFeatures(box), getProviderName('box')]).toEqual(['box', [], 'Box']);
    setPluginProviders([{ scheme: 'box', title: 'Box', features: ['newNotes'] }]);
    expect([getWorkspaceFeatures(box), getNoteFeatures({ provider: 'box' })]).toEqual([['newNotes'], ['newNotes']]);
  });

  it('calls each by its name, also one that is off again', () => {
    setPluginProviders([{ scheme: 'crate', title: 'Crate', features: null }]);
    setPluginProviders([]);
    expect(['hackmd', 'vault', 'crate', 'never-on'].map(getProviderName)).toEqual(['HackMD', 'Local Vault', 'Crate', 'never-on']);
  });
});
