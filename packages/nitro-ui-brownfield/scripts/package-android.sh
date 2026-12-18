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
#   VARIANT     release (default) or dev: the same coordinates, API and embedded release
#               content; dev adds nitro-ui-dev and the library's development loading to the release build
#   DEV_SERVER  dev variant only: the dev server URL the AAR records in assets/nitro-ui-brownfield/dev-server
#               (default http://localhost:8081); ignored for release, whose AAR carries no such asset
#   EVIDENCE    optional directory for the content listing, the POM copy and the API dump
#   EVIDENCE_PREFIX  file name prefix for EVIDENCE (default: android)
#   SKIP_PREPARE     set to 1 when the caller already ran `nitro-ui prepare` (nuib package does)
#   GENERATED_SOURCES, GENERATED_PACKAGE  the typed facade `nuib package` generated from the contract: a
#                    Kotlin source directory compiled into the library module, and its package, which the
#                    leak barrier also checks (with the empty generated-api-allowlist.txt)
#   CONTRACT_LIBRARY  a project with contracts only: the installed nitro-ui-brownfield-contract, with the project's
#                    generated code. Its Android library becomes the packaging build's fourth project, so its classes,
#                    keep rules and POM dependencies join the AAR (its C++ joins libNitroUIRuntime.so through what
#                    `nitro-ui prepare` wrote); its API is checked against its own committed dump
#                    (android/library/api/nitro-ui-brownfield-contract.api in that package) and its generated classes
#                    against the empty generated-api-allowlist.txt (contract_api, below). Without it the
#                    AAR must hold no contract class.
# `nuib package` (packages/nitro-ui-brownfield-cli) calls this script for its Android step.
# Needs bun and ANDROID_HOME, on macOS arm64 or Linux x64 (the hosts the Hermes compilers ship for).
#
# The packaging fails before publishing when the AAR misses a native library for an ABI, holds no
# Hermes bytecode, lists fbjni in the POM, carries development code (release) or lacks it (dev), does not
# record its variant, or when the library's API dump differs from
# android/library/api/nitro-ui-brownfield.api or leaks an engine type (scripts/android/check-api-leaks.sh).
# The dev variant's dump is compared without its development package (`nitroui.brownfield.development`,
# internal classes that only the dev variant has): what is left must equal the release API. The contract library's
# package (`nitroui.brownfield.contract`) is never part of this library's dump: CONTRACT_LIBRARY has its own.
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
contract_library="${CONTRACT_LIBRARY:-}"

