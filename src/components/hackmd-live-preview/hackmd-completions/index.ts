import { autocompletion } from '@codemirror/autocomplete';
import type { Extension } from '@codemirror/state';

import { noteLinkSources, pastedUrlTracking } from './note-links';
import { frontMatterSources } from './front-matter';
import { syntaxSources } from './syntax';

/** Every suggestion the editor offers for HackMD syntax, from one autocompletion so their settings agree. */
export function hackmdCompletions(): Extension {
  return [
    pastedUrlTracking,
    autocompletion({
      override: [...noteLinkSources, ...syntaxSources, ...frontMatterSources],
      icons: false,
    }),
  ];
}
