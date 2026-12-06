import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// `audit:prod` skips Electron, a devDependency, though its runtime ships inside HackDesk. This asks
// the advisory source `pnpm audit` uses about the locked Electron version alone, so a runtime
// advisory fails the check while advisories for development tools stay with `audit:prod`.
// Unavailable or unreadable advisory data fails it too: the release must not pass unchecked.

const ADVISORIES_URL = 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk';
const BLOCKING = new Set(['high', 'critical']);

export type RuntimeAdvisory = { id: number; title: string; severity: string; vulnerableVersions: string; url: string };

function readAdvisory(value: unknown): RuntimeAdvisory {
  const advisory = value as Record<string, unknown> | null;
  if (
    typeof advisory !== 'object' || advisory === null
    || typeof advisory.id !== 'number' || typeof advisory.title !== 'string'
    || typeof advisory.severity !== 'string' || typeof advisory.vulnerable_versions !== 'string'
    || typeof advisory.url !== 'string'
  ) {
    throw new Error(`Unreadable advisory data for electron: ${JSON.stringify(value)}`);
  }
  return {
    id: advisory.id,
    title: advisory.title,
    severity: advisory.severity,
    vulnerableVersions: advisory.vulnerable_versions,
    url: advisory.url,
  };
}

/** Advisories that affect this Electron version, split by whether they block a release. */
export async function electronRuntimeAdvisories(version: string, fetchAdvisories: typeof fetch = fetch) {
  let response: Response;
  try {
    response = await fetchAdvisories(ADVISORIES_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ electron: [version] }),
    });
  } catch (error) {
    throw new Error(`Advisory data is unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`Advisory data is unavailable: HTTP ${response.status}`);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Advisory data is not JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new Error(`Unreadable advisory data: ${JSON.stringify(body)}`);
  }
  // Only Electron's entry counts; any other package in the reply is not the shipped runtime.
  const entry = (body as Record<string, unknown>).electron ?? [];
  if (!Array.isArray(entry)) throw new Error(`Unreadable advisory data for electron: ${JSON.stringify(entry)}`);
  const advisories = entry.map(readAdvisory);
  return {
    blocking: advisories.filter(advisory => BLOCKING.has(advisory.severity)),
    other: advisories.filter(advisory => !BLOCKING.has(advisory.severity)),
  };
}

function describe(advisory: RuntimeAdvisory) {
  return `${advisory.severity}: ${advisory.title} (${advisory.vulnerableVersions}) ${advisory.url}`;
}

/** Usage: node scripts/audit-electron-runtime.ts. Checks the Electron version installed from the lockfile. */
async function main() {
  const version = (createRequire(import.meta.url)('electron/package.json') as { version: string }).version;
  try {
    const { blocking, other } = await electronRuntimeAdvisories(version);
    for (const advisory of other) console.log(`electron ${version}, not blocking: ${describe(advisory)}`);
    if (blocking.length) {
      for (const advisory of blocking) console.error(`electron ${version}: ${describe(advisory)}`);
      console.error(`The shipped Electron runtime ${version} has ${blocking.length} high or critical advisor${blocking.length === 1 ? 'y' : 'ies'}. Upgrade Electron before releasing.`);
      process.exitCode = 1;
      return;
    }
    console.log(`electron ${version}: no high or critical advisories.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
