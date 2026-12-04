package com.gamitolab.nuib.showcase.interplay

import android.graphics.Typeface
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.TitledScreen
import com.gamitolab.nuib.showcase.TypeStyle
import com.gamitolab.nuib.showcase.surfaces.add
import com.gamitolab.nuib.showcase.surfaces.column
import com.gamitolab.nuib.showcase.surfaces.label
import com.gamitolab.nuib.showcase.surfaces.scrollingColumn
import com.gamitolab.nuib.showcase.surfaces.upcoming
import androidx.fragment.app.Fragment

/**
 * The typed contract (upcoming). A preview in words only: nothing runs, no data, no API call. React cannot call
 * native code today; native drives React only through `updateProps`. The API names are listed once, alone, with
 * no signature, because pairing a name with a block would invent what it does.
 */
class ContractFragment : Fragment(), TitledScreen {
  override val screenTitle: String get() = "Typed contract"

  override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
    val context = requireContext()
    val content = context.column(16f,
      context.label("A typed channel between the native app and React is coming as nitro-ui-brownfield-contract.", TypeStyle.CALLOUT).apply {
        contentDescription = "contract.lead"
      },
      context.upcoming("React calls native", "Needs the typed contract. Not in this release.", "contract.upcoming.reactCallsNative"),
      context.upcoming("Native calls React", "Today this is updateProps only. The typed form is not built.", "contract.upcoming.nativeCallsReact"),
      context.upcoming("Values both sides can read", "A value native and React can both read. Not in this release.", "contract.upcoming.sharedValues"),
    ).apply {
      add(context.label("API names only", TypeStyle.MICRO, R.color.nuib_muted), 16f)
      add(context.label("useContract · consume · useValue · useProvide · provide", TypeStyle.CAPTION).apply {
        typeface = Typeface.MONOSPACE
        contentDescription = "contract.apiNames"
      }, 4f)
      add(context.label("Nothing on this screen works yet.", TypeStyle.CALLOUT, R.color.nuib_muted).apply {
        contentDescription = "contract.nothingWorks"
      }, 16f)
    }
    return context.scrollingColumn(content).apply { contentDescription = "screen.contract" }
  }
}
