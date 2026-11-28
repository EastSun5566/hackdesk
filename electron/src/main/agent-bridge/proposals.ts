import type { AgentProposalStatus } from '../../../../src/lib/agent-bridge';

/** A proposal nobody decided on within this time, say because its window reloaded, counts as expired. */
const PENDING_TTL_MS = 60 * 60 * 1000;
/** How many proposals are remembered for agents to look up. */
const MAX_REMEMBERED = 100;

type Entry = { status: AgentProposalStatus; createdAt: number };

/** What became of each proposal an agent made, so it can ask later. Kept in memory only. */
export function createAgentProposals({ now = Date.now }: { now?: () => number } = {}) {
  const entries = new Map<string, Entry>();

  function current(id: string) {
    const entry = entries.get(id);
    if (entry?.status === 'pending' && now() - entry.createdAt >= PENDING_TTL_MS) entry.status = 'expired';
    return entry;
  }

  return {
    add(id: string) {
      entries.set(id, { status: 'pending', createdAt: now() });
      // The oldest go first; a Map keeps insertion order.
      for (const key of entries.keys()) {
        if (entries.size <= MAX_REMEMBERED) break;
        entries.delete(key);
      }
    },

    /** Forgets a proposal the window did not show. */
    remove(id: string) {
      entries.delete(id);
    },

    /** Records the user's decision; a proposal already decided or unknown keeps what it has. */
    settle(id: string, status: Exclude<AgentProposalStatus, 'pending'>) {
      const entry = current(id);
      if (entry?.status === 'pending') entry.status = status;
    },

    status(id: string): AgentProposalStatus | null {
      return current(id)?.status ?? null;
    },
  };
}

export type AgentProposals = ReturnType<typeof createAgentProposals>;
