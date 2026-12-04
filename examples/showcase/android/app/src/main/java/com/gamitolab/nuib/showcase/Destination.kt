package com.gamitolab.nuib.showcase

import androidx.fragment.app.Fragment

/** The five destinations of the bottom bar. */
enum class Destination(val menuId: Int, val title: String, val tag: String) {
  HOME(R.id.nav_home, "Home", "home"),
  COMPARE(R.id.nav_compare, "Compare", "compare"),
  CHARTS(R.id.nav_charts, "Charts", "charts"),
  SURFACES(R.id.nav_surfaces, "Surfaces", "surfaces"),
  INTERPLAY(R.id.nav_interplay, "Interplay", "interplay");

  /** The destination's stack; its first screen is [makeRoot]. */
  fun makeFragment(): Fragment = StackFragment.newInstance(this)

  fun makeRoot(): Fragment =
    when (this) {
      HOME -> HomeFragment()
      COMPARE -> com.gamitolab.nuib.showcase.compare.CompareFragment()
      CHARTS -> com.gamitolab.nuib.showcase.charts.ChartsFragment()
      SURFACES -> com.gamitolab.nuib.showcase.surfaces.SurfacesFragment()
      INTERPLAY -> com.gamitolab.nuib.showcase.interplay.InterplayFragment()
    }

  companion object {
    fun forMenu(id: Int): Destination? = entries.firstOrNull { it.menuId == id }
  }
}
