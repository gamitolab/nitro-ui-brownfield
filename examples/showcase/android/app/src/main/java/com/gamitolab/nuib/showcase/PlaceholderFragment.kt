package com.gamitolab.nuib.showcase

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.os.bundleOf
import androidx.fragment.app.Fragment

/**
 * A destination or a screen that comes in a later step of the build: it says what will be here and nothing else. As a
 * pushed screen it names itself for the top app bar.
 */
class PlaceholderFragment : Fragment(), TitledScreen {
  override val screenTitle: String
    get() = requireArguments().getString(ARG_TITLE) ?: ""

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val column = LinearLayout(context)
    column.orientation = LinearLayout.VERTICAL
    column.setPadding(context.dp(16f), context.dp(24f), context.dp(16f), 0)
    column.contentDescription = "screen.${requireArguments().getString(ARG_TAG)}"
    column.addView(TextView(context).apply { text = "NOT BUILT YET"; style(TypeStyle.MICRO, R.color.nuib_muted) })
    column.addView(TextView(context).apply { text = requireArguments().getString(ARG_SUMMARY); style(TypeStyle.BODY) })
    return column
  }

  companion object {
    private const val ARG_TAG = "tag"
    private const val ARG_SUMMARY = "summary"
    private const val ARG_TITLE = "title"

    fun newInstance(destination: Destination, summary: String): PlaceholderFragment =
      screen(destination.tag, destination.title, summary)

    /** A screen pushed on a stack, for a screen that is not built yet. `tag` names it as `screen.<tag>`. */
    fun screen(tag: String, title: String, summary: String): PlaceholderFragment =
      PlaceholderFragment().apply { arguments = bundleOf(ARG_TAG to tag, ARG_SUMMARY to summary, ARG_TITLE to title) }
  }
}
