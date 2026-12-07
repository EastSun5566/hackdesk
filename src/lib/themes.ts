export type ThemeMode = 'dark' | 'light' | 'system';

export type ResolvedThemeMode = Exclude<ThemeMode, 'system'>;

export type ThemePresetId = 'hackmd-neo' | 'solarized' | 'catppuccin' | 'dracula' | 'gruvbox' | 'noctis';

/** `antialiased` draws text in grayscale with thin stems, as native macOS apps do; `auto` keeps
 *  Chromium's default, which thickens stems slightly. */
export type FontSmoothing = 'antialiased' | 'auto';

export type ThemeTypography = {
  uiFontStack: string;
  editorFontStack: string;
  uiFontSize: number;
  editorFontSize: number;
  fontSmoothing: FontSmoothing;
};

export type ThemeSeed = {
  neutral: string;
  primary: string;
  success: string;
  warning: string;
  destructive: string;
};

export type ResolvedHackDeskTheme = Record<string, string>;

type ThemeTokenOverrides = Partial<ResolvedHackDeskTheme>;

/** Eight chart colors, in the order Mermaid assigns them to pie slices, branches and other series. */
type ChartSeries = readonly [string, string, string, string, string, string, string, string];

export type ThemePreset = {
  id: ThemePresetId;
  name: string;
  description: string;
  light: ThemeSeed;
  dark: ThemeSeed;
  tokens?: Partial<Record<ResolvedThemeMode, ThemeTokenOverrides>>;
  /** The preset's own accent hues, each at 4.5:1 or more against its background: diagrams draw
   *  their labels (pie percentages, branch names) in the background color on top of these. */
  chartSeries: Record<ResolvedThemeMode, ChartSeries>;
};

export const THEME_STYLE_ID = 'hackdesk-theme';
export const THEME_PRELOAD_STYLE_ID = 'hackdesk-theme-preload';

export const THEME_STORAGE_KEYS = {
  mode: 'theme-mode',
  legacyMode: 'theme',
  presetId: 'theme-preset-id',
  customSeed: 'theme-custom-seed',
  typography: 'theme-typography',
  cachedCss: 'hackdesk-theme-css',
} as const;

