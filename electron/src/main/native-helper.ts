import { existsSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';

export type HelperApp = { isPackaged: boolean; getAppPath: () => string };

/** Darwin 25 is macOS 26, the first with SpeechAnalyzer and Foundation Models. */
export function isMacOS26OrLater() {
  return process.platform === 'darwin' && Number.parseInt(release(), 10) >= 25;
}

/** A Swift helper scripts/build-native-helpers.ts built: in the app's resources when packaged, in build/native during development. */
export function findNativeHelper(app: HelperApp, name: string) {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'native', name)
    : join(app.getAppPath(), 'build', 'native', name);
  return existsSync(path) ? path : null;
}
