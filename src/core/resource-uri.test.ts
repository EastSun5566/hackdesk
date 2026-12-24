import { describe, expect, it } from 'vitest';

import { formatResourceUri, MAX_RESOURCE_URI_LENGTH, parseResourceUri, type ResourceRef } from './resource-uri';

describe('resource URIs', () => {
  const cases: [ResourceRef, string][] = [
    [{ scheme: 'hackmd', noteId: 'abc123', teamPath: null }, 'hackmd://note/abc123'],
    [{ scheme: 'hackmd', noteId: 'abc123', teamPath: 'atlas' }, 'hackmd://team/atlas/note/abc123'],
    [{ scheme: 'vault', vaultId: 'v-1', path: 'Projects/plan.md' }, 'vault://v-1/Projects/plan.md'],
    [{ scheme: 'draft', draftId: 'draft-7' }, 'draft://draft-7'],
    [{ scheme: 'plugin', provider: 'gist', noteId: 'a/b' }, 'gist://note/a%2Fb'],
  ];

  it.each(cases)('formats %j as %s and reads it back', (ref, uri) => {
    expect(formatResourceUri(ref)).toBe(uri);
    expect(parseResourceUri(uri)).toEqual(ref);
  });

  it('percent-encodes each segment, so names with spaces, slashes or other scripts round-trip', () => {
    const ref: ResourceRef = { scheme: 'vault', vaultId: 'v 1', path: '筆記/週報 #3?.md' };
    const uri = formatResourceUri(ref);
    expect(uri).toBe('vault://v%201/%E7%AD%86%E8%A8%98/%E9%80%B1%E5%A0%B1%20%233%3F.md');
    expect(parseResourceUri(uri)).toEqual(ref);

    const team: ResourceRef = { scheme: 'hackmd', noteId: 'a/b', teamPath: 'team/x' };
    expect(parseResourceUri(formatResourceUri(team))).toEqual(team);
  });

  it.each([
    '',
    'notes/plan.md',
    'file:///etc/passwd',
    'hackmd://note/',
    'hackmd://note/a/b',
    'hackmd://team/atlas/abc',
    'hackmd://team//note/abc',
    'vault://v-1',
    'vault://v-1/',
    'vault://v-1/a//b.md',
    'vault://v-1/../secret.md',
    'vault://v-1/a/%2E%2E/b.md',
    'vault://v-1/a%2Fb.md',
    'vault://v-1/a%5C..%5C..%5Cetc.md',
    'vault://v-1/C:/Windows/system32.md',
    'vault://v-1/c%3Afile.md',
    'draft://a/b',
    'draft://%E0%A4%A',
    'HACKMD://note/abc',
    'gist://abc',
    'gist://folder/abc',
    'gist://note/a/b',
    'https://note/abc',
    'a://note/abc',
  ])('reads %s as no resource', (uri) => {
    expect(parseResourceUri(uri)).toBeNull();
  });

  it('keeps a colon later in a vault name, which macOS and Linux allow', () => {
    const ref: ResourceRef = { scheme: 'vault', vaultId: 'v-1', path: 'Meetings/Retro: March.md' };
    expect(parseResourceUri(formatResourceUri(ref))).toEqual(ref);
  });

  it('refuses a URI longer than any vault path needs', () => {
    expect(parseResourceUri(`draft://${'a'.repeat(MAX_RESOURCE_URI_LENGTH)}`)).toBeNull();
  });
});
