#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_DIR="$(cd "$APP_DIR/.." && pwd)"
SDK_DIR="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="${SDK_DIR}/build-tools/35.0.0"
PLATFORM_JAR="${SDK_DIR}/platforms/android-34/android.jar"

BUILD_DIR="$APP_DIR/build"
GEN_DIR="$BUILD_DIR/gen"
OBJ_DIR="$BUILD_DIR/obj"
RES_COMPILED="$BUILD_DIR/res_compiled"
DEX_DIR="$BUILD_DIR/dex"
OUT_DIR="$REPO_DIR/public/downloads"
KEYSTORE="$APP_DIR/niloypay-release.jks"
KEY_ALIAS="niloypay"
KEY_PASS="niloypay2027"

rm -rf "$BUILD_DIR"
mkdir -p "$GEN_DIR" "$OBJ_DIR" "$RES_COMPILED" "$DEX_DIR" "$OUT_DIR"

echo "==> 1. Generating crisp PNG launcher icons across all DPIs..."
python3 - "$APP_DIR/res" <<'PYEOF'
import os, sys, zlib, struct

res_dir = sys.argv[1]
sizes = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}

def write_png(path, w, h, rgba_rows):
    def chunk(ctype, data):
        c = ctype + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xffffffff)
    raw = b"".join(b"\x00" + bytes(row) for row in rgba_rows)
    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

def in_rounded_rect(x, y, w, h, r):
    if x < r and y < r:
        return (x - r) ** 2 + (y - r) ** 2 <= r * r
    if x >= w - r and y < r:
        return (x - (w - 1 - r)) ** 2 + (y - r) ** 2 <= r * r
    if x < r and y >= h - r:
        return (x - r) ** 2 + (y - (h - 1 - r)) ** 2 <= r * r
    if x >= w - r and y >= h - r:
        return (x - (w - 1 - r)) ** 2 + (y - (h - 1 - r)) ** 2 <= r * r
    return True

def in_letter_N(nx, ny):
    # Normalized coordinates [0..1]
    if ny < 0.25 or ny > 0.75:
        return False
    # Left bar
    if 0.28 <= nx <= 0.39:
        return True
    # Right bar
    if 0.61 <= nx <= 0.72:
        return True
    # Diagonal bar connecting (0.33, 0.25) to (0.67, 0.75)
    t = (ny - 0.25) / 0.50
    diag_x = 0.33 + t * 0.34
    if abs(nx - diag_x) <= 0.062:
        return True
    return False

for folder, sz in sizes.items():
    out_folder = os.path.join(res_dir, folder)
    os.makedirs(out_folder, exist_ok=True)
    r = sz * 0.24
    rows = []
    for y in range(sz):
        row = bytearray()
        ny = (y + 0.5) / sz
        for x in range(sz):
            nx = (x + 0.5) / sz
            if not in_rounded_rect(x, y, sz, sz, r):
                row.extend((0, 0, 0, 0))
            elif in_letter_N(nx, ny):
                row.extend((255, 255, 255, 255))
            else:
                # Emerald #059669 with subtle top-to-bottom depth
                g = int(154 - ny * 16)
                b = int(109 - ny * 10)
                row.extend((5, g, b, 255))
        rows.append(row)
    write_png(os.path.join(out_folder, "ic_launcher.png"), sz, sz, rows)
print("Generated launcher icons successfully.")
PYEOF

echo "==> 2. Compiling Android resources with aapt2..."
"$BUILD_TOOLS/aapt2" compile --dir "$APP_DIR/res" -o "$RES_COMPILED/resources.zip"

echo "==> 3. Linking resources and generating R.java..."
"$BUILD_TOOLS/aapt2" link \
  -o "$BUILD_DIR/unaligned.apk" \
  -I "$PLATFORM_JAR" \
  --manifest "$APP_DIR/AndroidManifest.xml" \
  --java "$GEN_DIR" \
  "$RES_COMPILED/resources.zip"

echo "==> 4. Compiling Java sources..."
find "$APP_DIR/src" "$GEN_DIR" -name "*.java" > "$BUILD_DIR/sources.txt"
javac -source 1.8 -target 1.8 -Xlint:-options -classpath "$PLATFORM_JAR" -d "$OBJ_DIR" @"$BUILD_DIR/sources.txt"

echo "==> 5. Converting bytecode to classes.dex with d8..."
CLASS_FILES=()
while IFS= read -r -d '' f; do
  CLASS_FILES+=("$f")
done < <(find "$OBJ_DIR" -name "*.class" -print0)

"$BUILD_TOOLS/d8" \
  --release \
  --min-api 24 \
  --lib "$PLATFORM_JAR" \
  --output "$DEX_DIR" \
  "${CLASS_FILES[@]}"

echo "==> 6. Packaging classes.dex into APK..."
cp "$BUILD_DIR/unaligned.apk" "$BUILD_DIR/with_dex.apk"
(cd "$DEX_DIR" && zip -q -u "$BUILD_DIR/with_dex.apk" classes.dex)

echo "==> 7. Aligning APK with zipalign..."
"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/with_dex.apk" "$BUILD_DIR/aligned.apk"

echo "==> 8. Signing APK with apksigner (v1 + v2 + v3)..."
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=NiloyPay Gateway, OU=Mobile, O=NiloyPay, L=Dhaka, S=Dhaka, C=BD"
fi

FINAL_APK="$OUT_DIR/NiloyPay-Gateway.apk"
"$BUILD_TOOLS/apksigner" sign \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$FINAL_APK" \
  "$BUILD_DIR/aligned.apk"

echo "==> 9. Verifying APK signature..."
"$BUILD_TOOLS/apksigner" verify --verbose "$FINAL_APK"
ls -lh "$FINAL_APK"
echo "BUILD SUCCESS: $FINAL_APK"
