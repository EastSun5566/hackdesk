/**
 * A resource URI names what a tab or document shows, whichever workspace it comes from
 * (rfcs/0001-plugin-system.md, "Words"):
 *
 * - `hackmd://note/<note id>`: a note in My Workspace, or any HackMD note outside a team
 * - `hackmd://team/<team path>/note/<note id>`: a team's note
 * - `vault://<vault id>/<path>`: a file in a Local Vault folder, by its path in the folder
 * - `draft://<draft id>`: a new note not saved yet
 * - `<scheme>://note/<note id>`: a note a plugin provides, with the scheme its `plugin.json` declares
 *
 * Every id and path segment is percent-encoded, so they may hold any character.
 */
export type ResourceRef =
  | { scheme: 'hackmd'; noteId: string; teamPath: string | null }
  | { scheme: 'vault'; vaultId: string; path: string }
  | { scheme: 'draft'; draftId: string }
  | { scheme: 'plugin'; provider: string; noteId: string };

/** Those of HackDesk itself, and those that mean something else to people or to Electron. */
const RESERVED_SCHEMES = new Set([
  'hackmd', 'vault', 'draft', 'plugin', 'hackdesk', 'note', 'app',
  'about', 'blob', 'chrome', 'data', 'devtools', 'file', 'ftp', 'http', 'https', 'javascript', 'mailto', 'node', 'tel', 'ws', 'wss',
]);

/** Whether a plugin can have notes at `<scheme>://`. */
export const isPluginScheme = (scheme: string) => /^[a-z]{2,20}$/.test(scheme) && !RESERVED_SCHEMES.has(scheme);

/** Long enough for any path a Local Vault holds, percent-encoded. */
export const MAX_RESOURCE_URI_LENGTH = 16_384;

const encode = encodeURIComponent;

export function formatResourceUri(ref: ResourceRef): string {
  switch (ref.scheme) {
    case 'hackmd':
      return ref.teamPath === null
        ? `hackmd://note/${encode(ref.noteId)}`
        : `hackmd://team/${encode(ref.teamPath)}/note/${encode(ref.noteId)}`;
    case 'vault':
      return `vault://${encode(ref.vaultId)}/${ref.path.split('/').map(encode).join('/')}`;
    case 'draft':
      return `draft://${encode(ref.draftId)}`;
    case 'plugin':
      return `${ref.provider}://note/${encode(ref.noteId)}`;
  }
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** The resource a URI names, or null when it is not a resource URI. */
export function parseResourceUri(uri: string): ResourceRef | null {
  if (uri.length > MAX_RESOURCE_URI_LENGTH) return null;
  const match = /^([a-z]+):\/\/(.+)$/.exec(uri);
  if (!match) return null;
  const segments = match[2].split('/').map(decodeSegment);
  if (segments.some((segment) => !segment)) return null;
  const parts = segments as string[];

  switch (match[1]) {
    case 'hackmd':
      if (parts.length === 2 && parts[0] === 'note') return { scheme: 'hackmd', noteId: parts[1], teamPath: null };
      if (parts.length === 4 && parts[0] === 'team' && parts[2] === 'note') {
        return { scheme: 'hackmd', noteId: parts[3], teamPath: parts[1] };
      }
      return null;
    case 'vault': {
      const [vaultId, ...path] = parts;
      // A path that could leave its folder is never a vault resource: no `.` or `..`, no separator
      // inside a segment (`\` is one on Windows), and no drive (`C:`) at its start.
      if (path.length === 0 || /^[a-z]:/i.test(path[0])) return null;
      if (path.some((segment) => segment === '.' || segment === '..' || /[/\\]/.test(segment))) return null;
      return { scheme: 'vault', vaultId, path: path.join('/') };
    }
    case 'draft':
      return parts.length === 1 ? { scheme: 'draft', draftId: parts[0] } : null;
    default:
      return isPluginScheme(match[1]) && parts.length === 2 && parts[0] === 'note'
        ? { scheme: 'plugin', provider: match[1], noteId: parts[1] }
        : null;
  }
}
