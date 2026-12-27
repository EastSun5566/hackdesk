#!/usr/bin/env bash
# Drags notes out of the app onto another one, with the real pointer of an X server of its own and a window manager.
# Run it after `pnpm run build`. Needs Xvfb, openbox and xdotool.
#
#   scripts/e2e-linux-drag-out.sh [playwright args ...]
set -euo pipefail
cd "$(dirname "$0")/.."

xvfb-run --auto-servernum -s '-screen 0 1600x900x24' bash -c '
  openbox &
  manager=$!
  trap "kill $manager 2>/dev/null || true" EXIT
  HACKDESK_DRAG_OUT=x11 HACKDESK_E2E_FOREGROUND=1 pnpm exec playwright test --config electron/playwright.config.ts electron/e2e/linux-drag-out.spec.ts "$@"
' bash "$@"
