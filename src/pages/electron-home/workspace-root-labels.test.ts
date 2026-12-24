import { describe, expect, it } from 'vitest';
import { setPluginProviders } from '@/core/providers/features';
import { noteWorkspaceLabel, trashNavigatorRowLabel, workspaceRootLabel } from './workspace-root-labels';

describe('noteWorkspaceLabel', () => {
  it('names where a note is kept', () => {
    setPluginProviders([{ scheme: 'box', title: 'Box', features: null }]);
    expect([['vault', null], ['hackmd', null], ['hackmd', 'docs'], ['box', null]].map(([provider, workspace]) => noteWorkspaceLabel({ provider: provider!, workspace })))
      .toEqual(['Local Vault', 'My Workspace', '@docs', 'Box']);
    setPluginProviders([]);
  });
});

describe('workspaceRootLabel', () => {
  it('names the notes of a plugin after them', () => {
    expect(workspaceRootLabel({ type: 'plugin', label: 'Box', provider: 'box' })).toBe('Box');
  });

  it('names a team root by what it holds, not the team the switcher already shows', () => {
    const scope = { type: 'team', label: 'docs', teamPath: 'docs' } as const;
    expect(workspaceRootLabel(scope)).toBe('Team Notes');
    expect(trashNavigatorRowLabel(scope)).toBe('Team Trash');
  });

  it('keeps My Notes for the personal workspace', () => {
    expect(workspaceRootLabel({ type: 'personal', label: 'My Workspace' })).toBe('My Notes');
  });

  it('keeps naming a local root after its working set or folder', () => {
    const scope = { type: 'local', label: 'Local', vaultId: 'v1' } as const;
    expect(workspaceRootLabel(scope, 'vault', 'Set')).toBe('Set');
    expect(workspaceRootLabel(scope, 'vault')).toBe('vault');
  });
});
