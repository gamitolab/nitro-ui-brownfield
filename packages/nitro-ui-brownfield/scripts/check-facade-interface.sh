#!/usr/bin/env bash
# Leak barrier for the published facade: fails when a facade .swiftinterface names the engine.
#
#   scripts/check-facade-interface.sh <file.swiftinterface | Framework.xcframework>...
#
# For an interface file it checks, flags lines included:
#   1. the spec pattern: margelo, NitroModules, NitroUI, C++ interop switched on (Swift 6.4 writes
#      "-formal-cxx-interoperability-mode=off" into every interface, so only a mode other than "off" counts);
#   2. renderer, runtime, core and generated type names, and the facade/core boundary itself (`package` only);
#   3. every `import` line against an allowlist of system modules.
# For an xcframework it checks every facade interface inside it, and that no binary .swiftmodule and no
# .private/.package interface is published. Exit status 1 on any finding, 2 on usage errors.
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "usage: $0 <file.swiftinterface | Framework.xcframework>..." >&2
  exit 2
fi

SPEC_PATTERN='margelo|NitroModules|NitroUI|cxx-interoperability-mode=[^o]|enable-experimental-cxx-interop'
# Engine-side names: renderer and runtime types, Hermes/JSI, the core module and its generated spec types, and the
# facade's package-only boundary (Engine, EngineReports, EngineSurfaceController, nuib_make_engine).
TYPE_PATTERN='\b(HybridViewController|HybridView|HybridObject|JSRuntime|PreparedJavaScript|NitroLayout|Hermes|hermes|jsi|NitroBrownfieldCore\w*|SurfaceMountRequest|SurfaceFailureReport|SurfaceFailureCause|SurfaceHandlers|HybridSurfaceRegistry\w*|Callback_\w+|Promise_void|Engine|EngineReports|EngineSurfaceController|EngineEntry|EngineImpl|nuib_make_engine)\b'
ALLOWED_IMPORTS='^(Swift|Foundation|UIKit|Darwin|CoreGraphics|QuartzCore|_Concurrency|_StringProcessing|_SwiftConcurrencyShims)$'

findings=0
report() {
  echo "LEAK  $1"
  findings=$((findings + 1))
}

check_interface() {
  local file="$1" matches imports
  [[ -f "$file" ]] || { echo "not a file: $file" >&2; exit 2; }
  if matches=$(grep -nE "$SPEC_PATTERN" "$file"); then
    while IFS= read -r line; do report "$file:$line (spec pattern)"; done <<< "$matches"
  fi
  if matches=$(grep -nE "$TYPE_PATTERN" "$file"); then
    while IFS= read -r line; do report "$file:$line (engine-side name)"; done <<< "$matches"
  fi
  # `import X`, `@_exported import X`, `public import X`, `import struct X.Y`: the module is the first path component.
  imports=$(sed -nE 's/^[[:space:]]*(@[_A-Za-z]+[[:space:]]+)*((public|package|internal)[[:space:]]+)?import[[:space:]]+((typealias|struct|class|enum|protocol|let|var|func)[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*).*/\6/p' "$file")
  while IFS= read -r module; do
    [[ -z "$module" ]] && continue
    [[ "$module" =~ $ALLOWED_IMPORTS ]] || report "$file: import $module (not in the allowlist)"
  done <<< "$imports"
}

check_xcframework() {
  local framework="$1" interfaces binaries extra
  interfaces=$(find "$framework" -path '*.swiftmodule/*.swiftinterface' -type f ! -name '*.private.swiftinterface' ! -name '*.package.swiftinterface')
  if [[ -z "$interfaces" ]]; then
    report "$framework: no facade .swiftinterface published"
  else
    while IFS= read -r file; do check_interface "$file"; done <<< "$interfaces"
  fi
  binaries=$(find "$framework" -name '*.swiftmodule' -type f)
  [[ -z "$binaries" ]] || while IFS= read -r file; do report "$file (binary module published)"; done <<< "$binaries"
  extra=$(find "$framework" \( -name '*.private.swiftinterface' -o -name '*.package.swiftinterface' \) -type f)
  [[ -z "$extra" ]] || while IFS= read -r file; do report "$file (non-public interface published)"; done <<< "$extra"
}

for target in "$@"; do
  case "$target" in
    *.xcframework|*.xcframework/) check_xcframework "${target%/}" ;;
    *) check_interface "$target" ;;
  esac
done

if [[ $findings -gt 0 ]]; then
  echo "facade leak barrier: $findings finding(s)"
  exit 1
fi
echo "facade leak barrier: clean ($*)"
