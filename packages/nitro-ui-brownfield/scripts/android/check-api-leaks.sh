#!/usr/bin/env bash
# Leak barrier (delivery map, section 8): fails when the library's API dump (api-dump.sh) mentions
# Nitro, the renderer, the runtime, fbjni or a Nitrogen-generated class outside the classes listed
# in the allow-list. Each allow-list entry names one class (its nested classes included) and the
# reason it must stay visible in bytecode. An entry that no longer matches anything also fails, so
# the list cannot grow stale.
#
# Usage: check-api-leaks.sh <dump> [allow-list]
set -euo pipefail

dump="${1:?usage: check-api-leaks.sh <dump> [allow-list]}"
allowlist="${2:-$(cd "$(dirname "$0")" && pwd)/api-leak-allowlist.txt}"

# Engine packages and types, then the classes Nitrogen generates for this library.
banned='margelo|NitroModules|com\.facebook\.jni|com\.facebook\.hermes|HybridObject|HybridViewController|NitroHost|JSRuntime|NitroSession|HybridSurfaceRegistrySpec|SurfaceMountRequest|SurfaceFailureReport|Callback_void_|NitroBrownfieldCoreOnLoad'

awk -v banned="$banned" '
  FNR == NR {
    if ($0 ~ /^[[:space:]]*(#|$)/) next
    if (NF < 2) { printf "allow-list: entry without a reason: %s\n", $0; bad = 1; next }
    allowed[$1] = 1; used[$1] = 0; next
  }
  /^(public|protected) .*(class|interface) / {
    match($0, /(class|interface) [^ <{]+/)
    owner = substr($0, RSTART, RLENGTH); sub(/^(class|interface) /, "", owner)
    top = owner; sub(/\$.*/, "", top)
    classes++
  }
  $0 ~ banned {
    if (top in allowed) { used[top]++; hits++ }
    else { printf "LEAK %s: %s\n", owner, $0; leaks++ }
  }
  END {
    for (name in used) if (used[name] == 0) { printf "STALE allow-list entry (no banned mention left): %s\n", name; bad = 1 }
    printf "check-api-leaks: %d classes, %d allowed mentions in %d allow-listed classes, %d leaks\n", classes, hits, length(allowed), leaks
    if (leaks > 0 || bad) exit 1
  }
' "$allowlist" "$dump"
