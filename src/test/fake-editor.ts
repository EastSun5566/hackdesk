import type { Editor } from '@/core/editors';

/** An editor for tests of what asks one: empty, and it does nothing it isn't told to. */
export function createFakeEditor<Overrides extends Partial<Editor>>(overrides?: Overrides) {
  const editor = {
    getText: () => '',
    getSelection: () => ({ from: 0, to: 0, text: '' }),
    replaceText: () => false,
    shortcutLetters: () => null,
    focus: () => undefined,
    insertText: () => undefined,
    openSearch: () => undefined,
    setCursor: () => undefined,
    revealText: () => false,
    revealRange: () => false,
  } satisfies Editor;
  return { ...editor, ...overrides } as Editor & Overrides;
}
