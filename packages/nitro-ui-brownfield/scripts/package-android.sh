#!/usr/bin/env bash
# Packages one React project into ONE AAR (release or dev variant) and publishes it, with its POM, to a local file
# Maven repository. The native app then needs one line: implementation("<group>:<artifact>:<version>").
#
# Usage: package-android.sh <React project directory>
# Everything is resolved from the React project and this installed package, never from a repository layout: the
# project must have run `nitro-ui prepare` (or this script runs it), whose .nitro/android/paths.properties names
# nitro-ui-cli's directory; outputs and Gradle's build directories go under the project's .nuib/.
# Environment:
#   REPOSITORY  file repository to publish to (default: <project>/.nuib/out/android/maven, not ~/.m2)
#   GRADLEW     the Gradle wrapper (default: nitro-ui-cli's android/project/gradlew, from paths.properties)
#   BUILD_DIRECTORY  Gradle's build directories and project cache for the packaging build (default:
#               <project>/.nuib/cache/android/packaging), so nothing is written into the installed library
#   PLAN        1: print the resolved wrapper, paths and Gradle command lines as one JSON object, change nothing
#   ABIS        comma-separated ABIs to build (default: arm64-v8a)
#   GROUP, ARTIFACT, VERSION   coordinates (default: dev.nitroui.brownfield.delivery:nitro-ui-brownfield:0.1.0)
#   VARIANT     release (default) or dev (delivery map, section 9): the same coordinates, API and embedded release
#               content; dev adds nitro-ui-dev and the library's development loading to the release build
#   DEV_SERVER  dev variant only: the dev server URL the AAR records in assets/nitro-ui-brownfield/dev-server
#               (default http://localhost:8081); ignored for release, whose AAR carries no such asset
#   EVIDENCE    optional directory for the content listing, the POM copy and the API dump
#   EVIDENCE_PREFIX  file name prefix for EVIDENCE (default: android)
#   SKIP_PREPARE     set to 1 when the caller already ran `nitro-ui prepare` (nuib package does)
#   GENERATED_SOURCES, GENERATED_PACKAGE  the typed facade `nuib package` generated from the contract: a
#                    Kotlin source directory compiled into the library module, and its package, which the
#                    leak barrier also checks (with the empty generated-api-allowlist.txt)
# `nuib package` (packages/nitro-ui-brownfield-cli) calls this script for its Android step.
# Needs bun and ANDROID_HOME, on macOS arm64 or Linux x64 (the hosts the Hermes compilers ship for).
#
# The packaging fails before publishing when the AAR misses a native library for an ABI, holds no
# Hermes bytecode, lists fbjni in the POM, carries development code (release) or lacks it (dev), does not
# record its variant, or when the library's API dump differs from
# android/library/api/nitro-ui-brownfield.api or leaks an engine type (scripts/android/check-api-leaks.sh).
# The dev variant's dump is compared without its development package (`nitroui.brownfield.development`,
# internal classes that only the dev variant has): what is left must equal the release API.
set -euo pipefail
export PATH="$HOME/.bun/bin:$PATH"

here="$(cd "$(dirname "$0")" && pwd)"
library="$(cd "$here/.." && pwd)"
[ -n "${1:-}" ] || { echo "usage: package-android.sh <React project directory>" >&2; exit 2; }
project="$(cd "$1" && pwd)"
repository="${REPOSITORY:-$project/.nuib/out/android/maven}"
build_directory="${BUILD_DIRECTORY:-$project/.nuib/cache/android/packaging}"
abis="${ABIS:-arm64-v8a}"
group="${GROUP:-dev.nitroui.brownfield.delivery}"
artifact="${ARTIFACT:-nitro-ui-brownfield}"
version="${VERSION:-0.1.0}"
variant="${VARIANT:-release}"
# The dev variant records the dev server it tries at launch in assets/nitro-ui-brownfield/dev-server.
dev_server=""
[ "${VARIANT:-release}" = dev ] && dev_server="${DEV_SERVER:-http://localhost:8081}"
packaging="$library/android/packaging"
aar="$build_directory/aar/outputs/$artifact-$version.aar"
generated_pom="$build_directory/aar/publications/release/pom-default.xml"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
fail() { echo "package-android: FAIL: $*" >&2; exit 1; }
# Portable across macOS (BSD) and Linux (GNU): stat and shasum differ between them.
byte_size() { wc -c < "$1" | tr -d ' '; }
sha256() { if command -v sha256sum > /dev/null; then sha256sum; else shasum -a 256; fi; }
[ "$variant" = release ] || [ "$variant" = dev ] || fail "VARIANT must be release or dev, got $variant"

generated_sources="${GENERATED_SOURCES:-}"
generated_package="${GENERATED_PACKAGE:-}"

