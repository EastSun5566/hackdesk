import { expect, it } from 'vitest';

import { readCommandArgs } from './command-args';

const command = {
  id: 'me.journal.add',
  args: {
    type: 'object' as const,
    properties: {
      text: { type: 'string' as const },
      mood: { type: 'string' as const, enum: ['good', 'bad'] },
      times: { type: 'integer' as const },
      score: { type: 'number' as const },
      pinned: { type: 'boolean' as const },
    },
    required: ['text'],
  },
};

it('gives the values with their types, also when each came as text', () => {
  const values = { text: '12', mood: 'good', times: 2, score: 1.5, pinned: false };
  expect(readCommandArgs(command, values)).toEqual(values);
  expect(readCommandArgs(command, { text: '12', mood: 'good', times: '2', score: '1.5', pinned: 'false' })).toEqual(values);
  expect(readCommandArgs(command, { text: '' })).toEqual({ text: '' });
  expect(readCommandArgs({ id: 'me.journal.show' }, {})).toBeUndefined();
});

it.each([
  [{}, 'me.journal.add needs the argument text.'],
  [{ text: 'a', when: 'now' }, 'me.journal.add has no argument when. It takes text, mood, times, score, pinned.'],
  [{ text: 'a', constructor: 'b' }, 'me.journal.add has no argument constructor.'],
  [{ text: 1 }, 'text must be text.'],
  [{ text: 'a', mood: 'so-so' }, 'mood must be one of good, bad.'],
  [{ text: 'a', times: '1.5' }, 'times must be a whole number.'],
  [{ text: 'a', times: ' ' }, 'times must be a whole number.'],
  [{ text: 'a', score: 'high' }, 'score must be a number.'],
  [{ text: 'a', pinned: 'yes' }, 'pinned must be true or false.'],
])('says what is wrong with %j', (given, problem) => {
  expect(() => readCommandArgs(command, given)).toThrow(problem);
});

it('says that a command takes none', () => {
  expect(() => readCommandArgs({ id: 'me.journal.show' }, { text: 'a' })).toThrow('me.journal.show takes no arguments.');
});
