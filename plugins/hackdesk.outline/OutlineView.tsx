import type { ViewComponent } from '@hackdesk/plugin';
import { ChevronRight, GripVertical } from 'lucide-react';
import {
  useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent,
} from 'react';

import { endOfSection, findSections, levelsAt, moveSection, sectionsAbove, type Section } from './sections';

/** `h-8`. */
const ROW_HEIGHT = 32;
const INDENT = 22;
/** What is left of a title at the outermost level: the grip, the arrow and the space around them. */
const TITLE_START = 48;
/** How far the pointer goes before a press is a drag. */
const DRAG_START = 5;
/** Close to the top or bottom, a drag scrolls the list, at most this far per frame. */
const SCROLL_EDGE = 40;
const SCROLL_STEP = 12;

type Place = { folded: string[]; selected: string | null };
/** The row pressed, where that began across, and where the pointer is. */
type Press = { key: string; startX: number; startY: number; x: number; y: number; dragged: boolean };
/** The place between two rows and how many levels to the right a section is held at, and where to draw it. */
type Drag = { key: string; row: number; levels: number; left: number; top: number };

/** What the tab kept, if it still makes sense. */
function readPlace(state: unknown): Place {
  const { folded, selected } = (state ?? {}) as Partial<Record<keyof Place, unknown>>;
  return {
    folded: Array.isArray(folded) ? folded.filter((key) => typeof key === 'string') : [],
    selected: typeof selected === 'string' ? selected : null,
  };
}

/** The indexes of the sections to show: all but those under a folded one. */
function findRows(sections: Section[], folded: string[]) {
  const rows: number[] = [];
  let index = 0;
  while (index < sections.length) {
    rows.push(index);
    index = folded.includes(sections[index]!.key) ? endOfSection(sections, index) : index + 1;
  }
  return rows;
}

