#!/usr/bin/env bash
# Packages nitro-ui-brownfield and one React app for iOS as ONE dynamic XCFramework.
#
#   scripts/package-ios.sh [--app <dir>] [--output <dir>] [--build-dir <dir>] [--slices simulator,device]
#                          [--no-export-list]
#
#   --app          the React app whose release content goes into the binary (default: examples/surfaces). It must be
#                  prepared (`bun install` at the repository root): its .nitro/native tree is the engine source.
#   --output       where NitroBrownfield.xcframework is written (default: <build-dir>/out)
#   --build-dir    work directory, reused between runs (default: build/package-ios at the repository root)
#   --slices       simulator (arm64), device (arm64), or both (default: simulator,device)
#   --no-export-list  export every global symbol (default: only the facade and nuib_make_engine)
#
# What it does:
#   1. Bundles the app in Release with the app's own nitro-ui CLI: main.hbc and the React framework compiled to
#      C (NitroUIFramework.c) from one run, so their fingerprints match.
#   2. Stages a SwiftPM package (scripts/ios/binary-package.swift) next to copies of the app's prepared native
#      packages, with this library's facade/, ios/ and nitrogen/ linked in and the framework C file as content.
#   3. Builds its dynamic product once per slice. The facade's interface comes from the same compile.
#   4. Assembles NitroBrownfield.framework per slice: the binary, Info.plist, the facade's .swiftinterface only
#      (no binary .swiftmodule), and main.hbc as a resource. Then one xcframework.
#   5. Runs the leak barrier (check-facade-interface.sh) on the result and prints the exported-symbol counts.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
LIB="$(cd "$SCRIPTS/.." && pwd)"
ROOT="$(cd "$LIB/../.." && pwd)"
FACADE=NitroBrownfield
APP="$ROOT/examples/surfaces"
BUILD="$ROOT/build/package-ios"
OUTPUT=""
SLICES="simulator,device"
EXPORT_LIST=yes

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="$(cd "$2" && pwd)"; shift 2 ;;
    --output) OUTPUT="$2"; shift 2 ;;
    --build-dir) BUILD="$2"; shift 2 ;;
    --slices) SLICES="$2"; shift 2 ;;
    --no-export-list) EXPORT_LIST=no; shift ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
mkdir -p "$BUILD"
BUILD="$(cd "$BUILD" && pwd)"
OUTPUT="${OUTPUT:-$BUILD/out}"
mkdir -p "$OUTPUT"
OUTPUT="$(cd "$OUTPUT" && pwd)"
LOGS="$BUILD/logs"
mkdir -p "$LOGS"

step() { printf '\n== %s\n' "$*"; }
fail() { echo "package-ios: $*" >&2; exit 1; }

NATIVE="$APP/.nitro/native"
XCCONFIG="$APP/.nitro/NitroUI.xcconfig"
[[ -d "$NATIVE/nitro-core" && -f "$XCCONFIG" ]] || fail "$APP is not prepared: run 'bun install' at the repository root"
setting() { sed -nE "s/^$1[[:space:]]*=[[:space:]]*(.*)$/\1/p" "$XCCONFIG" | head -1; }
CLI="$(setting NITRO_CLI_PATH)"
BUN="$(setting NITRO_BUN_BINARY)"
[[ -n "$CLI" && -n "$BUN" ]] || fail "NITRO_CLI_PATH or NITRO_BUN_BINARY missing from $XCCONFIG"

# 1. Content: the release bundle and the framework C file, from one bundler run.
step "content: release bundle of $APP (log: $LOGS/content.log)"
CONTENT="$BUILD/content"
rm -rf "$CONTENT" && mkdir -p "$CONTENT/res" "$CONTENT/derived"
TARGET_BUILD_DIR="$CONTENT" UNLOCALIZED_RESOURCES_FOLDER_PATH=res DERIVED_FILE_DIR="$CONTENT/derived" \
  CONFIGURATION=Release "$BUN" "$CLI" bundle --root "$APP" --xcode > "$LOGS/content.log" 2>&1 \
  || { tail -20 "$LOGS/content.log"; fail "bundling failed"; }
[[ -s "$CONTENT/res/main.hbc" && -s "$CONTENT/derived/NitroUIFramework.c" ]] || fail "the bundler wrote no main.hbc or framework C file"
if find "$CONTENT/derived/NitroUIImages.xcassets" -name '*.imageset' 2>/dev/null | grep -q .; then
  fail "the app has image assets; packaging them (actool) is not implemented yet"
fi

