import { Suspense, useCallback } from 'react';

import type { SlotComponent } from '@/core/plugin-api';

import { PluginBoundary } from './PluginBoundary';

/** A section a plugin adds to Note Details. */
export function PluginSection({ countKey, domId, pluginId, title, Component: Section, uri, onCount }: {
  /** What `onCount` calls this section. */
  countKey: string;
  domId: string;
  pluginId: string;
  title: string;
  Component: SlotComponent;
  uri: string;
  onCount: (countKey: string, count: number) => void;
}) {
  // The same function every time, so an effect that reports a count doesn't run again because of it.
  const setCount = useCallback((count: number) => onCount(countKey, count), [countKey, onCount]);
  return (
    <section id={domId} aria-label={title}>
      <PluginBoundary pluginId={pluginId} title={title} className="text-xs text-text-subtle">
        <Suspense fallback={null}>
          <Section uri={uri} setCount={setCount} />
        </Suspense>
      </PluginBoundary>
    </section>
  );
}