# The Gradle command line for the given tasks, in the array `command` (also printed by PLAN=1). The wrapper runs
# through sh, so a lost executable bit cannot break it; its build directories and project cache are under the project.
gradle_command() {
  command=(sh "$gradlew" -p "$packaging" --console=plain -q \
    --project-cache-dir "$build_directory/gradle-project-cache" -PbrownfieldBuildDirectory="$build_directory" \
    -Pkotlin.project.persistent.dir="$build_directory/kotlin" \
    -PnitroUIProject="$project" -PnitroUIAbis="$abis" -PbrownfieldRepository="$repository" \
    -PbrownfieldGroup="$group" -PbrownfieldArtifact="$artifact" -PbrownfieldVersion="$version" \
    -PbrownfieldVariant="$variant" ${dev_server:+-PbrownfieldDevServer="$dev_server"} \
    ${generated_sources:+-PbrownfieldGeneratedSources="$generated_sources"} "$@")
}
gradle() { gradle_command "$@"; "${command[@]}"; }

if [ "${SKIP_PREPARE:-0}" != 1 ]; then
  echo "== prepare $project"
  nitro_ui="$project/node_modules/.bin/nitro-ui"
  [ -e "$nitro_ui" ] || fail "no $nitro_ui: add nitro-ui-cli to the project's dependencies and install"
  (cd "$project" && bun "$nitro_ui" prepare > /dev/null)
fi

# The content (bytecode and images) is rebuilt on every run: remove Gradle's bundle output so its bundle task
# runs even when no input it tracks changed. The framework C file lives elsewhere and keeps its timestamp when
# its bytes do not change, so the compiled framework object is reused.
config_directory="$(sed -n 's/^configDirectory=//p' "$project/.nitro/android/paths.properties")"
[ -n "$config_directory" ] || fail "no configDirectory in $project/.nitro/android/paths.properties"
cli_directory="$(sed -n 's/^cliDirectory=//p' "$project/.nitro/android/paths.properties")"
gradlew="${GRADLEW:-$cli_directory/android/project/gradlew}"
[ -f "$gradlew" ] || fail "no Gradle wrapper at $gradlew (nitro-ui-cli ships one in android/project)"
# PLAN=1 (nuib package --plan): print what this run would use, as one JSON object, and stop before changing anything.
if [ "${PLAN:-0}" = 1 ]; then
  json() { local value="${1//\\/\\\\}"; printf '"%s"' "${value//\"/\\\"}"; }
  json_array() { local first=1 item; printf '['; for item in "$@"; do [ $first = 1 ] || printf ','; first=0; json "$item"; done; printf ']'; }
  gradle_command :aar:mergeAar :aar:generatePomFileForReleasePublication; build="$(json_array "${command[@]}")"
  gradle_command :aar:publishReleasePublicationToLocalRepository; publish="$(json_array "${command[@]}")"
  printf '{"wrapper":%s,"packaging":%s,"project":%s,"repository":%s,"buildDirectory":%s,"aar":%s,"pom":%s,"configDirectory":%s,"gradle":[%s,%s]}\n' \
    "$(json "$gradlew")" "$(json "$packaging")" "$(json "$project")" "$(json "$repository")" "$(json "$build_directory")" "$(json "$aar")" \
    "$(json "$generated_pom")" "$(json "$config_directory")" "$build" "$publish"
  exit 0
fi
{ [ -z "$generated_sources" ] && [ -z "$generated_package" ]; } || { [ -d "$generated_sources" ] && [ -n "$generated_package" ]; } \
  || fail "GENERATED_SOURCES (an existing directory) and GENERATED_PACKAGE go together"
for output in assets images res; do rm -rf "$config_directory/runtime-build/generated/nitroUI/$output/release"; done

echo "== build the $variant AAR (ABIs: $abis)"
gradle :aar:mergeAar :aar:generatePomFileForReleasePublication
[ -f "$aar" ] || fail "no AAR at $aar"
[ -f "$generated_pom" ] || fail "no POM at $generated_pom"
! grep -q '<groupId>com.facebook.fbjni</groupId>' "$generated_pom" || fail "the POM lists fbjni, which is inside the AAR"

