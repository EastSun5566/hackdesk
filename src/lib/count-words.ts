const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** Markdown-style word count: each CJK glyph is a word; other text splits on whitespace. */
export function countWordsInText(text: string): number {
  let count = 0;
  let inWord = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (CJK_CHAR.test(char)) {
      if (inWord) inWord = false;
      count += 1;
      continue;
    }
    if (/\s/.test(char)) {
      inWord = false;
      continue;
    }
    if (!inWord) {
      inWord = true;
      count += 1;
    }
  }
  return count;
}
