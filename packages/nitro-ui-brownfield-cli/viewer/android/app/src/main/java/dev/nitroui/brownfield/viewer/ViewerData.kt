package dev.nitroui.brownfield.viewer

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/**
 * The data document `nuib dev` puts into the app at every run (`assets/viewer.json`, schema `nuib.viewer/1`): the
 * contract as form fields, each surface's initial props and its presets. Written by `src/viewer/index.ts`
 * (`buildViewerData`); the iOS viewer reads the same document.
 *
 * Values are JSON-compatible Kotlin values: String, Double, Boolean, null, List<Any?> and Map<String, Any?>.
 */
class ViewerData(
  val schema: String,
  val artifactName: String,
  val artifactVersion: String,
  val contractHash: String,
  val surfaces: List<SurfaceEntry>,
  val problems: List<Problem>,
) {
  data class Problem(val file: String, val path: String, val reason: String)

  data class Loaded(val data: ViewerData, val error: String?)

  companion object {
    const val SCHEMA = "nuib.viewer/1"
    val EMPTY = ViewerData(SCHEMA, "", "", "", emptyList(), emptyList())

    /**
     * Test hook: when set (by an instrumented test, in this process), the data comes from this JSON instead of
     * `assets/viewer.json`. The iOS viewer's counterpart is the `NUIB_VIEWER_DATA` launch environment.
     */
    @Volatile var override: String? = null

    fun load(context: Context): Loaded {
      override?.let { return decode(it, "the test data") }
      val text =
        try {
          context.assets.open("viewer.json").bufferedReader().use { it.readText() }
        } catch (error: java.io.IOException) {
          return Loaded(EMPTY, "viewer.json is missing from the app: run nuib dev")
        }
      return decode(text, "viewer.json")
    }

    fun decode(text: String, source: String): Loaded =
      try {
        val json = JSONObject(text)
        val schema = json.getString("schema")
        if (schema != SCHEMA) {
          Loaded(EMPTY, "$source has schema $schema, expected $SCHEMA")
        } else {
          val artifact = json.getJSONObject("artifact")
          val data =
            ViewerData(
              schema = schema,
              artifactName = artifact.getString("name"),
              artifactVersion = artifact.getString("version"),
              contractHash = json.optString("contractHash"),
              surfaces = json.getJSONArray("surfaces").objects().map(SurfaceEntry::decode),
              problems = json.optJSONArray("problems")?.objects()?.map { Problem(it.getString("file"), it.getString("path"), it.getString("reason")) } ?: emptyList(),
            )
          Loaded(data, null)
        }
      } catch (error: Exception) {
        Loaded(EMPTY, "$source could not be read: ${error.message}")
      }
  }
}

class SurfaceEntry(val name: String, val fields: List<Field>, val initialProps: Map<String, Any?>, val presets: List<Preset>) {
  companion object {
    fun decode(json: JSONObject) =
      SurfaceEntry(
        name = json.getString("name"),
        fields = json.getJSONArray("fields").objects().map(Field::decode),
        initialProps = props(json.getJSONObject("initialProps")),
        presets = json.getJSONArray("presets").objects().map { Preset(it.getString("name"), props(it.getJSONObject("props")), it.getString("file")) },
      )

    fun empty(name: String) = SurfaceEntry(name, emptyList(), emptyMap(), emptyList())
  }
}

data class Preset(val name: String, val props: Map<String, Any?>, val file: String)

/** One prop of the form (src/viewer/form.ts `Field`). */
class Field(val key: String, val label: String, val optional: Boolean, val control: Control) {
  companion object {
    fun decode(json: JSONObject) = Field(json.getString("key"), json.getString("label"), json.getBoolean("optional"), Control.decode(json.getJSONObject("control")))
  }
}

/** The control of a field, one per admitted type (src/viewer/form.ts `Control`). */
sealed interface Control {
  data object Text : Control

  data object Number : Control

  data object Toggle : Control

  data class Picker(val type: String, val options: List<String>) : Control

  class Section(val type: String, val fields: List<Field>) : Control

  class ListOf(val element: Control) : Control

  /** The value a new list item or a newly switched-on optional field starts with. */
  val emptyValue: Any?
    get() =
      when (this) {
        Text -> ""
        Number -> 0.0
        Toggle -> false
        is Picker -> options.firstOrNull() ?: ""
        is Section -> fields.filter { !it.optional }.associate { it.key to it.control.emptyValue }
        is ListOf -> emptyList<Any?>()
      }

  companion object {
    fun decode(json: JSONObject): Control =
      when (val kind = json.getString("kind")) {
        "text" -> Text
        "number" -> Number
        "toggle" -> Toggle
        "picker" -> Picker(json.getString("type"), json.getJSONArray("options").let { array -> (0 until array.length()).map { array.getString(it) } })
        "section" -> Section(json.getString("type"), json.getJSONArray("fields").objects().map(Field::decode))
        "list" -> ListOf(decode(json.getJSONObject("element")))
        else -> throw IllegalArgumentException("unknown control $kind")
      }
  }
}

private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

/** A JSON object as props: numbers become Double, `JSONObject.NULL` becomes null. */
fun props(json: JSONObject): Map<String, Any?> {
  @Suppress("UNCHECKED_CAST")
  return fromJson(json) as Map<String, Any?>
}

fun fromJson(value: Any?): Any? =
  when (value) {
    null, JSONObject.NULL -> null
    is JSONObject -> value.keys().asSequence().associateWith { fromJson(value.get(it)) }
    is JSONArray -> (0 until value.length()).map { fromJson(value.get(it)) }
    is Number -> value.toDouble()
    else -> value
  }

fun parseJson(text: String): Any? = fromJson(JSONTokener(text).nextValue())

/** JSON text, keys sorted, no whitespace; integral numbers without a fraction (as the iOS viewer shows them). */
fun jsonText(value: Any?): String = buildString { appendJson(value) }

private fun StringBuilder.appendJson(value: Any?) {
  when (value) {
    null -> append("null")
    is String -> append(JSONObject.quote(value).replace("\\/", "/"))
    is Boolean -> append(value)
    is Number -> append(formatNumber(value.toDouble()))
    is Map<*, *> -> {
      append('{')
      value.keys.map { it as String }.sorted().forEachIndexed { index, key ->
        if (index > 0) append(',')
        append(JSONObject.quote(key))
        append(':')
        appendJson(value[key])
      }
      append('}')
    }
    is List<*> -> {
      append('[')
      value.forEachIndexed { index, item ->
        if (index > 0) append(',')
        appendJson(item)
      }
      append(']')
    }
    else -> append(JSONObject.quote(value.toString()))
  }
}

fun formatNumber(number: Double): String =
  if (number == Math.rint(number) && Math.abs(number) < 1e15) number.toLong().toString() else number.toString()
