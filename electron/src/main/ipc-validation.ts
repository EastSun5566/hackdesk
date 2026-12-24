import { z } from 'zod';

import { MAX_ASK_NOTES_HISTORY, MAX_ASK_NOTES_SOURCE_CHARACTERS, MAX_ASK_NOTES_SOURCES } from '../../../src/lib/ai';
import { MAX_AGENT_EDITOR_TABS, MAX_AGENT_NOTE_LENGTH, MAX_AGENT_TAB_TITLE_LENGTH } from '../../../src/lib/agent-bridge';
import type { NoteProvider, WorkspaceMethod } from '../../../src/core/providers/note-provider';
import { isPluginId, PLUGIN_PERMISSIONS } from '../../../src/core/plugin-manifest';
import { MAX_PLUGIN_LOG_TEXT } from '../../../src/lib/user-plugins';
import { isPluginScheme, parseResourceUri } from '../../../src/core/resource-uri';
import { APP_ICON_IDS } from '../../../src/lib/app-icons';
import { WINDOW_TRANSLUCENCY_LEVELS } from '../../../src/lib/window-translucency';
import { MAX_NOTE_QUESTION_LENGTH, MAX_NOTE_SEARCH_QUERY_LENGTH } from '../../../src/lib/note-index';
import { isValidQuickCapturePinShortcut, isValidQuickCaptureToggleShortcut } from '../../../src/lib/quick-capture-shortcuts';

import { writeLog } from './logging';

const notePermissionSchema = z.enum(['owner', 'signed_in', 'guest']);
const commentPermissionSchema = z.enum(['disabled', 'forbidden', 'owners', 'signed_in_users', 'everyone']);
const suggestEditPermissionSchema = z.enum(['disabled', 'forbidden', 'owners', 'signed_in_users']);

const nonEmptyStringSchema = z.string().trim().min(1);
const nullableStringSchema = z.string().nullable();
const optionalStringSchema = z.string().optional();
const optionalStringArraySchema = z.array(z.string()).optional();
const noteFeaturesSchema = z.record(z.string(), z.unknown()).optional();

