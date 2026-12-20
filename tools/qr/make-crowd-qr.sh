#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
url="${1:-}"
out="${2:-$here/out}"

if [ -z "$url" ]; then
  url="$(curl -fsS http://127.0.0.1:8787/api/session 2>/dev/null | jq -r .crowdUrl || true)"
fi
if [ -z "$url" ] || [ "$url" = "null" ]; then
  url="$("/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe" -NoProfile -Command "(Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 'http://127.0.0.1:8787/api/session').Content" 2>/dev/null | jq -r .crowdUrl || true)"
fi
if [ -z "$url" ] || [ "$url" = "null" ]; then
  echo "Could not read the crowd URL from the bridge; pass it as the first argument." >&2
  exit 1
fi

mkdir -p "$out"

typst compile --input "url=$url" --input mode=poster "$here/crowd-qr.typ" "$out/crowd-qr-poster-a4.pdf"
typst compile --input "url=$url" --input mode=poster --format png --ppi 150 "$here/crowd-qr.typ" "$out/crowd-qr-poster-a4.png"
typst compile --input "url=$url" --input mode=cards "$here/crowd-qr.typ" "$out/crowd-qr-cards-a4.pdf"
typst compile --input "url=$url" --input mode=cards --format png --ppi 150 "$here/crowd-qr.typ" "$out/crowd-qr-cards-a4.png"

printf 'Crowd URL: %s\n' "$url"
printf 'Wrote: %s\n' "$out"
