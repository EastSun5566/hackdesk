import { Suspense, type ComponentType } from 'react';

import { PluginBoundary } from './PluginBoundary';

/** Settings a plugin draws itself, on one of HackDesk's pages in Settings. */
export function PluginSettings({ entry: { pluginId, title, Component }, active }: {
  entry: { pluginId: string; title: string; Component: ComponentType<{ active: boolean }> };
  active: boolean;
}) {
  return (
    <PluginBoundary pluginId={pluginId} title={title} className="text-sm text-text-subtle">
      <Suspense fallback={null}>
        <Component active={active} />
      </Suspense>
    </PluginBoundary>
  );
}
