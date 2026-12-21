#!/usr/bin/env bash
# Runs the Wayland E2E spec inside a headless GNOME Wayland session: mutter, the compositor GNOME
# Shell uses, with a virtual monitor, a virtual mouse and its own D-Bus session. No X server is
# involved, so the app runs as a native Wayland client, as it does on a Wayland desktop. Needs mutter
# and python3-gi.
#
#   scripts/e2e-linux-wayland.sh [spec ...]
set -euo pipefail

# Set PYTHON to a Python with gi when /usr/bin/python3 lacks it.
python=${PYTHON:-/usr/bin/python3}
if ! "$python" -c 'import gi' 2>/dev/null; then
  echo "$python cannot import gi: install python3-gi, or set PYTHON." >&2
  exit 1
fi
export HACKDESK_E2E_WAYLAND_PYTHON=$python

if [ "$#" -eq 0 ]; then
  set -- electron/e2e/linux-wayland.spec.ts
fi

runtime=$(mktemp -d)
chmod 700 "$runtime"
trap 'rm -rf "$runtime"' EXIT

XDG_RUNTIME_DIR="$runtime" dbus-run-session -- bash -c '
  set -euo pipefail
  mutter --headless --wayland --no-x11 --virtual-monitor 1400x900 --wayland-display wayland-e2e \
    > "$XDG_RUNTIME_DIR/mutter.log" 2>&1 &
  compositor=$!
  trap "kill $compositor 2>/dev/null || true" EXIT
  for _ in $(seq 1 100); do
    [ -S "$XDG_RUNTIME_DIR/wayland-e2e" ] && break
    sleep 0.1
  done
  if [ ! -S "$XDG_RUNTIME_DIR/wayland-e2e" ]; then
    cat "$XDG_RUNTIME_DIR/mutter.log" >&2
    exit 1
  fi
  # Without a mouse, Chromium reports (hover: none) and hover styles never apply.
  mkfifo "$XDG_RUNTIME_DIR/pointer"
  "$HACKDESK_E2E_WAYLAND_PYTHON" electron/e2e/fixtures/mutter-virtual-pointer.py > "$XDG_RUNTIME_DIR/pointer" &
  pointer=$!
  trap "kill $pointer $compositor 2>/dev/null || true" EXIT
  if ! read -r -t 10 ready < "$XDG_RUNTIME_DIR/pointer" || [ "$ready" != ready ]; then
    echo "Could not add a virtual mouse to mutter." >&2
    exit 1
  fi
  env -u DISPLAY WAYLAND_DISPLAY=wayland-e2e XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME \
    pnpm exec playwright test --config electron/playwright.config.ts "$@"
' bash "$@"
