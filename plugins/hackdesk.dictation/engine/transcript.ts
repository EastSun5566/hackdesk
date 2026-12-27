import { Converter } from 'opencc-js';

const HAN = /\p{Script=Han}/gu;
/** Characters of languages written without spaces between words. Korean has them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/u;

type Script = 'tw' | 'hk' | 'cn';

/** The Chinese characters a language is written in, or null for a language this doesn't concern. */
function scriptOf(locale: string): Script | null {
  const [language, ...rest] = locale.split('-');
  if (language === 'yue') return 'hk';
  if (language !== 'zh') return null;
  if (rest.includes('HK') || rest.includes('MO')) return 'hk';
  return rest.includes('TW') || rest.includes('Hant') ? 'tw' : 'cn';
}

const converters = new Map<string, (text: string) => string>();

function convert(text: string, from: 'cn' | 't', to: 'cn' | 't' | 'hk' | 'twp') {
  const key = `${from}-${to}`;
  // Built on first use: the tables take a moment.
  if (!converters.has(key)) converters.set(key, Converter({ from, to }));
  return converters.get(key)!(text);
}

/** How many characters are written differently in the other script. */
function countChanged(text: string, from: 'cn' | 't', to: 'cn' | 't') {
  return (text.match(HAN) ?? []).filter(character => convert(character, from, to) !== character).length;
}

/**
 * Writes Chinese in the characters of `locale`. The model answers in either script, whatever it is asked, so
 * this looks at the text. Text already in the right script stays as it is: converting it again changes words,
 * such as 說明了 to 說明瞭.
 */
export function writeInScript(text: string, locale: string) {
  const script = scriptOf(locale);
  // Kana means Japanese, which has characters of its own.
  if (!script || /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return text;
  const simplified = countChanged(text, 'cn', 't');
  const traditional = countChanged(text, 't', 'cn');
  if (script === 'cn') return traditional > simplified ? convert(text, 't', 'cn') : text;
  if (simplified <= traditional) return text;
  // With the words used in Taiwan as well, such as 軟體 for 软件. OpenCC writes 臺灣, most people 台灣.
  return script === 'tw' ? convert(text, 'cn', 'twp').replaceAll('臺', '台') : convert(text, 'cn', 'hk');
}

/** What to add to `before` for the next segment, with a space where two words would run together. */
export function continueTranscript(before: string, segment: string) {
  const text = segment.trim();
  if (!before || !text) return text;
  return UNSPACED.test(before.at(-1)!) || UNSPACED.test(text[0]!) ? text : ` ${text}`;
}
