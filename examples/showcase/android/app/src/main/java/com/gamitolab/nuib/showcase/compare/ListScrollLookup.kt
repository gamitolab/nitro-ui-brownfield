package com.gamitolab.nuib.showcase.compare

import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView

/**
 * The lookup of the scroll view of a list inside a surface. The library documents no way to
 * drive or observe the scroll position of a list inside a surface, so the app walks the views under the `TrailList`
 * host with the public `ViewGroup` API only and takes the first `RecyclerView` (Nitro UI's docs say its `List` uses
 * one on Android). This is unsupported: the view tree inside a host is not part of any contract and can change with
 * any release. "Not found" is a normal outcome; callers fall back to `link-unavailable` or to a manual run.
 *
 * Callers look again after every remount, after `updateProps` (a new data source can mean a new list) and whenever
 * the view they hold is no longer attached under the host ([isCurrent]).
 */
object ListScrollLookup {
  /** The first `RecyclerView` under `root`, depth first in child order; null when there is none. */
  fun find(root: View): RecyclerView? {
    if (root is RecyclerView) return root
    if (root !is ViewGroup) return null
    for (index in 0 until root.childCount) find(root.getChildAt(index))?.let { return it }
    return null
  }

  /** True while `list` is attached and still a descendant of `root`. */
  fun isCurrent(list: RecyclerView?, root: View?): Boolean {
    if (list == null || root == null || !list.isAttachedToWindow) return false
    var parent = list.parent
    while (parent != null) {
      if (parent === root) return true
      parent = parent.parent
    }
    return false
  }

  /**
   * True when the found list can be driven: it reports a scroll range, or its rows (`items` x `rowPx`) fit in it
   * anyway. A list whose layout manager reports no range while its rows overflow cannot be driven by offset.
   */
  fun isDrivable(list: RecyclerView, items: Int, rowPx: Int): Boolean =
    range(list) > 0 || items.toLong() * rowPx <= list.height

  /** The offset the list can scroll to, in px: content height minus viewport height, never below 0. */
  fun range(list: RecyclerView): Int = maxOf(0, list.computeVerticalScrollRange() - list.computeVerticalScrollExtent())

  /** Moves `list` to `offset` px (clamped to its range) with `scrollBy`, relative to where it is now. */
  fun scrollTo(list: RecyclerView, offset: Int) {
    val target = offset.coerceIn(0, range(list))
    val delta = target - list.computeVerticalScrollOffset()
    if (delta != 0) list.scrollBy(0, delta)
  }
}
