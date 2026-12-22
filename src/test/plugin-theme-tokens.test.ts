import { globSync, readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { HACKDESK_THEME_PRESETS, resolveHackDeskTheme, type ResolvedThemeMode } from '@/lib/themes';

import {
  codeAndBlockTheme, editorChromeTheme, inlineMarksTheme, proseTheme, searchPanelTheme, widgetTheme,
} from '../../plugins/hackdesk.editor/hackmd-preview-theme-sections';

const editorTheme = [codeAndBlockTheme, editorChromeTheme, inlineMarksTheme, proseTheme, searchPanelTheme, widgetTheme];

function getReferencedThemeTokens() {
  const pluginStyles = globSync('plugins/**/*.css').map((file) => readFileSync(file, 'utf8'));
  expect(pluginStyles).not.toEqual([]);
  const serializedTheme = JSON.stringify([editorTheme, pluginStyles]);
  // `--cm-*` variables are per-line layout values set by decorations (like a code gutter's width),
  // not palette tokens. A variable with a fallback may be missing.
  return new Set(Array.from(serializedTheme.matchAll(/var\((--(?!cm-)[\w-]+)\)/g), (match) => match[1]));
}

it('only references semantic variables resolved by every light and dark palette', () => {
  const referencedTokens = getReferencedThemeTokens();

  for (const preset of HACKDESK_THEME_PRESETS) {
    for (const mode of ['light', 'dark'] satisfies ResolvedThemeMode[]) {
      const resolvedTheme = resolveHackDeskTheme({ presetId: preset.id, mode });
      expect(
        [...referencedTokens].filter((token) => !(token in resolvedTheme)),
        `${preset.id} ${mode} is missing editor theme tokens`,
      ).toEqual([]);
    }
  }
});