const folderColorSchema = z.string().regex(/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
const folderIconSchema = z.string().regex(/^[0-9A-Fa-f]{4,6}(?:-[0-9A-Fa-f]{4,6})*$/);
const themeSeedSchema = z.strictObject({
  neutral: z.string().regex(/^#[\da-fA-F]{6}$/).optional(),
  primary: z.string().regex(/^#[\da-fA-F]{6}$/).optional(),
  success: z.string().regex(/^#[\da-fA-F]{6}$/).optional(),
  warning: z.string().regex(/^#[\da-fA-F]{6}$/).optional(),
  destructive: z.string().regex(/^#[\da-fA-F]{6}$/).optional(),
});
const customFontStackSchema = z.string().trim().refine((value) => {
  if (!value) {
    return true;
  }

  if (value.length > 180 || /[;{}]|url\s*\(|var\s*\(|@import|expression\s*\(/i.test(value)) {
    return false;
  }

  return value.split(',').every((part) => {
    const family = part.trim();
    return family.length > 0
      && family.length <= 64
      && (/^(?:"[^"\\\r\n]+"|'[^'\\\r\n]+')$/.test(family) || /^[-\w. ]+$/.test(family));
  });
});
const typographySchema = z.strictObject({
  uiFontStack: customFontStackSchema,
  editorFontStack: customFontStackSchema,
  uiFontSize: z.number().int().min(12).max(18),
  editorFontSize: z.number().int().min(10).max(32),
  fontSmoothing: z.enum(['antialiased', 'auto']).default('antialiased'),
});
const shortcutConfigSchema = z.string().trim().refine((value) => {
  if (value === 'none') {
    return true;
  }

  if (!value || value.includes(',')) {
    return false;
  }

  const lower = value.toLowerCase();
  if (['mod+a', 'mod+c', 'mod+d', 'mod+q', 'mod+v', 'mod+x', 'mod+z', 'mod+shift+z', 'mod+alt+i'].includes(lower)) {
    return false;
  }

  const parts = lower.split('+').filter(Boolean);
  const key = parts.at(-1);
  const hasModifier = parts.slice(0, -1).some((part) => (
    part === 'alt' || part === 'cmd' || part === 'command' || part === 'ctrl' || part === 'control'
    || part === 'meta' || part === 'mod' || part === 'option' || part === 'shift'
  ));

  return Boolean(key) && (hasModifier || key!.length > 1);
});
// Keyed by a HackDesk action id or a plugin command id; one for a command that no longer exists is
// kept and ignored (RFC 0001, Keys).
const shortcutsSchema = z.record(z.string().regex(/^[a-z0-9][a-z0-9.-]{0,199}$/), shortcutConfigSchema)
  .refine((value) => Object.keys(value).length <= 1000, 'Too many shortcuts.');
const pinnedTeamIdsSchema = z.array(nonEmptyStringSchema).nullable().refine(
  (teamIds) => teamIds === null || new Set(teamIds).size === teamIds.length,
  'Pinned team IDs must be unique.',
);

const aiProviderIdSchema = z.enum(['codex', 'claude']);
const aiDeliverySchema = z.enum(['replace', 'insert-below']);
/** A BCP 47 tag such as zh-TW; the helper checks it against the languages macOS supports. */
const dictationLocaleSchema = z.string().regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/).max(35);
const aiProviderSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  model: z.string().trim().min(1).max(200).nullable(),
  commandPath: z.string().trim().min(1).max(4096).nullable(),
  ignoreApiKey: z.boolean(),
});

export const settingsUpdateSchema = z.strictObject({
  title: optionalStringSchema,
  hackmdApiToken: optionalStringSchema,
  appearance: z.strictObject({
    theme: z.enum(['dark', 'light', 'system']),
    presetId: z.enum(['hackmd-neo', 'solarized', 'catppuccin', 'dracula', 'gruvbox', 'noctis']),
    customSeed: themeSeedSchema,
    typography: typographySchema,
  }).optional(),
  editor: z.strictObject({
    mode: z.enum(['standard', 'emacs', 'vim', 'helix', 'kakoune']),
  }).optional(),
  shortcuts: shortcutsSchema.optional(),
  keyboardNavigation: z.strictObject({ characterShortcutsEnabled: z.boolean(), keyHintsVisible: z.boolean() }).optional(),
  workspaceNavigation: z.strictObject({
    pinnedTeamIds: pinnedTeamIdsSchema,
  }).optional(),
  onboarding: z.strictObject({
    hackmdTokenSetupDeferred: z.boolean(),
  }).optional(),
  ai: z.strictObject({
    providers: z.strictObject({ codex: aiProviderSettingsSchema, claude: aiProviderSettingsSchema }),
    defaultProvider: aiProviderIdSchema.nullable(),
    selectionChip: z.boolean(),
    translateLanguage: z.string().trim().min(1).max(64),
    customCommands: z.array(z.strictObject({
      id: z.uuid(),
      name: z.string().trim().min(1).max(60),
      prompt: z.string().trim().min(1).max(2_000),
      delivery: aiDeliverySchema,
    })).max(50).refine(commands => new Set(commands.map(command => command.id)).size === commands.length, 'Command IDs must be unique.'),
  }).optional(),
  dictation: z.strictObject({
    enabled: z.boolean(),
    locale: dictationLocaleSchema.nullable(),
  }).optional(),
  offline: z.strictObject({
    keepHackmdNotes: z.boolean(),
  }).optional(),
  agentBridge: z.strictObject({
    enabled: z.boolean(),
  }).optional(),
  // Each Quick Hack setting saves on its own, from different Settings tabs.
  quickCapture: z.strictObject({
    keepOpen: z.boolean().optional(),
    pinShortcut: z.string().max(100).refine(isValidQuickCapturePinShortcut).optional(),
    toggleShortcut: z.string().max(100).refine(isValidQuickCaptureToggleShortcut).optional(),
    keepRunningInTray: z.boolean().optional(),
  }).optional(),
  startup: z.strictObject({
    startInBackground: z.boolean(),
  }).optional(),
  hackmdAccountLabel: z.string().trim().min(1).max(200).optional(),
  hackmdAddAccount: z.boolean().optional(),
  hackmdActiveAccountId: z.string().trim().min(1).max(200).optional(),
  hackmdRemoveAccountId: z.string().trim().min(1).max(200).optional(),
  appIcon: z.enum(APP_ICON_IDS).optional(),
});

export const aiProviderIdInputSchema = aiProviderIdSchema;

const noteLinkSourceSchema = z.discriminatedUnion('source', [
  z.strictObject({ source: z.literal('local'), vaultId: z.string().min(1).max(200), noteId: z.string().min(1).max(200) }),
  z.strictObject({ source: z.literal('hackmd'), teamPath: z.string().min(1).max(200).nullable(), noteId: z.string().min(1).max(200) }),
]);

export const resolveNoteLinkInputSchema = z.strictObject({
  target: z.string().min(1).max(2_000),
  kind: z.enum(['url', 'embed']),
  from: noteLinkSourceSchema,
});

export const noteBacklinksInputSchema = z.strictObject({
  target: z.discriminatedUnion('source', [
    z.strictObject({ source: z.literal('local'), vaultId: z.string().min(1).max(200), noteId: z.string().min(1).max(200) }),
    z.strictObject({
      source: z.literal('hackmd'),
      id: z.string().min(1).max(200),
      shortId: z.string().min(1).max(200),
      permalink: z.string().max(500).nullable(),
      userPath: z.string().max(200).nullable(),
      teamPath: z.string().max(200).nullable(),
    }),
  ]),
});

export const hackmdNoteRefSchema = z.string().trim().min(1).max(2_000);

export const noteSearchInputSchema = z.strictObject({
  query: z.string().max(MAX_NOTE_SEARCH_QUERY_LENGTH),
  scope: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('local'), vaultId: z.string().min(1).max(200) }),
    z.strictObject({ type: z.literal('hackmd'), teamPath: z.string().min(1).max(200).nullable() }),
  ]),
  limit: z.number().int().min(1).max(200).optional(),
});

export const notePassagesInputSchema = z.strictObject({
  question: z.string().trim().min(1).max(MAX_NOTE_QUESTION_LENGTH),
  scope: noteSearchInputSchema.shape.scope,
});

export const dictationStartInputSchema = z.strictObject({
  requestId: z.uuid(),
  locale: dictationLocaleSchema.nullable(),
});

export const dictationInstallInputSchema = z.strictObject({
  requestId: z.uuid(),
  locale: dictationLocaleSchema,
});

export const aiTurnInputSchema = z.strictObject({
  requestId: z.uuid(),
  providerId: aiProviderIdSchema,
  action: z.enum(['fix', 'improve', 'shorter', 'longer', 'translate', 'summarize', 'continue', 'cleanup', 'custom']),
  text: z.string().min(1).max(200_000),
  noteTitle: z.string().max(500).optional(),
  targetLanguage: z.string().trim().max(64).optional(),
  instruction: z.string().trim().min(1).max(2_000).optional(),
  delivery: aiDeliverySchema.optional(),
  context: z.strictObject({ before: z.string().max(2_000), after: z.string().max(2_000) }).optional(),
}).refine(input => input.action !== 'custom' || Boolean(input.instruction), 'A custom AI request needs an instruction.');

export const askNotesInputSchema = z.strictObject({
  requestId: z.uuid(),
  providerId: aiProviderIdSchema,
  question: z.string().trim().min(1).max(MAX_NOTE_QUESTION_LENGTH),
  sources: z.array(z.strictObject({
    title: z.string().max(500),
    text: z.string().max(MAX_ASK_NOTES_SOURCE_CHARACTERS),
  })).min(1).max(MAX_ASK_NOTES_SOURCES),
  history: z.array(z.strictObject({
    question: z.string().max(MAX_NOTE_QUESTION_LENGTH),
    answer: z.string().max(MAX_ASK_NOTES_SOURCE_CHARACTERS),
  })).max(MAX_ASK_NOTES_HISTORY),
});

export const localVaultRevisionSchema = z.strictObject({
  contentHash: nonEmptyStringSchema,
  mtimeMs: z.number().finite().nonnegative(),
});

/** A folder's manifest id: which configured folder a folder-addressed call is for. */
const optionalVaultIdSchema = z.string().trim().min(1).max(200).optional();

export const localVaultFolderTargetInputSchema = z.strictObject({
  vaultId: optionalVaultIdSchema,
}).default({});

export const localVaultCreateNoteInputSchema = z.strictObject({
  title: optionalStringSchema,
  parentPath: z.string().nullable().optional(),
  content: optionalStringSchema,
  vaultId: optionalVaultIdSchema,
});

export const localVaultWriteInputSchema = z.strictObject({
  noteId: nonEmptyStringSchema,
  title: nonEmptyStringSchema.optional(),
  content: z.string().refine((value) => Buffer.byteLength(value, 'utf8') <= 10 * 1024 * 1024, 'Content exceeds 10 MiB'),
  expectedRevision: localVaultRevisionSchema,
});

export const localVaultRenameNoteInputSchema = z.strictObject({
  noteId: nonEmptyStringSchema,
  title: nonEmptyStringSchema,
  expectedRevision: localVaultRevisionSchema.optional(),
});

export const localVaultRevealNoteInputSchema = z.strictObject({
  noteId: nonEmptyStringSchema,
});

export const localVaultImportAttachmentInputSchema = z.strictObject({
  noteId: nonEmptyStringSchema,
  fileName: nonEmptyStringSchema,
  mimeType: z.string(),
  bytes: z.instanceof(ArrayBuffer).refine((bytes) => bytes.byteLength <= 25 * 1024 * 1024, 'Attachment exceeds 25 MiB'),
});

export const localVaultRevealFolderInputSchema = z.strictObject({
  relativePath: nonEmptyStringSchema,
  vaultId: optionalVaultIdSchema,
});

const absolutePathSchema = z.string().trim().min(1).max(4096);

export const localVaultBrowseInputSchema = z.strictObject({
  path: absolutePathSchema.optional(),
}).default({});

export const localVaultChoosePathInputSchema = z.strictObject({
  path: absolutePathSchema,
});

export const localVaultVaultIdInputSchema = z.strictObject({
  vaultId: nonEmptyStringSchema,
});

const localWorkspaceNameSchema = z.string().trim().min(1).max(200);
const localWorkspaceVaultIdsSchema = z.array(nonEmptyStringSchema).max(32);

/** One edit to a named working set; folders stay in the vault list either way. */
export const localVaultWorkspaceInputSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), name: localWorkspaceNameSchema, vaultIds: localWorkspaceVaultIdsSchema }),
  z.strictObject({ type: z.literal('rename'), id: nonEmptyStringSchema, name: localWorkspaceNameSchema }),
  z.strictObject({ type: z.literal('delete'), id: nonEmptyStringSchema }),
  z.strictObject({ type: z.literal('activate'), id: nonEmptyStringSchema.nullable() }),
  z.strictObject({ type: z.literal('setVaults'), id: nonEmptyStringSchema, vaultIds: localWorkspaceVaultIdsSchema }),
]);

