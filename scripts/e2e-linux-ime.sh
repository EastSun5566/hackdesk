#!/usr/bin/env bash
# Runs electron/e2e/linux-ime.spec.ts with a real input method, fcitx5 with Chewing (Zhuyin), on both
# Linux display servers: X11 under Xvfb, where Chromium uses GTK's input method module, and Wayland
# under a headless sway, where Chromium talks to the input method through the compositor
# (text-input-v3). Run it after `pnpm run build`. Needs fcitx5, fcitx5-chewing, fcitx5-frontend-gtk3,
# dbus-x11, Xvfb, xdotool, sway and wtype.
#
#   scripts/e2e-linux-ime.sh [playwright args ...]
set -euo pipefail
cd "$(dirname "$0")/.."

spec=electron/e2e/linux-ime.spec.ts

echo "== X11"
HACKDESK_IME=x11 xvfb-run --auto-servernum \
  pnpm exec playwright test --config electron/playwright.config.ts "$spec" "$@"

echo "== Wayland"
runtime=$(mktemp -d)
chmod 700 "$runtime"
trap 'rm -rf "$runtime"' EXIT
printf 'output HEADLESS-1 resolution 1400x900\n' > "$runtime/sway.config"
XDG_RUNTIME_DIR="$runtime" dbus-run-session -- bash -c '
  set -euo pipefail
  WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman \
    sway -c "$XDG_RUNTIME_DIR/sway.config" > "$XDG_RUNTIME_DIR/sway.log" 2>&1 &
  compositor=$!
  trap "kill $compositor 2>/dev/null || true" EXIT
  for _ in $(seq 1 100); do
    [ -S "$XDG_RUNTIME_DIR/wayland-1" ] && break
    sleep 0.1
  done
  if [ ! -S "$XDG_RUNTIME_DIR/wayland-1" ]; then
    cat "$XDG_RUNTIME_DIR/sway.log" >&2
    exit 1
  fi
  # A headless sway has no keyboard. With the input method running, sway 1.11 then gives windows a
  # keyboard without a keymap, and Chromium crashes on its first modifiers event. A virtual keyboard
  # that stays for the whole run gives the seat a keymap, as a real keyboard would.
  WAYLAND_DISPLAY=wayland-1 wtype -s 3600000 &
  keyboard=$!
  trap "kill $keyboard $compositor 2>/dev/null || true" EXIT
  env -u DISPLAY WAYLAND_DISPLAY=wayland-1 XDG_SESSION_TYPE=wayland HACKDESK_IME=wayland \
    pnpm exec playwright test --config electron/playwright.config.ts "$0" "$@"
' "$spec" "$@"
