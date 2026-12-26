// Starts the real main process against an in-memory HackMD API.
// Only `fetch` (the network) and `safeStorage` (the OS keyring) are replaced; every IPC handler,
// validation, the HackMD service, its caches and the preload run unchanged.
//
// State lives in <home>/fake-hackmd.json, so it survives restarts and a spec can seed it before
// launch. Every request is appended to <home>/fake-hackmd-requests.jsonl, and the status of each
// response to <home>/fake-hackmd-responses.jsonl.
const { app, safeStorage } = require('electron');
const { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

// A reversible stand-in for the OS keyring whose ciphertext never contains the plaintext.
const FAKE_CIPHER_PREFIX = 'fake-keyring:';
safeStorage.isEncryptionAvailable = () => true;
safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
safeStorage.encryptString = (value) => Buffer.from(FAKE_CIPHER_PREFIX + [...value].reverse().join(''));
safeStorage.decryptString = (buffer) => {
  const text = buffer.toString();
  if (!text.startsWith(FAKE_CIPHER_PREFIX)) throw new Error('Not encrypted by the fake keyring.');
  return [...text.slice(FAKE_CIPHER_PREFIX.length)].reverse().join('');
};
// Linux reads saved tokens through the asynchronous provider (see token-storage.ts).
safeStorage.decryptStringAsync = async (buffer) => ({ result: safeStorage.decryptString(buffer), shouldReEncrypt: false });

const homeArgument = process.argv.find(argument => argument.startsWith('--hackdesk-home='));
if (!homeArgument) throw new Error('fake-hackmd.cjs needs --hackdesk-home=<dir>.');
const home = homeArgument.slice('--hackdesk-home='.length);
const statePath = join(home, 'fake-hackmd.json');
const requestLogPath = join(home, 'fake-hackmd-requests.jsonl');
const responseLogPath = join(home, 'fake-hackmd-responses.jsonl');

function defaultState() {
  return {
    token: 'fake-hackmd-token',
    user: { id: 'fake-user', name: 'Fake User', userPath: 'fake-user', email: null, photo: null, upgraded: false },
    nextId: 1,
    notes: [
      { id: 'note-alpha', title: 'Alpha', content: '# Alpha\n\nAlpha body', tags: [], revision: 1 },
    ],
    trash: [],
  };
}

const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : defaultState();

// A spec can make writes fail or wait while the app runs, through <home>/fake-hackmd-faults.json:
// see `FakeHackmdFaults` in hackdesk.ts. It is read on every write.
const faultsPath = join(home, 'fake-hackmd-faults.json');
function readFaults() {
  while (existsSync(faultsPath)) {
    try {
      return JSON.parse(readFileSync(faultsPath, 'utf8'));
    } catch {
      // The spec is writing it right now. No faults yet would let go of requests it holds.
    }
  }
  return {};
}
state.folders ??= [];
/** The order of the folders in each workspace, a team's path or `personal`, and in each folder. */
state.folderOrders ??= {};
/** The saved versions of each note, by its id, the newest first. */
state.versions ??= {};
/** The comments of each note, by its id. */
state.comments ??= {};
/** Replaces the file in one step, as a spec may be reading it. */
const persist = () => {
  const text = JSON.stringify(state, null, 2);
  writeFileSync(`${statePath}.new`, text);
  try {
    renameSync(`${statePath}.new`, statePath);
  } catch {
    // Windows can refuse to replace a file while it is read.
    writeFileSync(statePath, text);
  }
};
persist();

/** The folders a note is in, the outermost first. */
function folderPathsOf(note) {
  const paths = [];
  for (let id = note.folderId; id; id = paths[0].parentId) paths.unshift(state.folders.find(folder => folder.id === id));
  return paths.map(({ id, name, parentId }) => ({ id, name, parentId }));
}

function toDto(note) {
  const updatedAt = 1_700_000_000_000 + note.revision * 1000;
  return {
    id: note.id,
    shortId: note.id,
    title: note.title,
    description: note.description ?? '',
    tags: note.tags,
    content: note.content,
    createdAt: 1_700_000_000_000,
    lastChangedAt: updatedAt,
    titleUpdatedAt: updatedAt,
    tagsUpdatedAt: updatedAt,
    publishType: 'edit',
    publishedAt: null,
    permalink: null,
    publishLink: `https://hackmd.io/${note.id}`,
    lastChangeUser: null,
    userPath: state.user.userPath,
    teamPath: note.teamPath ?? null,
    readPermission: 'owner',
    writePermission: 'owner',
    folderPaths: folderPathsOf(note),
  };
}

const etagOf = note => `W/"${note.id}-${note.revision}"`;
const json = (value, init = {}) => Response.json(value, init);
const error = (status, message) => json({ error: message }, { status });
// Mirrors the HackMD title rule: the first heading names the note when no title is given.
const titleFrom = (content, fallback) => /^#\s+(.+)$/m.exec(content ?? '')?.[1]?.trim() || fallback;

function readBody(init) {
  if (typeof init.body !== 'string') return null;
  try {
    return JSON.parse(init.body);
  } catch {
    return init.body;
  }
}

globalThis.fetch = async (input, init = {}) => {
  const response = await handle(input, init);
  const late = readFaults().delayAnswerMs?.[(init.method ?? 'GET').toUpperCase()];
  if (late) await new Promise((resolve) => { setTimeout(resolve, late); });
  const url = new URL(typeof input === 'string' ? input : input.url);
  appendFileSync(responseLogPath, `${JSON.stringify({
    method: (init.method ?? 'GET').toUpperCase(),
    path: url.pathname,
    status: response.status,
  })}\n`);
  return response;
};

async function handleFolders({ method, path, teamPath, body }) {
  const workspace = teamPath ?? 'personal';
  if (path === '/folders/folder-order') {
    if (method === 'GET') return json(state.folderOrders[workspace] ?? {});
    if (readFaults().failFolderOrder) return error(500, 'Simulated HackMD failure');
    state.folderOrders[workspace] = body.order;
    persist();
    return new Response(null, { status: 204 });
  }
  if (method === 'GET' && path === '/folders') return json(state.folders.filter(item => (item.teamPath ?? null) === teamPath));
  if (method === 'POST' && path === '/folders') {
    const created = { id: `folder-${state.nextId++}`, name: body.name, parentId: body.parentFolderId ?? null, teamPath };
    state.folders.push(created);
    persist();
    return json(created, { status: 201 });
  }
  const folder = state.folders.find(item => path === `/folders/${item.id}`);
  if (!folder) return error(404, 'Folder not found');
  if (method === 'PATCH') {
    const delay = readFaults().delayPatchMs?.[folder.id];
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (typeof body.name === 'string') folder.name = body.name;
    if ('parentFolderId' in body) folder.parentId = body.parentFolderId;
    persist();
    return json(folder);
  }
  if (method === 'DELETE') {
    state.folders = state.folders.filter(item => item !== folder);
    for (const item of [...state.notes, ...state.trash]) if (item.folderId === folder.id) item.folderId = null;
    persist();
    return new Response(null, { status: 204 });
  }
  return error(404, `The fake HackMD does not implement ${method} ${path}`);
}

/** What changed between two texts, without the lines before and after it that are the same. */
function diff(before, after) {
  const [from, to] = [before.split('\n'), after.split('\n')];
  let start = 0;
  while (start < from.length && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < Math.min(from.length, to.length) - start && from.at(-1 - end) === to.at(-1 - end)) end += 1;
  const [removed, added] = [from.slice(start, from.length - end), to.slice(start, to.length - end)];
  if (removed.length + added.length === 0) return '';
  return `@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@\n${[...removed.map(line => `-${line}`), ...added.map(line => `+${line}`)].join('\n')}\n`;
}

const withoutContent = ({ content: _content, ...version }) => ({ content_available: true, ...version });

function handleVersions({ method, url, note, versionId, body }) {
  const versions = state.versions[note.id] ??= [];
  const find = ref => versions.find(version => `version:${version.id}` === ref);
  const version = find(`version:${versionId}`);
  if (method === 'GET' && !versionId) {
    const listed = versions.filter(({ name_source }) => url.searchParams.get('named_only') !== 'true' || name_source === 'user');
    return json({ data: listed.map(withoutContent), meta: { page: 1, total_pages: 1, total: listed.length } });
  }
  if (method === 'GET' && versionId === 'compare') {
    const textOf = ref => (ref === 'note_content' ? note.content : find(ref).content);
    return json({ unified_diff: diff(textOf(url.searchParams.get('base')), textOf(url.searchParams.get('target'))) });
  }
  if (method === 'GET' && version) return json({ ...withoutContent(version), content: version.content });
  const details = { name: body?.name, name_source: 'user', description: body?.description || null };
  const named = find(body?.base);
  if (method === 'PATCH' && named) {
    Object.assign(named, details);
    persist();
    return json(withoutContent(named));
  }
  if (method === 'POST' && named) {
    Object.assign(named, details);
    persist();
    return json(withoutContent(named), { status: 201 });
  }
  if (method === 'POST' && body.base === 'note_content') {
    const [latest] = versions;
    if (latest?.content === note.content) return json({ error_code: 'no_content_change', latest_version_id: latest.id }, { status: 409 });
    versions.unshift({
      id: `version-${state.nextId++}`, ...details, created_at: Date.UTC(2026, 9, 15, 7),
      created_by: { user_id: state.user.id, display_name: state.user.name, photo: null }, content: note.content,
    });
    persist();
    return json(withoutContent(versions[0]), { status: 201 });
  }
  return error(404, 'Version not found');
}

function handleComments({ method, note, commentId }) {
  const comments = state.comments[note.id] ?? [];
  if (method === 'GET') return json({ comments, pagination: { page: 1, hasNext: false } });
  const comment = comments.find(({ id }) => id === commentId);
  if (!comment) return error(404, 'Comment not found');
  comment.threadState = method === 'PUT' ? { status: 'hidden', reason: 'resolved' } : { status: 'open', reason: null };
  persist();
  return new Response(null, { status: 204 });
}

/** Takes a note out of the trash, and gives whether it was there. */
function restore(id) {
  const trashed = state.trash.find(item => item.id === id);
  if (!trashed || readFaults().failRestore?.includes(id)) return false;
  state.trash = state.trash.filter(item => item !== trashed);
  state.notes.push(trashed);
  persist();
  return true;
}

async function handle(input, init) {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  const body = readBody(init);
  appendFileSync(requestLogPath, `${JSON.stringify({
    method,
    path: url.pathname,
    search: url.search,
    authorization: headers.get('Authorization'),
    ifNoneMatch: headers.get('If-None-Match'),
    body,
  })}\n`);

  if (url.origin !== 'https://api.hackmd.io') return error(404, `Unexpected host ${url.origin}`);
  if (headers.get('Authorization') !== `Bearer ${state.token}`) return error(401, 'Invalid token');

  const [, teamPath = null, path] = /^\/v1(?:\/teams\/([^/]+)(?=\/))?(.*)$/.exec(url.pathname) ?? [];
  if (method === 'POST' || method === 'PATCH') {
    while (readFaults().holdWrites?.includes(teamPath ?? 'personal')) await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  const noteMatch = /^\/notes\/([^/]+)$/.exec(path);
  const note = noteMatch ? state.notes.find(item => item.id === decodeURIComponent(noteMatch[1])) : undefined;

  if (method === 'GET' && path === '/me') return json({ ...state.user, teams: state.teams ?? [] });
  if (method === 'GET' && path === '/teams') return json(state.teams ?? []);
  if (method === 'GET' && path === '/history') return json((state.history ?? []).map(id => toDto(state.notes.find(item => item.id === id))));
  if (method === 'GET' && path === '/trash') {
    return json(state.trash.filter(item => (item.teamPath ?? null) === teamPath)
      .map(item => ({ ...toDto(item), deletedAt: item.deletedAt ?? null, permanentDeletedAt: item.permanentDeletedAt ?? null })));
  }
  if (method === 'POST' && path === '/image-token') return json({ token: 'fake-image-token', expiresAt: Date.now() + 3_600_000 });
  if (path.startsWith('/folders')) return handleFolders({ method, path, teamPath, body });
  if (method === 'GET' && path === '/notes') return json(state.notes.filter(item => (item.teamPath ?? null) === teamPath).map(toDto));

  if (method === 'POST' && path === '/notes') {
    const created = {
      id: `note-${state.nextId++}`,
      title: body?.title || titleFrom(body?.content, 'Untitled'),
      content: body?.content ?? '',
      description: body?.description ?? '',
      tags: body?.tags ?? [],
      revision: 1,
      teamPath,
      folderId: body?.parentFolderId ?? null,
    };
    state.notes.push(created);
    persist();
    return json(toDto(created), { status: 201 });
  }

  if (noteMatch && !note) return error(404, 'Note not found');

  const [, partOf, part, partId] = /^\/notes\/([^/]+)\/(versions|comments|images)(?:\/([^/]+))?(?:\/resolution)?$/.exec(path) ?? [];
  if (part) {
    const owner = state.notes.find(item => item.id === partOf);
    if (!owner) return error(404, 'Note not found');
    if (part === 'versions') return handleVersions({ method, url, note: owner, versionId: partId, body });
    if (part === 'comments') return handleComments({ method, note: owner, commentId: partId });
    const { name } = init.body.get('image');
    while (readFaults().holdUploads?.includes(name)) await new Promise(resolve => { setTimeout(resolve, 20); });
    return json({ data: { link: `https://assets.example/${name}` } });
  }

  if (method === 'GET' && note) {
    const etag = etagOf(note);
    return headers.get('If-None-Match') === etag
      ? new Response(null, { status: 304, headers: { ETag: etag } })
      : json(toDto(note), { headers: { ETag: etag } });
  }

  if (method === 'PATCH' && note) {
    const faults = readFaults();
    const delay = faults.delayPatchMs?.[note.id];
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (faults.failPatch?.includes(note.id)) return error(500, 'Simulated HackMD failure');
    if (typeof body?.content === 'string') note.content = body.content;
    if (typeof body?.title === 'string') note.title = body.title;
    if (typeof body?.description === 'string') note.description = body.description;
    if (Array.isArray(body?.tags)) note.tags = body.tags;
    if (body && 'parentFolderId' in body) note.folderId = body.parentFolderId;
    note.revision += 1;
    persist();
    // Like HackMD, accept the update without returning the note.
    return new Response(null, { status: 202 });
  }

  if (method === 'DELETE' && note) {
    state.notes = state.notes.filter(item => item !== note);
    state.trash.push(note);
    persist();
    return new Response(null, { status: 204 });
  }

  if (method === 'PUT' && path === '/trash/batch-restore') {
    const outcomes = body.noteIds.map(id => [id, restore(id) ? { status: 'success' } : { status: 'failure', reason: 'NOT_FOUND' }]);
    return json(Object.fromEntries(outcomes), { status: outcomes.every(([, { status }]) => status === 'success') ? 200 : 207 });
  }

  return error(404, `The fake HackMD does not implement ${method} ${path}`);
}

// Electron takes this file's folder for the app's, where HackDesk looks for what it builds plugins with.
app.setAppPath(join(__dirname, '../../..'));
require('../../dist/main.cjs');
