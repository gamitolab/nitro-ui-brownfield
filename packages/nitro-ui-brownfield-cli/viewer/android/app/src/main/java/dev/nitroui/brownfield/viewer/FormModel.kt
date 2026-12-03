package dev.nitroui.brownfield.viewer

/**
 * The editable state of one field, built from its [Control] and a JSON value (mirror of the iOS viewer's
 * `FormModel.swift`). A section holds child nodes, a list holds one node per item; an optional field can be switched
 * off (`present == false`), which leaves the prop out.
 *
 * [path] is the field's path from the props object, as in validation messages (`address.zip`, `tags[1]`); the views
 * use it in their tags (`field.<path>`, `present.<path>`, `add.<path>`, `remove.<path>`).
 */
class FieldNode(val key: String, val label: String, val optional: Boolean, val control: Control, val path: String, value: Any?, absent: Boolean) {
  var present: Boolean = !optional || !absent
  /** text and number controls (a number is edited as text and parsed on apply) */
  var text = ""
  var flag = false
  var choice = ""
  var children: List<FieldNode> = emptyList()
  var items: MutableList<FieldNode> = mutableListOf()

  /** Called after [load], [addItem] or [removeItem] changed the structure, so the view rebuilds this field. */
  var onStructureChange: (() -> Unit)? = null

  init {
    load(if (optional && absent) null else value ?: control.emptyValue, absent = optional && absent)
  }

  constructor(field: Field, parent: String, props: Map<String, Any?>) :
    this(field.key, field.label, field.optional, field.control, if (parent.isEmpty()) field.key else "$parent.${field.key}", props[field.key], !props.containsKey(field.key))

  /** Sets the controls from a JSON value (a preset or the initial props); `absent` switches an optional field off. */
  fun load(value: Any?, absent: Boolean = false) {
    if (optional) present = !absent
    val current = if (absent) control.emptyValue else value
    when {
      control is Control.Text && current is String -> text = current
      control is Control.Number && current is Number -> text = formatNumber(current.toDouble())
      control is Control.Toggle && current is Boolean -> flag = current
      control is Control.Picker && current is String -> choice = if (current in control.options) current else control.options.firstOrNull() ?: ""
      control is Control.Section -> {
        @Suppress("UNCHECKED_CAST")
        val objectValue = current as? Map<String, Any?> ?: emptyMap()
        children = control.fields.map { FieldNode(it, path, objectValue) }
      }
      control is Control.ListOf && current is List<*> -> items = current.mapIndexed { index, item -> itemNode(control.element, index, item) }.toMutableList()
      // A value of another type (presets are validated by nuib dev, so only hand-edited data gets here): start empty.
      else -> load(control.emptyValue)
    }
  }

  fun addItem() {
    val element = (control as? Control.ListOf)?.element ?: return
    items.add(itemNode(element, items.size, element.emptyValue))
    onStructureChange?.invoke()
  }

  fun removeItem(index: Int) {
    val element = (control as? Control.ListOf)?.element ?: return
    if (index !in items.indices) return
    val values = items.filterIndexed { i, _ -> i != index }.map { it.currentValue() }
    items = values.mapIndexed { i, value -> itemNode(element, i, value) }.toMutableList()
    onStructureChange?.invoke()
  }

  private fun itemNode(element: Control, index: Int, value: Any?) = FieldNode("[$index]", "$label[$index]", false, element, "$path[$index]", value, absent = false)

  /** The JSON value, or [Absent] when an optional field is off. Problems (a number that does not parse) go to [errors]. */
  fun value(errors: MutableList<String>): Any? {
    if (optional && !present) return Absent
    return when (control) {
      Control.Text -> text
      Control.Number -> {
        val number = text.trim().toDoubleOrNull()
        if (number == null || !number.isFinite()) {
          errors.add("$path: \"$text\" is not a number")
          0.0
        } else {
          number
        }
      }
      Control.Toggle -> flag
      is Control.Picker -> choice
      is Control.Section -> {
        val objectValue = linkedMapOf<String, Any?>()
        for (child in children) {
          val value = child.value(errors)
          if (value !== Absent) objectValue[child.key] = value
        }
        objectValue
      }
      is Control.ListOf -> items.map { it.value(errors) }.filter { it !== Absent }
    }
  }

  /** The value as it is now, ignoring parse errors (used when list items are renumbered). */
  fun currentValue(): Any? = value(mutableListOf()).let { if (it === Absent) control.emptyValue else it }

  /** Marker for "leave the prop out". */
  object Absent
}

/** The whole props form of a surface. */
class PropsForm(entry: SurfaceEntry, props: Map<String, Any?>) {
  val fields: List<FieldNode> = entry.fields.map { FieldNode(it, "", props) }

  fun load(props: Map<String, Any?>) {
    for (field in fields) {
      field.load(props[field.key], absent = !props.containsKey(field.key))
      field.onStructureChange?.invoke()
    }
  }

  /** The props, or the problems that stop them from being applied. */
  fun props(): Result {
    val errors = mutableListOf<String>()
    val props = linkedMapOf<String, Any?>()
    for (field in fields) {
      val value = field.value(errors)
      if (value !== FieldNode.Absent) props[field.key] = value
    }
    return if (errors.isEmpty()) Result.Props(props) else Result.Errors(errors)
  }

  sealed interface Result {
    data class Props(val props: Map<String, Any?>) : Result

    data class Errors(val messages: List<String>) : Result
  }
}