/** A note's headings as a tree. A click goes to a section, and a drag or Alt with an arrow key moves it. */
export const OutlineView: ViewComponent = ({ document, state, setState }) => {
  const sections = useMemo(() => findSections(document.text), [document.text]);
  const [place, setPlace] = useState(() => readPlace(state));
  const [drag, setDrag] = useState<Drag | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLUListElement>(null);
  const pressRef = useRef<Press | null>(null);

  const { folded } = place;
  const rows = useMemo(() => findRows(sections, folded), [sections, folded]);
  const selected = Math.max(0, sections.findIndex(({ key }) => key === place.selected));
  const outermost = Math.min(...sections.map(({ level }) => level));
  const go = (next: Partial<Place>) => {
    setProblem(null);
    const now = { ...place, ...next };
    setPlace(now);
    setState(now);
  };

  // The selected row has the keyboard while the tree has it.
  const selectedKey = sections[selected]?.key;
  useLayoutEffect(() => {
    const row = treeRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
    if (treeRef.current?.contains(globalThis.document.activeElement)) row?.focus();
  }, [selectedKey]);
  useLayoutEffect(() => {
    treeRef.current?.querySelector('[tabindex="0"]')?.scrollIntoView({ block: 'nearest' });
  }, []);

  function move(index: number, gap: number, level: number) {
    const moved = moveSection(document.text, sections, index, gap, level);
    if (!moved) {
      setProblem(`“${sections[index]!.title}” can't go there: its text and another section would run into each other.`);
      return;
    }
    if (moved.edits.length === 0) return;
    document.edit(moved.edits);
    const above = sectionsAbove(moved.sections, moved.index).map((at) => moved.sections[at]!.key);
    go({ selected: moved.sections[moved.index]!.key, folded: folded.filter((key) => !above.includes(key)) });
  }

  function fold(index: number, isFolded: boolean) {
    const { key } = sections[index]!;
    const others = folded.filter((one) => one !== key);
    // The selected row stays in sight.
    const hidesSelected = isFolded && selected > index && selected < endOfSection(sections, index);
    go({ folded: isFolded ? [...others, key] : others, ...(hidesSelected ? { selected: key } : {}) });
  }

  /** Moves a section past the next place, up or down, where it can keep its level. */
  function moveBy(index: number, step: 1 | -1) {
    const { level } = sections[index]!;
    const first = step < 0 ? index - 1 : endOfSection(sections, index) + 1;
    for (let gap = first; gap >= 0 && gap <= sections.length; gap += step) {
      const levels = levelsAt(sections, index, gap);
      if (levels && level >= levels.min && level <= levels.max) {
        move(index, gap, level);
        return;
      }
    }
  }

  function changeLevel(index: number, change: 1 | -1) {
    const level = sections[index]!.level + change;
    const levels = levelsAt(sections, index, index);
    if (levels && level >= levels.min && level <= levels.max) move(index, index, level);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const row = rows.indexOf(selected);
    const select = (at: number) => {
      const section = sections[rows[at] ?? -1];
      if (section) go({ selected: section.key });
    };
    const { key } = sections[selected]!;
    const isFolded = folded.includes(key);
    const hasSectionsUnder = endOfSection(sections, selected) > selected + 1;
    const actions: Partial<Record<string, () => void>> = event.altKey ? {
      ArrowUp: () => moveBy(selected, -1),
      ArrowDown: () => moveBy(selected, 1),
      ArrowLeft: () => changeLevel(selected, -1),
      ArrowRight: () => changeLevel(selected, 1),
    } : {
      ArrowUp: () => select(row - 1),
      ArrowDown: () => select(row + 1),
      Home: () => select(0),
      End: () => select(rows.length - 1),
      ArrowLeft: () => {
        if (hasSectionsUnder && !isFolded) fold(selected, true);
        else select(rows.indexOf(sectionsAbove(sections, selected)[0] ?? -1));
      },
      ArrowRight: () => {
        if (!hasSectionsUnder) return;
        if (isFolded) fold(selected, false);
        else select(row + 1);
      },
      Enter: () => document.reveal(sections[selected]!.heading.from),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }

  /** The drag of `key` with the pointer where it is now. */
  const readDrag = ({ key, startX, x, y }: Press): Drag | null => {
    const tree = treeRef.current?.getBoundingClientRect();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!tree || !frame) return null;
    return {
      key,
      row: Math.max(0, Math.min(rows.length, Math.round((y - tree.top) / ROW_HEIGHT))),
      levels: Math.round((x - startX) / INDENT),
      left: x - frame.left,
      top: y - frame.top,
    };
  };

  /** Where the dragged section goes when it is let go of, or null when nothing changes. */
  function findDrop({ key, row, levels }: Drag) {
    const index = sections.findIndex((section) => section.key === key);
    const gap = rows[row] ?? sections.length;
    const allowed = index < 0 ? null : levelsAt(sections, index, gap);
    if (!allowed) return null;
    const own = sections[index]!.level;
    const level = Math.max(allowed.min, Math.min(allowed.max, own + levels));
    const inPlace = gap >= index && gap <= endOfSection(sections, index);
    if (inPlace && level === own) return null;
    return { index, gap, level, own, row: inPlace ? rows.indexOf(index) : row };
  }

  // Without this, a drag could only reach what is on screen.
  const dragging = drag !== null;
  const latestReadDrag = useRef(readDrag);
  useEffect(() => {
    latestReadDrag.current = readDrag;
  });
  useEffect(() => {
    if (!dragging) return undefined;
    let request = requestAnimationFrame(function scroll() {
      const scroller = scrollerRef.current;
      const press = pressRef.current;
      if (scroller && press) {
        const box = scroller.getBoundingClientRect();
        const past = Math.max(0, press.y - (box.bottom - SCROLL_EDGE)) - Math.max(0, box.top + SCROLL_EDGE - press.y);
        const before = scroller.scrollTop;
        scroller.scrollTop += Math.sign(past) * Math.min(SCROLL_STEP, Math.abs(past) / 3);
        // The pointer stays, but what is under it doesn't.
        if (scroller.scrollTop !== before) setDrag(latestReadDrag.current(press));
      }
      request = requestAnimationFrame(scroll);
    });
    return () => cancelAnimationFrame(request);
  }, [dragging]);

  if (sections.length === 0) {
    return (
      <p className="m-auto max-w-80 p-4 text-center text-sm text-text-subtle">
        No headings yet. In the editor, start a line with # and a space to add one.
      </p>
    );
  }

  const drop = drag && findDrop(drag);
  const draggedIndex = drag ? sections.findIndex(({ key }) => key === drag.key) : -1;
  const draggedEnd = draggedIndex < 0 ? -1 : endOfSection(sections, draggedIndex);

  return (
    <div ref={frameRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden text-sm text-text-default">
      <div ref={scrollerRef} className="h-full overflow-y-auto px-3 pt-2 pb-8">
        <div className="relative mx-auto max-w-2xl">
          <ul ref={treeRef} role="tree" aria-label="Outline" className="m-0 list-none p-0" onKeyDown={onKeyDown}>
            {rows.map((index) => {
              const { key, level, title, heading } = sections[index]!;
              const end = endOfSection(sections, index);
              const isFolded = folded.includes(key);
              const words = sections.slice(index, end).reduce((sum, section) => sum + section.words, 0);
              return (
                <li
                  key={key}
                  role="treeitem"
                  aria-label={title}
                  aria-level={level - outermost + 1}
                  aria-selected={index === selected}
                  aria-expanded={end > index + 1 ? !isFolded : undefined}
                  aria-keyshortcuts="Enter Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
                  tabIndex={index === selected ? 0 : -1}
                  className={[
                    'group/row flex h-8 cursor-default items-center rounded-md pr-2.5 outline-none select-none',
                    'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring',
                    index === selected ? 'bg-background-selected' : 'hover:bg-background-hover',
                    index >= draggedIndex && index < draggedEnd ? 'opacity-40' : '',
                  ].join(' ')}
                  onFocus={() => {
                    if (index !== selected) go({ selected: key });
                  }}
                  onClick={() => {
                    if (pressRef.current?.dragged) return;
                    go({ selected: key });
                    document.reveal(heading.from);
                  }}
                  onPointerDown={(event: PointerEvent) => {
                    const { clientX: x, clientY: y } = event;
                    pressRef.current = { key, startX: x, startY: y, x, y, dragged: false };
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                  }}
                  onPointerMove={({ clientX: x, clientY: y, buttons }: PointerEvent) => {
                    const press = pressRef.current;
                    if (!press || !(buttons & 1)) return;
                    if (!press.dragged && Math.hypot(x - press.startX, y - press.startY) < DRAG_START) return;
                    // Escape ends a drag; the pointer then has to press again.
                    if (press.dragged && !drag) return;
                    Object.assign(press, { x, y, dragged: true });
                    setDrag(readDrag(press));
                  }}
                  onPointerUp={() => {
                    setDrag(null);
                    if (drop) move(drop.index, drop.gap, drop.level);
                  }}
                  onPointerCancel={() => setDrag(null)}
                >
                  <GripVertical aria-hidden="true" className="size-3.5 shrink-0 text-icon-subtle opacity-0 group-hover/row:opacity-100" />
                  <span className="w-(--indent) shrink-0" style={{ '--indent': `${(level - outermost) * INDENT}px` } as CSSProperties} />
                  <span
                    aria-hidden="true"
                    data-fold=""
                    className={`flex size-6 shrink-0 items-center justify-center rounded-sm text-icon-subtle hover:text-text-default ${end > index + 1 ? '' : 'invisible'}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      fold(index, !isFolded);
                    }}
                  >
                    <ChevronRight className={`size-3.5 transition-transform motion-reduce:transition-none ${isFolded ? '' : 'rotate-90'}`} />
                  </span>
                  <span className={`min-w-0 flex-1 truncate px-1.5 ${level === outermost ? 'font-semibold' : level === outermost + 1 ? 'font-medium' : ''}`}>
                    {title}
                  </span>
                  <span title={`${words} words`} className="shrink-0 text-xs text-text-subtle tabular-nums">{words}</span>
                </li>
              );
            })}
          </ul>
          {drop ? (
            <div
              aria-hidden="true"
              data-drop-line={drop.level}
              className="pointer-events-none absolute top-(--line-top) right-0 left-(--line-left) -mt-px h-0.5 rounded-full bg-primary-solid"
              style={{ '--line-top': `${drop.row * ROW_HEIGHT}px`, '--line-left': `${TITLE_START + (drop.level - outermost) * INDENT}px` } as CSSProperties}
            >
              <span className="absolute -top-0.75 -left-1.5 size-2 rounded-full border-2 border-primary-solid bg-background-default" />
              {drop.level === drop.own ? null : (
                <span className="absolute -top-2.5 right-1 rounded bg-primary-solid px-1.5 text-xs leading-5 font-medium text-primary-solid-foreground">
                  H{drop.own} → H{drop.level}
                </span>
              )}
            </div>
          ) : null}
        </div>
      </div>
      {problem ? (
        <p role="alert" className="absolute inset-x-3 bottom-3 mx-auto w-fit max-w-2xl rounded-md border border-state-warning-border bg-background-default px-3 py-2 text-state-warning-text shadow-lg">
          {problem}
        </p>
      ) : null}
      {drag && draggedIndex >= 0 ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-(--ghost-top) left-(--ghost-left) flex h-8 max-w-64 items-center gap-2 rounded-lg border border-border-default bg-background-default px-3 shadow-lg"
          style={{ '--ghost-left': `${drag.left + 14}px`, '--ghost-top': `${drag.top + 6}px` } as CSSProperties}
        >
          <span className="truncate">{sections[draggedIndex]!.title}</span>
          {draggedEnd > draggedIndex + 1 ? <span className="text-xs text-text-subtle">+{draggedEnd - draggedIndex - 1}</span> : null}
        </div>
      ) : null}
    </div>
  );
};
