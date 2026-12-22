import { globSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { HACKDESK_THEME_PRESETS, resolveHackDeskTheme, type ResolvedThemeMode } from '@/lib/themes';

import {
  BLOCK_SURFACES,
  CODE_PANEL_BACKGROUNDS,
  codeAndBlockTheme,
  EDITOR_LINE_WIDTH,
  EDITOR_SELECTION_BACKGROUND,
  editorChromeTheme,
  inlineMarksTheme,
  proseTheme,
  searchPanelTheme,
  widgetTheme,
} from './hackmd-preview-theme-sections';

const editorThemeSections = {
  ...editorChromeTheme,
  ...searchPanelTheme,
  ...proseTheme,
  ...codeAndBlockTheme,
  ...inlineMarksTheme,
  ...widgetTheme,
};

function getReferencedThemeTokens() {
  const pluginStyles = globSync('plugins/**/*.css').map((file) => readFileSync(file, 'utf8'));
  expect(pluginStyles).not.toEqual([]);
  const serializedTheme = JSON.stringify([editorThemeSections, pluginStyles]);
  // `--cm-*` variables are per-line layout values set by decorations (like a code gutter's width),
  // not palette tokens. A variable with a fallback may be missing.
  return new Set(Array.from(serializedTheme.matchAll(/var\((--(?!cm-)[\w-]+)\)/g), (match) => match[1]));
}

describe('HackMD preview widget theme', () => {
  it('paints editor selections as a translucent tint so the text keeps its color', () => {
    const selection = editorChromeTheme['&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionLayer .cm-selectionBackground'];
    expect(selection).toEqual({ backgroundColor: EDITOR_SELECTION_BACKGROUND });
    expect(editorChromeTheme['.cm-content ::selection, .cm-content::selection']).toEqual({ color: 'currentcolor' });
    expect(EDITOR_SELECTION_BACKGROUND).toBe('color-mix(in srgb, var(--primary-default) 24%, transparent)');
  });

  it('centers editor text in a readable column measured in the editor font', () => {
    // In em, so the measure follows the editor font size for a proportional or monospace face.
    expect(EDITOR_LINE_WIDTH).toMatch(/em$/);
    expect(editorChromeTheme['.cm-content']).toMatchObject({
      padding: '24px clamp(20px, 6%, 48px) 36vh',
      width: `min(100%, calc(${EDITOR_LINE_WIDTH} + 2 * clamp(20px, 6%, 48px)))`,
      maxWidth: `calc(${EDITOR_LINE_WIDTH} + 2 * clamp(20px, 6%, 48px))`,
      marginInline: 'auto',
      boxSizing: 'border-box',
    });
  });

  it('turns off font ligatures, so markdown like ::: and == shows every character', () => {
    expect(editorChromeTheme['.cm-content']).toHaveProperty('fontVariantLigatures', 'none');
  });

  it('keeps UI chrome and editor content font sizes on separate semantic tokens', () => {
    expect(editorChromeTheme['&']).toHaveProperty('fontSize', 'var(--font-size-ui)');
    expect(editorChromeTheme['.cm-scroller']).toHaveProperty('fontSize', 'var(--font-size-editor)');
    expect(searchPanelTheme['.cm-panel.cm-vim-panel, .cm-panel.cm-hx-status-panel, .cm-panel.cm-hx-command-panel, .cm-panel.cm-kakoune-status-panel'])
      .toMatchObject({
        fontFamily: 'var(--font-mono)',
        minHeight: '32px',
      });
    expect(searchPanelTheme['.cm-hackdesk-search-input']).toMatchObject({
      fontFamily: 'var(--font-sans)',
      height: '26px',
    });
  });

  it('floats find over the note as a compact card instead of a bar that pushes it down', () => {
    expect(searchPanelTheme['.cm-panel.cm-search.cm-hackdesk-search-panel']).toMatchObject({
      position: 'absolute',
      top: '10px',
      right: '16px',
      border: '1px solid var(--border-default)',
      borderRadius: '6px',
    });
    expect(searchPanelTheme['.cm-panel.cm-search.cm-hackdesk-search-panel:focus-within'].borderColor).toBe('var(--focus-ring)');
  });

  it('aligns editor chrome controls with shared component states', () => {
    // Inside the card, the field and buttons are borderless like the app's ghost controls.
    expect(searchPanelTheme['.cm-hackdesk-search-input']).toMatchObject({
      border: '1px solid transparent',
      backgroundColor: 'transparent',
    });
    expect(searchPanelTheme['.cm-hackdesk-search-button']).toMatchObject({
      width: '26px',
      height: '26px',
      border: '1px solid transparent',
      backgroundColor: 'transparent',
    });
    expect(searchPanelTheme['.cm-hackdesk-search-button:hover']).toHaveProperty(
      'backgroundColor',
      'var(--element-bg-hover)',
    );
    expect(searchPanelTheme['.cm-hackdesk-search-button:active']).toHaveProperty(
      'backgroundColor',
      'var(--background-selected)',
    );
    expect(searchPanelTheme['.cm-hackdesk-search-button:focus-visible'].boxShadow)
      .toContain('var(--focus-ring)');
  });

  it('overrides modal editor inputs and popups with semantic surfaces', () => {
    expect(searchPanelTheme['.cm-hx-command-input']).toMatchObject({
      height: '26px',
      border: '1px solid var(--border-default)',
      borderRadius: '6px',
      backgroundColor: 'var(--background-default)',
    });
    expect(searchPanelTheme['.cm-panel.cm-vim-panel input']).toMatchObject({
      height: '26px',
      fontFamily: 'var(--font-mono)',
      backgroundColor: 'var(--background-default)',
    });
    expect(searchPanelTheme['.cm-hx-command-popup']).toMatchObject({
      border: '1px solid var(--border-default)',
      borderRadius: '6px',
      backgroundColor: 'var(--background-default)',
    });
    expect(searchPanelTheme['.cm-hx-command-help']).toMatchObject({
      borderBottom: '1px solid var(--border-default)',
      backgroundColor: 'var(--background-muted)',
    });
  });

  it('lays out Helix completions above the status line instead of over it (#423)', () => {
    expect(searchPanelTheme['.cm-panels.cm-panels-bottom']).toMatchObject({ display: 'flex', flexDirection: 'column' });
    // The command panel dissolves so its prompt row and completions are rows of the panels column.
    expect(searchPanelTheme['.cm-panel.cm-hx-command-panel']).toHaveProperty('display', 'contents');
    expect(searchPanelTheme['.cm-hx-command-popup-wrapper']).toHaveProperty('order', '-1');
    // The package positions the popup absolutely with inline offsets; static flows it instead.
    expect(searchPanelTheme['.cm-hx-command-popup-wrapper > .cm-hx-command-popup'])
      .toHaveProperty('position', 'static !important');
    // The prompt row has room around its input.
    expect(searchPanelTheme['.cm-hx-command-panel-flex']).toMatchObject({ alignItems: 'center', padding: '4px 16px 6px' });
  });

  it('gives the Vim prompt room around its input', () => {
    expect(searchPanelTheme['.cm-panel.cm-vim-panel:has(input)']).toHaveProperty('padding', '4px 16px 6px');
    expect(searchPanelTheme['.cm-panel.cm-vim-panel span:has(> input)']).toHaveProperty('alignItems', 'center');
  });

  it('keeps Helix pending keys out of the command panel (#423)', () => {
    expect(searchPanelTheme['.cm-hx-command-panel-flex > span:last-child']).toHaveProperty('display', 'none');
    expect(searchPanelTheme['.cm-panel.cm-hx-command-panel:has(.cm-hx-command-panel-flex > span:first-child[style*="visibility: hidden"])'])
      .toHaveProperty('display', 'none');
    expect(searchPanelTheme['.cm-hackdesk-hx-pending']).toHaveProperty('marginLeft', 'auto');
  });

  it('keeps rich block widget spacing inside the measured border box', () => {
    expect(widgetTheme['.cm-hackmd-table']).not.toHaveProperty('margin');
    // A <figure> has a browser default margin, so the image preview must zero it rather than omit it.
    expect(widgetTheme['.cm-hackmd-image-preview']).toHaveProperty('margin', '0');
    expect(widgetTheme['.cm-hackmd-rich-block']).not.toHaveProperty('margin');

    expect(widgetTheme['.cm-hackmd-table']).toHaveProperty('padding');
    expect(widgetTheme['.cm-hackmd-image-preview']).toHaveProperty('padding');
    expect(widgetTheme['.cm-hackmd-rich-render-body']).toHaveProperty('padding');
  });

  it('reserves a stable pending shell for async rich previews', () => {
    expect(widgetTheme['.cm-hackmd-rich-render-pending']).toMatchObject({
      minHeight: '7rem',
      fontFamily: 'var(--font-sans)',
    });
    expect(widgetTheme['.cm-hackmd-rich-math-inline-pending']).toMatchObject({
      minWidth: '2.5rem',
      fontFamily: 'var(--font-sans)',
    });
    expect(widgetTheme['.cm-hackmd-rich-icon-pending']).toMatchObject({
      width: '1.25em',
      fontFamily: 'var(--font-sans)',
    });
  });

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

  it('uses semantic status tokens for alert blocks and headings', () => {
    expect(codeAndBlockTheme['.cm-hackmd-alert-block-note'].borderLeftColor)
      .toBe('var(--link-text-default)');
    expect(codeAndBlockTheme['.cm-hackmd-alert-block-tip'].borderLeftColor)
      .toBe('var(--success-default)');
    expect(codeAndBlockTheme['.cm-hackmd-alert-block-warning'].borderLeftColor)
      .toBe('var(--warning-default)');
    expect(codeAndBlockTheme['.cm-hackmd-alert-block-caution'].borderLeftColor)
      .toBe('var(--destructive-default)');
    expect(inlineMarksTheme['.cm-hackmd-alert-heading-important'].color)
      .toBe('var(--primary-default)');
  });

  it('draws block edges with borders, never inset shadows on rounded lines', () => {
    // An inset box-shadow on a line with border-radius bleeds a hairline across each line edge.
    for (const [selector, style] of Object.entries(codeAndBlockTheme)) {
      if (!/alert-block|container-block|table-block|blockquote-meta/.test(selector)) continue;
      expect(String((style as { boxShadow?: string }).boxShadow ?? ''), selector).not.toContain('inset');
    }
  });

  it('draws containers and math delimiters without an edge bar', () => {
    // A bar beside a rounded tinted panel reads as a stray stroke.
    for (const [selector, style] of Object.entries(codeAndBlockTheme)) {
      if (!/container-block|math-block-line/.test(selector)) continue;
      expect(style, selector).not.toHaveProperty('borderLeft');
      expect(style, selector).not.toHaveProperty('borderLeftColor');
    }
    expect(codeAndBlockTheme['.cm-hackmd-math-block-line']).toEqual({ color: 'var(--text-subtle)' });
  });

  it('does not retain obsolete aliases or fixed light and dark alert colors', () => {
    const serializedTheme = JSON.stringify(editorThemeSections);

    expect(serializedTheme).not.toMatch(/--(?:border-strong|background-hover|text-muted|hackmd-alert)/);
    expect(serializedTheme).not.toMatch(/#[\da-f]{3,8}/i);
    expect(serializedTheme).not.toMatch(/\bblack\b/i);
  });

  it('uses the semantic focus ring token for editor focus affordances', () => {
    const serializedTheme = JSON.stringify(editorThemeSections);

    expect(serializedTheme).toContain('var(--focus-ring)');
  });

  it('styles transient reveal highlights with semantic tokens', () => {
    expect(searchPanelTheme['.cm-hackmd-initial-reveal-match']).toMatchObject({
      backgroundColor: 'color-mix(in oklch, var(--primary-default) 34%, transparent)',
    });
    expect(searchPanelTheme['.cm-hackmd-initial-reveal-match'].boxShadow)
      .toContain('var(--focus-ring)');
  });

  it('uses low-noise external link affordances for editor and table links', () => {
    expect(inlineMarksTheme['.cm-hackmd-link-open'])
      .toHaveProperty('cursor', 'pointer');
    expect(inlineMarksTheme['.cm-hackmd-link-open']).toMatchObject({
      color: 'var(--icon-subtle)',
      fontSize: '0.95em',
    });
    expect(inlineMarksTheme['.cm-hackmd-link-open::before']).toMatchObject({
      content: '"↗"',
    });
    expect(inlineMarksTheme['.cm-hackmd-link-open:hover'])
      .toHaveProperty('color', 'var(--link-text-default)');
  });

  it('uses fixed list marker alcoves for stable hanging indents', () => {
    expect(inlineMarksTheme['.cm-hackmd-list-marker']).toMatchObject({
      display: 'inline-block',
      width: '0.9em',
      marginRight: '0.3em',
      textAlign: 'right',
    });
    expect(inlineMarksTheme['.cm-hackmd-ordered-list-marker']).toMatchObject({
      textAlign: 'right',
    });
    expect(inlineMarksTheme['.cm-hackmd-task-checkbox']).toMatchObject({
      width: '0.9em',
      margin: '0 0.3em 0 0',
    });
  });

  it('keeps code blocks highlighted without selection-like token backgrounds', () => {
    expect(codeAndBlockTheme['.cm-hackmd-fenced-code']).toMatchObject({
      backgroundColor: 'var(--cm-code-panel)',
      color: 'var(--text-default)',
    });
    // Panels start from the block surface (muted in light, lifted in dark) and lean toward the
    // accent; mixing in text colour turned light mode a muddy grey.
    expect(BLOCK_SURFACES.light).toBe('var(--background-muted)');
    expect(BLOCK_SURFACES.dark).toContain('var(--text-default)');
    for (const mode of ['light', 'dark'] as const) {
      expect(CODE_PANEL_BACKGROUNDS[mode]).toContain('var(--cm-block-surface)');
      expect(CODE_PANEL_BACKGROUNDS[mode]).toContain('var(--primary-default)');
      expect(CODE_PANEL_BACKGROUNDS[mode]).not.toContain('var(--text-default)');
    }
    // One flat panel: no accent stripe, whose per-line shadow shows a seam at every line edge.
    expect(codeAndBlockTheme['.cm-hackmd-fenced-code']).not.toHaveProperty('boxShadow');
    expect(codeAndBlockTheme['.cm-hackmd-indented-code']).not.toHaveProperty('boxShadow');
    expect(codeAndBlockTheme['.cm-hackmd-fenced-code:not(.cm-hackmd-code-footer, .cm-hackmd-code-last), .cm-hackmd-indented-code'].boxShadow)
      .not.toContain('inset');
    expect(codeAndBlockTheme['.cm-hackmd-fenced-code'].backgroundColor)
      .not.toContain('var(--background-selected)');
    expect(inlineMarksTheme['.cm-hackmd-inline-code']).toHaveProperty('backgroundColor', 'var(--primary-soft)');
  });

  it('styles table cell inline markdown without selection-like backgrounds', () => {
    expect(widgetTheme['.cm-hackmd-table-cell-mark']).toMatchObject({
      position: 'absolute',
      clipPath: 'inset(50%)',
    });
    expect(widgetTheme['.cm-hackmd-table-cell-strong']).toHaveProperty('fontWeight', '700');
    expect(widgetTheme['.cm-hackmd-table-cell-em']).toHaveProperty('fontStyle', 'italic');
    expect(widgetTheme['.cm-hackmd-table-cell-inline-code']).toHaveProperty('backgroundColor', 'var(--primary-soft)');
    expect(widgetTheme['.cm-hackmd-table-cell-link']).toHaveProperty('color', 'var(--link-text-default)');
    expect(JSON.stringify(widgetTheme['.cm-hackmd-table-cell-link'])).not.toContain('var(--background-selected)');
  });
});
