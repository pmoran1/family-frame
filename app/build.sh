#!/bin/bash
# Builds the viewer APK without Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner.
# Usage: app/build.sh            (output: app/build/family-frame.apk)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17}"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="${ANDROID_SDK_ROOT:-/opt/homebrew/share/android-commandlinetools}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
PLATFORM="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
OUT="$HERE/build"
KEYSTORE="$HERE/debug.keystore"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex" "$OUT/assets"

# The page shown by the app is the mockup page, with its data file and photos.
for asset in grid.html sample-data.js dashboard-state.js frame-transport.js live-grid.js frame-weather.js; do
  cp "$ROOT/mockup/$asset" "$OUT/assets/"
done
# Root certificates the app trusts when calling the service.
cp "$HERE/assets/roots.pem" "$OUT/assets/"
# Map outlines and town positions for the pop-up (tools/build-map-data.py).
cp -R "$ROOT/mockup/map" "$OUT/assets/"
# The house, globe and flag pictures.
cp -R "$ROOT/mockup/emoji" "$OUT/assets/"
# Weather icons.
cp -R "$ROOT/mockup/weather" "$OUT/assets/"
# config.js holds the service address and viewer token. Without it the app shows samples.
if [ -f "$ROOT/mockup/config.js" ]; then cp "$ROOT/mockup/config.js" "$OUT/assets/"; else : > "$OUT/assets/config.js"; fi
mkdir -p "$OUT/assets/photos"
find "$ROOT/mockup/photos" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) \
  -exec cp {} "$OUT/assets/photos/" \;

"$BT/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM" \
  --manifest "$HERE/AndroidManifest.xml" -A "$OUT/assets"

javac -source 8 -target 8 -Xlint:-options -bootclasspath "$PLATFORM" \
  -d "$OUT/classes" $(find "$HERE/src" -name '*.java')

"$BT/d8" --min-api 23 --lib "$PLATFORM" --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

(cd "$OUT/dex" && zip -q -j "$OUT/base.apk" classes.dex)
"$BT/zipalign" -f 4 "$OUT/base.apk" "$OUT/aligned.apk"

# A local signing key, created once. It is not committed.
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass android -keypass android \
    -alias debug -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Family Frame Debug" >/dev/null 2>&1
fi

"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --out "$OUT/family-frame.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/family-frame.apk"
echo "Built $OUT/family-frame.apk"
