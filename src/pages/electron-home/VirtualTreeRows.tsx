import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

/** Every row of the sidebar's trees is this tall (32px), whatever it shows, with a gap below it. */
export const TREE_ROW_GAP_PX = 2;
export const TREE_ROW_PITCH_PX = 32 + TREE_ROW_GAP_PX;

/**
 * A tree's rows as one flat list, of which only those in or near the view are built. The list is as
 * tall as all of them, and each row sits at its own place in it.
 *
 * Some rows are built wherever they are: `keptIds`, and the row that has focus, so scrolling never
 * takes focus (or a half-typed name) away.
 */
export function VirtualTreeRows<Row extends { id: string }>({ rows, scroller, keptIds = [], renderRow, children }: {
  rows: Row[];
  /** What scrolls the list; other things may scroll above it. */
  scroller: HTMLElement | null;
  keptIds?: Array<string | null>;
  renderRow: (row: Row) => ReactNode;
  /** Drawn behind the rows. */
  children?: ReactNode;
}) {
  const listRef = useRef<HTMLLIElement>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // How far down the scrolled content the list starts.
  const [scrollMargin, setScrollMargin] = useState(0);
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => TREE_ROW_PITCH_PX,
    getScrollElement: () => scroller,
    overscan: 12,
    scrollMargin,
  });

  const measureStart = useCallback(() => {
    const list = listRef.current;
    // Without a box (the tree is hidden while search results show) there is nothing to measure.
    if (!scroller || !list?.offsetParent) return;
    setScrollMargin(Math.round(list.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop));
  }, [scroller]);
  // What is above the list moves it: with this render (folders reordered), or by changing height.
  useLayoutEffect(measureStart);
  useLayoutEffect(() => {
    const tree = listRef.current?.closest('[role="tree"]');
    if (!tree) return undefined;
    const observer = new ResizeObserver(measureStart);
    observer.observe(tree);
    return () => observer.disconnect();
  }, [measureStart]);

  const built = new Set(virtualizer.getVirtualItems().map((item) => item.index));
  for (const id of [focusedId, ...keptIds]) {
    const index = id ? rows.findIndex((row) => row.id === id) : -1;
    if (index >= 0) built.add(index);
  }
  return (
    <li
      ref={listRef}
      role="presentation"
      className="relative -mb-0.5 h-(--tree-rows-height)"
      style={{ '--tree-rows-height': `${rows.length * TREE_ROW_PITCH_PX}px` } as CSSProperties}
    >
      {children}
      {[...built].sort((left, right) => left - right).map((index) => {
        const row = rows[index];
        return (
          <div
            key={row.id}
            className="absolute inset-x-0 top-(--tree-row-top) pb-0.5"
            style={{ '--tree-row-top': `${index * TREE_ROW_PITCH_PX}px` } as CSSProperties}
            onFocus={() => setFocusedId(row.id)}
          >
            {renderRow(row)}
          </div>
        );
      })}
    </li>
  );
}
