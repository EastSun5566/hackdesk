import { parseTimestamp, toMillis } from '@hackdesk/plugin/main/proposed';
import { describe, expect, it } from 'vitest';

import { mapFolder, mapNote, normalizeHackmdResponse } from './mapping';

describe('HackMD answers', () => {
  it('maps swagger NoteType fields to NoteSummary', () => {
    const note = mapNote({
      id: 'note-id',
      title: 'Roadmap',
      description: 'Q2 plan',
      tags: ['planning', 'team', 42],
      lastChangedAt: 1_700_000_000,
      createdAt: 1_700_000_000_500,
      publishedAt: 1_700_000_010,
      tagsUpdatedAt: 1_700_000_020,
      titleUpdatedAt: 1_700_000_030,
      lastChangeUser: {
        name: 'Reviewer',
        userPath: 'reviewer',
        photo: 'https://cdn.test/reviewer.png',
        biography: 'Docs reviewer',
      },
      content: '# Roadmap',
      publishLink: 'https://hackmd.io/s/note-id',
      shortId: 'short-id',
      permalink: 'https://hackmd.io/@team/short-id',
      teamPath: 'engineering',
      userPath: 'michael',
      publishType: 'view',
      readPermission: 'guest',
      writePermission: 'signed_in',
      folderPaths: [
        {
          id: 'folder-id',
          name: 'Projects',
          icon: 'folder',
          color: '#27a',
          parentId: 'root',
          clientId: 'local-folder',
        },
      ],
    });

    expect(note).toMatchObject({
      id: 'note-id',
      title: 'Roadmap',
      description: 'Q2 plan',
      tags: ['planning', 'team'],
      updatedAtMillis: 1_700_000_000_000,
      createdAtMillis: 1_700_000_000_500,
      publishedAtMillis: 1_700_000_010_000,
      tagsUpdatedAtMillis: 1_700_000_020_000,
      titleUpdatedAtMillis: 1_700_000_030_000,
      content: '# Roadmap',
      publishLink: 'https://hackmd.io/s/note-id',
      shortId: 'short-id',
      permalink: 'https://hackmd.io/@team/short-id',
      provider: 'hackmd',
      workspace: 'engineering',
      userPath: 'michael',
      publishType: 'view',
      readPermission: 'guest',
      writePermission: 'signed_in',
      lastChangeUser: {
        name: 'Reviewer',
        username: 'reviewer',
        photo: 'https://cdn.test/reviewer.png',
        biography: 'Docs reviewer',
      },
    });
    expect(note.folderPaths[0]).toEqual({
      id: 'folder-id',
      name: 'Projects',
      icon: 'folder',
      color: '#27a',
      parentId: 'root',
      clientId: 'local-folder',
    });
  });

  it('maps OpenAPI folder fields to FolderSummary', () => {
    expect(mapFolder({
      id: 'folder-1',
      name: 'Projects',
      description: 'Active work',
      icon: '1F525',
      color: '#FF6B6B',
      parentFolderId: 'root-folder',
      createdAt: 1_700_000_000,
      updatedAt: 1_700_000_050,
    })).toEqual({
      id: 'folder-1',
      name: 'Projects',
      description: 'Active work',
      icon: '1F525',
      color: '#FF6B6B',
      parentId: 'root-folder',
      clientId: null,
      createdAtMillis: 1_700_000_000_000,
      updatedAtMillis: 1_700_000_050_000,
    });
  });

  it('normalizes timestamps and nested note responses', () => {
    expect(toMillis(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMillis(1_700_000_000_500)).toBe(1_700_000_000_500);
    expect(toMillis('1700000000')).toBe(1_700_000_000_000);
    expect(toMillis('not-a-date')).toBeNull();
    expect(normalizeHackmdResponse({ note: { id: 'nested' } })).toEqual({ id: 'nested' });
  });

  it('reads ISO timestamps as well as epoch values', () => {
    expect(parseTimestamp('2026-10-14T10:30:00.000Z')).toBe(Date.UTC(2026, 9, 14, 10, 30));
    expect(parseTimestamp(1_700_000_000)).toBe(1_700_000_000_000);
    expect(parseTimestamp('not a date')).toBeNull();
  });
});
