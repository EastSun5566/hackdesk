import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AgentQuestionContent } from '../../../../src/lib/agent-bridge';
import type { CliAnswer } from './cli';
import { createAgentQuestions, type AskUser } from './questions';

const content = (title = 'Delete Plan?'): AgentQuestionContent => ({ kind: 'confirm', title, detail: 'It goes to the trash.', confirmLabel: 'Delete' });
const onDidChange = vi.fn();
const hasWindow = vi.fn();
const start = () => createAgentQuestions({ onDidChange, hasWindow });
let questions: ReturnType<typeof start>;

/** A command that asks, and says what came of it. */
const command = (refresh?: Parameters<AskUser>[1], work: () => Promise<void> = async () => undefined) => async (ask: AskUser): Promise<CliAnswer> => {
  try {
    if (!await ask(content(), refresh)) return { exit: 1, output: 'no' };
    await work();
    return { exit: 0, output: 'done' };
  } catch (error) {
    return { exit: 1, output: (error as Error).message };
  }
};
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  hasWindow.mockReturnValue(true);
  questions = start();
});
afterEach(() => { vi.useRealTimers(); });

it('answers at once for a command that asks nothing', async () => {
  expect(await questions.run(async () => ({ exit: 0, output: 'done' }))).toEqual({ exit: 0, output: 'done' });
  expect(onDidChange).not.toHaveBeenCalled();
});

it('does what the user agrees to, and nothing when they do not', async () => {
  for (const [agrees, answer] of [[true, { exit: 0, output: 'done' }], [false, { exit: 1, output: 'no' }]] as const) {
    const running = questions.run(command());
    await settle();
    const question = questions.current()!;
    expect(question).toEqual({ id: expect.stringMatching(/^[\da-f]{8}$/) as string, ...content() });
    expect(onDidChange).toHaveBeenLastCalledWith(question);
    questions.answer(question.id, agrees);
    expect(await running).toEqual(answer);
    expect(onDidChange).toHaveBeenLastCalledWith(null);
    // Asking later gives the same.
    expect(await questions.wait(question.id)).toEqual(answer);
  }
});

it('stops waiting after 50 seconds, and the question stays', async () => {
  const running = questions.run(command());
  await vi.advanceTimersByTimeAsync(49_000);
  const { id } = questions.current()!;
  const stopped = vi.fn();
  void running.then(stopped);
  await settle();
  expect(stopped).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  const stillOpen = { exit: 3, output: expect.stringMatching(new RegExp(`still open.*Don’t run the command again\\. Run: hackdesk answer ${id}\n$`)) as string };
  expect(await running).toEqual(stillOpen);

  const waiting = questions.wait(id);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(await waiting).toEqual(stillOpen);
  const again = questions.wait(id);
  questions.answer(id, true);
  expect(await again).toEqual({ exit: 0, output: 'done' });
});

it('says that it is still at it when the work takes long', async () => {
  let finish!: () => void;
  const running = questions.run(command(undefined, () => new Promise((resolve) => { finish = resolve; })));
  await settle();
  const { id } = questions.current()!;
  questions.answer(id, true);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(await running).toEqual({ exit: 3, output: expect.stringContaining('still at it') as string });
  finish();
  expect(await questions.wait(id)).toEqual({ exit: 0, output: 'done' });
});

it('knows a command by each of its questions', async () => {
  const running = questions.run(async (ask) => {
    await ask(content());
    await ask(content('Delete Plans?'));
    return { exit: 0, output: 'done' };
  });
  await settle();
  const first = questions.current()!.id;
  questions.answer(first, true);
  await settle();
  const second = questions.current()!.id;
  expect(second).not.toBe(first);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(await running).toEqual({ exit: 3, output: expect.stringContaining('still open') as string });
  const waiting = [questions.wait(first), questions.wait(second)];
  questions.answer(second, true);
  expect(await Promise.all(waiting)).toEqual([{ exit: 0, output: 'done' }, { exit: 0, output: 'done' }]);
});

it('asks one thing at a time, and only in a window', async () => {
  void questions.run(command());
  await settle();
  const first = questions.current()!;
  expect(await questions.run(command())).toEqual({ exit: 1, output: expect.stringContaining(`hackdesk answer ${first.id}`) as string });
  expect(() => questions.checkFree()).toThrow('one thing at a time');
  expect(questions.current()).toBe(first);

  questions.answer(first.id, true);
  hasWindow.mockReturnValue(false);
  expect(await questions.run(command())).toEqual({ exit: 1, output: expect.stringContaining('no window is open') as string });
  expect(questions.current()).toBeNull();
});

it('ends a question after an hour, and a late answer does nothing', async () => {
  const work = vi.fn(async () => undefined);
  void questions.run(command(undefined, work));
  await settle();
  const { id } = questions.current()!;
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(questions.current()).toBeNull();
  questions.answer(id, true);
  expect(await questions.wait(id)).toEqual({ exit: 1, output: expect.stringMatching(/^expired: .*hour\. Nothing was done\.$/) as string });
  expect(work).not.toHaveBeenCalled();
});

it('follows the note a question is about, and ends it when it no longer fits', async () => {
  const refresh = vi.fn(async () => content());
  const running = questions.run(command(refresh));
  await settle();
  const { id } = questions.current()!;
  await questions.check();
  expect(onDidChange).toHaveBeenCalledOnce();
  refresh.mockResolvedValueOnce(content('Delete Plans?'));
  await questions.check();
  expect(questions.current()).toEqual({ id, ...content('Delete Plans?') });
  expect(onDidChange).toHaveBeenLastCalledWith(questions.current());

  // An earlier look that comes in late is no news.
  let late!: (value: AgentQuestionContent) => void;
  refresh.mockReturnValueOnce(new Promise((resolve) => { late = resolve; })).mockResolvedValueOnce(content('Delete it?'));
  const first = questions.check();
  await questions.check();
  late(content('Delete Plan 1?'));
  await first;
  expect(questions.current()).toMatchObject({ title: 'Delete it?' });

  refresh.mockRejectedValueOnce(new Error('The text is gone.'));
  await questions.check();
  expect(questions.current()).toBeNull();
  expect(await running).toEqual({ exit: 1, output: 'expired: The text is gone. Nothing was done.' });
});

it('can’t tell what happened to a question it does not know', async () => {
  expect(await questions.wait('abc')).toEqual({ exit: 1, output: expect.stringContaining('Ask the user before you run the command again') as string });
});
