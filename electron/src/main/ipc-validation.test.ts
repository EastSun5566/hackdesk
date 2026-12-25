import { describe, expect, it, vi } from 'vitest';

vi.mock('./logging', () => ({
  writeLog: vi.fn(),
}));

import {
  listTrashTeamPathSchema,
  newWindowInputSchema,
  restoreNotesInputSchema,
  createFolderInputSchema,
  createNoteInputSchema,
  folderOrderSchema,
  localVaultImportAttachmentInputSchema,
  openHackmdEditorInputSchema,
  saveTextFileInputSchema,
  settingsUpdateSchema,
  agentRequestAckSchema,
  agentProposalDecisionSchema,
  themeSurfaceInputSchema,
  updateNoteInputSchema,
  uploadNoteImageInputSchema,
  validateIpcInput,
  validateNonEmptyString,
} from './ipc-validation';
import { writeLog } from './logging';
import { defaultSettings } from '../../../src/lib/settings';

describe('IPC runtime validation', () => {
  it('accepts the default AI settings and any provider in them as the default', () => {
    const ai = { ...defaultSettings.ai, defaultProvider: 'opencode' };
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { ai })).toEqual({ ai });
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { ai: { ...ai, defaultProvider: 'unknown' } })).toThrow(/Invalid/);
  });

  it('accepts personal and team trash list paths', () => {
    expect(listTrashTeamPathSchema.parse(null)).toBeNull();
    expect(listTrashTeamPathSchema.parse('team-a')).toBe('team-a');
    expect(listTrashTeamPathSchema.safeParse('').success).toBe(false);
  });

  it('rejects oversized restore batches before validating individual elements', () => {
    const result = restoreNotesInputSchema.safeParse(Array(101).fill(null));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toMatchObject([{ code: 'too_big', path: [] }]);
    expect(result.error?.issues).toHaveLength(1);
    expect(restoreNotesInputSchema.parse(Array.from({ length: 100 }, (_, index) => `note-${index}`))).toHaveLength(100);
    expect(restoreNotesInputSchema.safeParse(['valid-note', null]).success).toBe(false);
  });

  it('accepts valid HackMD note and folder payloads', () => {
    expect(validateIpcInput('hackmd:create-note', createNoteInputSchema, {
      title: 'Spec',
      content: '# Spec',
      tags: ['desktop'],
      readPermission: 'signed_in',
      writePermission: 'owner',
      commentPermission: 'owners',
      suggestEditPermission: 'owners',
      noteFeatures: { comments: true },
      parentFolderId: 'folder-1',
    })).toMatchObject({ title: 'Spec', readPermission: 'signed_in' });

    expect(validateIpcInput('hackmd:create-folder', createFolderInputSchema, {
      name: 'Engineering',
      icon: '1F525',
      color: '#FF6B6B',
    })).toMatchObject({ name: 'Engineering' });
  });

  it('validates the renderer answers to agent requests', () => {
    const tab = { tabId: 't1', kind: 'note', noteId: 'n1', uri: 'hackmd://note/n1', workspace: 'hackmd:personal', title: 'Plan', unsaved: true, active: true };
    const snapshot = { workspace: 'hackmd:personal', tabs: [tab], activeTab: { ...tab, content: '# Plan', selection: { from: 0, to: 6, text: '# Plan' } } };
    expect(validateIpcInput('app:resolve-agent-request', agentRequestAckSchema, { requestId: 'r1', type: 'agent:editor-snapshot', snapshot }))
      .toEqual({ requestId: 'r1', type: 'agent:editor-snapshot', snapshot });
    expect(validateIpcInput('app:resolve-agent-request', agentRequestAckSchema, { requestId: 'r1', type: 'agent:create-draft', accepted: false, error: 'No vault.' }))
      .toEqual({ requestId: 'r1', type: 'agent:create-draft', accepted: false, error: 'No vault.' });

    for (const ack of [
      { requestId: 'r1', type: 'agent:create-draft', accepted: false },
      { requestId: 'r1', type: 'agent:create-draft', accepted: true, error: 'extra' },
      { requestId: 'r1', type: 'agent:editor-snapshot', snapshot: { ...snapshot, tabs: [{ ...tab, kind: 'other' }] } },
      { requestId: 'r1', type: 'agent:editor-snapshot', snapshot: { ...snapshot, tabs: [{ ...tab, uri: '/Users/me/notes/plan.md' }] } },
      { requestId: 'r1', type: 'agent:editor-snapshot', snapshot: { ...snapshot, tabs: [{ ...tab, uri: 'vault://v1/../plan.md' }] } },
      { requestId: 'r1', type: 'agent:editor-snapshot', snapshot: { ...snapshot, path: '/Users/me' } },
      { requestId: 'r1', type: 'agent:unknown' },
      { requestId: 'r1', type: 'agent:propose-edit', shown: false, reason: 'other', error: 'x' },
      { requestId: 'r1', type: 'agent:propose-edit', shown: true, reason: 'busy' },
    ]) {
      expect(() => validateIpcInput('app:resolve-agent-request', agentRequestAckSchema, ack), JSON.stringify(ack)).toThrow(/Invalid/);
    }
  });

  it('accepts proposal answers and only final decisions from the renderer', () => {
    expect(validateIpcInput('app:resolve-agent-request', agentRequestAckSchema, { requestId: 'r1', type: 'agent:propose-edit', shown: true }))
      .toEqual({ requestId: 'r1', type: 'agent:propose-edit', shown: true });
    expect(validateIpcInput('app:report-agent-proposal', agentProposalDecisionSchema, { proposalId: 'p1', status: 'accepted' }))
      .toEqual({ proposalId: 'p1', status: 'accepted' });
    expect(() => validateIpcInput('app:report-agent-proposal', agentProposalDecisionSchema, { proposalId: 'p1', status: 'pending' })).toThrow(/Invalid/);
  });

  it('accepts only an on/off switch for agent access', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { agentBridge: { enabled: true } }))
      .toEqual({ agentBridge: { enabled: true } });
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { agentBridge: { enabled: 'yes' } })).toThrow(/Invalid/);
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { agentBridge: { enabled: true, port: 80 } }))
      .toThrow(/Unrecognized key/);
  });

  it('rejects missing identifiers, wrong primitives, and unknown object fields', () => {
    expect(() => validateNonEmptyString('hackmd:get-note', '  ')).toThrow(/Invalid hackmd:get-note payload/);
    expect(() => validateIpcInput('hackmd:update-note', updateNoteInputSchema, {
      title: 'Updated',
      unexpected: true,
    })).toThrow(/Unrecognized key/);
    expect(() => validateIpcInput('hackmd:update-folder-order', folderOrderSchema, {
      root: ['folder-1'],
      nested: [42],
    })).toThrow(/Invalid/);
    expect(writeLog).toHaveBeenCalledWith(
      'ipc',
      'invalid IPC payload',
      expect.any(Object),
      'warn',
    );
  });

  it('validates native file, editor, and image upload inputs', () => {
    expect(validateIpcInput('app:save-text-file', saveTextFileInputSchema, {
      defaultFileName: 'note.md',
      content: '# Note',
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })).toMatchObject({ defaultFileName: 'note.md' });

    expect(validateIpcInput('shell:open-hackmd-editor', openHackmdEditorInputSchema, {
      publishType: 'edit',
      shortId: 'abc',
      userPath: 'michael',
      teamPath: null,
      permalink: null,
      publishLink: 'https://hackmd.io/s/abc',
    })).toMatchObject({ shortId: 'abc' });

    expect(validateIpcInput('hackmd:upload-note-image', uploadNoteImageInputSchema, {
      fileName: 'diagram.png',
      mimeType: 'image/png',
      bytes: new ArrayBuffer(4),
    })).toMatchObject({ fileName: 'diagram.png' });

    expect(validateIpcInput('local-vault:import-attachment', localVaultImportAttachmentInputSchema, {
      noteId: 'note-1',
      fileName: 'diagram.png',
      mimeType: 'image/png',
      bytes: new ArrayBuffer(4),
    })).toMatchObject({ noteId: 'note-1', fileName: 'diagram.png' });

    expect(validateIpcInput('app:set-theme-surface', themeSurfaceInputSchema, {
      mode: 'dark',
      background: '#27272A',
    })).toMatchObject({ mode: 'dark', background: '#27272A' });

    expect(validateIpcInput('settings:update', settingsUpdateSchema, {
      onboarding: { hackmdTokenSetupDeferred: true },
      editor: { mode: 'kakoune' },
      shortcuts: {
        'hackdesk.palette.show': 'mod+j',
      },
      workspaceNavigation: { pinnedTeamIds: ['team-2', 'team-1'] },
      appearance: {
        theme: 'dark',
        presetId: 'dracula',
        customSeed: {},
        typography: {
          uiFontStack: 'system-ui, sans-serif',
          editorFontStack: '"JetBrains Mono", ui-monospace, monospace',
          uiFontSize: 16,
          editorFontSize: 18,
        },
      },
    })).toMatchObject({
      onboarding: { hackmdTokenSetupDeferred: true },
      editor: { mode: 'kakoune' },
      shortcuts: { 'hackdesk.palette.show': 'mod+j' },
      workspaceNavigation: { pinnedTeamIds: ['team-2', 'team-1'] },
      appearance: { presetId: 'dracula' },
    });

    expect(validateIpcInput('settings:update', settingsUpdateSchema, {
      appearance: {
        theme: 'light',
        presetId: 'noctis',
        customSeed: {},
        typography: {
          uiFontStack: 'system-ui, sans-serif',
          editorFontStack: '"JetBrains Mono", ui-monospace, monospace',
          uiFontSize: 14,
          editorFontSize: 20,
        },
      },
    })).toMatchObject({
      appearance: { presetId: 'noctis' },
    });
  });

  it('validates the workspace a new window boots into', () => {
    expect(validateIpcInput('app:new-window', newWindowInputSchema, undefined)).toEqual({});
    expect(validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' },
    })).toEqual({ workspace: { type: 'team', label: 'Atlas', teamPath: 'atlas' } });
    expect(() => validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'team', label: 'Atlas' },
    })).toThrow('must name its team');
    expect(() => validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'spaceship', label: 'X' },
    })).toThrow();
    // A folder or a named local workspace, as the switcher sends them (an unset key included).
    expect(validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'local', label: 'beta', vaultId: 'vault-beta', workspaceId: undefined },
    })).toEqual({ workspace: { type: 'local', label: 'beta', vaultId: 'vault-beta' } });
    expect(validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'local', label: 'Work', workspaceId: 'work' },
    })).toEqual({ workspace: { type: 'local', label: 'Work', workspaceId: 'work' } });
    expect(() => validateIpcInput('app:new-window', newWindowInputSchema, {
      workspace: { type: 'personal', label: 'My Workspace', workspaceId: 'work' },
    })).toThrow('named workspace');
  });

  it('accepts account management fields in settings updates', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, {
      hackmdApiToken: 'secret',
      hackmdAccountLabel: '@ada',
      hackmdAddAccount: true,
    })).toMatchObject({ hackmdApiToken: 'secret', hackmdAccountLabel: '@ada', hackmdAddAccount: true });
    expect(validateIpcInput('settings:update', settingsUpdateSchema, {
      hackmdActiveAccountId: 'account-1',
      hackmdRemoveAccountId: 'account-2',
    })).toMatchObject({ hackmdActiveAccountId: 'account-1', hackmdRemoveAccountId: 'account-2' });
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      hackmdActiveAccountId: '',
    })).toThrow();
  });

  it('validates startup settings updates', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { startup: { startInBackground: true } }))
      .toEqual({ startup: { startInBackground: true } });
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { startup: { startInBackground: 'yes' } })).toThrow();
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { startup: {} })).toThrow();
    // Opening at login is the system's login item, not a stored setting.
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { startup: { startInBackground: true, openAtLogin: true } })).toThrow();
  });

  it('validates Quick Hack settings updates', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { keepOpen: true } }))
      .toEqual({ quickCapture: { keepOpen: true } });
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { keepOpen: 'yes' } })).toThrow();
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { keepOpen: true, extra: 1 } })).toThrow();
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { keepRunningInTray: true } }))
      .toEqual({ quickCapture: { keepRunningInTray: true } });
    // Only the app records that it has shown the tray hint.
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { trayHintShown: true } })).toThrow();
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { pinShortcut: 'mod+alt+k' } }))
      .toEqual({ quickCapture: { pinShortcut: 'mod+alt+k' } });
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { pinShortcut: 'none' } }))
      .toEqual({ quickCapture: { pinShortcut: 'none' } });
    for (const pinShortcut of ['mod+b', 'mod+enter', 'shift+k', 'k', 'mod+c', 7]) {
      expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { pinShortcut } })).toThrow();
    }
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { toggleShortcut: 'control+shift+space' } }))
      .toEqual({ quickCapture: { toggleShortcut: 'control+shift+space' } });
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { toggleShortcut: 'none' } }))
      .toEqual({ quickCapture: { toggleShortcut: 'none' } });
    for (const toggleShortcut of ['shift+f5', 'h', 'mod+b', 'control+alt+˙', 'mod+v', null]) {
      expect(() => validateIpcInput('settings:update', settingsUpdateSchema, { quickCapture: { toggleShortcut } })).toThrow();
    }
  });

  it('accepts known app icons in settings updates', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, { appIcon: 'nightly' })).toEqual({ appIcon: 'nightly' });
  });

  it('rejects unknown app icons in settings updates', () => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      appIcon: 'retired-icon',
    })).toThrow(/Invalid option/);
  });

  it('rejects unknown editor modes in settings updates', () => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      editor: { mode: 'nano' },
    })).toThrow(/Invalid option/);
  });

  it('keeps shortcuts of commands it does not know, such as a plugin\'s', () => {
    expect(validateIpcInput('settings:update', settingsUpdateSchema, {
      shortcuts: { 'acme.word-count.show': 'mod+shift+w', 'removed-action': 'mod+j' },
    }).shortcuts).toEqual({ 'acme.word-count.show': 'mod+shift+w', 'removed-action': 'mod+j' });
  });

  it('rejects invalid shortcut settings updates', () => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      shortcuts: {
        'Not A Command': 'mod+j',
      },
    })).toThrow(/Invalid/);

    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      shortcuts: {
        'hackdesk.palette.show': 'j',
      },
    })).toThrow(/Invalid/);

    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      shortcuts: {
        'hackdesk.palette.show': 'mod+d',
      },
    })).toThrow(/Invalid/);
  });

  it('rejects duplicate pinned team IDs in settings updates', () => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      workspaceNavigation: { pinnedTeamIds: ['team-1', 'team-1'] },
    })).toThrow(/Pinned team IDs must be unique/);
  });

  it('rejects unsafe theme font stacks in settings updates', () => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      appearance: {
        theme: 'dark',
        presetId: 'hackmd-neo',
        customSeed: {},
        typography: {
          uiFontStack: 'Inter; color: red',
          editorFontStack: '"Source Code Pro", ui-monospace, monospace',
          uiFontSize: 14,
          editorFontSize: 14,
        },
      },
    })).toThrow(/Invalid/);
  });

  it.each([
    { uiFontSize: 11, editorFontSize: 14 },
    { uiFontSize: 19, editorFontSize: 14 },
    { uiFontSize: 14.5, editorFontSize: 14 },
    { uiFontSize: 14, editorFontSize: 9 },
    { uiFontSize: 14, editorFontSize: 33 },
  ])('rejects invalid theme font sizes in settings updates: %j', (fontSizes) => {
    expect(() => validateIpcInput('settings:update', settingsUpdateSchema, {
      appearance: {
        theme: 'dark',
        presetId: 'hackmd-neo',
        customSeed: {},
        typography: {
          uiFontStack: 'Inter, system-ui, sans-serif',
          editorFontStack: '"Source Code Pro", ui-monospace, monospace',
          ...fontSizes,
        },
      },
    })).toThrow(/Invalid/);
  });

  it('rejects unsafe native file and image upload shapes', () => {
    expect(() => validateIpcInput('app:save-text-file', saveTextFileInputSchema, {
      defaultFileName: '',
      content: '# Note',
    })).toThrow(/Too small/);

    expect(() => validateIpcInput('hackmd:upload-note-image', uploadNoteImageInputSchema, {
      fileName: 'diagram.png',
      mimeType: 'image/png',
      bytes: [1, 2, 3],
    })).toThrow(/Invalid/);

    expect(() => validateIpcInput('local-vault:import-attachment', localVaultImportAttachmentInputSchema, {
      noteId: 'note-1',
      fileName: 'diagram.png',
      mimeType: 'image/png',
      bytes: [1, 2, 3],
    })).toThrow(/Invalid/);

    expect(() => validateIpcInput('hackmd:upload-note-image', uploadNoteImageInputSchema, {
      fileName: 'large.png',
      mimeType: 'image/png',
      bytes: new ArrayBuffer(25 * 1024 * 1024 + 1),
    })).toThrow(/25 MiB/);

    expect(() => validateIpcInput('app:set-theme-surface', themeSurfaceInputSchema, {
      mode: 'purple',
      background: 'javascript:alert(1)',
    })).toThrow(/Invalid/);
  });
});
