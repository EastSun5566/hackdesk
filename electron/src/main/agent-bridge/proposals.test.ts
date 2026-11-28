import { describe, expect, it } from 'vitest';

import { createAgentProposals } from './proposals';

describe('agent proposals', () => {
  it('keeps a proposal pending until the first decision, which then stays', () => {
    const proposals = createAgentProposals();
    proposals.add('p1');
    expect(proposals.status('p1')).toBe('pending');

    proposals.settle('p1', 'discarded');
    proposals.settle('p1', 'accepted');

    expect(proposals.status('p1')).toBe('discarded');
  });

  it('ignores decisions for proposals it does not know, and forgets removed ones', () => {
    const proposals = createAgentProposals();
    proposals.settle('unknown', 'accepted');
    expect(proposals.status('unknown')).toBeNull();

    proposals.add('p1');
    proposals.remove('p1');
    proposals.settle('p1', 'accepted');
    expect(proposals.status('p1')).toBeNull();
  });

  it('counts a proposal nobody decided on within an hour as expired', () => {
    let time = 0;
    const proposals = createAgentProposals({ now: () => time });
    proposals.add('p1');

    time = 59 * 60 * 1000;
    expect(proposals.status('p1')).toBe('pending');
    time = 60 * 60 * 1000;
    expect(proposals.status('p1')).toBe('expired');
    proposals.settle('p1', 'accepted');
    expect(proposals.status('p1')).toBe('expired');
  });

  it('remembers the latest hundred proposals', () => {
    const proposals = createAgentProposals();
    for (let index = 0; index < 101; index += 1) proposals.add(`p${index}`);

    expect(proposals.status('p0')).toBeNull();
    expect(proposals.status('p1')).toBe('pending');
    expect(proposals.status('p100')).toBe('pending');
  });
});
