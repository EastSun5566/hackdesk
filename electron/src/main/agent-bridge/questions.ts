import { randomUUID } from 'node:crypto';

import type { AgentQuestion, AgentQuestionContent } from '../../../../src/lib/agent-bridge';
import { CliError, type CliAnswer } from './cli';

/** An agent's shell may give up after a minute or two, so a command that asks answers before that. */
const WAIT_MS = 50_000;
const EXPIRES_MS = 60 * 60_000;
/** The status of a command whose question is still open. */
const STILL_OPEN = 3;
/** So many commands that asked can still be asked about. */
const MAX_KEPT = 100;

/**
 * Asks the user, and gives the question they agreed to, or null when they said no. Fails when HackDesk can't ask now, or when the question ends without an
 * answer. `refresh` gives the question as it is after a note changed, or fails when it no longer fits.
 */
export type AskUser = (content: AgentQuestionContent, refresh?: () => Promise<AgentQuestionContent>) => Promise<AgentQuestionContent | null>;

type Open = {
  question: AgentQuestion;
  refresh?: () => Promise<AgentQuestionContent>;
  answer: (agreed: AgentQuestionContent | null) => void;
  fail: (error: Error) => void;
  expiry: NodeJS.Timeout;
};

/**
 * Asks the user for agents, one question at a time, in every window (RFC 0002, Waiting for the user). A question stays
 * when the agent stops waiting, and `wait` gives what came of the command that asked.
 */
export function createAgentQuestions({ onDidChange, hasWindow }: {
  onDidChange: (question: AgentQuestion | null) => void;
  hasWindow: () => boolean;
}) {
  let open: Open | null = null;
  let checks = 0;
  /** What the commands that asked say in the end, by the id of their question. */
  const commands = new Map<string, Promise<CliAnswer>>();

  function close() {
    const closed = open;
    if (closed) clearTimeout(closed.expiry);
    open = null;
    if (closed) onDidChange(null);
    return closed;
  }

  const expire = (why: string) => close()?.fail(new CliError(`expired: ${why} Nothing was done.`));

  function checkFree() {
    if (open) throw new CliError(`HackDesk is already asking the user something, and asks one thing at a time. Wait for the answer first: hackdesk answer ${open.question.id}`);
    if (!hasWindow()) throw new CliError('HackDesk has to ask the user, and no window is open. Ask them to open one, then try again.');
  }

  function ask(content: AgentQuestionContent, refresh?: Open['refresh']) {
    checkFree();
    const id = randomUUID().slice(0, 8);
    return {
      id,
      answer: new Promise<AgentQuestionContent | null>((answer, fail) => {
        open = {
          question: { id, ...content }, refresh, answer, fail,
          expiry: setTimeout(() => expire('The user did not answer within an hour.'), EXPIRES_MS),
        };
        onDidChange(open.question);
      }),
    };
  }

  async function wait(id: string): Promise<CliAnswer> {
    const command = commands.get(id);
    if (!command) {
      return { exit: 1, output: `HackDesk doesn’t know the question ${id}, so it can’t tell what happened. Ask the user before you run the command again.\n` };
    }
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<null>((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
    const answer = await Promise.race([command, tooLong]);
    clearTimeout(timer);
    return answer ?? {
      exit: STILL_OPEN,
      output: `${open && commands.get(open.question.id) === command ? 'The user has not answered yet, and the question is still open in HackDesk.' : 'The user agreed, and HackDesk is still at it.'} `
        + `Don’t run the command again. Run: hackdesk answer ${id}\n`,
    };
  }

  return {
    current: () => open?.question ?? null,
    wait,
    /** Fails when a question can't be asked now, so that a command that needs one does nothing before it. */
    checkFree,

    /** Runs a command. Once it has asked something, this answers when the command is done or has waited long enough. */
    async run(command: (ask: AskUser) => Promise<CliAnswer>): Promise<CliAnswer> {
      let setAsked: (id: string) => void;
      const asked = new Promise<string>((resolve) => { setAsked = resolve; });
      // It starts a little later, when there is an answer to keep. It can ask more than once, and each question leads to it.
      const answer: Promise<CliAnswer> = Promise.resolve().then(() => command(async (content, refresh) => {
        const question = ask(content, refresh);
        commands.set(question.id, answer);
        for (const id of [...commands.keys()].slice(0, -MAX_KEPT)) commands.delete(id);
        setAsked(question.id);
        return question.answer;
      }));
      const first = await Promise.race([answer, asked]);
      return typeof first === 'string' ? wait(first) : first;
    },

    /** The user's answer. One to a question that is gone, or that another window has answered, does nothing. */
    answer(id: string, agrees: boolean) {
      if (open?.question.id !== id) return;
      const { question } = open;
      close()?.answer(agrees ? question : null);
    },

    /** A note changed, which the question may be about. */
    async check() {
      const asked = open;
      if (!asked?.refresh) return;
      const check = checks += 1;
      const isLatest = () => open === asked && check === checks;
      try {
        const question = { id: asked.question.id, ...await asked.refresh() };
        if (!isLatest() || JSON.stringify(question) === JSON.stringify(asked.question)) return;
        asked.question = question;
        onDidChange(question);
      } catch (error) {
        if (isLatest()) expire(error instanceof Error ? error.message : String(error));
      }
    },

    expire,
  };
}

export type AgentQuestions = ReturnType<typeof createAgentQuestions>;
