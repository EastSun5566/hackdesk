import { Download, GalleryHorizontalEnd, ListTree, Mic, Puzzle, Search, Sparkles, Zap, type LucideIcon } from 'lucide-react';

import type { PluginIconName } from '@/core/plugin-manifest';

const ICONS: Record<PluginIconName, LucideIcon> = {
  download: Download,
  mic: Mic,
  outline: ListTree,
  search: Search,
  slides: GalleryHorizontalEnd,
  sparkles: Sparkles,
  zap: Zap,
};

/** The icon a plugin names in its `plugin.json`, or a puzzle piece when it names none. */
export function PluginIcon({ name }: { name?: PluginIconName }) {
  const Icon = name ? ICONS[name] : Puzzle;
  return <Icon aria-hidden="true" className="h-4 w-4" />;
}
