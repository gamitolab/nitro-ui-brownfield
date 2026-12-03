#!/usr/bin/env bash
# Self-test of the leak barrier: it must pass on the committed API dump and fail on two leaky
# controls derived from it.
#   1. A Nitro renderer type in a public signature of the hand-written API.
#   2. A new Nitrogen-generated class that nobody added to the allow-list.
# With a second dump (the API of the facade `nuib package` generated), it must pass on that dump with
# the generated allow-list (empty) and fail on:
#   3. The generated dump plus one engine type in a generated signature.
# Usage: test-barrier.sh [dump] [generated dump]   (default: android/library/api/nitro-ui-brownfield.api)
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
dump="${1:-$here/../../android/library/api/nitro-ui-brownfield.api}"
check="$here/check-api-leaks.sh"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
failures=0

expect() { # <expected exit: 0 or 1> <label> <dump> [allow-list]
  "$check" "$3" ${4:+"$4"} > "$scratch/out.txt" 2>&1
  local status=$?
  sed 's/^/    /' "$scratch/out.txt"
  if { [ "$1" = 0 ] && [ "$status" = 0 ]; } || { [ "$1" = 1 ] && [ "$status" != 0 ]; }; then
    echo "ok   $2 (exit $status)"
  else
    echo "FAIL $2 (exit $status, expected $([ "$1" = 0 ] && echo 0 || echo non-zero))"
    failures=$((failures + 1))
  fi
}

expect 0 "real dump passes" "$dump"

awk '{ print } /^public final class nitroui\.brownfield\.BrownfieldRuntime \{/ {
  print "  public final com.margelo.nitro.renderer.HybridViewController leakyController();" }' \
  "$dump" > "$scratch/public-signature.api"
expect 1 "control 1, renderer type in a public API signature, fails" "$scratch/public-signature.api"

cat "$dump" - > "$scratch/unlisted-generated.api" <<'EOF'
public final class com.margelo.nitro.brownfield.SurfaceUpdateRequest {
  public final java.lang.String getSurfaceId();
}
EOF
expect 1 "control 2, unlisted generated class, fails" "$scratch/unlisted-generated.api"

generated="${2:-}"
if [ -n "$generated" ]; then
  allow="$here/generated-api-allowlist.txt"
  expect 0 "generated facade dump passes with the generated allow-list" "$generated" "$allow"
  awk '{ print } NR == 1 && /^public / { print "  public final com.margelo.nitro.brownfield.SurfaceFailureCause leakyCause();" }' \
    "$generated" > "$scratch/generated-leak.api"
  expect 1 "control 3, engine type in a generated signature, fails" "$scratch/generated-leak.api" "$allow"
fi

[ "$failures" = 0 ] && echo "test-barrier: all passed" || { echo "test-barrier: $failures failed"; exit 1; }
