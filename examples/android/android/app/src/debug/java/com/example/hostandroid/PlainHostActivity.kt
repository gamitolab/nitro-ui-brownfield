package com.example.hostandroid

import android.app.Activity
import android.os.Bundle
import nitroui.brownfield.SurfaceDescriptor
import nitroui.brownfield.SurfaceHostView

/**
 * A plain `android.app.Activity` (not a `FragmentActivity`) whose whole content is one block. Debug builds only: the
 * instrumented tests use it to check that a host in such an Activity follows the Activity (PlainActivityHostTest).
 */
class PlainHostActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val block = SurfaceHostView(this, SurfaceDescriptor.create("Counter", mapOf("count" to intent.getIntExtra(EXTRA_COUNT, 0))))
    block.id = R.id.block_surface
    setContentView(block)
  }

  companion object {
    const val EXTRA_COUNT = "count"
  }
}
