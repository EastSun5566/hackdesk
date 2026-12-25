#!/usr/bin/env bash
# Runs the E2E specs that need a real Linux keyring: each spec gets its own D-Bus session with
# an unlocked gnome-keyring Secret Service, and the app uses it instead of the basic store
# Playwright's launcher forces (HACKDESK_E2E_SYSTEM_KEYRING, see linux-password-store.ts).
# Needs gnome-keyring and an X display (run it under xvfb-run on a headless machine).
#
#   xvfb-run --auto-servernum scripts/e2e-linux-keyring.sh
set -euo pipefail

specs=(
  electron/e2e/secure-token-storage.spec.ts
  electron/e2e/plugin-secrets.spec.ts
  electron/e2e/linux-keyring-locked.spec.ts
)

for spec in "${specs[@]}"; do
  # A spec may lock the keyring, so none shares a session with another.
  dbus-run-session -- bash -c '
    set -euo pipefail
    # A throwaway keyring directory, so a developer'"'"'s own login keyring is never touched. The
    # daemon creates the default "login" collection there with this password, unlocked.
    keyrings=$(mktemp -d)
    trap '"'"'rm -rf "$keyrings"'"'"' EXIT
    eval "$(printf %s hackdesk-e2e | XDG_DATA_HOME="$keyrings" gnome-keyring-daemon --unlock --components=secrets | sed "s/^/export /")"
    # Without desktop variables the app picks the Secret Service, the keyring started here, as it
    # does on an unrecognized desktop. On KDE, Chromium would otherwise pick KDE Wallet.
    unset XDG_CURRENT_DESKTOP DESKTOP_SESSION KDE_FULL_SESSION
    HACKDESK_E2E_SYSTEM_KEYRING=1 pnpm exec playwright test --config electron/playwright.config.ts "$1"
  ' bash "$spec"
done
