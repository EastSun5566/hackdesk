import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type HelperApp = { isPackaged: boolean; getAppPath: () => string };

/** A helper or library that scripts/ builds or copies to build/native: in the app's resources when packaged, there during development. */
export function findNativeHelper(app: HelperApp, name: string) {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'native', name)
    : join(app.getAppPath(), 'build', 'native', name);
  return existsSync(path) ? path : null;
}
