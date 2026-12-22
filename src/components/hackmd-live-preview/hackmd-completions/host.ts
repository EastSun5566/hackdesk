import { Facet } from '@codemirror/state';

/** A note that can be linked or embedded from the current one, as the editor offers it. */
export type NoteLinkCandidate = {
  title: string;
  /** Shown under the title, such as the vault path. */
  detail: string;
  /** What a Markdown link to it points at: a relative vault path or a HackMD URL. */
  link: string;
  /** What `{%hackmd %}` names it by; null for vault notes, which HackMD cannot embed. */
  embedRef: string | null;
};

/** What the editor's suggestions need to know about the workspace. */
export type NoteLinksHost = {
  candidates: () => NoteLinkCandidate[];
  /** The title for a pasted URL when HackDesk knows the note, for a Reference link. */
  titleForUrl: (url: string) => Promise<string | null>;
  /** Tags used in this workspace, for tag suggestions. */
  tags: () => string[];
  /** The signed-in HackMD user's name for `[name=]`, or null for a Local Vault note. */
  userName: () => string | null;
};

const NO_WORKSPACE: NoteLinksHost = {
  candidates: () => [],
  titleForUrl: () => Promise.resolve(null),
  tags: () => [],
  userName: () => null,
};

/** Set by what attaches note links to the editor. Without it, the editor suggests only syntax. */
export const noteLinksHost = Facet.define<NoteLinksHost, NoteLinksHost>({ combine: hosts => hosts[0] ?? NO_WORKSPACE });
