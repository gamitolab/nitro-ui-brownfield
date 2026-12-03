package dev.nitroui.brownfield.viewer

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import dev.nitroui.brownfield.viewer.artifact.Artifact

/**
 * The surfaces of the artifact: names from the typed catalogue (`<Name>.surfaces`), schema and presets from the data.
 * A surface the data has and this build's catalogue lacks (the contract changed after the viewer was built: nuib dev
 * stages the current data and content into the cached build) is still listed and openable: it opens through a
 * descriptor like any other.
 */
class SurfaceListActivity : AppCompatActivity() {
  data class Row(val name: String, val entry: SurfaceEntry, val inCatalogue: Boolean, val inContract: Boolean)

  private lateinit var runtimeLabel: TextView
  private val refresh = { runtimeLabel.text = "Runtime: ${TimingsStore.runtimeState}" }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    title = "Surfaces"
    val loaded = ViewerData.load(this)
    val data = loaded.data
    val rows = rows(Artifact.catalogue, data)
    val column = Ui.column(this, 16)
    column.addView(Ui.caption(this, "${Artifact.NAME} ${data.artifactVersion} · ${rows.size} surfaces", "viewer.header"))
    for (row in rows) {
      val item = Ui.column(this, 8)
      item.tag = "surface.${row.name}"
      item.isClickable = true
      item.setBackgroundResource(android.R.drawable.list_selector_background)
      item.addView(Ui.text(this, row.name, 18f, bold = true))
      item.addView(Ui.caption(this, subtitle(row)))
      item.setOnClickListener { startActivity(Intent(this, SurfaceActivity::class.java).putExtra(SurfaceActivity.EXTRA_NAME, row.name)) }
      column.addView(item, Ui.matchWidth(top = Ui.dp(this, 4)))
    }
    loaded.error?.let { column.addView(Ui.text(this, it, 14f, "viewer.data.error", color = Color.RED), Ui.matchWidth(top = Ui.dp(this, 12))) }
    if (data.problems.isNotEmpty()) {
      column.addView(Ui.text(this, "Invalid presets (left out)", 14f, bold = true), Ui.matchWidth(top = Ui.dp(this, 16)))
      data.problems.forEachIndexed { index, problem ->
        val path = if (problem.path.isEmpty()) "" else "${problem.path}: "
        column.addView(Ui.caption(this, "${problem.file}: $path${problem.reason}", "viewer.problem.$index"))
      }
    }
    column.addView(Ui.button(this, "Timings", "viewer.timings") { startActivity(Intent(this, TimingsActivity::class.java)) }, Ui.matchWidth(top = Ui.dp(this, 16)))
    runtimeLabel = Ui.caption(this, "", "viewer.runtime.state")
    column.addView(runtimeLabel)
    Ui.setContent(this, ScrollView(this).apply { addView(column) })
    refresh()
    TimingsStore.observers.add(refresh)
  }

  override fun onDestroy() {
    TimingsStore.observers.remove(refresh)
    super.onDestroy()
  }

  private fun subtitle(row: Row): String {
    val parts = mutableListOf("${row.entry.fields.size} props", "${row.entry.presets.size} presets")
    if (!row.inCatalogue) parts.add("not in this build's catalogue")
    if (!row.inContract) parts.add("no schema in viewer.json")
    return parts.joinToString(" · ")
  }

  companion object {
    fun rows(catalogue: List<String>, data: ViewerData): List<Row> {
      val entries = data.surfaces.associateBy { it.name }
      return (catalogue.toSet() + entries.keys).sorted().map { name ->
        Row(name, entries[name] ?: SurfaceEntry.empty(name), name in catalogue, entries.containsKey(name))
      }
    }
  }
}