const HEX_COLOR_RE = /^#[\da-f]{6}$/i;
const FORBIDDEN_FONT_STACK_RE = /[;{}]|url\s*\(|var\s*\(|@import|expression\s*\(/i;
const UNQUOTED_FONT_FAMILY_RE = /^[-\w. ]+$/;
const QUOTED_FONT_FAMILY_RE = /^(?:"[^"\\\r\n]+"|'[^'\\\r\n]+')$/;

// Inter and Source Code Pro ship with HackDesk (imported in src/main.tsx), as hackmd.io serves
// them, so text looks the same on every machine; see withBundledFaces.
export const DEFAULT_UI_FONT_STACK = 'Inter, system-ui, sans-serif';
// Notes are prose, so the editor reads in the UI's proportional face; code keeps a monospace face.
export const DEFAULT_EDITOR_FONT_STACK = 'Inter, system-ui, sans-serif';
// Each platform's own monospace face is named before the generics, so the CJK faces that
// withCjkFallback inserts there only draw CJK text. A CJK face before them would draw Latin code
// too, in its proportional Latin glyphs.
export const MONO_FONT_STACK = [
  '"Source Code Pro"',
  '"SF Mono"', 'SFMono-Regular', 'Menlo', // macOS
  'Consolas', '"Cascadia Mono"', // Windows
  '"DejaVu Sans Mono"', '"Liberation Mono"', '"Noto Sans Mono"', // Linux
  'ui-monospace', 'monospace',
].join(', ');

// The bundled variable faces register under their own names; a stack that names the family, as the
// defaults and settings saved before they shipped do, uses the bundled face first.
const BUNDLED_FACES: Record<string, string> = {
  inter: '"Inter Variable"',
  'source code pro': '"Source Code Pro Variable"',
};

/** A stack with the bundled face put before each family HackDesk ships. */
export function withBundledFaces(stack: string) {
  return stack.split(',').map((family) => family.trim()).filter(Boolean).flatMap((family) => {
    const bundled = BUNDLED_FACES[family.replace(/^["']|["']$/g, '').toLowerCase()];
    return bundled ? [bundled, family] : [family];
  }).join(', ');
}
export const DEFAULT_UI_FONT_SIZE = 14;
export const MIN_UI_FONT_SIZE = 12;
export const MAX_UI_FONT_SIZE = 18;
export const DEFAULT_EDITOR_FONT_SIZE = 15;
export const MIN_EDITOR_FONT_SIZE = 10;
export const MAX_EDITOR_FONT_SIZE = 32;

export const defaultThemeTypography: ThemeTypography = {
  uiFontStack: DEFAULT_UI_FONT_STACK,
  editorFontStack: DEFAULT_EDITOR_FONT_STACK,
  uiFontSize: DEFAULT_UI_FONT_SIZE,
  editorFontSize: DEFAULT_EDITOR_FONT_SIZE,
  fontSmoothing: 'antialiased',
};

const DEFAULT_SYNTAX_TOKENS: ThemeTokenOverrides = {
  '--code-keyword': '#C792EA',
  '--code-string': '#C3E88D',
  '--code-number': '#F78C6C',
  '--code-comment': '#6A7A82',
  '--code-type': '#FFCB6B',
  '--code-function': '#82AAFF',
  '--code-property': '#82AAFF',
  '--code-regexp': '#F07178',
  '--code-escape': '#89DDFF',
  '--code-operator': '#89DDFF',
  '--code-variable': '#EEFFFF',
  '--code-invalid': '#FF5370',
};

export const HACKDESK_THEME_PRESETS: ThemePreset[] = [
  {
    id: 'hackmd-neo',
    name: 'HackMD Neo',
    description: 'The default HackDesk writing palette.',
    light: {
      neutral: '#71717A',
      primary: '#564DFF',
      success: '#357520',
      warning: '#B45309',
      destructive: '#DC2626',
    },
    dark: {
      neutral: '#71717A',
      primary: '#9894F9',
      success: '#59C335',
      warning: '#FBBF24',
      destructive: '#F87171',
    },
    chartSeries: {
      // Primary, then HackMD's state and code hues.
      light: ['#564DFF', '#C2410C', '#357520', '#DC2626', '#0369A1', '#A16207', '#0F766E', '#BE185D'],
      dark: ['#9894F9', '#F78C6C', '#59C335', '#F07178', '#82AAFF', '#FFCB6B', '#89DDFF', '#F48FB1'],
    },
    // HackMD's zinc and primary tokens. State colors are one step darker in
    // light mode so small text stays readable.
    tokens: {
      light: {
        '--text-default': '#3F3F46',
        // A step past zinc-500 so 12px meta text stays above 4.5:1 on the zinc-100 sidebar.
        '--text-subtle': '#696972',
        '--background-default': '#FDFDFD',
        '--background-muted': '#F4F4F5',
        '--background-overlay': 'rgb(0 0 0 / 0.3)',
        '--background-selected': '#ECEBFE',
        '--border-default': '#D4D4D8',
        '--border-bold': '#71717A',
        '--primary-default': '#564DFF',
        '--primary-hover': '#2E01A5',
        '--primary-soft': '#ECEBFE',
        '--primary-foreground': '#FFFFFF',
        '--success-default': '#357520',
        '--success-soft': '#E5FBEF',
        '--warning-default': '#B45309',
        '--warning-soft': '#FEF8DD',
        '--destructive-default': '#DC2626',
        '--destructive-soft': '#FEEEEE',
        '--destructive-foreground': '#FFFFFF',
        '--icon-default': '#71717A',
        '--icon-subtle': '#A1A1AA',
        '--element-bg-hover': '#E4E4E7',
        '--element-border-hover': '#A1A1AA',
        '--link-text-default': '#564DFF',
        '--link-text-hover': '#2E01A5',
        '--code-keyword': '#453AFF',
        '--code-string': '#357520',
        '--code-number': '#9A3412',
        '--code-comment': '#71717A',
        '--code-type': '#92400E',
        '--code-function': '#0369A1',
        '--code-property': '#0369A1',
        '--code-regexp': '#BE185D',
        '--code-escape': '#155E75',
        '--code-operator': '#B91C1C',
        '--code-variable': '#3F3F46',
        '--code-invalid': '#B91C1C',
      },
      dark: {
        '--text-default': '#D4D4D8',
        '--text-subtle': '#A1A1AA',
        '--background-default': '#27272A',
        '--background-muted': '#202022',
        '--background-overlay': 'rgb(0 0 0 / 0.5)',
        '--background-selected': 'rgb(152 148 249 / 0.22)',
        '--border-default': '#52525B',
        '--border-bold': '#71717A',
        '--primary-default': '#9894F9',
        '--primary-hover': '#B2ABFB',
        '--primary-soft': 'rgb(152 148 249 / 0.16)',
        '--primary-foreground': '#18181B',
        // Saturated button/checkbox fills with white text; the accent above stays light for text.
        '--primary-solid': '#5E56FE',
        '--primary-solid-hover': '#665FFE',
        '--primary-solid-foreground': '#FFFFFF',
        '--success-default': '#59C335',
        '--success-soft': 'rgb(89 195 53 / 0.16)',
        '--warning-default': '#FBBF24',
        '--warning-soft': 'rgb(251 191 36 / 0.14)',
        '--destructive-default': '#F87171',
        '--destructive-soft': 'rgb(248 113 113 / 0.2)',
        '--destructive-foreground': '#18181B',
        '--icon-default': '#D4D4D8',
        '--icon-subtle': '#A1A1AA',
        '--element-bg-hover': '#3F3F46',
        '--element-border-hover': '#71717A',
        '--link-text-default': '#9894F9',
        '--link-text-hover': '#B2ABFB',
        '--code-comment': '#A1A1AA',
        '--code-invalid': '#FCA5A5',
      },
    },
  },
  {
    id: 'solarized',
    name: 'Solarized',
    description: 'Ethan Schoonover’s low-contrast writing palette.',
    light: {
      neutral: '#839496',
      primary: '#268BD2',
      success: '#859900',
      warning: '#B58900',
      destructive: '#DC322F',
    },
    dark: {
      neutral: '#93A1A1',
      primary: '#2AA198',
      success: '#859900',
      warning: '#CB4B16',
      destructive: '#DC322F',
    },
    chartSeries: {
      // The eight Solarized accents, darkened (light) or lightened (dark) just enough to reach 4.5:1.
      light: ['#0575B9', '#C6460E', '#687804', '#D72C2A', '#6468BA', '#8F6B02', '#007F78', '#CC2E7C'],
      dark: ['#2AA198', '#E76535', '#859900', '#FB524A', '#3093DA', '#B58900', '#8086DB', '#F0539A'],
    },
    tokens: {
      light: {
        '--text-default': '#657B83',
        '--text-subtle': '#839496',
        '--background-default': '#FDF6E3',
        '--background-muted': '#EEE8D5',
        '--background-overlay': 'rgb(0 43 54 / 0.32)',
        '--background-selected': 'rgb(38 139 210 / 0.14)',
        '--border-default': '#EEE8D5',
        '--border-bold': '#93A1A1',
        '--primary-default': '#268BD2',
        '--primary-hover': '#006EB0',
        '--primary-soft': 'rgb(38 139 210 / 0.16)',
        '--primary-foreground': '#FDF6E3',
        '--success-default': '#859900',
        '--success-soft': 'rgb(133 153 0 / 0.16)',
        '--warning-default': '#B58900',
        '--warning-soft': 'rgb(181 137 0 / 0.16)',
        '--destructive-default': '#DC322F',
        '--destructive-soft': 'rgb(220 50 47 / 0.14)',
        '--destructive-foreground': '#FDF6E3',
        '--icon-default': '#657B83',
        '--icon-subtle': '#93A1A1',
        '--element-bg-hover': '#EEE8D5',
        '--element-border-hover': '#93A1A1',
        '--link-text-default': '#268BD2',
        '--link-text-hover': '#006EB0',
        '--code-keyword': '#6C71C4',
        '--code-string': '#2AA198',
        '--code-number': '#CB4B16',
        '--code-comment': '#93A1A1',
        '--code-type': '#B58900',
        '--code-function': '#268BD2',
        '--code-property': '#268BD2',
        '--code-regexp': '#D33682',
        '--code-escape': '#2AA198',
        '--code-operator': '#859900',
        '--code-variable': '#657B83',
        '--code-invalid': '#DC322F',
      },
      dark: {
        '--text-default': '#839496',
        '--text-subtle': '#657B83',
        '--background-default': '#002B36',
        '--background-muted': '#073642',
        '--background-overlay': 'rgb(0 0 0 / 0.72)',
        '--background-selected': 'rgb(42 161 152 / 0.22)',
        '--border-default': '#073642',
        '--border-bold': '#586E75',
        '--primary-default': '#2AA198',
        '--primary-hover': '#58C8BD',
        '--primary-soft': 'rgb(42 161 152 / 0.18)',
        '--primary-foreground': '#002B36',
        '--primary-solid': '#2AA198',
        '--primary-solid-hover': '#3FAAA2',
        '--primary-solid-foreground': '#000000',
        '--success-default': '#859900',
        '--success-soft': 'rgb(133 153 0 / 0.18)',
        '--warning-default': '#CB4B16',
        '--warning-soft': 'rgb(203 75 22 / 0.18)',
        '--destructive-default': '#DC322F',
        '--destructive-soft': 'rgb(220 50 47 / 0.2)',
        '--destructive-foreground': '#FDF6E3',
        '--icon-default': '#839496',
        '--icon-subtle': '#657B83',
        '--element-bg-hover': '#073642',
        '--element-border-hover': '#586E75',
        '--link-text-default': '#2AA198',
        '--link-text-hover': '#64D2C8',
        '--code-keyword': '#6C71C4',
        '--code-string': '#2AA198',
        '--code-number': '#CB4B16',
        '--code-comment': '#586E75',
        '--code-type': '#B58900',
        '--code-function': '#268BD2',
        '--code-property': '#268BD2',
        '--code-regexp': '#D33682',
        '--code-escape': '#2AA198',
        '--code-operator': '#859900',
        '--code-variable': '#839496',
        '--code-invalid': '#DC322F',
      },
    },
  },
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    description: 'Latte in light mode, Mocha in dark mode.',
    light: {
      neutral: '#6C6F85',
      primary: '#8839EF',
      success: '#40A02B',
      warning: '#DF8E1D',
      destructive: '#D20F39',
    },
    dark: {
      neutral: '#A6ADC8',
      primary: '#CBA6F7',
      success: '#A6E3A1',
      warning: '#F9E2AF',
      destructive: '#F38BA8',
    },
    chartSeries: {
      // Mauve, peach, green, red, blue, yellow, teal, pink; Latte's are deepened to reach 4.5:1.
      light: ['#8839EF', '#BD4703', '#207F00', '#D20F39', '#1B63F1', '#9D6000', '#087A80', '#B24297'],
      dark: ['#CBA6F7', '#FAB387', '#A6E3A1', '#F38BA8', '#89B4FA', '#F9E2AF', '#94E2D5', '#F5C2E7'],
    },
    tokens: {
      light: {
        '--text-default': '#4C4F69',
        '--text-subtle': '#6C6F85',
        '--background-default': '#EFF1F5',
        '--background-muted': '#E6E9EF',
        '--background-overlay': 'rgb(76 79 105 / 0.32)',
        '--background-selected': 'rgb(136 57 239 / 0.14)',
        '--border-default': '#BCC0CC',
        '--border-bold': '#7C7F93',
        '--primary-default': '#8839EF',
        '--primary-hover': '#6F2ACD',
        '--primary-soft': 'rgb(136 57 239 / 0.15)',
        '--primary-foreground': '#EFF1F5',
        '--success-default': '#40A02B',
        '--success-soft': 'rgb(64 160 43 / 0.16)',
        '--warning-default': '#DF8E1D',
        '--warning-soft': 'rgb(223 142 29 / 0.16)',
        '--destructive-default': '#D20F39',
        '--destructive-soft': 'rgb(210 15 57 / 0.14)',
        '--destructive-foreground': '#EFF1F5',
        '--icon-default': '#5C5F77',
        '--icon-subtle': '#8C8FA1',
        '--element-bg-hover': '#E6E9EF',
        '--element-border-hover': '#ACB0BE',
        '--link-text-default': '#1E66F5',
        '--link-text-hover': '#174FBF',
        '--code-keyword': '#8839EF',
        '--code-string': '#40A02B',
        '--code-number': '#FE640B',
        '--code-comment': '#8C8FA1',
        '--code-type': '#DF8E1D',
        '--code-function': '#1E66F5',
        '--code-property': '#209FB5',
        '--code-regexp': '#EA76CB',
        '--code-escape': '#179299',
        '--code-operator': '#04A5E5',
        '--code-variable': '#4C4F69',
        '--code-invalid': '#D20F39',
      },
      dark: {
        '--text-default': '#CDD6F4',
        '--text-subtle': '#A6ADC8',
        '--background-default': '#1E1E2E',
        '--background-muted': '#181825',
        '--background-overlay': 'rgb(17 17 27 / 0.72)',
        '--background-selected': 'rgb(203 166 247 / 0.2)',
        '--border-default': '#45475A',
        '--border-bold': '#9399B2',
        '--primary-default': '#CBA6F7',
        '--primary-hover': '#DDBDFF',
        '--primary-soft': 'rgb(203 166 247 / 0.17)',
        '--primary-foreground': '#1E1E2E',
        '--primary-solid': '#8839EF',
        '--primary-solid-hover': '#944DF1',
        '--primary-solid-foreground': '#FFFFFF',
        '--success-default': '#A6E3A1',
        '--success-soft': 'rgb(166 227 161 / 0.16)',
        '--warning-default': '#F9E2AF',
        '--warning-soft': 'rgb(249 226 175 / 0.16)',
        '--destructive-default': '#F38BA8',
        '--destructive-soft': 'rgb(243 139 168 / 0.2)',
        '--destructive-foreground': '#1E1E2E',
        '--icon-default': '#BAC2DE',
        '--icon-subtle': '#7F849C',
        '--element-bg-hover': '#313244',
        '--element-border-hover': '#585B70',
        '--link-text-default': '#89B4FA',
        '--link-text-hover': '#A6C7FF',
        '--code-keyword': '#CBA6F7',
        '--code-string': '#A6E3A1',
        '--code-number': '#FAB387',
        '--code-comment': '#7F849C',
        '--code-type': '#F9E2AF',
        '--code-function': '#89B4FA',
        '--code-property': '#74C7EC',
        '--code-regexp': '#F5C2E7',
        '--code-escape': '#94E2D5',
        '--code-operator': '#89DCEB',
        '--code-variable': '#CDD6F4',
        '--code-invalid': '#F38BA8',
      },
    },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    description: 'Alucard Classic in light mode, Dracula Classic in dark mode.',
    light: {
      neutral: '#6C664B',
      primary: '#815CD6',
      success: '#089108',
      warning: '#A39514',
      destructive: '#DE5735',
    },
    dark: {
      neutral: '#6272A4',
      primary: '#BD93F9',
      success: '#50FA7B',
      warning: '#FFB86C',
      destructive: '#FF5555',
    },
    chartSeries: {
      // Purple, orange, green, red, cyan, yellow, comment, pink.
      light: ['#815CD6', '#A34D14', '#14710A', '#CB3A2A', '#036A96', '#846E15', '#6C664B', '#A3144D'],
      dark: ['#BD93F9', '#FFB86C', '#50FA7B', '#FF5555', '#8BE9FD', '#F1FA8C', '#7F90C4', '#FF79C6'],
    },
    tokens: {
      light: {
        '--text-default': '#1F1F1F',
        '--text-subtle': '#6C664B',
        '--background-default': '#FFFBEB',
        '--background-muted': '#EFEDDC',
        '--background-overlay': 'rgb(31 31 31 / 0.32)',
        '--background-selected': 'rgb(207 207 222 / 0.72)',
        '--border-default': '#DEDCCF',
        '--border-bold': '#6C664B',
        '--primary-default': '#815CD6',
        '--primary-hover': '#644AC9',
        '--primary-soft': 'rgb(129 92 214 / 0.16)',
        '--primary-foreground': '#FFFBEB',
        '--success-default': '#089108',
        '--success-soft': 'rgb(8 145 8 / 0.14)',
        '--warning-default': '#A39514',
        '--warning-soft': 'rgb(163 149 20 / 0.16)',
        '--destructive-default': '#DE5735',
        '--destructive-soft': 'rgb(222 87 53 / 0.14)',
        '--destructive-foreground': '#FFFBEB',
        '--icon-default': '#1F1F1F',
        '--icon-subtle': '#6C664B',
        '--element-bg-hover': '#ECE9DF',
        '--element-border-hover': '#BCBAB3',
        '--link-text-default': '#0081D6',
        '--link-text-hover': '#036A96',
        '--code-keyword': '#A3144D',
        '--code-string': '#846E15',
        '--code-number': '#A34D14',
        '--code-comment': '#6C664B',
        '--code-type': '#036A96',
        '--code-function': '#14710A',
        '--code-property': '#036A96',
        '--code-regexp': '#036A96',
        '--code-escape': '#036A96',
        '--code-operator': '#A3144D',
        '--code-variable': '#1F1F1F',
        '--code-invalid': '#CB3A2A',
      },
      dark: {
        '--text-default': '#F8F8F2',
        '--text-subtle': '#BCC2CD',
        '--background-default': '#282A36',
        '--background-muted': '#21222C',
        '--background-overlay': 'rgb(0 0 0 / 0.72)',
        '--background-selected': 'rgb(189 147 249 / 0.22)',
        '--border-default': '#44475A',
        '--border-bold': '#6272A4',
        '--primary-default': '#BD93F9',
        '--primary-hover': '#D6BCFF',
        '--primary-soft': 'rgb(189 147 249 / 0.18)',
        '--primary-foreground': '#282A36',
        // Hover lightens for affordance; white text dips just under 4.5:1 there, the resting fill passes.
        '--primary-solid': '#815CD6',
        '--primary-solid-hover': '#8764D8',
        '--primary-solid-foreground': '#FFFFFF',
        '--success-default': '#50FA7B',
        '--success-soft': 'rgb(80 250 123 / 0.16)',
        '--warning-default': '#FFB86C',
        '--warning-soft': 'rgb(255 184 108 / 0.16)',
        '--destructive-default': '#FF5555',
        '--destructive-soft': 'rgb(255 85 85 / 0.2)',
        '--destructive-foreground': '#282A36',
        '--icon-default': '#F8F8F2',
        '--icon-subtle': '#6272A4',
        '--element-bg-hover': '#44475A',
        '--element-border-hover': '#6272A4',
        '--link-text-default': '#8BE9FD',
        '--link-text-hover': '#B7F4FF',
        '--code-keyword': '#BD93F9',
        '--code-string': '#50FA7B',
        '--code-number': '#FFB86C',
        '--code-comment': '#6272A4',
        '--code-type': '#F1FA8C',
        '--code-function': '#8BE9FD',
        '--code-property': '#8BE9FD',
        '--code-regexp': '#FF79C6',
        '--code-escape': '#8BE9FD',
        '--code-operator': '#FF79C6',
        '--code-variable': '#F8F8F2',
        '--code-invalid': '#FF5555',
      },
    },
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    description: 'Gruvbox Light and Dark for warm terminal-style writing.',
    light: {
      neutral: '#7C6F64',
      primary: '#458588',
      success: '#98971A',
      warning: '#D79921',
      destructive: '#CC241D',
    },
    dark: {
      neutral: '#928374',
      primary: '#83A598',
      success: '#B8BB26',
      warning: '#FABD2F',
      destructive: '#FB4934',
    },
    chartSeries: {
      // Faded (light) and bright (dark) blue, orange, green, red, purple, yellow, aqua, gray.
      light: ['#076678', '#AF3A03', '#757004', '#9D0006', '#8F3F71', '#996204', '#3F7855', '#786B60'],
      dark: ['#83A598', '#FE8019', '#B8BB26', '#FF513C', '#D3869B', '#FABD2F', '#8EC07C', '#A89984'],
    },
    tokens: {
      light: {
        '--text-default': '#3C3836',
        '--text-subtle': '#665C54',
        '--background-default': '#FBF1C7',
        '--background-muted': '#EBDBB2',
        '--background-overlay': 'rgb(60 56 54 / 0.32)',
        '--background-selected': 'rgb(69 133 136 / 0.16)',
        '--border-default': '#D5C4A1',
        '--border-bold': '#7C6F64',
        '--primary-default': '#458588',
        '--primary-hover': '#076678',
        '--primary-soft': 'rgb(69 133 136 / 0.16)',
        '--primary-foreground': '#FBF1C7',
        '--success-default': '#98971A',
        '--success-soft': 'rgb(152 151 26 / 0.16)',
        '--warning-default': '#D79921',
        '--warning-soft': 'rgb(215 153 33 / 0.18)',
        '--destructive-default': '#CC241D',
        '--destructive-soft': 'rgb(204 36 29 / 0.14)',
        '--destructive-foreground': '#FBF1C7',
        '--icon-default': '#504945',
        '--icon-subtle': '#7C6F64',
        '--element-bg-hover': '#EBDBB2',
        '--element-border-hover': '#BDAE93',
        '--link-text-default': '#458588',
        '--link-text-hover': '#076678',
        '--code-keyword': '#B16286',
        '--code-string': '#98971A',
        '--code-number': '#D65D0E',
        '--code-comment': '#928374',
        '--code-type': '#D79921',
        '--code-function': '#458588',
        '--code-property': '#689D6A',
        '--code-regexp': '#B16286',
        '--code-escape': '#689D6A',
        '--code-operator': '#D65D0E',
        '--code-variable': '#3C3836',
        '--code-invalid': '#CC241D',
      },
      dark: {
        '--text-default': '#EBDBB2',
        '--text-subtle': '#BDAE93',
        '--background-default': '#282828',
        '--background-muted': '#1D2021',
        '--background-overlay': 'rgb(0 0 0 / 0.72)',
        '--background-selected': 'rgb(131 165 152 / 0.2)',
        '--border-default': '#504945',
        '--border-bold': '#928374',
        '--primary-default': '#83A598',
        '--primary-hover': '#A7C7BB',
        '--primary-soft': 'rgb(131 165 152 / 0.18)',
        '--primary-foreground': '#282828',
        '--primary-solid': '#458588',
        '--primary-solid-hover': '#589194',
        '--primary-solid-foreground': '#000000',
        '--success-default': '#B8BB26',
        '--success-soft': 'rgb(184 187 38 / 0.16)',
        '--warning-default': '#FABD2F',
        '--warning-soft': 'rgb(250 189 47 / 0.16)',
        '--destructive-default': '#FB4934',
        '--destructive-soft': 'rgb(251 73 52 / 0.2)',
        '--destructive-foreground': '#282828',
        '--icon-default': '#EBDBB2',
        '--icon-subtle': '#928374',
        '--element-bg-hover': '#3C3836',
        '--element-border-hover': '#665C54',
        '--link-text-default': '#83A598',
        '--link-text-hover': '#A7C7BB',
        '--code-keyword': '#D3869B',
        '--code-string': '#B8BB26',
        '--code-number': '#FE8019',
        '--code-comment': '#928374',
        '--code-type': '#FABD2F',
        '--code-function': '#83A598',
        '--code-property': '#8EC07C',
        '--code-regexp': '#D3869B',
        '--code-escape': '#8EC07C',
        '--code-operator': '#FE8019',
        '--code-variable': '#EBDBB2',
        '--code-invalid': '#FB4934',
      },
    },
  },
  {
    id: 'noctis',
    name: 'Noctis',
    description: 'Noctis Lux in light mode, Noctis in dark mode.',
    light: {
      neutral: '#8CA6A6',
      primary: '#0099AD',
      success: '#00B368',
      warning: '#E69533',
      destructive: '#FF4000',
    },
    dark: {
      neutral: '#5B858B',
      primary: '#40D4E7',
      success: '#49E9A6',
      warning: '#E69533',
      destructive: '#E34E1C',
    },
    chartSeries: {
      // Cyan, orange, green, red, blue, yellow, violet, pink; Lux's are deepened to reach 4.5:1.
      light: ['#067D8D', '#A46406', '#03844B', '#D03F04', '#0575BF', '#8D6F05', '#5842FF', '#D32A6E'],
      dark: ['#40D4E7', '#E69533', '#49E9A6', '#EC5727', '#49ACE9', '#E4B781', '#8174FF', '#DF769B'],
    },
    tokens: {
      light: {
        '--text-default': '#005661',
        '--text-subtle': '#888477',
        '--background-default': '#FEF8EC',
        '--background-muted': '#F9F1E1',
        '--background-overlay': 'rgb(0 86 97 / 0.30)',
        '--background-selected': 'rgb(173 226 235 / 0.72)',
        '--border-default': '#F2EDDE',
        '--border-bold': '#6A7A7C',
        '--primary-default': '#0099AD',
        '--primary-hover': '#007C8C',
        '--primary-soft': 'rgb(0 153 173 / 0.15)',
        '--primary-foreground': '#FEF8EC',
        '--success-default': '#00B368',
        '--success-soft': 'rgb(0 179 104 / 0.14)',
        '--warning-default': '#E69533',
        '--warning-soft': 'rgb(230 149 51 / 0.18)',
        '--destructive-default': '#FF4000',
        '--destructive-soft': 'rgb(255 64 0 / 0.14)',
        '--destructive-foreground': '#FEF8EC',
        '--icon-default': '#005661',
        '--icon-subtle': '#8CA6A6',
        '--element-bg-hover': '#D2F3F9',
        '--element-border-hover': '#B6E1E7',
        '--link-text-default': '#0099AD',
        '--link-text-hover': '#007C8C',
        '--code-keyword': '#FF5792',
        '--code-string': '#00B368',
        '--code-number': '#5842FF',
        '--code-comment': '#8CA6A6',
        '--code-type': '#00BDD6',
        '--code-function': '#0095A8',
        '--code-property': '#0094F0',
        '--code-regexp': '#00BDD6',
        '--code-escape': '#00BDD6',
        '--code-operator': '#0094F0',
        '--code-variable': '#004D57',
        '--code-invalid': '#FF530F',
      },
      dark: {
        '--text-default': '#B2CACD',
        '--text-subtle': '#87A7AB',
        '--background-default': '#052529',
        '--background-muted': '#041D20',
        '--background-overlay': 'rgb(0 0 0 / 0.72)',
        '--background-selected': 'rgb(22 159 177 / 0.28)',
        '--border-default': '#0F1415',
        '--border-bold': '#169FB1',
        '--primary-default': '#40D4E7',
        '--primary-hover': '#85EFFF',
        '--primary-soft': 'rgb(64 212 231 / 0.16)',
        '--primary-foreground': '#0F1415',
        '--primary-solid': '#0099AD',
        '--primary-solid-hover': '#1AA3B5',
        '--primary-solid-foreground': '#000000',
        '--success-default': '#49E9A6',
        '--success-soft': 'rgb(73 233 166 / 0.16)',
        '--warning-default': '#E69533',
        '--warning-soft': 'rgb(230 149 51 / 0.18)',
        '--destructive-default': '#E34E1C',
        '--destructive-soft': 'rgb(227 78 28 / 0.20)',
        '--destructive-foreground': '#EBFDFF',
        '--icon-default': '#B2CACD',
        '--icon-subtle': '#5B858B',
        '--element-bg-hover': '#0B515B',
        '--element-border-hover': '#0E6671',
        '--link-text-default': '#40D4E7',
        '--link-text-hover': '#85EFFF',
        '--code-keyword': '#DF769B',
        '--code-string': '#49E9A6',
        '--code-number': '#7060EB',
        '--code-comment': '#5B858B',
        '--code-type': '#49D6E9',
        '--code-function': '#16A3B6',
        '--code-property': '#49ACE9',
        '--code-regexp': '#49D6E9',
        '--code-escape': '#49D6E9',
        '--code-operator': '#49ACE9',
        '--code-variable': '#B2CACD',
        '--code-invalid': '#E3541C',
      },
    },
  },
];

const THEME_PRESET_BY_ID = new Map(HACKDESK_THEME_PRESETS.map((preset) => [preset.id, preset]));

export function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'dark' || value === 'light' || value === 'system';
}

export function isThemePresetId(value: unknown): value is ThemePresetId {
  return typeof value === 'string' && THEME_PRESET_BY_ID.has(value as ThemePresetId);
}

export function normalizeThemeMode(value: unknown, fallback: ThemeMode = 'system'): ThemeMode {
  return isThemeMode(value) ? value : fallback;
}

export function normalizeThemePresetId(value: unknown, fallback: ThemePresetId = 'hackmd-neo'): ThemePresetId {
  return isThemePresetId(value) ? value : fallback;
}

export function getThemePreset(id: ThemePresetId): ThemePreset {
  return THEME_PRESET_BY_ID.get(id) ?? HACKDESK_THEME_PRESETS[0];
}

export function isSafeFontStack(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }

  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 180 || FORBIDDEN_FONT_STACK_RE.test(trimmed)) {
    return false;
  }

  return trimmed.split(',').every((part) => {
    const family = part.trim();
    return family.length > 0
      && family.length <= 64
      && (QUOTED_FONT_FAMILY_RE.test(family) || UNQUOTED_FONT_FAMILY_RE.test(family));
  });
}

export function normalizeFontStack(value: unknown, fallback = '') {
  if (!isSafeFontStack(value)) {
    return fallback;
  }

  return value
    .trim()
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

export function normalizeThemeTypography(value: unknown): ThemeTypography {
  if (!value || typeof value !== 'object') {
    return defaultThemeTypography;
  }

  const candidate = value as Partial<Record<keyof ThemeTypography, unknown>>;
  return {
    uiFontStack: normalizeFontStack(candidate.uiFontStack, defaultThemeTypography.uiFontStack),
    editorFontStack: normalizeFontStack(candidate.editorFontStack, defaultThemeTypography.editorFontStack),
    uiFontSize: normalizeFontSize(
      candidate.uiFontSize,
      defaultThemeTypography.uiFontSize,
      MIN_UI_FONT_SIZE,
      MAX_UI_FONT_SIZE,
    ),
    editorFontSize: normalizeFontSize(
      candidate.editorFontSize,
      defaultThemeTypography.editorFontSize,
      MIN_EDITOR_FONT_SIZE,
      MAX_EDITOR_FONT_SIZE,
    ),
    fontSmoothing: candidate.fontSmoothing === 'auto' ? 'auto' : 'antialiased',
  };
}

export function parseStoredThemeTypography(value: string | null): ThemeTypography {
  if (!value) {
    return defaultThemeTypography;
  }

  try {
    return normalizeThemeTypography(JSON.parse(value));
  } catch {
    return defaultThemeTypography;
  }
}

export function serializeThemeTypography(typography: ThemeTypography) {
  return JSON.stringify(normalizeThemeTypography(typography));
}

// CJK faces tried before any generic family. Left to the generic families, `monospace` resolves
// to Osaka-Mono on a Mac with Japanese in its language list: an old face with heavy strokes. The
// system's own text faces come first instead, ordered by the user's preferred languages as native
// apps order them, so Japanese-first gets Hiragino Sans and Chinese-first gets PingFang.
export const CJK_FALLBACK_FAMILIES = ['"PingFang TC"', '"PingFang SC"', '"Hiragino Sans"', '"Apple SD Gothic Neo"', '"Noto Sans CJK TC"', '"Microsoft JhengHei"'];

function cjkFamilyForLanguage(language: string) {
  const [primary, ...rest] = language.toLowerCase().split('-');
  if (primary === 'ja') return '"Hiragino Sans"';
  if (primary === 'ko') return '"Apple SD Gothic Neo"';
  if (primary !== 'zh') return null;
  if (rest.includes('hk') || rest.includes('mo')) return '"PingFang HK"';
  if (rest.includes('hant') || rest.includes('tw')) return '"PingFang TC"';
  return '"PingFang SC"';
}

/** CJK faces in the order of the user's preferred languages, then the rest of the defaults. */
export function getCjkFallbackFamilies(languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? []) {
  const preferred = languages.flatMap((language) => cjkFamilyForLanguage(language) ?? []);
  return [...new Set([...preferred, ...CJK_FALLBACK_FAMILIES])];
}
// Families that resolve to a locale font: on a Japanese-first Mac, ui-monospace is Osaka-Mono,
// which would draw Chinese text. CJK faces go before these. The system UI font (system-ui and its
// aliases) is not here: it has no CJK glyphs, so it draws Latin text and passes CJK down the list.
// Placing CJK faces before it meant a missing first choice (a face the user names but hasn't
// installed) left a CJK face drawing every Latin letter.
const GENERIC_FONT_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'ui-serif', 'ui-sans-serif',
  'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong',
]);

/** A stack with CJK faces inserted before its first generic family, unless it names them already. */
export function withCjkFallback(stack: string, languages?: readonly string[]) {
  const families = stack.split(',').map((family) => family.trim()).filter(Boolean);
  if (families.some((family) => /pingfang|hiragino|noto sans cjk|jhenghei|yahei|apple sd gothic/i.test(family))) return stack;
  const genericIndex = families.findIndex((family) => GENERIC_FONT_FAMILIES.has(family.toLowerCase()));
  const at = genericIndex === -1 ? families.length : genericIndex;
  return [...families.slice(0, at), ...getCjkFallbackFamilies(languages), ...families.slice(at)].join(', ');
}

export function resolveThemeTypography(typography: ThemeTypography): ResolvedHackDeskTheme {
  const normalized = normalizeThemeTypography(typography);

  return {
    '--font-system': withCjkFallback(withBundledFaces(normalized.uiFontStack)),
    '--font-sans': withCjkFallback(withBundledFaces(normalized.uiFontStack)),
    '--font-editor': withCjkFallback(withBundledFaces(normalized.editorFontStack)),
    // Code, front matter and the command line stay monospace whatever the editor face is.
    '--font-mono': withCjkFallback(withBundledFaces(MONO_FONT_STACK)),
    '--font-size-ui': pxToRem(normalized.uiFontSize),
    '--font-size-editor': pxToRem(normalized.editorFontSize),
    '--font-smoothing': normalized.fontSmoothing,
    '--text-2xs': 'calc(var(--font-size-ui) * 0.7142857143)',
    '--text-xs': 'calc(var(--font-size-ui) * 0.8571428571)',
    '--text-menu': 'calc(var(--font-size-ui) * 0.9285714286)',
    '--text-sm': 'var(--font-size-ui)',
    '--text-base': 'calc(var(--font-size-ui) * 1.1428571429)',
    '--text-lg': 'calc(var(--font-size-ui) * 1.2857142857)',
    '--text-2xl': 'calc(var(--font-size-ui) * 1.7142857143)',
  };
}

function normalizeFontSize(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function pxToRem(value: number) {
  return `${Number((value / 16).toFixed(6))}rem`;
}

export function normalizeThemeSeed(value: unknown): Partial<ThemeSeed> {
  if (!value || typeof value !== 'object') {
    return {};
  }

  const candidate = value as Partial<Record<keyof ThemeSeed, unknown>>;
  return {
    ...(isHexColor(candidate.neutral) ? { neutral: normalizeHex(candidate.neutral) } : {}),
    ...(isHexColor(candidate.primary) ? { primary: normalizeHex(candidate.primary) } : {}),
    ...(isHexColor(candidate.success) ? { success: normalizeHex(candidate.success) } : {}),
    ...(isHexColor(candidate.warning) ? { warning: normalizeHex(candidate.warning) } : {}),
    ...(isHexColor(candidate.destructive) ? { destructive: normalizeHex(candidate.destructive) } : {}),
  };
}

export function parseStoredThemeSeed(value: string | null): Partial<ThemeSeed> {
  if (!value) {
    return {};
  }

  try {
    return normalizeThemeSeed(JSON.parse(value));
  } catch {
    return {};
  }
}

export function serializeThemeSeed(seed: Partial<ThemeSeed>) {
  return JSON.stringify(normalizeThemeSeed(seed));
}

export function resolveHackDeskTheme({
  presetId,
  mode,
  customSeed,
  typography = defaultThemeTypography,
}: {
  presetId: ThemePresetId;
  mode: ResolvedThemeMode;
  customSeed?: Partial<ThemeSeed>;
  typography?: ThemeTypography;
}): ResolvedHackDeskTheme {
  const preset = getThemePreset(presetId);
  const baseSeed = mode === 'dark' ? preset.dark : preset.light;
  const seed = {
    ...baseSeed,
    ...normalizeThemeSeed(customSeed),
  };
  const dark = mode === 'dark';
  const neutral = seed.neutral;
  const primary = seed.primary;
  const success = seed.success;
  const warning = seed.warning;
  const destructive = seed.destructive;

  const seedTheme = dark
    ? {
        '--text-default': mix(neutral, '#FFFFFF', 30),
        '--text-subtle': mix(neutral, '#FFFFFF', 72),
        '--background-default': mix(neutral, '#000000', 34),
        '--background-muted': mix(neutral, '#000000', 25),
        '--background-overlay': 'rgb(0 0 0 / 0.5)',
        '--background-selected': alpha(primary, 0.28),
        '--border-default': alpha(neutral, 0.46),
        '--border-bold': mix(neutral, '#FFFFFF', 54),
        '--primary-default': primary,
        '--primary-hover': mix(primary, '#FFFFFF', 74),
        '--primary-soft': alpha(primary, 0.18),
        '--primary-foreground': contrastText(primary),
        // Custom seeds paint fills with the seed color itself; presets override this with a
        // hand-tuned solid that stays saturated while the accent lightens for text.
        '--primary-solid': primary,
        '--primary-solid-hover': mix(primary, '#FFFFFF', 74),
        '--primary-solid-foreground': contrastText(primary),
        '--success-default': success,
        '--success-soft': alpha(success, 0.18),
        '--warning-default': warning,
        '--warning-soft': alpha(warning, 0.18),
        '--destructive-default': destructive,
        '--destructive-soft': alpha(destructive, 0.22),
        '--destructive-foreground': contrastText(destructive),
        '--icon-default': mix(neutral, '#FFFFFF', 30),
        '--icon-subtle': mix(neutral, '#FFFFFF', 72),
        '--element-bg-hover': alpha(neutral, 0.22),
        '--element-border-hover': alpha(neutral, 0.58),
        '--link-text-default': primary,
        '--link-text-hover': mix(primary, '#FFFFFF', 78),
      }
    : {
        '--text-default': mix(neutral, '#000000', 56),
        '--text-subtle': neutral,
        '--background-default': mix(neutral, '#FFFFFF', 7),
        '--background-muted': mix(neutral, '#FFFFFF', 14),
        '--background-overlay': 'rgb(0 0 0 / 0.3)',
        '--background-selected': mix(primary, '#FFFFFF', 13),
        '--border-default': mix(neutral, '#FFFFFF', 44),
        '--border-bold': mix(neutral, '#000000', 72),
        '--primary-default': primary,
        '--primary-hover': mix(primary, '#000000', 76),
        '--primary-soft': mix(primary, '#FFFFFF', 14),
        '--primary-foreground': contrastText(primary),
        // Light mode fills are the brand color, so the solid tracks the default.
        '--primary-solid': primary,
        '--primary-solid-hover': mix(primary, '#000000', 76),
        '--primary-solid-foreground': contrastText(primary),
        '--success-default': success,
        '--success-soft': mix(success, '#FFFFFF', 16),
        '--warning-default': warning,
        '--warning-soft': mix(warning, '#FFFFFF', 16),
        '--destructive-default': destructive,
        '--destructive-soft': mix(destructive, '#FFFFFF', 14),
        '--destructive-foreground': contrastText(destructive),
        '--icon-default': neutral,
        '--icon-subtle': mix(neutral, '#FFFFFF', 62),
        '--element-bg-hover': mix(neutral, '#FFFFFF', 10),
        '--element-border-hover': mix(neutral, '#FFFFFF', 38),
        '--link-text-default': primary,
        '--link-text-hover': mix(primary, '#000000', 76),
      };
  const customSeedColors = normalizeThemeSeed(customSeed);
  // A custom Neutral replaces the preset's text, surface and border colors.
  const customNeutralOverrides = customSeedColors.neutral
    ? Object.fromEntries(NEUTRAL_TOKENS.map((name) => [name, seedTheme[name]]))
    : {};
  const customAccentOverrides = Object.keys(customSeedColors).length > 0
    ? buildAccentTokenOverrides(seed, dark)
    : {};
  const colorTheme: ResolvedHackDeskTheme = {
    ...DEFAULT_SYNTAX_TOKENS,
    ...seedTheme,
    ...preset.tokens?.[mode],
    ...customNeutralOverrides,
    ...customAccentOverrides,
  };
  const contrastTheme = resolveContrastTokens(colorTheme);

  return {
    ...contrastTheme,
    ...resolveChartSeriesTokens(preset.chartSeries[mode], contrastTheme['--background-default']),
    ...resolveStateActionTokens(contrastTheme, dark),
    ...resolveNativeSurfaceTokens(contrastTheme),
    ...resolveCommandPaletteTokens(contrastTheme),
    // Quiet structural lines (card outlines, in-panel dividers, tree guides), solid in every theme.
    // Light surfaces need more of the border for the line to read as clearly as in dark (#418).
    '--border-subtle': `color-mix(in srgb, var(--border-default) ${dark ? 55 : 80}%, var(--background-default))`,
    // Overlays (dialogs, the palette) sit one step above the editor card. Light mode already gets
    // that from the scrim and shadow; dark needs a lighter surface to read as raised.
    '--background-raised': dark ? 'color-mix(in srgb, var(--background-default) 94%, #ffffff)' : 'var(--background-default)',
    // Row hover: a tint of the text colour, so it shows on the sidebar and the card alike.
    '--background-hover': 'color-mix(in srgb, var(--text-default) 7%, transparent)',
    ...resolveThemeTypography(typography),
  };
}

export function buildThemeStyleText(theme: ResolvedHackDeskTheme, mode: ResolvedThemeMode, presetId: ThemePresetId) {
  const lines = Object.entries(theme)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');

  return `:root {\n  color-scheme: ${mode};\n${lines}\n}\n:root { background-color: ${theme['--background-default']}; }\n:root[data-theme-preset="${presetId}"] { color-scheme: ${mode}; }\n`;
}

export function getThemeBackground(theme: ResolvedHackDeskTheme) {
  return theme['--background-default'] ?? '#FDFDFD';
}

function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

function normalizeHex(value: string) {
  return value.trim().toUpperCase();
}

function hexToRgb(hex: string) {
  const normalized = normalizeHex(hex).slice(1);
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: { r: number; g: number; b: number }) {
  const toHex = (value: number) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

const NEUTRAL_TOKENS = [
  '--text-default',
  '--text-subtle',
  '--background-default',
  '--background-muted',
  '--background-overlay',
  '--border-default',
  '--border-bold',
  '--icon-default',
  '--icon-subtle',
  '--element-bg-hover',
  '--element-border-hover',
] as const;

function buildAccentTokenOverrides(seed: ThemeSeed, dark: boolean): ThemeTokenOverrides {
  const { primary, success, warning, destructive } = seed;
  return dark
    ? {
        '--background-selected': alpha(primary, 0.28),
        '--primary-default': primary,
        '--primary-hover': mix(primary, '#FFFFFF', 74),
        '--primary-soft': alpha(primary, 0.18),
        '--primary-foreground': contrastText(primary),
        '--primary-solid': primary,
        '--primary-solid-hover': mix(primary, '#FFFFFF', 74),
        '--primary-solid-foreground': contrastText(primary),
        '--success-default': success,
        '--success-soft': alpha(success, 0.18),
        '--warning-default': warning,
        '--warning-soft': alpha(warning, 0.18),
        '--destructive-default': destructive,
        '--destructive-soft': alpha(destructive, 0.22),
        '--destructive-foreground': contrastText(destructive),
        '--link-text-default': primary,
        '--link-text-hover': mix(primary, '#FFFFFF', 78),
      }
    : {
        '--background-selected': mix(primary, '#FFFFFF', 13),
        '--primary-default': primary,
        '--primary-hover': mix(primary, '#000000', 76),
        '--primary-soft': mix(primary, '#FFFFFF', 14),
        '--primary-foreground': contrastText(primary),
        '--primary-solid': primary,
        '--primary-solid-hover': mix(primary, '#000000', 76),
        '--primary-solid-foreground': contrastText(primary),
        '--success-default': success,
        '--success-soft': mix(success, '#FFFFFF', 16),
        '--warning-default': warning,
        '--warning-soft': mix(warning, '#FFFFFF', 16),
        '--destructive-default': destructive,
        '--destructive-soft': mix(destructive, '#FFFFFF', 14),
        '--destructive-foreground': contrastText(destructive),
        '--link-text-default': primary,
        '--link-text-hover': mix(primary, '#000000', 76),
      };
}

function resolveContrastTokens(theme: ResolvedHackDeskTheme): ResolvedHackDeskTheme {
  const background = theme['--background-default'];
  if (!isHexColor(background)) {
    return {
      ...theme,
      '--focus-ring': theme['--primary-default'] ?? '#564DFF',
    };
  }

  const textDefault = ensureContrast(theme['--text-default'], background, 4.5);
  const textSubtle = ensureContrast(theme['--text-subtle'], background, 4.5);
  const primary = ensureContrast(theme['--primary-default'], background, 3);
  const borderBold = ensureContrast(theme['--border-bold'], background, 3);
  const primaryHover = ensureContrast(theme['--primary-hover'], background, 3);
  // Fills carry the same 3:1 boundary promise as the accent, with a readable label.
  const primarySolid = ensureContrast(theme['--primary-solid'], background, 3);
  const primarySolidHover = ensureContrast(theme['--primary-solid-hover'], background, 3);

  return {
    ...theme,
    '--text-default': textDefault,
    '--text-subtle': textSubtle,
    '--primary-default': primary,
    '--primary-hover': primaryHover,
    '--primary-foreground': readableText(primary, theme['--primary-foreground']),
    '--primary-solid': primarySolid,
    '--primary-solid-hover': primarySolidHover,
    '--primary-solid-foreground': readableText(primarySolid, theme['--primary-solid-foreground']),
    '--border-bold': borderBold,
    '--focus-ring': primary,
  };
}

// Selected surfaces may be translucent. Contrast must use the painted color,
// rather than the uncomposited accent or only the default surface.
function resolveCommandPaletteTokens(theme: ResolvedHackDeskTheme): ResolvedHackDeskTheme {
  const background = theme['--background-default'];
  // The palette marks its keyboard cursor with the menu highlight, so contrast is checked there.
  const selectedBackground = compositeThemeColor(theme['--element-bg-hover'] ?? theme['--background-selected'], background);

  return {
    '--command-item-title': ensureContrast(theme['--text-default'], background, 4.5),
    '--command-item-meta': ensureContrast(theme['--text-subtle'], background, 4.5),
    '--command-placeholder': ensureContrast(theme['--text-subtle'], background, 4.5),
    '--command-selected-title': ensureContrast(theme['--text-default'], selectedBackground, 4.5),
    '--command-selected-meta': ensureContrast(theme['--text-subtle'], selectedBackground, 4.5),
    '--command-item-match': ensureContrast(theme['--primary-default'], background, 4.5),
    '--command-selected-match': ensureContrast(theme['--primary-default'], selectedBackground, 4.5),
  };
}

function compositeThemeColor(color: string, background: string) {
  if (isHexColor(color)) return color;
  const channels = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(color);
  if (!channels || !isHexColor(background)) return background;

  const base = hexToRgb(background);
  const opacity = Number(channels[4]);
  return rgbToHex({
    r: Number(channels[1]) * opacity + base.r * (1 - opacity),
    g: Number(channels[2]) * opacity + base.g * (1 - opacity),
    b: Number(channels[3]) * opacity + base.b * (1 - opacity),
  });
}

// Preset colors already reach 4.5:1; this keeps them there on a custom Neutral's background.
function resolveChartSeriesTokens(series: ChartSeries, background: string): ResolvedHackDeskTheme {
  return Object.fromEntries(series.map((color, index) => [`--chart-series-${index + 1}`, ensureContrast(color, background, 4.5)]));
}

// Solid warning and danger buttons need a readable label and a hover shade.
function resolveStateActionTokens(theme: ResolvedHackDeskTheme, dark: boolean): ResolvedHackDeskTheme {
  const warning = theme['--warning-default'];
  const destructive = theme['--destructive-default'];

  return {
    '--warning-foreground': isHexColor(warning) ? contrastText(warning) : 'var(--text-default)',
    '--destructive-hover': isHexColor(destructive) ? mix(destructive, dark ? '#FFFFFF' : '#000000', 85) : destructive,
  };
}

function resolveNativeSurfaceTokens(theme: ResolvedHackDeskTheme): ResolvedHackDeskTheme {
  const backgroundMuted = theme['--background-muted'];
  const scrollbarThumb = ensureContrast(theme['--border-bold'], backgroundMuted, 3);
  const focusRing = theme['--focus-ring'] ?? theme['--primary-default'];

  return {
    '--background-selected-solid': compositeThemeColor(theme['--background-selected'], theme['--background-default']),
    '--element-bg-hover-solid': compositeThemeColor(theme['--element-bg-hover'], theme['--background-default']),
    '--scrollbar-thumb': scrollbarThumb,
    '--scrollbar-track': backgroundMuted,
    '--selection-background': focusRing,
    '--selection-foreground': isHexColor(focusRing) ? contrastText(focusRing) : 'var(--primary-foreground)',
  };
}

function ensureContrast(value: string | undefined, background: string | undefined, minRatio: number) {
  if (!isHexColor(value) || !isHexColor(background) || contrastRatio(value, background) >= minRatio) {
    return value ?? '';
  }

  // Move toward whichever extreme stands out from the background, even when the color is lighter
  // than a light background (an accent of #FFFFFF on #FDFDFD).
  const target = contrastRatio('#000000', background) >= contrastRatio('#FFFFFF', background) ? '#000000' : '#FFFFFF';
  for (let weight = 95; weight >= 0; weight -= 5) {
    const candidate = mix(value, target, weight);
    if (contrastRatio(candidate, background) >= minRatio) {
      return candidate;
    }
  }

  return target;
}

function mix(from: string, to: string, fromWeightPercent: number) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const weight = Math.max(0, Math.min(100, fromWeightPercent)) / 100;
  return rgbToHex({
    r: a.r * weight + b.r * (1 - weight),
    g: a.g * weight + b.g * (1 - weight),
    b: a.b * weight + b.b * (1 - weight),
  });
}

function alpha(hex: string, opacity: number) {
  const { r, g, b } = hexToRgb(hex);
  return `rgb(${r} ${g} ${b} / ${Math.max(0, Math.min(1, opacity)).toFixed(2)})`;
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

function contrastText(hex: string) {
  if (contrastRatio('#FFFFFF', hex) >= 4.5) return '#FFFFFF';
  return contrastRatio('#000000', hex) > contrastRatio('#FFFFFF', hex) ? '#000000' : '#FFFFFF';
}

function readableText(background: string, preferred: string | undefined) {
  return isHexColor(preferred) && isHexColor(background) && contrastRatio(preferred, background) >= 4.5
    ? preferred
    : contrastText(background);
}
