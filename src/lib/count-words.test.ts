import { expect, it } from 'vitest';

import { countWordsInText } from './count-words';

it('counts latin words and CJK characters separately', () => {
  expect(countWordsInText('')).toBe(0);
  expect(countWordsInText('hello world')).toBe(2);
  expect(countWordsInText('你好world')).toBe(3);
  expect(countWordsInText('こんにちは')).toBe(5);
});
