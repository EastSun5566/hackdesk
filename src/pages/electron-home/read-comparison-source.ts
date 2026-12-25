import type { DocumentSummary, HackDeskElectronAPI } from '@/lib/electron-api';
import { readNote } from './read-note';

/** Never writes the editor's query cache or baseline. */
export async function readComparisonSource(api: HackDeskElectronAPI | undefined, document: DocumentSummary, signal: AbortSignal) {
  if (!api) throw new Error('Comparison needs the HackDesk desktop app.');
  signal.throwIfAborted();
  const value = await readNote(api, document, signal);
  signal.throwIfAborted();
  if (value.source !== 'remote') throw new Error('Could not load the latest note. Your draft is kept.');
  return { title: value.data.title, content: value.data.content };
}
