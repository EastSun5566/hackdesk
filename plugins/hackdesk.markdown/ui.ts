import { definePlugin } from '@hackdesk/plugin';

import { showCsv } from './csv';
import './markdown.css';
import { showMath } from './math';
import { showDiagram } from './mermaid';

export default definePlugin((hd) => {
  const { register } = hd.markdown.fences;
  for (const language of ['math', 'tex', 'latex']) register(language, showMath);
  register('mermaid', showDiagram);
  register('csvpreview', showCsv);
});
