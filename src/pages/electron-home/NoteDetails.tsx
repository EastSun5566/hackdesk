import { History } from 'lucide-react';
import { useCallback, useId, useMemo, useRef, useState } from 'react';

import { Toolbar, ToolbarButton } from '@/components/ui/toolbar';
import { countWordsInText } from '@/lib/count-words';
import type { DocumentSummary, NoteComment, NotePermissionRole } from '@/lib/electron-api';
import { cn } from '@/lib/utils';
import { noteHas } from '@/core/providers/features';

import { ToolbarIconButton } from './interaction-primitives';
import { usePluginContributions } from './plugins';
import { CommentsSection } from './NoteComments';
import { PluginSection } from './PluginSection';
import { FOCUS_RING_CLASS, formatDate } from './ui';
import { groupCommentThreads, useNoteComments } from './useNoteComments';
import { getDocumentUri } from './usePluginNotes';

const COMMENTS = 'comments';

type NoteDetailsActions = {
  onOpenNoteSettings?: () => void;
  onOpenShare?: () => void;
  /** Opens the Version History dialog; absent where versions are not offered. */
  onShowVersions?: () => void;
  /** Highlights a comment's text in the editor and reports whether it was found; absent where comments are not offered. */
  onRevealComment?: (comment: NoteComment) => void;
};

type NoteDetailsProps = {
  actions: NoteDetailsActions;
  content?: string;
  document: DocumentSummary;
};

function getReadPermissionBadge(permission: NotePermissionRole) {
  switch (permission) {
  case 'owner':
    return 'Private';
  case 'signed_in':
    return 'Signed-in read';
  case 'guest':
    return 'Public';
  }
}

/**
 * Note Details, beside the note: its comments, the sections plugins add and note data. `actions` has only
 * what the place that keeps the note has.
 */
export function NoteDetails(props: NoteDetailsProps) {
  return <NoteDetailsPanel key={props.document.id} {...props} />;
}

