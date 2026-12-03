#!/usr/bin/env bash
# Tests check-facade-interface.sh: a clean interface passes, and every kind of leak fails it.
#
#   scripts/test-check-facade-interface.sh [interface]
#
# With an argument, the clean case is that real interface (for example the one inside the packaged xcframework);
# every leaky control is a copy of it with one leak added. Without one, a small hand-written interface stands in.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
BARRIER="$SCRIPTS/check-facade-interface.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

CLEAN="$WORK/clean.swiftinterface"
if [[ $# -ge 1 ]]; then
  cp "$1" "$CLEAN"
else
  cat > "$CLEAN" <<'EOF'
// swift-interface-format-version: 1.0
// swift-compiler-version: Apple Swift version 6.4.2
// swift-module-flags: -target arm64-apple-ios16.0-simulator -enable-objc-interop -enable-library-evolution -module-name NitroBrownfield
// swift-module-flags-ignorable:  -formal-cxx-interoperability-mode=off
import Foundation
import Swift
import UIKit
import _Concurrency
public enum BootPolicy {
  case lazy
}
EOF
fi

failures=0
expect() {
  local want="$1" name="$2" file="$3"
  if "$BARRIER" "$file" > "$WORK/out.txt" 2>&1; then got=pass; else got=fail; fi
  if [[ "$got" == "$want" ]]; then
    echo "ok    $name: $got"
  else
    echo "FAIL  $name: expected $want, got $got"
    sed 's/^/      /' "$WORK/out.txt"
    failures=$((failures + 1))
  fi
}

# A copy of the clean interface with one line appended.
leaky() {
  local name="$1" line="$2"
  cp "$CLEAN" "$WORK/$name.swiftinterface"
  printf '%s\n' "$line" >> "$WORK/$name.swiftinterface"
  echo "$WORK/$name.swiftinterface"
}

expect pass "clean interface" "$CLEAN"
expect fail "margelo namespace" "$(leaky margelo 'public typealias Bridge = margelo.nitro.brownfield.swift_bridge.Callback')"
expect fail "NitroModules import" "$(leaky nitro-modules '@_exported import NitroModules')"
expect fail "NitroUI module" "$(leaky nitro-ui 'public func f(_ s: NitroUIRuntime.RuntimeHost)')"
expect fail "C++ interop on" "$(leaky interop-on '// swift-module-flags-ignorable:  -formal-cxx-interoperability-mode=swift-6')"
expect fail "experimental C++ interop" "$(leaky interop-experimental '// swift-module-flags: -enable-experimental-cxx-interop')"
expect fail "renderer type" "$(leaky renderer-type 'public func host(_ controller: HybridViewController)')"
expect fail "runtime type" "$(leaky runtime-type 'public var runtime: JSRuntime { get }')"
expect fail "core module" "$(leaky core-module 'public typealias Reason = NitroBrownfieldCore.Reason')"
expect fail "core module, derived target" "$(leaky core-derived 'public typealias Bridge = NitroBrownfieldCoreCxx.Bridge')"
expect fail "generated spec type" "$(leaky generated-type 'public struct X { public let request: SurfaceMountRequest }')"
expect fail "import outside the allowlist" "$(leaky import-outside 'import NitroLayout')"
expect fail "engine boundary" "$(leaky engine-boundary 'public protocol Engine: AnyObject {}')"

if [[ $failures -gt 0 ]]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all checks passed"