# 2. Staging package: copies of the prepared native packages (their contents are symlinks), plus ours.
step "staging package"
STAGING="$BUILD/native"
PKG="$STAGING/nitro-ui-brownfield"
rm -rf "$STAGING" && mkdir -p "$STAGING"
for entry in "$NATIVE"/*; do
  case "$(basename "$entry")" in app-*) continue ;; esac
  [[ -d "$entry" ]] && cp -RP "$entry" "$STAGING/"
done
mkdir -p "$PKG/content" "$PKG/interface"
cp "$SCRIPTS/ios/binary-package.swift" "$PKG/Package.swift"
for source in facade ios nitrogen; do ln -s "$LIB/$source" "$PKG/$source"; done
cp "$CONTENT/derived/NitroUIFramework.c" "$PKG/content/NitroUIFramework.c"
prefix="_\$s${#FACADE}${FACADE}"
if [[ "$EXPORT_LIST" == yes ]]; then
  # Only what an app links against: the facade's Swift symbols (and the Objective-C class symbols of its open
  # classes), plus the C entry point the facade looks up at run time.
  printf '%s\n' "_nuib_make_engine" "${prefix}*" "_OBJC_CLASS_\$__TtC${#FACADE}${FACADE}*" \
    "_OBJC_METACLASS_\$__TtC${#FACADE}${FACADE}*" > "$PKG/exports.txt"
else
  echo '*' > "$PKG/exports.txt"
fi

# 3-4. Build and assemble one framework per slice.
FRAMEWORK_ARGS=()
build_slice() {
  local slice="$1" destination sdk triple
  case "$slice" in
    simulator) destination='generic/platform=iOS Simulator'; sdk=iphonesimulator; triple=arm64-apple-ios-simulator ;;
    device) destination='generic/platform=iOS'; sdk=iphoneos; triple=arm64-apple-ios ;;
    *) fail "unknown slice: $slice" ;;
  esac
  step "build $slice (log: $LOGS/build-$slice.log)"
  local products="$BUILD/dd/Build/Products/Release-$sdk"
  # A fresh interface and a fresh link every run: incremental builds skip both when nothing changed.
  rm -f "$PKG/interface/$FACADE.swiftinterface"
  rm -rf "$products/PackageFrameworks/$FACADE.framework"
  touch "$LIB"/facade/*.swift
  (cd "$PKG" && xcodebuild -scheme "$FACADE" -configuration Release -destination "$destination" \
    -derivedDataPath "$BUILD/dd" ARCHS=arm64 ONLY_ACTIVE_ARCH=NO build) > "$LOGS/build-$slice.log" 2>&1 \
    || { grep -E 'error:' "$LOGS/build-$slice.log" | head -20; fail "build of $slice failed"; }
  local built="$products/PackageFrameworks/$FACADE.framework"
  [[ -f "$built/$FACADE" ]] || fail "no framework binary at $built"
  [[ -f "$PKG/interface/$FACADE.swiftinterface" ]] || fail "the facade interface was not emitted"

  step "assemble $slice"
  local stage="$BUILD/stage/$slice/$FACADE.framework"
  rm -rf "$BUILD/stage/$slice" && mkdir -p "$stage/Modules/$FACADE.swiftmodule"
  cp "$built/$FACADE" "$stage/$FACADE"
  cp "$built/Info.plist" "$stage/Info.plist"
  cp "$PKG/interface/$FACADE.swiftinterface" "$stage/Modules/$FACADE.swiftmodule/$triple.swiftinterface"
  cp "$CONTENT/res/main.hbc" "$stage/main.hbc"
  codesign --force --sign - "$stage" > /dev/null
  FRAMEWORK_ARGS+=(-framework "$stage")
}

IFS=',' read -r -a slice_list <<< "$SLICES"
for slice in "${slice_list[@]}"; do build_slice "$slice"; done

step "xcframework"
XCFRAMEWORK="$OUTPUT/$FACADE.xcframework"
rm -rf "$XCFRAMEWORK"
xcodebuild -create-xcframework "${FRAMEWORK_ARGS[@]}" -output "$XCFRAMEWORK" > "$LOGS/xcframework.log" 2>&1 \
  || { cat "$LOGS/xcframework.log"; fail "xcframework creation failed"; }
find "$XCFRAMEWORK" -name '*.swiftmodule' -type f -delete
find "$XCFRAMEWORK" -type f | sed "s|$OUTPUT/||" | sort

step "leak barrier"
"$SCRIPTS/check-facade-interface.sh" "$XCFRAMEWORK"

step "exported symbols"
for binary in "$XCFRAMEWORK"/*/"$FACADE.framework/$FACADE"; do
  slice="$(basename "$(dirname "$(dirname "$binary")")")"
  all=$(nm -gU "$binary" | wc -l | tr -d ' ')
  facade_symbols=$(nm -gU "$binary" | awk '{print $3}' | grep -cE "^(_\\\$s${#FACADE}${FACADE}|_OBJC_(META)?CLASS_\\\$__TtC${#FACADE}${FACADE})" || true)
  engine_like=$(nm -gU "$binary" | awk '{print $3}' | grep -ciE 'hermes|facebook|jsi|margelo|nitro' || true)
  size=$(stat -f %z "$binary")
  echo "$slice: $all exported ($facade_symbols facade, $engine_like naming Hermes/JSI/Nitro), $size bytes"
done
echo "written: $XCFRAMEWORK"