function NoteDetailsPanel({
  actions,
  content,
  document,
}: NoteDetailsProps) {
  const uri = getDocumentUri(document);
  const hasComments = Boolean(actions.onRevealComment);
  const commentsQuery = useNoteComments(document.id, hasComments);
  const openCommentCount = useMemo(
    () => (commentsQuery.data
      ? groupCommentThreads(commentsQuery.data.pages.flatMap((page) => page.comments)).open.length
      : undefined),
    [commentsQuery.data],
  );

  const { detailsSections } = usePluginContributions();
  const pluginSections = uri ? detailsSections : [];
  const [pluginCounts, setPluginCounts] = useState<Record<string, number>>({});
  const setPluginCount = useCallback((key: string, count: number) => {
    setPluginCounts((counts) => ({ ...counts, [key]: count }));
  }, []);
  const sections = [
    ...(hasComments ? [{ id: COMMENTS, title: 'Comments', count: openCommentCount }] : []),
    ...pluginSections.map(({ key, id, title }) => ({ id, title, count: pluginCounts[key] })),
  ];

  const [chosen, setSelected] = useState(sections[0]?.id);
  const selected = sections.some(({ id }) => id === chosen) ? chosen : sections[0]?.id;
  const scrollRegionRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();

  const hasToolbarActions = Boolean(
    actions.onOpenNoteSettings
    || actions.onOpenShare
    || actions.onShowVersions,
  );

  const selectSection = (sectionId: string) => {
    setSelected(sectionId);
    if (sectionId === sections[0]?.id) {
      scrollRegionRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
      return;
    }
    const target = globalThis.document.getElementById(`${idPrefix}${sectionId}`);
    target?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  };

  return (
    <aside
      aria-label="Note details"
      data-hackdesk-focus="inspector"
      tabIndex={-1}
      className="scroll-edges flex h-full w-full flex-col bg-background-muted outline-none"
    >
      <h2 className="sr-only">Note Details</h2>
      <header className="scroll-edge-top relative flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-border-subtle px-3 py-2.5">
        <nav aria-label="Note details sections" className="flex min-w-0 items-center gap-1">
          {sections.map(({ id, title, count }) => (
            <button
              key={id}
              type="button"
              aria-pressed={selected === id}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors',
                FOCUS_RING_CLASS,
                selected === id
                  ? 'bg-background-selected font-medium text-text-default'
                  : 'text-text-subtle hover:bg-element-bg-hover hover:text-text-default',
              )}
              onClick={() => selectSection(id)}
            >
              {title}{count === undefined ? '' : ` (${count})`}
            </button>
          ))}
          {sections.length === 0 ? (
            <span className="px-1 text-xs font-medium text-text-default">Details</span>
          ) : null}
        </nav>

        {hasToolbarActions ? (
          <Toolbar aria-label="Note details actions" className="shrink-0">
            {actions.onOpenNoteSettings ? (
              <ToolbarButton
                aria-label="Note settings"
                variant="text-compact"
                onClick={actions.onOpenNoteSettings}
              >
                Settings
              </ToolbarButton>
            ) : null}
            {actions.onOpenShare ? (
              <ToolbarButton
                aria-label="Share note"
                variant="text-compact"
                onClick={actions.onOpenShare}
              >
                Share
              </ToolbarButton>
            ) : null}
            {actions.onShowVersions ? (
              <ToolbarIconButton
                actionId="show-note-versions"
                onClick={actions.onShowVersions}
                label="Version history"
                variant="icon-subtle"
                className="size-6"
              >
                <History aria-hidden="true" className="size-3.5" />
              </ToolbarIconButton>
            ) : null}
          </Toolbar>
        ) : null}
      </header>

      <div
        ref={scrollRegionRef}
        data-inspector-scroll-region="true"
        className="scroll-edges-source min-h-0 flex-1 space-y-5 scroll-py-3 overflow-auto overscroll-contain px-3.5 py-3 scrollbar-gutter-stable"
      >
        {actions.onRevealComment ? (
          <CommentsSection
            id={`${idPrefix}${COMMENTS}`}
            noteId={document.id}
            onRevealComment={actions.onRevealComment}
          />
        ) : null}
        {uri ? pluginSections.map(({ key, id, pluginId, title, Component }) => (
          <PluginSection
            // Another note, the same one after its file moved, or a reloaded plugin starts the section again.
            key={`${key} ${uri}`}
            countKey={key}
            domId={`${idPrefix}${id}`}
            pluginId={pluginId}
            title={title}
            Component={Component}
            uri={uri}
            onCount={setPluginCount}
          />
        )) : null}
        {sections.length === 0 ? (
          <p className="py-4 text-xs text-text-subtle">
            Comments and backlinks for this note appear here.
          </p>
        ) : null}
      </div>

      <NoteDataFooter
        content={content ?? document.content ?? ''}
        sourceLabel={noteHas(document, 'sharing') ? getReadPermissionBadge(document.readPermission) : noteHas(document, 'files') ? 'Local file' : null}
        updatedAtMillis={document.updatedAtMillis}
      />
    </aside>
  );
}

function NoteDataFooter({
  content,
  sourceLabel,
  updatedAtMillis,
}: {
  content: string;
  sourceLabel: string | null;
  updatedAtMillis: number | null;
}) {
  const words = countWordsInText(content);
  const readingMinutes = Math.max(1, Math.round(words / 200));

  return (
    <footer
      data-inspector-note-data="true"
      className="scroll-edge-bottom relative flex shrink-0 items-center justify-between gap-2 border-t border-border-subtle px-3.5 py-2.5 text-xs text-text-subtle"
    >
      <span className="shrink-0">
        {words} {words === 1 ? 'word' : 'words'} · {readingMinutes} min read
      </span>
      <span className="min-w-0 truncate text-right">
        {sourceLabel ? `${sourceLabel} · ` : null}{formatDate(updatedAtMillis)}
      </span>
    </footer>
  );
}
