import { describe, expect, it } from 'vitest';

import { AI_ACTIONS } from './ai';
import { buildEditPrompt, EDIT_INSTRUCTIONS } from './prompts';

const base = { text: 'Hello wrold' };

describe('AI prompts', () => {
  it('gives every action its own instruction around the selection', () => {
    const prompts = AI_ACTIONS.map(action => buildEditPrompt({ ...base, action, instruction: 'Make it formal' }));
    expect(new Set(prompts.map(prompt => prompt.split('\n')[0])).size).toBe(AI_ACTIONS.length);
    for (const prompt of prompts) expect(prompt).toContain('<selection>\nHello wrold\n</selection>');
  });

  it('sends surrounding text as context only', () => {
    const prompt = buildEditPrompt({ ...base, action: 'fix', noteTitle: 'Draft\n"x"', context: { before: 'Intro.', after: 'Outro.' } });
    expect(prompt).toContain('Note title: Draft &quot;x&quot;');
    expect(prompt.indexOf('<before>\nIntro.\n</before>')).toBeLessThan(prompt.indexOf('<selection>'));
    expect(prompt.indexOf('<after>\nOutro.\n</after>')).toBeGreaterThan(prompt.indexOf('</selection>'));
    expect(EDIT_INSTRUCTIONS).toContain('Only the <selection> may change');
  });

  it('cleans up dictation without changing its language or adding to it', () => {
    const prompt = buildEditPrompt({ ...base, action: 'cleanup', text: '嗯 那個 我們明天開會' });
    expect(prompt).toContain('dictated by voice');
    expect(prompt).toContain("Keep the speaker's wording, meaning and language");
  });

  it('quotes a custom request so it stays the user\'s words', () => {
    expect(buildEditPrompt({ ...base, action: 'custom', instruction: 'say "hi"' })).toContain('"say \\"hi\\""');
    expect(buildEditPrompt({ ...base, action: 'translate', targetLanguage: 'Japanese' })).toContain('into Japanese');
  });

  it('asks a custom request for an addition when its command adds below', () => {
    expect(buildEditPrompt({ ...base, action: 'custom', instruction: 'List the to-dos', delivery: 'insert-below' }))
      .toContain('reply with only the new text to add after it: "List the to-dos"');
    expect(buildEditPrompt({ ...base, action: 'custom', instruction: 'Make it formal', delivery: 'replace' }))
      .toContain('reply with only the text that should replace it: "Make it formal"');
  });
});
