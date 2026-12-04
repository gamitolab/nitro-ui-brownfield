package com.gamitolab.nuib.showcase

import android.content.Context
import org.json.JSONObject

/** One row of the Trails data set, read from shared/trails.json, the copy the React surfaces read too. */
data class Trail(
  val id: Int,
  val name: String,
  val region: String,
  val distanceKm: Double,
  val ascentM: Int,
  val difficulty: String,
  /** Drawable name of the photo; React loads the same name. */
  val image: String,
)

object Trails {
  @Volatile private var cache: List<Trail>? = null

  fun all(context: Context): List<Trail> =
    cache ?: load(context).also { cache = it }

  private fun load(context: Context): List<Trail> {
    val text = context.assets.open("trails.json").bufferedReader().use { it.readText() }
    val rows = JSONObject(text).getJSONArray("trails")
    return List(rows.length()) { index ->
      val row = rows.getJSONObject(index)
      Trail(
        id = row.getInt("id"),
        name = row.getString("name"),
        region = row.getString("region"),
        distanceKm = row.getDouble("distanceKm"),
        ascentM = row.getInt("ascentM"),
        difficulty = row.getString("difficulty"),
        image = row.getString("image"),
      )
    }
  }
}