# The Gradle command line for the given tasks, in the array `command` (also printed by PLAN=1). The wrapper runs
# through sh, so a lost executable bit cannot break it; its build directories and project cache are under the project.
gradle_command() {
  command=(sh "$gradlew" -p "$packaging" --console=plain -q \
    --project-cache-dir "$build_directory/gradle-project-cache" -PbrownfieldBuildDirectory="$build_directory" \
    -Pkotlin.project.persistent.dir="$build_directory/kotlin" \
    -PnitroUIProject="$project" -PnitroUIAbis="$abis" -PbrownfieldRepository="$repository" \
    -PbrownfieldGroup="$group" -PbrownfieldArtifact="$artifact" -PbrownfieldVersion="$version" \
    -PbrownfieldVariant="$variant" ${dev_server:+-PbrownfieldDevServer="$dev_server"} \
    ${generated_sources:+-PbrownfieldGeneratedSources="$generated_sources"} \
    ${contract_library:+-PbrownfieldContractLibrary="$contract_library"} "$@")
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
[ -z "$contract_library" ] || [ -f "$contract_library/android/library/build.gradle.kts" ] \
  || fail "CONTRACT_LIBRARY: no Android library in $contract_library/android/library"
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

# The contract library's classes, in the AAR exactly when the build had it, and never declared in the manifest.
contract_classes="$(unzip -Z1 "$scratch/classes.jar" | grep -cE '^(nitroui/brownfield/contract|com/margelo/nitro/nitrouibrownfieldcontract)/.*\.class$' || true)"
if [ -n "$contract_library" ]; then
  [ "$contract_classes" -gt 0 ] || fail "no contract library classes in the AAR, though CONTRACT_LIBRARY was given"
else
  [ "$contract_classes" = 0 ] || fail "$contract_classes contract library classes in an AAR built without CONTRACT_LIBRARY"
fi
! unzip -p "$aar" AndroidManifest.xml | grep -q 'nitroui\.brownfield\.contract' || fail "the AAR's manifest names the contract library"
echo "contract library classes: $contract_classes"

# The contract library's part of the AAR (CONTRACT_LIBRARY). Its two packages hold the library's fixed runtime and the
# project's generated code side by side:
#   nitroui.brownfield.contract                  the fixed runtime (android/src/main/kotlin, android/nitro/kotlin) and
#                                                the generated facade (generated/kotlin/facade)
#   com.margelo.nitro.nitrouibrownfieldcontract  generated code only: the core adapters (generated/kotlin/core) and
#                                                nitrogen's bindings (nitrogen/generated/android/kotlin)
# A class belongs to the side of the source file javap names ("Compiled from"), a nested class to its top-level class's
# side; the two sides' file names must not overlap. Writes, as api-dump.sh does (public and protected classes and
# members), $contract_out/fixed.api (the fixed runtime's API) and $contract_out/generated.api (the generated facade's
# API). Fails when a class of the Nitro-side package was compiled from a fixed source, when a class's source is on
# neither side, or when either package is empty.
contract_api() {
  local overlap package classes
  names() { # the file names of the Kotlin and Java sources under the given directories, one per line, sorted
    for directory in "$@"; do [ ! -d "$directory" ] || find "$directory" -type f \( -name '*.kt' -o -name '*.java' \); done \
      | sed 's#.*/##' | LC_ALL=C sort -u
  }
  names "$contract_library/android/src/main/kotlin" "$contract_library/android/nitro/kotlin" > "$contract_out/fixed-sources.txt"
  names "$contract_library/generated/kotlin" "$contract_library/nitrogen/generated/android/kotlin" > "$contract_out/generated-sources.txt"
  [ -s "$contract_out/fixed-sources.txt" ] || fail "contract library: no fixed runtime sources under $contract_library/android"
  [ -s "$contract_out/generated-sources.txt" ] || fail "contract library: no generated sources under $contract_library (generated/kotlin, nitrogen/generated/android/kotlin)"
  overlap="$(LC_ALL=C comm -12 "$contract_out/fixed-sources.txt" "$contract_out/generated-sources.txt")"
  [ -z "$overlap" ] || fail "contract library: source file names on both sides, so their classes cannot be told apart: $overlap"

  for package in nitroui/brownfield/contract com/margelo/nitro/nitrouibrownfieldcontract; do
    [ "$(unzip -Z1 "$scratch/classes.jar" | grep -cE "^$package/[^/]+\.class\$" || true)" -gt 0 ] || fail "contract library: no classes of ${package//\//.} in the AAR"
  done
  classes="$(unzip -Z1 "$scratch/classes.jar" | grep -E '^(nitroui/brownfield/contract|com/margelo/nitro/nitrouibrownfieldcontract)/[^/]+\.class$' \
    | sed 's/\.class$//; s#/#.#g' | LC_ALL=C sort)"
  # shellcheck disable=SC2086
  javap -protected -cp "$scratch/classes.jar" $classes > "$contract_out/javap.txt"

  # A block: the "Compiled from" line, a header line at column 0, its members, a closing brace at column 0.
  awk -v fixedSources="$contract_out/fixed-sources.txt" -v generatedSources="$contract_out/generated-sources.txt" \
    -v fixedOut="$contract_out/fixed.api" -v generatedOut="$contract_out/generated.api" '
    BEGIN {
      while ((getline line < fixedSources) > 0) fixed[line] = 1
      while ((getline line < generatedSources) > 0) generated[line] = 1
      printf "" > fixedOut; printf "" > generatedOut
    }
    /^Compiled from "/ { source = $0; sub(/^Compiled from "/, "", source); sub(/"$/, "", source); next }
    /^[^ ]/ && $0 !~ /^}/ {
      match($0, /(class|interface) [^ <{]+/)
      owner = substr($0, RSTART, RLENGTH); sub(/^(class|interface) /, "", owner)
      # A nested class takes the side of its top-level class: one inlined from the standard library names a file of it.
      top = owner; sub(/\$.*/, "", top)
      if (top != owner && (top in sides)) side = sides[top]
      else side = (source in fixed) ? "fixed" : (source in generated) ? "generated" : ""
      if (top == owner) sides[top] = side
      if (side == "") { printf "contract library: %s: its source \"%s\" is neither a fixed nor a generated file\n", owner, source; bad = 1 }
      if (owner ~ /^com\.margelo\.nitro\.nitrouibrownfieldcontract\./ && side != "generated") {
        printf "contract library: %s is in the Nitro-side package but was not compiled from generated code (%s)\n", owner, source; bad = 1
      }
      output = ""
      if ($0 ~ /^(public|protected) / && owner ~ /^nitroui\.brownfield\.contract\./) output = (side == "fixed") ? fixedOut : (side == "generated") ? generatedOut : ""
      counted[side]++
    }
    output != "" { print > output }
    /^}/ { source = ""; output = "" }
    END {
      printf "contract library: %d fixed and %d generated classes\n", counted["fixed"], counted["generated"]
      if (bad) exit 1
    }
  ' "$contract_out/javap.txt" || fail "the contract library's classes are not what its sources and the project's generated code compile to"
}

