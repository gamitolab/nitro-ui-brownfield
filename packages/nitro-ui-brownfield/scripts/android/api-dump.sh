#!/usr/bin/env bash
# Writes the JVM-visible API of the library: every public or protected class and member, as `javap
# -protected` prints it, for the library's two packages (`nitroui.brownfield`, the hand-written
# API, and `com.margelo.nitro.brownfield`, the Nitro binding), or for the packages named after the
# output file (for example the facade `nuib package` generates). This is what Java and Kotlin callers of
# the binary see. Kotlin `internal` declarations are public in bytecode, so they are listed too: a
# Kotlin-metadata dump would hide them and miss what a Java caller can reach.
#
# Usage: api-dump.sh <classes.jar | classes directory | .aar> <output file> [package ...]
set -euo pipefail

input="${1:?usage: api-dump.sh <classes.jar | classes directory | .aar> <output file>}"
output="${2:?usage: api-dump.sh <classes.jar | classes directory | .aar> <output file>}"
shift 2
if [ "$#" -gt 0 ]; then packages=("$@"); else packages=(nitroui.brownfield com.margelo.nitro.brownfield); fi
directories=()
for package in "${packages[@]}"; do directories+=("${package//.//}"); done
pattern="^($(IFS='|'; echo "${directories[*]}"))/.*\.class\$"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

case "$input" in
  *.aar)
    unzip -q -o "$input" classes.jar -d "$scratch"
    classpath="$scratch/classes.jar"
    ;;
  *) classpath="$input" ;;
esac

if [ -d "$classpath" ]; then
  entries="$(cd "$classpath" && find "${directories[@]}" -name '*.class' 2>/dev/null || true)"
else
  entries="$(unzip -Z1 "$classpath" | grep -E "$pattern" || true)"
fi
[ -n "$entries" ] || { echo "api-dump: no library classes in $input" >&2; exit 1; }

classes="$(printf '%s\n' "$entries" | sed 's/\.class$//; s#/#.#g' | LC_ALL=C sort)"
# Package-private classes (for example Kotlin `private` nested classes) are not reachable from
# outside the package, so their blocks are dropped: a header line starts at column 0.
# shellcheck disable=SC2086
javap -protected -cp "$classpath" $classes | grep -v '^Compiled from ' | awk '
  /^[^ ]/ && $0 !~ /^}/ { keep = ($0 ~ /^(public|protected) /) }
  keep
' > "$output"
echo "api-dump: $(printf '%s\n' "$classes" | wc -l | tr -d ' ') classes -> $output"
