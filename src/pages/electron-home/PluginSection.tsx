import { Component, Suspense, useCallback, type ReactNode } from 'react';

import type { SlotComponent } from '@/core/plugin-api';

/** Keeps a plugin that fails to start or draw from taking the rest of the window with it. */
class PluginBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error(`${this.props.title} stopped working.`, error);
  }

  render() {
    return this.state.failed
      ? <p role="alert" className="text-xs text-text-subtle">{this.props.title} stopped working.</p>
      : this.props.children;
  }
}

/** A section a plugin adds to Note Details. */
export function PluginSection({ id, domId, title, Component: Section, uri, onCount }: {
  id: string;
  domId: string;
  title: string;
  Component: SlotComponent;
  uri: string;
  onCount: (id: string, count: number) => void;
}) {
  // The same function every time, so an effect that reports a count doesn't run again because of it.
  const setCount = useCallback((count: number) => onCount(id, count), [id, onCount]);
  return (
    <section id={domId} aria-label={title}>
      <PluginBoundary title={title}>
        <Suspense fallback={null}>
          <Section uri={uri} setCount={setCount} />
        </Suspense>
      </PluginBoundary>
    </section>
  );
}