echo "== leak barrier"
"$here/android/api-dump.sh" "$scratch/classes.jar" "$scratch/api.txt"
# Blocks of the dump (a header line per class, its members up to the closing brace) without the classes of the given
# package prefix, matched on the class's own name.
without_package() { # <prefix> <input> <output>
  awk -v prefix="$1" '
    /^[^ ]/ && $0 !~ /^}/ {
      match($0, /(class|interface) [^ <{]+/); owner = substr($0, RSTART, RLENGTH); sub(/^(class|interface) /, "", owner)
      skip = (index(owner, prefix) == 1)
    }
    !skip
  ' "$2" > "$3"
}
# The contract library's package is its own (CONTRACT_LIBRARY, below); the development package is dev-only.
without_package nitroui.brownfield.contract. "$scratch/api.txt" "$scratch/api-library.txt"
without_package nitroui.brownfield.development. "$scratch/api-library.txt" "$scratch/api-shared.txt"
diff -u "$library/android/library/api/nitro-ui-brownfield.api" "$scratch/api-shared.txt" > "$scratch/api.diff" || {
  cat "$scratch/api.diff"
  fail "the library's API changed; review it and copy the new dump over android/library/api/nitro-ui-brownfield.api"
}
"$here/android/check-api-leaks.sh" "$scratch/api-library.txt" || fail "the API leaks engine types"
if [ -n "$contract_library" ]; then
  contract_out="$scratch/contract"; mkdir -p "$contract_out"
  contract_api
  contract_dump="$contract_library/android/library/api/nitro-ui-brownfield-contract.api"
  diff -u "$contract_dump" "$scratch/contract/fixed.api" > "$scratch/contract-api.diff" || {
    cat "$scratch/contract-api.diff"
    fail "the contract library's API differs from $contract_dump; review it and copy the new dump over that file in nitro-ui-brownfield-contract"
  }
  "$here/android/check-api-leaks.sh" "$scratch/contract/fixed.api" "$here/android/generated-api-allowlist.txt" \
    || fail "the contract library's API leaks engine types"
  "$here/android/check-api-leaks.sh" "$scratch/contract/generated.api" "$here/android/generated-api-allowlist.txt" \
    || fail "the project's generated contract code leaks engine types"
  [ -z "${EVIDENCE:-}" ] || { mkdir -p "$EVIDENCE"; cp "$scratch/contract/fixed.api" "$EVIDENCE/${EVIDENCE_PREFIX:-android}-contract-api.txt"; cp "$scratch/contract/generated.api" "$EVIDENCE/${EVIDENCE_PREFIX:-android}-contract-generated-api.txt"; }
fi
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