export const localVaultCreateDirectoryInputSchema = z.strictObject({
  parentPath: absolutePathSchema,
  name: z.string().trim().min(1).max(255),
});

export const createNoteInputSchema = z.strictObject({
  title: optionalStringSchema,
  description: optionalStringSchema,
  tags: optionalStringArraySchema,
  content: optionalStringSchema,
  readPermission: notePermissionSchema.optional(),
  writePermission: notePermissionSchema.optional(),
  commentPermission: commentPermissionSchema.optional(),
  suggestEditPermission: suggestEditPermissionSchema.optional(),
  noteFeatures: noteFeaturesSchema,
  permalink: optionalStringSchema,
  parentFolderId: optionalStringSchema,
  origin: optionalStringSchema,
});

export const updateNoteInputSchema = z.strictObject({
  title: optionalStringSchema,
  content: optionalStringSchema,
  description: optionalStringSchema,
  tags: optionalStringArraySchema,
  readPermission: notePermissionSchema.optional(),
  writePermission: notePermissionSchema.optional(),
  permalink: optionalStringSchema,
  parentFolderId: z.string().nullable().optional(),
});

export const appFileFilterSchema = z.strictObject({
  name: nonEmptyStringSchema,
  extensions: z.array(nonEmptyStringSchema).min(1),
});

