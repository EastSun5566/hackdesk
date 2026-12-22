// Loaded as text: the remote font imports some themes have would fail the whole stylesheet here.
export const THEME_STYLES = {
  black: () => import('reveal.js/theme/black.css?inline'),
  white: () => import('reveal.js/theme/white.css?inline'),
  league: () => import('reveal.js/theme/league.css?inline'),
  beige: () => import('reveal.js/theme/beige.css?inline'),
  sky: () => import('reveal.js/theme/sky.css?inline'),
  night: () => import('reveal.js/theme/night.css?inline'),
  serif: () => import('reveal.js/theme/serif.css?inline'),
  simple: () => import('reveal.js/theme/simple.css?inline'),
  solarized: () => import('reveal.js/theme/solarized.css?inline'),
  blood: () => import('reveal.js/theme/blood.css?inline'),
  moon: () => import('reveal.js/theme/moon.css?inline'),
  dracula: () => import('reveal.js/theme/dracula.css?inline'),
  'black-contrast': () => import('reveal.js/theme/black-contrast.css?inline'),
  'white-contrast': () => import('reveal.js/theme/white-contrast.css?inline'),
} satisfies Record<string, () => Promise<{ default: string }>>;

export type SlideTheme = keyof typeof THEME_STYLES;

export function isSlideTheme(name: unknown): name is SlideTheme {
  return typeof name === 'string' && Object.hasOwn(THEME_STYLES, name);
}

/** A theme's CSS, without `@import`s of web fonts, which the app does not load; it falls back to system fonts. */
export async function loadThemeStyle(theme: SlideTheme) {
  const { default: css } = await THEME_STYLES[theme]();
  return css.replace(/@import\s*(?:url\()?\s*["']?https?:[^;]*;/g, '');
}
