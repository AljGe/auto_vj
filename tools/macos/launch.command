#!/bin/bash
# Opens auto-vj in its own browser profile without background throttling, like tools/windows/launch.ps1.
# Double-click it in Finder, or run: tools/macos/launch.command [url]
#   AUTOVJ_BROWSER=chrome|brave|edge|chromium   AUTOVJ_URL=https://...   DRY_RUN=1 prints the command

set -euo pipefail

url="${1:-${AUTOVJ_URL:-http://localhost:8787/}}"
browser="${AUTOVJ_BROWSER:-chrome}"
case "$browser" in
  chrome) app="Google Chrome" ;;
  brave) app="Brave Browser" ;;
  edge) app="Microsoft Edge" ;;
  chromium) app="Chromium" ;;
  *) echo "unknown AUTOVJ_BROWSER '$browser' (chrome, brave, edge, chromium)" >&2; exit 2 ;;
esac
if [ ! -d "/Applications/$app.app" ] && [ ! -d "$HOME/Applications/$app.app" ]; then
  echo "$app not found in /Applications" >&2
  exit 1
fi
profile="$HOME/Library/Application Support/autovj/$browser-profile"
args=(
  "$url"
  "--user-data-dir=$profile"
  # The control window runs the audio and the beat model: keep it at full priority when the output covers it.
  --disable-renderer-backgrounding
  --disable-background-timer-throttling
  --disable-backgrounding-occluded-windows
  --autoplay-policy=no-user-gesture-required
  --no-first-run
  --no-default-browser-check
)
echo "auto-vj: $browser, profile $profile, $url"
if [ -n "${DRY_RUN:-}" ]; then
  printf ' open -na %q --args' "$app"
  printf ' %q' "${args[@]}"
  echo
  exit 0
fi
exec open -na "$app" --args "${args[@]}"
