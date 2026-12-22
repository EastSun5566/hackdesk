import { createDocument, toDocumentText } from './document';
import { minimalChange } from './minimal-change';

/**
 * The notes shown in this window. Every editor of a note works on the one document here, so an edit
 * goes from one to the others as a change, not as a whole new text.
 *
 * The owner, the workspace, keeps the unsaved text on disk and in its own state as a string. It hears
 * each new text through `onChange`, and passes back what it now holds through `takeContent`. That is
 * also how a reload, a restored version or a finished image upload reaches the document.
 */

type SharedDocument = {
  document: ReturnType<typeof createDocument>;
  owners: Set<(content: string) => void>;
  /** The text the owner holds, as far as the document knows. */
  held: string;
  /** Texts the owner was told about and hasn't passed back yet, oldest first. */
  told: string[];
};

const shared = new Map<string, SharedDocument>();

function share(content: string): SharedDocument {
  const document = createDocument(content);
  const entry: SharedDocument = { document, owners: new Set(), held: document.text.toString(), told: [] };
  document.onDidChange(() => {
    const text = document.text.toString();
    if (text === (entry.told.at(-1) ?? entry.held)) return;
    entry.told.push(text);
    // The editors of a note have the same owner, so telling it once is enough.
    const [onChange] = entry.owners;
    onChange?.(text);
  });
  return entry;
}

/** Joins the document of `key`, which opens with `content` unless an editor already shows it. */
export function openDocument(key: string, content: string, onChange: (content: string) => void) {
  const entry = shared.get(key) ?? share(content);
  shared.set(key, entry);
  // A function of its own, so two editors passing the same callback still count as two.
  const owner = (text: string) => onChange(text);
  entry.owners.add(owner);

  return {
    document: entry.document,

    /** Takes in the text the owner holds, unless it is one the document told it about. */
    takeContent(next: string) {
      const text = toDocumentText(next).toString();
      if (text === entry.held) return;
      entry.held = text;
      // The owner can be a few edits behind. Taking its older text would undo what was typed since.
      const known = entry.told.lastIndexOf(text);
      entry.told = known < 0 ? [] : entry.told.slice(known + 1);
      if (known < 0) entry.document.edit(minimalChange(entry.document.text.toString(), text), 'workspace');
    },

    close() {
      entry.owners.delete(owner);
      if (entry.owners.size === 0 && shared.get(key) === entry) shared.delete(key);
    },
  };
}
