package com.gamitolab.nuib.showcase.measure

import android.os.Debug

/**
 * Process memory: `Debug.getMemoryInfo` -> `totalPss`, in bytes. The call is slow; never call
 * it on the main thread. Whole process; never split by side.
 */
object MemorySampler {
  fun totalPssBytes(): Long {
    val info = Debug.MemoryInfo()
    Debug.getMemoryInfo(info)
    return info.totalPss * 1024L
  }
}
