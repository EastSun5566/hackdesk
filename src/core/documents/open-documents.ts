import { createDocument, toDocumentText } from './document';
import { minimalChange } from './minimal-change';
import { createViewUndo } from './view-undo';

/**
 * The notes shown in this window. Every editor of a note works on the one document here, so an edit
 * goes from one to the others as a change, not as a whole new text.
 *
 * The owner, the workspace, keeps the unsaved text on disk and in its own state as a string. It hears
 * each new text through `onChange`, and passes back what it now holds through `takeContent`. That is
 * also how a reload, a restored version or a finished image upload reaches the document.
 */

/** The origin of every edit made in another window. */
export const OTHER_WINDOW = 'other-window';

type SharedDocument = {
  document: ReturnType<typeof createDocument>;
  owners: Set<(content: string) => void>;
  /** The text the owner holds, as far as the document knows. */
  held: string;
  /** What the owner last passed, word for word, so passing it again costs nothing. */
  passed: string;
  /** Texts the owner was told about and hasn't passed back yet, oldest first. */
  told: string[];
  viewUndo: Map<string, ReturnType<typeof createViewUndo>>;
  /** Hears each new text while nothing here shows the note. Set while the note is shared with other windows. */
  whenHidden: ((content: string) => void) | null;
};

const shared = new Map<string, SharedDocument>();
/** How many tabs hold on to a note's document while they go from one view of it to another. */
const kept = new Map<string, number>();

function closeUnused(key: string) {
  const entry = shared.get(key);
  if (entry && entry.owners.size === 0 && !entry.whenHidden && !kept.has(key)) shared.delete(key);
}

function share(content: string): SharedDocument {
  const document = createDocument(content);
  const entry: SharedDocument = { document, owners: new Set(), held: document.text.toString(), passed: content, told: [], viewUndo: new Map(), whenHidden: null };
  document.onDidChange(() => {
    const text = document.text.toString();
    if (text === (entry.told.at(-1) ?? entry.held)) return;
    entry.told.push(text);
    // The editors of a note have the same owner, so telling it once is enough.
    const [onChange = entry.whenHidden] = entry.owners;
    onChange?.(text);
  });
  return entry;
}

/** Takes in the text the owner holds, unless it is one the document told it about. */
function takeContent(entry: SharedDocument, next: string) {
  if (next === entry.passed) return;
  entry.passed = next;
  const text = toDocumentText(next).toString();
  if (text === entry.held) return;
  entry.held = text;
  // The owner can be a few edits behind. Taking its older text would undo what was typed since.
  const known = entry.told.lastIndexOf(text);
  entry.told = known < 0 ? [] : entry.told.slice(known + 1);
  if (known < 0) entry.document.edit(minimalChange(entry.document.text.toString(), text), 'workspace');
}

/** The owner holds `content` now and is about to be told the text here, so `content` is not a change it made. */
function catchUp(entry: SharedDocument, content: string) {
  const text = toDocumentText(content).toString();
  if (text === entry.held || entry.told.includes(text)) return;
  entry.held = text;
  entry.passed = content;
  entry.told.push(entry.document.text.toString());
}

/**
 * Opens the document of `key` for the other windows, which share the note's unsaved text. It stays open
 * until `stop`, whether or not something here shows it.
 */
export function shareDocument(key: string, content: string, whenHidden: (content: string) => void) {
  const entry = shared.get(key) ?? share(content);
  shared.set(key, entry);
  entry.whenHidden = whenHidden;
  let sharedKey = key;

  return {
    document: entry.document,

    /** The text the owner holds, as far as the document knows. */
    get held() {
      return entry.held;
    },

    takeContent: (next: string) => takeContent(entry, next),
    catchUp: (next: string) => catchUp(entry, next),

    /**
     * Goes back to what the owner holds, for text that was discarded before the owner took it in. Whatever
     * the owner passes next is a change.
     */
    reset() {
      entry.told = [];
      entry.document.edit(minimalChange(entry.document.text.toString(), entry.held), 'workspace');
    },

    /** A new note gets another key once it is saved. Its editors open that one next and keep what they can undo. */
    rename(nextKey: string) {
      shared.delete(sharedKey);
      sharedKey = nextKey;
      shared.set(nextKey, entry);
    },

    stop() {
      entry.whenHidden = null;
      if (shared.get(sharedKey) === entry) closeUnused(sharedKey);
    },
  };
}

/**
 * Keeps the document of `key` while nothing shows it, once something has, so going from a view to the
 * editor and back keeps what the view can undo. Returns a function that stops keeping it.
 */
export function keepDocument(key: string) {
  kept.set(key, (kept.get(key) ?? 0) + 1);
  return () => {
    const others = kept.get(key)! - 1;
    if (others > 0) kept.set(key, others);
    else kept.delete(key);
    closeUnused(key);
  };
}

/** Joins the document of `key`, which opens with `content` unless an editor already shows it. */
export function openDocument(key: string, content: string, onChange: (content: string) => void) {
  const entry = shared.get(key) ?? share(content);
  shared.set(key, entry);
  // A function of its own, so two editors passing the same callback still count as two.
  const owner = (text: string) => onChange(text);
  // One that was only kept missed what the owner did meanwhile. With a shared one it is the owner that
  // can be behind: another window may have changed the text.
  if (entry.whenHidden) catchUp(entry, content);
  else if (entry.owners.size === 0) takeContent(entry, content);
  entry.owners.add(owner);

  return {
    document: entry.document,

    takeContent: (next: string) => takeContent(entry, next),

    /** Takes back what the view `viewId` did to the note, in any tab. */
    undoFor(viewId: string) {
      const undo = entry.viewUndo.get(viewId) ?? createViewUndo(entry.document, viewId);
      entry.viewUndo.set(viewId, undo);
      return undo;
    },

    close() {
      entry.owners.delete(owner);
      if (shared.get(key) === entry) closeUnused(key);
    },
  };
}
