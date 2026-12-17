package nitroui.brownfield

/**
 * Whether the current thread runs inside a JavaScript call. The Android runtime refuses to be destroyed while
 * JavaScript is on the stack (it aborts the process), and it exposes no query for that. So the library reads the Java
 * stack: JavaScript reaches Kotlin only through native code, so the stack then holds a native method of a class that is
 * not the platform's (Nitro's `NativeRunnable.run`, a generated callback, the runtime's own entry points). Platform
 * native frames (the looper's `nativePollOnce`, under which taps arrive; reflection) do not count.
 *
 * A heuristic: a native frame of other code (an app library calling back into Kotlin) also reads as inside, which only
 * delays a restart by one main-looper turn. Main thread; read once per restart or configuration, never on a hot path.
 */
internal object JavaScriptStack {
  private val platform = listOf(
    "java.", "javax.", "jdk.", "sun.", "dalvik.", "libcore.", "android.", "androidx.", "com.android.", "kotlin.",
  )

  fun entered(): Boolean = isInside(Thread.currentThread().stackTrace)

  fun isInside(frames: Array<StackTraceElement>): Boolean =
    frames.any { frame -> frame.isNativeMethod && platform.none { frame.className.startsWith(it) } }
}