export const notifyInputSchema = z.strictObject({
  title: nonEmptyStringSchema,
  body: z.string().optional(),
});

export const saveTextFileInputSchema = z.strictObject({
  defaultFileName: nonEmptyStringSchema,
  content: z.string(),
  filters: z.array(appFileFilterSchema).optional(),
});

export const openTextFileInputSchema = z.strictObject({
  filters: z.array(appFileFilterSchema).optional(),
});

export const confirmDialogOptionsSchema = z.strictObject({
  title: optionalStringSchema,
  message: nonEmptyStringSchema,
  detail: optionalStringSchema,
  confirmLabel: optionalStringSchema,
  cancelLabel: optionalStringSchema,
  destructive: z.boolean().optional(),
});

export const fatalRendererErrorSchema = z.strictObject({
  message: nonEmptyStringSchema,
  stack: optionalStringSchema,
  componentStack: optionalStringSchema,
  url: z.string(),
  userAgent: z.string(),
  platform: z.string(),
});

export const themeSurfaceInputSchema = z.strictObject({
  mode: z.enum(['dark', 'light']),
  background: z.string().regex(/^(?:#[\da-fA-F]{6}|rgb\(\d{1,3} \d{1,3} \d{1,3}(?: \/ (?:0|1|0?\.\d+))?\))$/),
  source: z.enum(['dark', 'light', 'system']).optional(),
});

export const windowTranslucencySchema = z.enum(WINDOW_TRANSLUCENCY_LEVELS);

export const windowControlSchema = z.enum(['minimize', 'toggle-maximize', 'close']);

/** A menu bar entry (or, with `section: null`, the whole menu) to open at a point in the window. */
export const popupMenuInputSchema = z.strictObject({
  section: z.number().int().min(0).max(32).nullable(),
  x: z.number().int().min(0).max(100_000),
  y: z.number().int().min(0).max(100_000),
});

export const quickCaptureSubmissionAckSchema = z.discriminatedUnion('accepted', [
  z.strictObject({
    requestId: nonEmptyStringSchema,
    accepted: z.literal(true),
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    accepted: z.literal(false),
    error: nonEmptyStringSchema,
  }),
]);

const agentEditorTabSchema = z.strictObject({
  tabId: nonEmptyStringSchema,
  kind: z.enum(['note', 'draft', 'blank']),
  noteId: z.string().min(1).max(200).nullable(),
  uri: z.string().refine((uri) => parseResourceUri(uri) !== null, 'Expected a resource URI.').nullable(),
  workspace: z.string().min(1).max(300).nullable(),
  title: z.string().max(MAX_AGENT_TAB_TITLE_LENGTH),
  unsaved: z.boolean(),
  active: z.boolean(),
});

export const agentRequestAckSchema = z.union([
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:editor-snapshot'),
    snapshot: z.strictObject({
      workspace: z.string().min(1).max(300).nullable(),
      tabs: z.array(agentEditorTabSchema).max(MAX_AGENT_EDITOR_TABS),
      activeTab: agentEditorTabSchema.extend({
        content: z.string().max(MAX_AGENT_NOTE_LENGTH),
        selection: z.strictObject({
          from: z.number().int().min(0),
          to: z.number().int().min(0),
          text: z.string().max(MAX_AGENT_NOTE_LENGTH),
        }).nullable(),
      }).nullable(),
    }),
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:create-draft'),
    accepted: z.literal(true),
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:create-draft'),
    accepted: z.literal(false),
    error: nonEmptyStringSchema,
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:propose-edit'),
    shown: z.literal(true),
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:propose-edit'),
    shown: z.literal(false),
    reason: z.enum(['missing', 'stale', 'busy']),
    error: nonEmptyStringSchema,
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:start-plugin'),
    problem: z.string().nullable(),
  }),
  z.strictObject({
    requestId: nonEmptyStringSchema,
    type: z.literal('agent:run-command'),
    value: z.unknown().optional(),
    error: z.string().nullable(),
  }),
]);

