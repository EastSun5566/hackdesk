#!/usr/bin/env bash
# Builds two releases of HackDesk, 900.0.0 and 900.0.1, whose updates come from a local feed, then
# runs electron/e2e/linux-updates.spec.ts: the 900.0.0 AppImage and .deb must each update
# themselves to 900.0.1. Run it after `pnpm run build`. Linux only; needs Xvfb, xdotool, FUSE 2
# for the AppImage, and root or passwordless sudo to install the .deb.
#
#   scripts/e2e-linux-updates.sh [playwright args ...]
set -euo pipefail
cd "$(dirname "$0")/.."

out="$PWD/release/update-fixtures"
rm -rf "$out"
mkdir -p "$out"

# The release config, with a version and a feed of its own. The spec serves the feed.
config() {
  node -e '
    const [version, output] = process.argv.slice(1);
    const { build } = require("./package.json");
    build.extraMetadata = { version };
    build.publish = { provider: "generic", url: "http://127.0.0.1:8765/", channel: "latest" };
    build.directories = { ...build.directories, output };
    process.stdout.write(JSON.stringify(build));
  ' "$1" "$2"
}
config 900.0.0 "$out/old" > "$out/old.json"
config 900.0.1 "$out/new" > "$out/new.json"

# The old .deb first: it writes resources/package-type into the unpacked app, so the AppImage built
# from that app carries the .deb's file, as a release AppImage can. It must still update as one.
pnpm exec electron-builder --linux deb --config "$out/old.json" --publish never
pnpm exec electron-builder --linux AppImage --prepackaged "$(ls -d "$out"/old/linux*-unpacked)" \
  --config "$out/old.json" --publish never
pnpm exec electron-builder --linux AppImage deb --config "$out/new.json" --publish never

HACKDESK_UPDATE_FIXTURES="$out" xvfb-run --auto-servernum pnpm exec playwright test \
  --config electron/playwright.packaged.config.ts electron/e2e/linux-updates.spec.ts "$@"
