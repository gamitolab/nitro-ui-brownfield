# Only for the minifiedRelease build type: keeps what the instrumented tests call, which the app itself may not use,
# so R8 would remove it. The contract library's own classes and its lookups by name rely on the AAR's consumer rules.
-keep class com.example.hostandroid.** { *; }
-keep class nitroui.brownfield.BrownfieldRuntime { public *; }
-keep class nitroui.brownfield.RuntimeState** { public *; }
-keep class nitroui.brownfield.SurfaceState** { public *; }
-keep class nitroui.brownfield.contract.Contracts { public *; }
-keep class nitroui.brownfield.contract.AppServices** { public *; }
-keep class nitroui.brownfield.contract.CounterReport** { public *; }
-keep class nitroui.brownfield.contract.ContractException { public *; }
-keep class nitroui.brownfield.contract.ContractFailureReason** { public *; }
