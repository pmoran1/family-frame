#!/bin/bash
# Build and verify a signed APK, then exercise the dashboard extracted from it.
set -euo pipefail
cd "$(dirname "$0")/.."

app/build.sh
archive="$(mktemp -d)"
trap 'rm -rf "$archive"' EXIT
unzip -q app/build/family-frame.apk 'assets/*' -d "$archive"
SMART_FRAME_APK_ASSETS="$archive/assets" npm exec -- playwright test --grep @apk
