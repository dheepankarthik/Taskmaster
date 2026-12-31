#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
BUILD_DIR="$ROOT_DIR/build-android"
DIST_DIR="$ROOT_DIR/dist"

SDK_DIR="${ANDROID_HOME:-$HOME/Android/Sdk}"
BUILD_TOOLS="$SDK_DIR/build-tools/36.0.0"
PLATFORM_JAR="$SDK_DIR/platforms/android-37.0/android.jar"

if [[ -x "/usr/lib/jvm/java-17-openjdk-amd64/bin/javac" ]]; then
  JAVAC="/usr/lib/jvm/java-17-openjdk-amd64/bin/javac"
  JAVA_HOME_BIN="/usr/lib/jvm/java-17-openjdk-amd64/bin"
else
  JAVAC="$(command -v javac)"
  JAVA_HOME_BIN="$(dirname "$JAVAC")"
fi

if [[ ! -f "$PLATFORM_JAR" ]]; then
  echo "Android platform jar not found at: $PLATFORM_JAR" >&2
  exit 1
fi
if [[ ! -x "$BUILD_TOOLS/aapt2" ]]; then
  echo "Android build-tools not found at: $BUILD_TOOLS" >&2
  exit 1
fi

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" \
  "$BUILD_DIR/assets/www" "$BUILD_DIR/res/values" \
  "$BUILD_DIR/res/mipmap-xxhdpi" "$BUILD_DIR/res/mipmap-xxxhdpi" \
  "$DIST_DIR"

# Copy resources and launcher icons.
cp "$ANDROID_DIR/res/values/"*.xml "$BUILD_DIR/res/values/"
cp "$ROOT_DIR/public/icon-192.png" "$BUILD_DIR/res/mipmap-xxhdpi/ic_launcher.png"
cp "$ROOT_DIR/public/icon-512.png" "$BUILD_DIR/res/mipmap-xxxhdpi/ic_launcher.png"

# Copy web assets and inject the native SQLite bridge before app.js.
cp "$ROOT_DIR/public/index.html" "$ROOT_DIR/public/styles.css" \
   "$ROOT_DIR/public/app.js" "$ROOT_DIR/public/icon.svg" \
   "$ROOT_DIR/public/icon-192.png" "$ROOT_DIR/public/icon-512.png" \
   "$ROOT_DIR/public/apple-touch-icon.png" "$ROOT_DIR/public/manifest.webmanifest" \
   "$BUILD_DIR/assets/www/"
cp "$ANDROID_DIR/android-bridge.js" "$BUILD_DIR/assets/www/android-bridge.js"

node -e '
  const fs = require("fs");
  const p = process.argv[1];
  let html = fs.readFileSync(p, "utf8");
  html = html.replace(
    "<script type=\"module\" src=\"/app.js\"></script>",
    "<script src=\"/android-bridge.js\"></script>\n    <script type=\"module\" src=\"/app.js\"></script>"
  );
  fs.writeFileSync(p, html);
' "$BUILD_DIR/assets/www/index.html"

# 1. Compile Android resources with aapt2.
"$BUILD_TOOLS/aapt2" compile --dir "$BUILD_DIR/res" -o "$BUILD_DIR/compiled-res.zip"

# 2. Link resources & generate R.java + unsigned base APK.
"$BUILD_TOOLS/aapt2" link \
  -o "$BUILD_DIR/unsigned.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$ANDROID_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  -A "$BUILD_DIR/assets" \
  "$BUILD_DIR/compiled-res.zip"

# 3. Compile Java sources targeting Java 17 bytecode.
"$JAVAC" \
  --release 17 \
  -classpath "$PLATFORM_JAR" \
  -d "$BUILD_DIR/classes" \
  "$BUILD_DIR/gen/com/taskmaster/app/R.java" \
  "$ANDROID_DIR/src/com/taskmaster/app/TaskmasterDb.java" \
  "$ANDROID_DIR/src/com/taskmaster/app/MainActivity.java"

# 4. Convert bytecode to DEX with d8.
CLASS_FILES=()
while IFS= read -r -d '' f; do
  CLASS_FILES+=("$f")
done < <(find "$BUILD_DIR/classes" -name '*.class' -print0)

JAVA_HOME="$(dirname "$JAVA_HOME_BIN")" "$BUILD_TOOLS/d8" \
  --min-api 24 \
  --lib "$PLATFORM_JAR" \
  --output "$BUILD_DIR/dex" \
  "${CLASS_FILES[@]}"

# 5. Add classes.dex to the APK.
(cd "$BUILD_DIR/dex" && zip -q "$BUILD_DIR/unsigned.apk" classes.dex)

# 6. Align APK on 4-byte boundaries.
"$BUILD_TOOLS/zipalign" -p -f 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"

# 7. Sign APK with a local keystore (reused across rebuilds if present).
KEYSTORE="$ANDROID_DIR/taskmaster.jks"
if [[ ! -f "$KEYSTORE" ]]; then
  "$JAVA_HOME_BIN/keytool" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storetype PKCS12 \
    -alias taskmaster \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass taskmaster \
    -keypass taskmaster \
    -dname "CN=Taskmaster, O=Taskmaster, C=US" >/dev/null 2>&1
fi

JAVA_HOME="$(dirname "$JAVA_HOME_BIN")" "$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias taskmaster \
  --ks-pass pass:taskmaster \
  --key-pass pass:taskmaster \
  --out "$DIST_DIR/Taskmaster.apk" \
  "$BUILD_DIR/aligned.apk"

# 8. Verify APK signature.
JAVA_HOME="$(dirname "$JAVA_HOME_BIN")" "$BUILD_TOOLS/apksigner" verify --verbose "$DIST_DIR/Taskmaster.apk"
ls -lh "$DIST_DIR/Taskmaster.apk"
