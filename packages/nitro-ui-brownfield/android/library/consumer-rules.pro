# The engine calls these through JNI by class and member name.
-keep class com.margelo.nitro.brownfield.** { *; }
# Development loading is found by name (nitroui.brownfield.Development); only development builds contain it.
-keep class nitroui.brownfield.development.DevelopmentLoader { public static ** INSTANCE; }
# The module setup the Gradle build generates is found by name (nitroui.brownfield.ModuleSetup).
-keep class nitroui.brownfield.generated.GeneratedModuleSetup { public static ** INSTANCE; }
