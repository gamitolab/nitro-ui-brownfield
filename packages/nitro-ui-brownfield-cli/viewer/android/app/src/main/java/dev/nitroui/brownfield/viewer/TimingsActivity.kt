package dev.nitroui.brownfield.viewer

import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.appcompat.app.AppCompatActivity

/** The four boot stages and the mount of each surface opened, as the library reports them. */
class TimingsActivity : AppCompatActivity() {
  private lateinit var column: LinearLayout
  private val refresh = { render() }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    title = "Timings"
    column = Ui.column(this, 16)
    Ui.setContent(this, ScrollView(this).apply { addView(column) })
    render()
    TimingsStore.observers.add(refresh)
  }

  override fun onDestroy() {
    TimingsStore.observers.remove(refresh)
    super.onDestroy()
  }

  private fun render() {
    column.removeAllViews()
    column.addView(Ui.text(this, "Boot (${TimingsStore.runtimeState})", 16f, bold = true))
    if (TimingsStore.boot.isEmpty()) column.addView(Ui.text(this, "No boot report yet"))
    for (stage in TimingsStore.boot) {
      column.addView(Ui.text(this, "${stage.stage.serialized}  ${TimingsStore.describe(stage.outcome)}", tag = "timing.boot.${stage.stage.serialized}"))
    }
    column.addView(Ui.text(this, "Mounts", 16f, bold = true), Ui.matchWidth(top = Ui.dp(this, 16)))
    if (TimingsStore.mounts.isEmpty()) column.addView(Ui.text(this, "Open a surface"))
    for (mount in TimingsStore.mounts) {
      column.addView(Ui.text(this, "${mount.surface} · ${mount.frame}\nmount ${TimingsStore.describe(mount.outcome)}", tag = "timing.mount.${mount.surface}.${mount.frame}"))
    }
  }
}
