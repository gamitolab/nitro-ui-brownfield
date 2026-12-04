package com.gamitolab.nuib.showcase.instruments

import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** Reads `shared/fixtures/<name>.json`, the files the iOS tests read too. */
object Fixtures {
  private val directory = File(requireNotNull(System.getProperty("fixtures.dir")) { "fixtures.dir is not set" })

  fun load(name: String): JSONObject = JSONObject(File(directory, "$name.json").readText())

  fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

  fun JSONArray.doubles(): DoubleArray = DoubleArray(length()) { getDouble(it) }

  /** A string, or null for JSON null. */
  fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)
}
