import { randomUUID } from 'node:crypto';

import type { PluginPermission } from '../../../../src/core/plugin-manifest';
import type { PluginQuestion, UserPlugin } from '../../../../src/lib/user-plugins';

/** What the user allowed, or null when they said no. */
type Answer = PluginPermission[] | null;
type Pending = { question: PluginQuestion; waiting: ((answer: Answer) => void)[] };

/**
 * Asks the user about plugins for coding agents, one plugin at a time, in every window. A question stays
 * until it is answered, also when the agent stops waiting; asking again then waits for the same answer.
 */
export function createPluginQuestions(onDidChange: (question: PluginQuestion | null) => void) {
  const pending = new Map<string, Pending>();
  const current = () => pending.values().next().value?.question ?? null;

  return {
    current,
    ask(plugin: UserPlugin, about: PluginQuestion['about']) {
      return new Promise<Answer>((resolve) => {
        const asked = pending.get(plugin.id);
        const waiting = [...asked?.waiting ?? [], resolve];
        const same = JSON.stringify(asked?.question.plugin) === JSON.stringify(plugin) && asked?.question.about === about;
        pending.set(plugin.id, { question: asked && same ? asked.question : { key: randomUUID(), about, plugin }, waiting });
        onDidChange(current());
      });
    },
    answer(key: string, allowed: boolean) {
      const found = [...pending].find(([, { question }]) => question.key === key);
      // Another window has answered it, or it has changed since this one showed it.
      if (!found) return;
      const [id, { question, waiting }] = found;
      pending.delete(id);
      onDidChange(current());
      for (const resolve of waiting) resolve(allowed ? question.plugin.files?.permissions ?? [] : null);
    },
  };
}

export type PluginQuestions = ReturnType<typeof createPluginQuestions>;
