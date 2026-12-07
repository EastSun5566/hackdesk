import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  buildThemeStyleText,
  CJK_FALLBACK_FAMILIES,
  getCjkFallbackFamilies,
  defaultThemeTypography,
  HACKDESK_THEME_PRESETS,
  isSafeFontStack,
  MONO_FONT_STACK,
  normalizeThemeSeed,
  normalizeThemeTypography,
  parseStoredThemeSeed,
  resolveHackDeskTheme,
  serializeThemeSeed,
  withBundledFaces,
  withCjkFallback,
} from './themes';

function hexToRgb(hex: string) {
  const normalized = hex.slice(1);
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

function luminance(hex: string) {
  const { r, g, b } = hexToRgb(hex);
  const lift = (value: number) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * lift(r) + 0.7152 * lift(g) + 0.0722 * lift(b);
}

function contrastRatio(a: string, b: string) {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function expectContrast(
  foreground: string,
  background: string,
  minimum: number,
  label: string,
) {
  expect(foreground, `${label} should be a hex color`).toMatch(/^#[\da-f]{6}$/i);
  expect(background, `${label} background should be a hex color`).toMatch(/^#[\da-f]{6}$/i);
  expect(contrastRatio(foreground, background), label).toBeGreaterThanOrEqual(minimum);
}

function mixHex(base: string, overlay: string, amount: number) {
  const from = hexToRgb(base);
  const to = hexToRgb(overlay);
  return `#${(['r', 'g', 'b'] as const).map((channel) => Math.round(
    from[channel] * (1 - amount) + to[channel] * amount,
  ).toString(16).padStart(2, '0')).join('')}`;
}

function paintedSurface(color: string, background: string) {
  if (color.startsWith('#')) return color;
  const [r, g, b, opacity] = color.match(/[\d.]+/g)!.map(Number);
  const base = hexToRgb(background);
  return `#${[r, g, b].map((channel, index) => Math.round(
    channel * opacity + [base.r, base.g, base.b][index] * (1 - opacity),
  ).toString(16).padStart(2, '0')).join('')}`;
}

describe('HackDesk themes', () => {
  for (const preset of HACKDESK_THEME_PRESETS) {
    for (const mode of ['light', 'dark'] as const) {
      it(`keeps palette text readable on normal and selected ${preset.id} ${mode} surfaces`, () => {
        for (const customSeed of [undefined, { primary: '#FFFFFF' }, { primary: '#000000' }, { neutral: '#123ABC', primary: '#EEDD00' }]) {
          const theme = resolveHackDeskTheme({ presetId: preset.id, mode, customSeed });
          const background = theme['--background-default'];
          // The palette paints its keyboard cursor with the menu highlight.
          const selected = paintedSurface(theme['--element-bg-hover'], background);
          for (const token of ['--command-item-title', '--command-item-meta', '--command-placeholder', '--command-item-match']) {
            expectContrast(theme[token], background, 4.5, token);
          }
          for (const token of ['--command-selected-title', '--command-selected-meta', '--command-selected-match']) {
            expectContrast(theme[token], selected, 4.5, token);
          }
        }
      });
    }
  }

  it('draws quiet dividers with more of the border in light mode, where they read fainter', () => {
    const subtle = (mode: 'light' | 'dark') => resolveHackDeskTheme({ presetId: 'hackmd-neo', mode })['--border-subtle'];
    expect(subtle('light')).toBe('color-mix(in srgb, var(--border-default) 80%, var(--background-default))');
    expect(subtle('dark')).toBe('color-mix(in srgb, var(--border-default) 55%, var(--background-default))');
  });

  it('uses HackMD Neo tokens for light and dark modes', () => {
    const light = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'dark' });

    expect(light['--background-default']).toBe('#FDFDFD');
    expect(light['--text-default']).toBe('#3F3F46');
    expect(light['--text-subtle']).toBe('#696972');
    expect(light['--primary-default']).toBe('#564DFF');
    expect(light['--primary-foreground']).toBe('#FFFFFF');
    expect(light['--primary-solid']).toBe('#564DFF');
    expect(light['--primary-solid-foreground']).toBe('#FFFFFF');
    expect(dark['--background-default']).toBe('#27272A');
    expect(dark['--text-default']).toBe('#D4D4D8');
    expect(dark['--text-subtle']).toBe('#A1A1AA');
    expect(dark['--primary-default']).toBe('#9894F9');
    expect(dark['--primary-foreground']).toBe('#18181B');
    // Fills stay saturated with white text while the accent lightens for text.
    expect(dark['--primary-solid']).toBe('#5E56FE');
    expect(dark['--primary-solid-hover']).toBe('#665FFE');
    expect(dark['--primary-solid-foreground']).toBe('#FFFFFF');
  });

  it('keeps HackMD Neo subtle text and code readable on muted and code surfaces', () => {
    for (const mode of ['light', 'dark'] as const) {
      const theme = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode });
      expectContrast(theme['--text-subtle'], theme['--background-muted'], 4.5, `${mode} subtle text on muted`);
      expect(contrastRatio(theme['--text-subtle'], theme['--background-default']))
        .toBeLessThan(contrastRatio(theme['--text-default'], theme['--background-default']));
      // Fenced code paints the muted surface mixed with 8% of the text color.
      const code = mixHex(theme['--background-muted'], theme['--text-default'], 0.08);
      for (const token of Object.keys(theme).filter((name) => name.startsWith('--code-'))) {
        expectContrast(theme[token], code, token === '--code-comment' ? 3 : 4.5, `${mode} ${token}`);
      }
    }
  });

  it('lets a custom Neutral seed drive surfaces on every preset', () => {
    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const label = `${preset.id} ${mode}`;
        const base = resolveHackDeskTheme({ presetId: preset.id, mode });
        const theme = resolveHackDeskTheme({ presetId: preset.id, mode, customSeed: { neutral: '#6B7280' } });

        expect(theme['--background-default'], label).not.toBe(base['--background-default']);
        // The dialog scrim follows the seed like the other surfaces.
        expect(theme['--background-overlay'], label).toBe(mode === 'dark' ? 'rgb(0 0 0 / 0.5)' : 'rgb(0 0 0 / 0.3)');
        // Accent and syntax colors stay the preset's.
        expect(theme['--code-keyword'], label).toBe(base['--code-keyword']);
        expectContrast(theme['--text-default'], theme['--background-default'], 4.5, `${label} text`);
        expectContrast(theme['--text-subtle'], theme['--background-default'], 4.5, `${label} subtle text`);
        expect(contrastRatio(theme['--text-default'], theme['--background-default']))
          .toBeGreaterThan(contrastRatio(theme['--text-subtle'], theme['--background-default']));
        expect(contrastRatio(theme['--icon-default'], theme['--background-default']))
          .toBeGreaterThan(contrastRatio(theme['--icon-subtle'], theme['--background-default']));
      }
    }
  });

  it('uses valid custom seed colors and ignores invalid values', () => {
    const seed = normalizeThemeSeed({
      primary: '#123abc',
      neutral: 'not-a-color',
      destructive: '#FF0000',
    });
    const theme = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light', customSeed: seed });

    expect(theme['--primary-default']).toBe('#123ABC');
    expect(theme['--destructive-default']).toBe('#FF0000');
    expect(theme['--background-default']).toMatch(/^#/);
  });

  it('round-trips persisted seeds safely', () => {
    const serialized = serializeThemeSeed({
      primary: '#5d54e8',
      warning: '#bad-value',
    });

    expect(parseStoredThemeSeed(serialized)).toEqual({ primary: '#5D54E8' });
    expect(parseStoredThemeSeed('not json')).toEqual({});
  });

  it('builds CSS for the resolved mode and preset', () => {
    const theme = resolveHackDeskTheme({ presetId: 'noctis', mode: 'dark' });
    const css = buildThemeStyleText(theme, 'dark', 'noctis');

    expect(css).toContain('color-scheme: dark');
    expect(css).toContain('--background-default:');
    expect(css).toContain('--font-system:');
    expect(css).toContain('--code-keyword:');
    expect(css).toContain('--focus-ring:');
    expect(css).toContain('--scrollbar-thumb:');
    expect(css).toContain('--scrollbar-track:');
    expect(css).toContain('--selection-background:');
    expect(css).toContain('--selection-foreground:');
    expect(css).toContain(':root[data-theme-preset="noctis"]');
  });

  it('keeps text on accent and selected surfaces readable for every preset and mode', () => {
    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const theme = resolveHackDeskTheme({ presetId: preset.id, mode });
        const label = `${preset.id} ${mode}`;
        const background = theme['--background-default'];

        expectContrast(theme['--primary-foreground'], theme['--primary-default'], 4.5, `${label} primary foreground`);
        expectContrast(theme['--primary-solid-foreground'], theme['--primary-solid'], 4.5, `${label} primary solid foreground`);
        expectContrast(theme['--primary-solid'], theme['--background-default'], 3, `${label} primary solid`);
        expectContrast(theme['--selection-foreground'], theme['--selection-background'], 4.5, `${label} selection foreground`);
        // The editor paints selections as 24% of the primary color behind the text.
        const editorSelection = mixHex(background, theme['--primary-default'], 0.24);
        expectContrast(theme['--text-default'], editorSelection, preset.id === 'hackmd-neo' ? 4.5 : 3, `${label} text on editor selection`);
      }
    }
  });

  it('gives solid warning and danger buttons a readable label and a hover shade', () => {
    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const theme = resolveHackDeskTheme({ presetId: preset.id, mode });
        const label = `${preset.id} ${mode}`;

        expectContrast(theme['--warning-foreground'], theme['--warning-default'], 4.5, `${label} warning foreground`);
        expect(theme['--destructive-hover'], `${label} destructive hover`).toMatch(/^#[\da-f]{6}$/i);
        expect(theme['--destructive-hover']).not.toBe(theme['--destructive-default']);
      }
    }
  });

  it('gives diagrams eight distinct series colors that labels in the background color read on', () => {
    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        // Pele draws pie percentages and branch names in the page background on the series fill.
        for (const customSeed of [{}, { neutral: mode === 'dark' ? '#8899AA' : '#445566' }]) {
          const theme = resolveHackDeskTheme({ presetId: preset.id, mode, customSeed });
          const label = `${preset.id} ${mode}${'neutral' in customSeed ? ' custom neutral' : ''}`;
          const series = Array.from({ length: 8 }, (_, index) => theme[`--chart-series-${index + 1}`]);

          series.forEach((color, index) => expectContrast(color, theme['--background-default'], 4.5, `${label} series ${index + 1}`));
          expect(new Set(series).size, `${label} distinct series`).toBe(8);
        }
        // The presets' own colors pass as written, so the resolver doesn't shift their hues.
        const theme = resolveHackDeskTheme({ presetId: preset.id, mode });
        expect(Array.from({ length: 8 }, (_, index) => theme[`--chart-series-${index + 1}`])).toEqual(preset.chartSeries[mode]);
      }
    }
  });

  it('resolves contrast-safe native surface tokens for every preset and mode', () => {
    for (const preset of HACKDESK_THEME_PRESETS) {
      for (const mode of ['light', 'dark'] as const) {
        const theme = resolveHackDeskTheme({ presetId: preset.id, mode });

        expectContrast(theme['--text-default'], theme['--background-default'], 4.5, `${preset.id} ${mode} text`);
        expectContrast(theme['--text-subtle'], theme['--background-default'], 4.5, `${preset.id} ${mode} subtle text`);
        expectContrast(theme['--primary-default'], theme['--background-default'], 3, `${preset.id} ${mode} primary`);
        expectContrast(theme['--primary-solid'], theme['--background-default'], 3, `${preset.id} ${mode} primary solid`);
        expectContrast(theme['--primary-solid-hover'], theme['--background-default'], 3, `${preset.id} ${mode} primary solid hover`);
        expectContrast(theme['--focus-ring'], theme['--background-default'], 3, `${preset.id} ${mode} focus`);
        expectContrast(theme['--border-bold'], theme['--background-default'], 3, `${preset.id} ${mode} border`);
        expectContrast(theme['--selection-background'], theme['--background-default'], 3, `${preset.id} ${mode} selection`);
        expectContrast(theme['--scrollbar-thumb'], theme['--scrollbar-track'], 3, `${preset.id} ${mode} scrollbar`);
      }
    }
  });

  it('resolves Catppuccin Latte and Mocha palette tokens', () => {
    const light = resolveHackDeskTheme({ presetId: 'catppuccin', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'catppuccin', mode: 'dark' });

    expect(light['--background-default']).toBe('#EFF1F5');
    expect(light['--primary-default']).toBe('#8839EF');
    expect(light['--code-keyword']).toBe('#8839EF');
    expect(dark['--background-default']).toBe('#1E1E2E');
    expect(dark['--primary-default']).toBe('#CBA6F7');
    expect(dark['--code-string']).toBe('#A6E3A1');
  });

  it('keeps the Solarized preset id while resolving official light and dark surfaces', () => {
    const light = resolveHackDeskTheme({ presetId: 'solarized', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'solarized', mode: 'dark' });

    expect(light['--background-default']).toBe('#FDF6E3');
    expectContrast(light['--text-default'], light['--background-default'], 4.5, 'solarized light text');
    expect(dark['--background-default']).toBe('#002B36');
    expectContrast(dark['--text-default'], dark['--background-default'], 4.5, 'solarized dark text');
  });

  it('resolves Dracula Alucard and Classic palette tokens', () => {
    const light = resolveHackDeskTheme({ presetId: 'dracula', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'dracula', mode: 'dark' });

    expect(light['--background-default']).toBe('#FFFBEB');
    expect(light['--text-default']).toBe('#1F1F1F');
    expectContrast(light['--primary-default'], light['--background-default'], 3, 'dracula light primary');
    expect(light['--code-keyword']).toBe('#A3144D');
    expect(dark['--background-default']).toBe('#282A36');
    expect(dark['--text-default']).toBe('#F8F8F2');
    expect(dark['--code-string']).toBe('#50FA7B');
  });

  it('resolves Noctis Lux and Noctis palette tokens', () => {
    const light = resolveHackDeskTheme({ presetId: 'noctis', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'noctis', mode: 'dark' });

    expect(light['--background-default']).toBe('#FEF8EC');
    expect(light['--text-default']).toBe('#005661');
    expect(light['--primary-default']).toBe('#0099AD');
    expect(light['--code-keyword']).toBe('#FF5792');
    expect(light['--code-string']).toBe('#00B368');
    expect(dark['--background-default']).toBe('#052529');
    expect(dark['--text-default']).toBe('#B2CACD');
    expect(dark['--primary-default']).toBe('#40D4E7');
    expect(dark['--code-keyword']).toBe('#DF769B');
    expect(dark['--code-string']).toBe('#49E9A6');
  });

  it('resolves Gruvbox Light and Dark palette tokens', () => {
    const light = resolveHackDeskTheme({ presetId: 'gruvbox', mode: 'light' });
    const dark = resolveHackDeskTheme({ presetId: 'gruvbox', mode: 'dark' });

    expect(light['--background-default']).toBe('#FBF1C7');
    expect(light['--text-default']).toBe('#3C3836');
    expect(light['--primary-default']).toBe('#458588');
    expect(light['--code-string']).toBe('#98971A');
    expect(dark['--background-default']).toBe('#282828');
    expect(dark['--text-default']).toBe('#EBDBB2');
    expect(dark['--primary-default']).toBe('#83A598');
    expect(dark['--code-number']).toBe('#FE8019');
  });

  it('keeps full palette base surfaces when custom seeds override accent tokens', () => {
    const theme = resolveHackDeskTheme({
      presetId: 'gruvbox',
      mode: 'dark',
      customSeed: { primary: '#A8A2FF' },
    });

    expect(theme['--background-default']).toBe('#282828');
    expect(theme['--text-default']).toBe('#EBDBB2');
    expect(theme['--primary-default']).toBe('#A8A2FF');
    expectContrast(theme['--focus-ring'], theme['--background-default'], 3, 'custom seed focus ring');
    expectContrast(theme['--selection-background'], theme['--background-default'], 3, 'custom seed selection');
  });

  it('contrast-adjusts low-contrast custom primary seeds for focus and selection', () => {
    const theme = resolveHackDeskTheme({
      presetId: 'gruvbox',
      mode: 'dark',
      customSeed: { primary: '#123ABC' },
    });

    expect(theme['--primary-default']).not.toBe('#123ABC');
    expectContrast(theme['--primary-default'], theme['--background-default'], 3, 'adjusted custom primary');
    expectContrast(theme['--focus-ring'], theme['--background-default'], 3, 'adjusted custom focus');
    expectContrast(theme['--selection-background'], theme['--background-default'], 3, 'adjusted custom selection');
  });

  it('draws text with grayscale smoothing unless the preference turns it off', () => {
    expect(resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light' })['--font-smoothing']).toBe('antialiased');
    const typography = normalizeThemeTypography({ ...defaultThemeTypography, fontSmoothing: 'auto' });
    expect(resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light', typography })['--font-smoothing']).toBe('auto');
    expect(normalizeThemeTypography({ ...defaultThemeTypography, fontSmoothing: 'bogus' }).fontSmoothing).toBe('antialiased');
  });

  it('adds CJK faces after the system UI font and before the first generic family, once', () => {
    // The system UI font draws Latin when the first choice is missing; CJK still reaches the CJK faces.
    expect(withCjkFallback('Inter, system-ui, sans-serif', [])).toBe(`Inter, system-ui, ${CJK_FALLBACK_FAMILIES.join(', ')}, sans-serif`);
    expect(withCjkFallback('"Avenir Next"', [])).toBe(`"Avenir Next", ${CJK_FALLBACK_FAMILIES.join(', ')}`);
    expect(withCjkFallback('Inter, "PingFang SC", sans-serif', [])).toBe('Inter, "PingFang SC", sans-serif');
  });

  it('orders CJK faces by the preferred languages, as native apps do', () => {
    expect(getCjkFallbackFamilies(['ja', 'ja-TW', 'en-TW', 'zh-Hant-TW']).slice(0, 2)).toEqual(['"Hiragino Sans"', '"PingFang TC"']);
    expect(getCjkFallbackFamilies(['zh-Hans-CN', 'en'])[0]).toBe('"PingFang SC"');
    expect(getCjkFallbackFamilies(['zh-HK'])[0]).toBe('"PingFang HK"');
    expect(getCjkFallbackFamilies(['en-US'])).toEqual(CJK_FALLBACK_FAMILIES);
  });

  it('uses the bundled faces first, also for stacks saved before they shipped', () => {
    expect(withBundledFaces('Inter, system-ui, sans-serif')).toBe('"Inter Variable", Inter, system-ui, sans-serif');
    expect(withBundledFaces('"Source Code Pro", ui-monospace, monospace')).toBe('"Source Code Pro Variable", "Source Code Pro", ui-monospace, monospace');
    expect(withBundledFaces('"FiraCode Nerd Font Mono"')).toBe('"FiraCode Nerd Font Mono"');
    const theme = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light', typography: defaultThemeTypography });
    expect(theme['--font-editor']).toMatch(/^"Inter Variable", Inter, /);
    expect(theme['--font-mono']).toMatch(/^"Source Code Pro Variable", "Source Code Pro", /);
  });

  it('keeps code in a monospace face if the bundled one cannot load', () => {
    const families = withCjkFallback(withBundledFaces(MONO_FONT_STACK), []).split(', ');
    const firstCjk = families.indexOf(CJK_FALLBACK_FAMILIES[0]!);
    // A CJK face before these would draw Latin code in proportional glyphs.
    for (const face of ['Menlo', 'Consolas', '"DejaVu Sans Mono"', '"Noto Sans Mono"']) {
      expect(families.indexOf(face), face).toBeGreaterThan(-1);
      expect(families.indexOf(face), face).toBeLessThan(firstCjk);
    }
  });

  it('starts with the same stacks in the stylesheet as the default theme resolves', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    expect(css).toContain(`--font-system: ${withCjkFallback(withBundledFaces(defaultThemeTypography.uiFontStack), [])};`);
    expect(css).toContain(`--font-mono: ${withCjkFallback(withBundledFaces(MONO_FONT_STACK), [])};`);
  });

  it('resolves safe font stacks directly', () => {
    const typography = normalizeThemeTypography({
      uiFontStack: 'system-ui, sans-serif',
      editorFontStack: '"JetBrains Mono", ui-monospace, monospace',
      uiFontSize: 16,
      editorFontSize: 20,
    });
    const theme = resolveHackDeskTheme({ presetId: 'hackmd-neo', mode: 'light', typography });

    expect(theme['--font-system']).toContain('system-ui');
    expect(theme['--font-sans']).toBe(theme['--font-system']);
    // CJK faces come before the generic families, which would pick a locale font (Osaka-Mono for
    // a Japanese-first Mac) for Chinese text.
    expect(theme['--font-editor']).toBe(`"JetBrains Mono", ${getCjkFallbackFamilies().join(', ')}, ui-monospace, monospace`);
    // Code keeps a monospace face whatever face the editor prose uses.
    expect(theme['--font-mono']).toContain('monospace');
    expect(theme['--font-size-ui']).toBe('1rem');
    expect(theme['--font-size-editor']).toBe('1.25rem');
    expect(theme['--text-sm']).toBe('var(--font-size-ui)');
    expect(theme['--text-xs']).toContain('var(--font-size-ui)');
    expect(theme['--text-base']).toContain('var(--font-size-ui)');
    expect(normalizeThemeTypography({}).uiFontStack).toEqual(defaultThemeTypography.uiFontStack);
    expect(normalizeThemeTypography({ uiFontSize: 11, editorFontSize: 33 })).toMatchObject({
      uiFontSize: defaultThemeTypography.uiFontSize,
      editorFontSize: defaultThemeTypography.editorFontSize,
    });
    expect(isSafeFontStack('Inter; color: red')).toBe(false);
  });
});
