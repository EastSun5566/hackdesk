#!/usr/bin/env bash
# Runs linux-tray.spec.ts against a stand-in for a Linux panel's tray: a StatusNotifierWatcher on
# its own D-Bus session (electron/e2e/fixtures/status-notifier-host.py), the protocol KDE Plasma,
# the GNOME AppIndicator extension and most other panels use. Needs python3-dbus, python3-gi,
# libnotify4 (Electron's Linux notifications; the .deb depends on it) and an X display (run it
# under xvfb-run on a headless machine). Run it after `pnpm run build`.
#
#   xvfb-run --auto-servernum scripts/e2e-linux-tray.sh
#
# Set PYTHON to a Python with dbus and gi when /usr/bin/python3 lacks them.
set -euo pipefail
cd "$(dirname "$0")/.."

# Without desktop variables Chromium sends the panel the icon's pixels, as it does on KDE. On GNOME
# it writes the icon to a file and sends its name instead, and the spec checks the pixels.
unset XDG_CURRENT_DESKTOP DESKTOP_SESSION KDE_FULL_SESSION

python=${PYTHON:-/usr/bin/python3}
if ! "$python" -c 'import dbus, gi' 2>/dev/null; then
  echo "$python cannot import dbus and gi: install python3-dbus and python3-gi, or set PYTHON." >&2
  exit 1
fi

# Not grep -q: it would stop reading early, and pipefail would count ldconfig's broken pipe.
if ! ldconfig -p | grep 'libnotify\.so\.4' >/dev/null; then
  echo "libnotify4 is missing: Electron sends no Linux notifications without it. Install libnotify4." >&2
  exit 1
fi

HACKDESK_E2E_TRAY_PYTHON="$python" dbus-run-session -- \
  pnpm exec playwright test --config electron/playwright.config.ts electron/e2e/linux-tray.spec.ts "$@"
