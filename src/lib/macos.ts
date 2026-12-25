import { release } from 'node:os';

/** Darwin 25 is macOS 26, the first with SpeechAnalyzer and Foundation Models. */
export function isMacOS26OrLater() {
  return process.platform === 'darwin' && Number.parseInt(release(), 10) >= 25;
}