export const agentProposalDecisionSchema = z.strictObject({
  proposalId: nonEmptyStringSchema,
  status: z.enum(['accepted', 'discarded', 'expired']),
});

/** What the user allowed a plugin. */
export const pluginPermissionsSchema = z.array(z.enum(PLUGIN_PERMISSIONS)).optional();

export const unsavedNoteDetailsSchema = z.strictObject({
  title: z.string(),
  baseTitle: z.string().optional(),
  baseContent: z.string().optional(),
  baseRevision: localVaultRevisionSchema.optional(),
});
/** Also names the note's file. */
export const unsavedNoteIdSchema = z.string().regex(/^[\w-]{1,100}$/);
const unsavedNoteVersionSchema = z.number().int().nonnegative();

export const unsavedNotesRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('start'), windowId: unsavedNoteIdSchema }),
  z.strictObject({ type: z.literal('open'), id: unsavedNoteIdSchema, key: z.string().min(1), text: z.string(), details: unsavedNoteDetailsSchema }),
  z.strictObject({
    type: z.literal('edit'), id: unsavedNoteIdSchema, replicaId: unsavedNoteIdSchema, version: unsavedNoteVersionSchema, changes: z.array(z.unknown()), origin: z.string(),
  }),
  z.strictObject({ type: z.literal('details'), id: unsavedNoteIdSchema, details: unsavedNoteDetailsSchema }),
  z.strictObject({ type: z.literal('hold'), id: unsavedNoteIdSchema }),
  z.strictObject({ type: z.literal('leave'), id: unsavedNoteIdSchema }),
  z.strictObject({ type: z.literal('discard'), id: unsavedNoteIdSchema, replicaId: unsavedNoteIdSchema, version: unsavedNoteVersionSchema }),
]);

