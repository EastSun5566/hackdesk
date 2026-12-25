import { definePlugin, type PluginNote } from '@hackdesk/plugin';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';

type Links = PluginNote[] | 'finding' | 'failed';

/** Notes that link to or embed the note, from the local index only. */
export default definePlugin((hd) => {
  hd.slots.register('hackdesk.backlinks.section', ({ uri, setCount }) => {
    const [links, setLinks] = useState<Links>('finding');

    useEffect(() => {
      let current = true;
      hd.notes.backlinks(uri).then(
        (notes) => {
          if (!current) return;
          setLinks(notes);
          setCount(notes.length);
        },
        () => {
          if (current) setLinks('failed');
        },
      );
      return () => {
        current = false;
      };
    }, [uri, setCount]);

    return (
      <div className="space-y-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-text-subtle">
          Linked from{Array.isArray(links) ? ` · ${links.length}` : ''}
        </h3>
        {links === 'finding' ? (
          <p role="status" aria-busy="true" className="text-xs text-text-subtle">Finding links…</p>
        ) : links === 'failed' ? (
          <p role="alert" className="text-xs text-text-subtle">Could not look for links.</p>
        ) : links.length === 0 ? (
          <p className="text-xs text-text-subtle">No other notes link here.</p>
        ) : (
          <ul className="divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-default bg-background-default">
            {links.map((note) => (
              <li key={note.uri} className="min-w-0">
                <button
                  type="button"
                  className="group flex w-full min-w-0 items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-background-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
                  onClick={() => void hd.notes.show(note.uri)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-menu font-medium text-text-default">{note.title || 'Untitled'}</span>
                    <span className="block truncate text-xs text-text-subtle">{note.workspace}</span>
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-text-subtler transition-colors group-hover:text-text-default"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  });
});