echo "== check the AAR"
entries="$(unzip -Z1 "$aar")"
for abi in ${abis//,/ }; do
  for so in libNitroUIRuntime.so libhermesvm.so libjsi.so libfbjni.so libc++_shared.so; do
    [ "$(printf '%s\n' "$entries" | grep -c "^jni/$abi/$so\$")" = 1 ] || fail "jni/$abi/$so is not there exactly once"
  done
done
extra_abis="$(printf '%s\n' "$entries" | sed -n 's#^jni/\([^/]*\)/.*\.so$#\1#p' | sort -u | grep -vxF -f <(tr ',' '\n' <<< "$abis") || true)"
[ -z "$extra_abis" ] || fail "native libraries for ABIs that were not built: $extra_abis"
[ "$(unzip -p "$aar" assets/main.js | od -An -tx1 -N4 | tr -d ' \n')" = c61fbc03 ] || fail "assets/main.js is not Hermes bytecode"
[ "$(unzip -p "$aar" assets/nitro-ui-brownfield/variant 2>/dev/null)" = "$variant" ] || fail "assets/nitro-ui-brownfield/variant does not say $variant"
if [ "$variant" = dev ]; then
  [ "$(unzip -p "$aar" assets/nitro-ui-brownfield/dev-server 2>/dev/null)" = "$dev_server" ] || fail "assets/nitro-ui-brownfield/dev-server does not say $dev_server"
else
  ! printf '%s\n' "$entries" | grep -qx 'assets/nitro-ui-brownfield/dev-server' || fail "the release AAR carries assets/nitro-ui-brownfield/dev-server"
fi
unzip -p "$aar" classes.jar > "$scratch/classes.jar"
dev="$(unzip -Z1 "$scratch/classes.jar" | grep -c '^com/margelo/nitro/dev/' || true)"
loader="$(unzip -Z1 "$scratch/classes.jar" | grep -c '^nitroui/brownfield/development/' || true)"
if [ "$variant" = release ]; then
  [ "$dev" = 0 ] || fail "$dev development classes (com.margelo.nitro.dev) in the release AAR"
  [ "$loader" = 0 ] || fail "$loader development loading classes (nitroui.brownfield.development) in the release AAR"
else
  [ "$dev" -gt 0 ] || fail "no development classes (com.margelo.nitro.dev) in the dev AAR"
  [ "$loader" -gt 0 ] || fail "no development loading classes (nitroui.brownfield.development) in the dev AAR"
fi
echo "development classes: com.margelo.nitro.dev $dev, nitroui.brownfield.development $loader"

echo "== leak barrier"
"$here/android/api-dump.sh" "$scratch/classes.jar" "$scratch/api.txt"
# The development package, a header line per class and its members up to the closing brace, is dev-only.
awk '/^[^ ]/ && $0 !~ /^}/ { skip = ($0 ~ /[ .]nitroui\.brownfield\.development\./) } !skip' "$scratch/api.txt" > "$scratch/api-shared.txt"
diff -u "$library/android/library/api/nitro-ui-brownfield.api" "$scratch/api-shared.txt" > "$scratch/api.diff" || {
  cat "$scratch/api.diff"
  fail "the library's API changed; review it and copy the new dump over android/library/api/nitro-ui-brownfield.api"
}
"$here/android/check-api-leaks.sh" "$scratch/api.txt" || fail "the API leaks engine types"
if [ -n "$generated_package" ]; then
  "$here/android/api-dump.sh" "$scratch/classes.jar" "$scratch/generated-api.txt" "$generated_package" \
    || fail "no generated facade classes in package $generated_package"
  echo "generated facade classes: $(grep -cE '^(public|protected) .*(class|interface) ' "$scratch/generated-api.txt")"
  "$here/android/check-api-leaks.sh" "$scratch/generated-api.txt" "$here/android/generated-api-allowlist.txt" \
    || fail "the generated facade leaks engine types"
  [ -z "${EVIDENCE:-}" ] || { mkdir -p "$EVIDENCE"; cp "$scratch/generated-api.txt" "$EVIDENCE/${EVIDENCE_PREFIX:-android}-generated-api.txt"; }
fi

echo "== publish to $repository"
rm -rf "$repository/${group//.//}/$artifact/$version"
gradle :aar:publishReleasePublicationToLocalRepository
pom="$repository/${group//.//}/$artifact/$version/$artifact-$version.pom"
[ -f "$pom" ] || fail "no POM at $pom"

if [ -n "${EVIDENCE:-}" ]; then
  mkdir -p "$EVIDENCE"
  prefix="${EVIDENCE_PREFIX:-android}"
  cp "$pom" "$EVIDENCE/$prefix-$artifact-$version.pom"
  {
    echo "# $artifact-$version.aar ($(byte_size "$aar") bytes, ABIs $abis)"
    echo; echo "## entries other than res/ (bytes, path)"
    unzip -l "$aar" | awk 'NR>3 && $4 != "" && $4 !~ /\/$/ && $4 !~ /^res\// {print $1, $4}'
    echo; echo "## res/ entries: $(printf '%s\n' "$entries" | grep -c '^res/.*[^/]$')"
    echo; echo "## classes.jar by package (class count)"
    unzip -Z1 "$scratch/classes.jar" | grep '\.class$' | sed 's#/[^/]*$##' | awk -F/ '{print $1"/"$2"/"$3}' | sort | uniq -c
    echo; echo "## sha256 of jni/*/libc++_shared.so"
    for f in $(printf '%s\n' "$entries" | grep 'libc++_shared.so$'); do echo "$(unzip -p "$aar" "$f" | sha256 | cut -d' ' -f1) $f"; done
  } > "$EVIDENCE/$prefix-aar-contents.txt"
fi
echo "package-android: published $group:$artifact:$version ($(byte_size "$aar") bytes) to $repository"