const nameOrNoneSchema = nonEmptyStringSchema.nullable();
export const saveRequestSchema = z.strictObject({
  key: z.string().min(1),
  target: z.union([
    z.strictObject({
      note: z.strictObject({ provider: nonEmptyStringSchema, workspace: nameOrNoneSchema, id: nonEmptyStringSchema }),
      revision: z.union([nonEmptyStringSchema, localVaultRevisionSchema]).optional(),
    }),
    z.strictObject({ provider: nonEmptyStringSchema, workspace: nameOrNoneSchema, folder: z.string().nullable() }),
  ]),
  own: z.strictObject({ text: z.string(), details: unsavedNoteDetailsSchema }).optional(),
});

// Not trimmed: a Local Vault folder's id has its path, and a name can end in a space.
const idSchema = z.string().min(1);
const providerNoteSchema = z.strictObject({ provider: nonEmptyStringSchema, workspace: nameOrNoneSchema, id: idSchema });
const providerMethodSchemas: { [Method in WorkspaceMethod]: z.ZodType<Parameters<NoteProvider[Method]>> } = {
  read: z.tuple([providerNoteSchema]),
  write: z.tuple([providerNoteSchema, z.strictObject({
    title: z.string(),
    content: z.string(),
    base: z.strictObject({ title: optionalStringSchema, content: optionalStringSchema, revision: optionalStringSchema }),
  })]),
  create: z.tuple([z.strictObject({ workspace: nameOrNoneSchema, folder: idSchema.nullable() }), z.strictObject({ title: z.string(), content: z.string() })]),
  moveNote: z.tuple([providerNoteSchema, idSchema.nullable()]),
  deleteNote: z.tuple([providerNoteSchema]),
  createFolder: z.tuple([nameOrNoneSchema, z.strictObject({
    name: nonEmptyStringSchema,
    description: optionalStringSchema,
    icon: folderIconSchema.optional(),
    color: folderColorSchema.optional(),
    parent: idSchema.nullable(),
  })]),
  updateFolder: z.tuple([nameOrNoneSchema, idSchema, z.strictObject({
    name: nonEmptyStringSchema,
    description: nullableStringSchema.optional(),
    icon: folderIconSchema.nullable().optional(),
    color: folderColorSchema.nullable().optional(),
  })]),
  moveFolder: z.tuple([nameOrNoneSchema, idSchema, z.strictObject({ from: idSchema.nullable(), to: idSchema.nullable(), siblings: z.array(idSchema).optional() })]),
  deleteFolder: z.tuple([nameOrNoneSchema, idSchema]),
};
const forMethod = (method: WorkspaceMethod) => z.strictObject({ scheme: nonEmptyStringSchema, method: z.literal(method), args: providerMethodSchemas[method] });
export const providerCallSchema = z.union((Object.keys(providerMethodSchemas) as WorkspaceMethod[]).map(forMethod));

export const pluginDataUpdateSchema = z.strictObject({
  id: z.string().refine(isPluginId),
  kind: z.enum(['settings', 'storage']),
  key: z.string().min(1).max(200),
  value: z.unknown(),
});

export const pluginLogEntrySchema = z.strictObject({
  id: nonEmptyStringSchema,
  level: z.enum(['log', 'warn', 'error']),
  text: z.string().max(MAX_PLUGIN_LOG_TEXT),
  failedBuild: nonEmptyStringSchema.optional(),
});

export const quickCapturePinnedSchema = z.boolean();

