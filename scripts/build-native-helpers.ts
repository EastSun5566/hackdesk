import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(import.meta.dirname, '..');
/** SpeechAnalyzer and Foundation Models first shipped in the macOS 26 SDK. */
const MINIMUM_SDK = 26;

type NativeHelper = { source: string; output: string; archs: string[] };

const HELPERS: NativeHelper[] = [
  {
    source: join(root, 'native/speech-helper/main.swift'),
    output: join(root, 'build/native/hackdesk-speech'),
    archs: ['arm64', 'x86_64'],
  },
  {
    source: join(root, 'native/foundation-models-helper/main.swift'),
    output: join(root, 'build/native/hackdesk-foundation-models'),
    // Apple Intelligence needs Apple silicon.
    archs: ['arm64'],
  },
];

function isFresh({ source, output }: NativeHelper) {
  try {
    return statSync(output).mtimeMs >= statSync(source).mtimeMs;
  } catch {
    return false;
  }
}

function buildHelper({ source, output, archs }: NativeHelper) {
  const work = mkdtempSync(join(tmpdir(), 'hackdesk-native-'));
  try {
    const slices = archs.map((arch) => {
      const slice = join(work, arch);
      execFileSync('xcrun', [
        'swiftc', '-parse-as-library', '-O', '-target', `${arch}-apple-macos${MINIMUM_SDK}`, source, '-o', slice,
      ], { stdio: 'inherit' });
      return slice;
    });
    mkdirSync(join(output, '..'), { recursive: true });
    execFileSync('lipo', ['-create', ...slices, '-output', output], { stdio: 'inherit' });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Builds the dictation and Apple Intelligence helpers on macOS. Elsewhere, or with an SDK older
 * than macOS 26, it skips and both features report themselves unavailable, unless
 * HACKDESK_REQUIRE_SPEECH_HELPER=1 (release builds) turns the skip into a failure.
 */
function buildNativeHelpers({ required = process.env.HACKDESK_REQUIRE_SPEECH_HELPER === '1' } = {}) {
  const skip = (reason: string) => {
    if (required) throw new Error(`The native helpers are required but cannot be built: ${reason}`);
    console.warn(`Skipping the native helpers: ${reason}`);
  };
  if (process.platform !== 'darwin') return skip('they need macOS.');
  let sdk: string;
  try {
    sdk = execFileSync('xcrun', ['--show-sdk-version'], { encoding: 'utf8' }).trim();
  } catch {
    return skip('Xcode command line tools are not installed.');
  }
  if (Number.parseInt(sdk, 10) < MINIMUM_SDK) return skip(`they need the macOS ${MINIMUM_SDK} SDK; this Mac has ${sdk}.`);
  for (const helper of HELPERS) {
    if (!isFresh(helper)) buildHelper(helper);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    buildNativeHelpers();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
