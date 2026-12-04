package com.gamitolab.nuib.showcase.compare

import androidx.recyclerview.widget.RecyclerView

/**
 * Linked scroll on Compare: the list the user drags or flings is the source; in the same main-thread
 * `onScrolled` callback that reports its offset change, the other list is set to the same content offset (both rows
 * are 72 dp, so the same offset is the same row and fraction), clamped to the follower's range. The follower's own
 * scroll callback never feeds back into the source.
 *
 * The source is the list whose scroll state left `IDLE` because of the user (dragging, then settling after a fling).
 * When the user grabs the other list, it becomes the source and the old source's fling is stopped.
 */
class ScrollLink(private val native: RecyclerView) {
  var react: RecyclerView? = null
    private set
  var linked = true
    private set
  private var source: RecyclerView? = null
  private var lastSource: RecyclerView = native
  private var mirroring = false
  /** One automatic snap per rest: a follower whose reported offset never matches is not chased on every layout. */
  private var autoSnapped = false

  /** Called when either list comes to rest (for the diagnostic line). */
  var onIdle: (() -> Unit)? = null

  private val listener = object : RecyclerView.OnScrollListener() {
    override fun onScrollStateChanged(list: RecyclerView, newState: Int) {
      if (mirroring) return
      when (newState) {
        // A drag always takes over (and stops the other list's fling).
        RecyclerView.SCROLL_STATE_DRAGGING -> {
          if (source !== list) other(list)?.stopScroll()
          claim(list)
        }
        // A scroll that starts without a drag (an accessibility action, a fling started in code) claims a free link.
        RecyclerView.SCROLL_STATE_SETTLING -> if (source == null) claim(list)
        RecyclerView.SCROLL_STATE_IDLE -> {
          if (source === list) source = null
          onIdle?.invoke()
        }
      }
    }

    override fun onScrolled(list: RecyclerView, dx: Int, dy: Int) {
      if (!linked || mirroring || source !== list) return
      val follower = other(list) ?: return
      mirror(list, follower)
    }
  }

  init {
    native.addOnScrollListener(listener)
  }

  private fun claim(list: RecyclerView) {
    source = list
    lastSource = list
    autoSnapped = false
  }

  /** Puts the Nitro UI list found by the lookup in the link (null drops it); a new list snaps to the source. */
  fun attach(list: RecyclerView?) {
    if (list === react) return
    react?.removeOnScrollListener(listener)
    if (source === react) source = null
    if (lastSource === react) lastSource = native
    react = list
    list?.addOnScrollListener(listener)
    autoSnapped = false
    if (linked) snap()
  }

  /** Unlink stops mirroring; relink snaps the follower to the source's offset. */
  fun setLinked(value: Boolean) {
    if (linked == value) return
    linked = value
    autoSnapped = false
    if (value) snap()
  }

  /** Sets the follower to the last source's offset. */
  fun snap() {
    val react = react ?: return
    val from = if (lastSource === react) react else native
    mirror(from, if (from === native) react else native)
  }

  /**
   * On a layout pass: when linked, at rest and more than a pixel apart (Items or Cell changed and the Nitro UI list
   * went back to the top), snaps the follower to the last source once.
   */
  fun snapIfApart() {
    val react = react ?: return
    if (!linked || source != null || autoSnapped) return
    val from = if (lastSource === react) react else native
    val to = if (from === native) react else native
    val target = from.computeVerticalScrollOffset().coerceIn(0, ListScrollLookup.range(to))
    if (kotlin.math.abs(target - to.computeVerticalScrollOffset()) <= 1) return
    autoSnapped = true
    mirror(from, to)
  }

  /** True when the Nitro UI list was the one moved last (kept across a rotation). */
  val lastSourceIsReact: Boolean
    get() = react != null && lastSource === react

  fun release() {
    native.removeOnScrollListener(listener)
    react?.removeOnScrollListener(listener)
    react = null
  }

  private fun other(list: RecyclerView): RecyclerView? = when {
    list === native -> react
    list === react -> native
    else -> null
  }

  private fun mirror(from: RecyclerView, to: RecyclerView) {
    mirroring = true
    try {
      ListScrollLookup.scrollTo(to, from.computeVerticalScrollOffset())
    } finally {
      mirroring = false
    }
  }
}