export const quickCaptureContentSchema = z.string().refine((value) => value.trim().length > 0, {
  message: 'Content must not be blank',
});

export const presentationDeckSchema = z.strictObject({
  title: z.string(),
  content: z.string(),
});

export const uploadNoteImageInputSchema = z.strictObject({
  fileName: nonEmptyStringSchema,
  mimeType: z.string(),
  bytes: z.instanceof(ArrayBuffer).refine((bytes) => bytes.byteLength <= 25 * 1024 * 1024, 'Image exceeds 25 MiB'),
});

export const noteVersionsQuerySchema = z.strictObject({
  namedOnly: z.boolean().optional(),
  page: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const noteCommentsQuerySchema = z.strictObject({
  page: z.number().int().min(1).optional(),
});

export const noteCommentIdSchema = z.uuid();

/** One restore request carries 1–100 note ids. The renderer splits a larger selection into batches. */
export const restoreNotesInputSchema = z.array(nonEmptyStringSchema).min(1).max(100);

/** `note_content` or `version:{id}`, the two references the HackMD compare endpoint accepts. */
export const noteVersionRefSchema = z.string().regex(/^(?:note_content|version:[^\s/?#&]+)$/);

/** HackMD limits a version name to 80 characters and its description to 500. */
export const createNoteVersionInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
  base: noteVersionRefSchema.optional(),
});

/** Editing always sends both fields; an empty description removes it. */
export const updateNoteVersionInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500),
});

/** A version id, kept to characters that are safe inside `version:{id}`. */
export const noteVersionIdSchema = z.string().regex(/^[^\s/?#&]+$/);

export const hackmdRequestOptionsSchema = z.strictObject({ requestId: z.uuid() }).optional();

export const providerListSchema = z.tuple([nonEmptyStringSchema, z.enum(['listNotes', 'listFolders']), nameOrNoneSchema, hackmdRequestOptionsSchema]);

/** `null` lists personal trash; otherwise a team path segment. */
export const listTrashTeamPathSchema = z.string().min(1).max(200).nullable();

/** A workspace a new window boots into; a team scope must name its team, and only a local scope may name a vault. */
export const newWindowInputSchema = z.strictObject({
  workspace: z.strictObject({
    type: z.enum(['local', 'personal', 'team', 'plugin']),
    label: z.string().trim().min(1).max(200),
    provider: z.string().refine(isPluginScheme).optional(),
    teamPath: z.string().trim().min(1).max(500).optional(),
    vaultId: z.string().trim().min(1).max(200).optional(),
    workspaceId: z.string().trim().min(1).max(200).optional(),
  }).refine((scope) => scope.type !== 'team' || scope.teamPath !== undefined, {
    message: 'A team workspace must name its team.',
  }).refine((scope) => (scope.provider === undefined) === (scope.type !== 'plugin'), {
    message: 'Only a plugin workspace must name its provider.',
  }).refine((scope) => scope.vaultId === undefined || scope.type === 'local', {
    message: 'Only a local workspace may name a vault.',
  }).refine((scope) => scope.workspaceId === undefined || scope.type === 'local', {
    message: 'Only a local workspace may name a named workspace.',
  }).optional(),
}).default({});

export const openHackmdEditorInputSchema = z.strictObject({
  publishType: z.enum(['edit', 'view', 'slide', 'book']),
  shortId: z.string(),
  userPath: z.string().nullable(),
  teamPath: z.string().nullable(),
  permalink: z.string().nullable(),
  publishLink: z.string(),
});

export function validateIpcInput<T>(channel: string, schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

  if (result.success) {
    return result.data;
  }

  const message = result.error.issues
    .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
    .join('; ');

  writeLog('ipc', 'invalid IPC payload', { channel, issues: result.error.issues }, 'warn');
  throw new Error(`Invalid ${channel} payload: ${message}`);
}

export function validateNonEmptyString(channel: string, input: unknown) {
  return validateIpcInput(channel, nonEmptyStringSchema, input);
}

export function validateOptionalNumber(channel: string, input: unknown) {
  return validateIpcInput(channel, z.number().finite().positive().optional(), input);
}

export function validateString(channel: string, input: unknown) {
  return validateIpcInput(channel, z.string(), input);
}

export function validateBoolean(channel: string, input: unknown) {
  return validateIpcInput(channel, z.boolean(), input);
}
