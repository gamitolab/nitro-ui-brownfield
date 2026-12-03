package dev.nitroui.brownfield.viewer

import android.content.Context
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Spinner
import androidx.appcompat.widget.SwitchCompat

/**
 * One field of the generated form (mirror of the iOS viewer's `FieldView.swift`). Optional: a switch that sets the
 * prop or leaves it out, then the control. Text and number: a text field. Boolean: a switch. Literal union: radio
 * buttons (a drop-down when it has more than four members). Nested object: an indented section. Array: the items,
 * each removable, and "Add".
 *
 * Tags use the field's path: `field.<path>` (the control), `present.<path>`, `add.<path>`, `remove.<path>`; a radio
 * button is `field.<path>.<member>`.
 */
object FieldViews {
  fun build(context: Context, node: FieldNode): View {
    val column = Ui.column(context)
    val render = {
      column.removeAllViews()
      fill(context, column, node)
    }
    node.onStructureChange = render
    render()
    return column
  }

  private fun fill(context: Context, column: LinearLayout, node: FieldNode) {
    val controlHolder = Ui.column(context)
    if (node.optional) {
      val toggle = SwitchCompat(context).apply {
        text = "${node.label}  (optional)"
        tag = "present.${node.path}"
        isChecked = node.present
        setOnCheckedChangeListener { _, checked ->
          node.present = checked
          controlHolder.visibility = if (checked) View.VISIBLE else View.GONE
        }
      }
      column.addView(toggle)
    } else if (!isBareItem(node)) {
      column.addView(Ui.text(context, node.label, 14f, bold = true))
    }
    controlHolder.visibility = if (node.present) View.VISIBLE else View.GONE
    controlHolder.addView(control(context, node))
    column.addView(controlHolder)
  }

  /** A list item of a simple type shows its control only; its label is the list's. */
  private fun isBareItem(node: FieldNode) = node.control !is Control.Section && node.control !is Control.ListOf && node.key.startsWith("[")

  private fun control(context: Context, node: FieldNode): View =
    when (val control = node.control) {
      Control.Text -> editText(context, node, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
      Control.Number -> editText(context, node, InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED).apply { hint = "number" }
      Control.Toggle ->
        SwitchCompat(context).apply {
          tag = "field.${node.path}"
          isChecked = node.flag
          text = node.flag.toString()
          setOnCheckedChangeListener { _, checked ->
            node.flag = checked
            text = checked.toString()
          }
        }
      is Control.Picker -> if (control.options.size <= 4) radios(context, node, control) else spinner(context, node, control)
      is Control.Section ->
        Ui.column(context).apply {
          setPadding(Ui.dp(context, 12), 0, 0, 0)
          addView(Ui.caption(context, control.type))
          for (child in node.children) addView(build(context, child))
        }
      is Control.ListOf ->
        Ui.column(context).apply {
          setPadding(Ui.dp(context, 12), 0, 0, 0)
          node.items.forEachIndexed { index, item ->
            val row = Ui.row(context)
            row.addView(build(context, item), Ui.weighted())
            row.addView(Ui.button(context, "−", "remove.${item.path}") { node.removeItem(index) })
            addView(row)
          }
          addView(Ui.button(context, "Add ${node.label} item", "add.${node.path}") { node.addItem() })
        }
    }

  private fun editText(context: Context, node: FieldNode, type: Int): EditText =
    EditText(context).apply {
      tag = "field.${node.path}"
      inputType = type
      setSingleLine()
      setText(node.text)
      addTextChangedListener(
        object : TextWatcher {
          override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}

          override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}

          override fun afterTextChanged(s: Editable?) {
            node.text = s?.toString() ?: ""
          }
        }
      )
    }

  private fun radios(context: Context, node: FieldNode, control: Control.Picker): View =
    RadioGroup(context).apply {
      orientation = RadioGroup.HORIZONTAL
      tag = "field.${node.path}"
      for (option in control.options) {
        val button = RadioButton(context).apply {
          id = View.generateViewId()
          text = option
          tag = "field.${node.path}.$option"
        }
        addView(button)
        if (option == node.choice) button.isChecked = true
        button.setOnCheckedChangeListener { _, checked -> if (checked) node.choice = option }
      }
    }

  private fun spinner(context: Context, node: FieldNode, control: Control.Picker): View =
    Spinner(context).apply {
      tag = "field.${node.path}"
      adapter = ArrayAdapter(context, android.R.layout.simple_spinner_dropdown_item, control.options)
      setSelection(control.options.indexOf(node.choice).coerceAtLeast(0))
      onItemSelectedListener =
        object : AdapterView.OnItemSelectedListener {
          override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
            node.choice = control.options[position]
          }

          override fun onNothingSelected(parent: AdapterView<*>?) {}
        }
    }
}
