import { Fragment, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ComparisonBlock, ComparisonHunk, ComparisonLine } from '@/lib/parse-note-comparison';

type Side = 'removed' | 'added' | 'unchanged';

const SIDES: Record<Side, { sign: string; line: string; mark: string; words: string }> = {
  removed: { sign: '−', line: 'bg-destructive-soft/50', mark: 'text-destructive-default', words: 'rounded-sm bg-destructive-default/20' },
  added: { sign: '+', line: 'bg-success-soft/50', mark: 'text-success-default', words: 'rounded-sm bg-success-default/20' },
  unchanged: { sign: '', line: '', mark: 'text-text-subtle', words: '' },
};

function Line({ line, side }: { line: ComparisonLine; side: Side }) {
  const { sign, line: lineClass, mark, words } = SIDES[side];
  return <div data-comparison-line={side} className={cn('comparison-line grid', lineClass)}>
    <span className={cn('select-none text-right', mark)}>{line.number}</span>
    <span className={cn('select-none text-center', mark)}>{sign}</span>
    <span className="whitespace-pre-wrap break-words pr-2">
      {line.parts.map((part, index) => part.changed ? <span key={index} className={words}>{part.text}</span> : part.text)}
      {line.noNewline ? <span className="ml-2 select-none text-xs text-text-subtle">No line break at the end</span> : null}
    </span>
  </div>;
}

function UnifiedBlock({ block }: { block: ComparisonBlock }) {
  if (!block.changed) return block.after.map((line) => <Line key={line.number} line={line} side="unchanged" />);
  return <>
    {block.before.map((line) => <Line key={`-${line.number}`} line={line} side="removed" />)}
    {block.after.map((line) => <Line key={`+${line.number}`} line={line} side="added" />)}
  </>;
}

function SplitBlock({ block: { changed, before, after } }: { block: ComparisonBlock }) {
  return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => (
    <div key={index} className="grid grid-cols-2">
      {before[index] ? <Line line={before[index]} side={changed ? 'removed' : 'unchanged'} /> : <div />}
      {after[index] ? <Line line={after[index]} side={changed ? 'added' : 'unchanged'} /> : <div />}
    </div>
  ));
}

/** The changed lines of a note, in one column or, where there is room, side by side. */
export function ComparisonChanges({ hunks, label }: { hunks: ComparisonHunk[]; label: string }) {
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [split, setSplit] = useState(false);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 720));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const Block = wide && split ? SplitBlock : UnifiedBlock;
  if (!hunks.length) return <p className="py-6 text-center text-sm text-text-subtle">No changes.</p>;
  return <div ref={root}>
    {wide ? <Button size="xs" variant="secondary" className="mb-2" aria-pressed={split} onClick={() => setSplit(!split)}>Split view</Button> : null}
    <div role="region" aria-label={label} tabIndex={0}
      className="min-w-0 overflow-hidden rounded-md border border-border-default bg-background-default py-2 font-(family-name:--font-editor) text-(length:--font-size-editor) leading-normal text-text-default focus-visible:outline-2 focus-visible:outline-focus-ring">
      {hunks.map(({ unchangedAbove, blocks }, index) => <Fragment key={index}>
        {unchangedAbove > 0 ? <p className="my-2 bg-background-muted px-3 py-1 text-xs text-text-subtle first:mt-0">
          {unchangedAbove === 1 ? '1 unchanged line' : `${unchangedAbove} unchanged lines`}
        </p> : null}
        {blocks.map((block, blockIndex) => <Block key={blockIndex} block={block} />)}
      </Fragment>)}
    </div>
  </div>;
}
