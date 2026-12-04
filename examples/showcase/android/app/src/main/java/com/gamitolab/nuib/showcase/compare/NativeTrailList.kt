package com.gamitolab.nuib.showcase.compare

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.text.TextUtils
import android.util.LruCache
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.RecyclerView
import com.gamitolab.nuib.showcase.R
import com.gamitolab.nuib.showcase.Trail
import com.gamitolab.nuib.showcase.color
import com.gamitolab.nuib.showcase.dp
import com.gamitolab.nuib.showcase.instruments.Format
import com.gamitolab.nuib.showcase.surfaces.rounded

/**
 * The native list of the comparison: a `RecyclerView` adapter whose rows repeat the ten trails in order
 * (`trails[index % 10]`, as `TrailList` does). The cell copies the metrics of the React `TrailCell` in its compact size
 * exactly, because that equality is the point of the comparison: 72 dp row, 8 dp side padding and gap, a 40 dp tile with
 * an 8 dp radius (photo, or the name's first letter on the hairline colour for Cell Text), then a start-aligned column,
 * centred vertically: 14 sp semibold name and 12 sp muted "distance · ascent" on one line each, and the difficulty in a
 * pill under them. The full size (a full-width list, solo runs) copies the React full cell: 16 dp side padding, 12 dp
 * gap, a 48 dp tile, 16 sp name and 13 sp "region · distance · ascent", the pill at the end.
 *
 * Text boxes are the font's ascent to descent, with no extra font padding and no forced line height: `TrailCell` sets
 * only `fontSize`, and Nitro UI's `Text` "defaults to the font's metrics" for its line height. Android's default font
 * padding made each native line about 5 px taller at 2.625 density; the text column is centred in the row, so the
 * React name sat about 3 px lower than the native one (Compare).
 */
class TrailListAdapter(private val trails: List<Trail>, private val full: Boolean = false) : RecyclerView.Adapter<TrailListAdapter.Holder>() {
  private var count = 0
  private var cell = CompareSettings.Cell.IMAGE

  /** Reloads the list with the same item count and cell kind the React list gets. */
  fun update(items: Int, cell: CompareSettings.Cell) {
    count = maxOf(0, items)
    this.cell = cell
    @Suppress("NotifyDataSetChanged") // every row changes
    notifyDataSetChanged()
  }

  override fun getItemCount(): Int = count

  override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder = Holder(TrailCellView(parent.context, full))

  override fun onBindViewHolder(holder: Holder, position: Int) {
    holder.cell.bind(trails[position % trails.size], cell)
  }

  class Holder(val cell: TrailCellView) : RecyclerView.ViewHolder(cell)
}

class TrailCellView(context: Context, private val full: Boolean = false) : LinearLayout(context) {
  private val tileSize = context.dp(if (full) 48f else 40f)
  private val tile = ImageView(context).apply {
    scaleType = ImageView.ScaleType.CENTER_CROP
    clipToOutline = true
    background = context.rounded(R.color.nuib_hairline, null, 8f)
  }
  private val monogram = TextView(context).apply {
    gravity = Gravity.CENTER
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 17f)
    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    setTextColor(context.color(R.color.nuib_ink))
    includeFontPadding = false
    background = context.rounded(R.color.nuib_hairline, null, 8f)
  }
  private val name = oneLine(if (full) 16f else 14f, R.color.nuib_ink, Typeface.create("sans-serif-medium", Typeface.NORMAL))
  private val subtitle = oneLine(if (full) 13f else 12f, R.color.nuib_muted, Typeface.SANS_SERIF)
  private val difficulty = TextView(context).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
    setTextColor(context.color(R.color.nuib_muted))
    setSingleLine()
    includeFontPadding = false
    setPadding(context.dp(8f), context.dp(2f), context.dp(8f), context.dp(2f))
    background = context.rounded(R.color.nuib_page, null, 999f)
  }

  init {
    orientation = HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    val side = context.dp(if (full) 16f else 8f)
    val gap = context.dp(if (full) 12f else 8f)
    setPadding(side, 0, side, 0)
    setBackgroundColor(context.color(R.color.nuib_paper))
    layoutParams = RecyclerView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(72f))
    addView(tile, LayoutParams(tileSize, tileSize))
    addView(monogram, LayoutParams(tileSize, tileSize))
    val texts = LinearLayout(context).apply {
      orientation = VERTICAL
      gravity = Gravity.START or Gravity.CENTER_VERTICAL
      addView(name, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      addView(subtitle, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
      if (!full) addView(difficulty, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    addView(texts, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = gap })
    if (full) addView(difficulty, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = gap })
  }

  fun bind(trail: Trail, cell: CompareSettings.Cell) {
    val image = cell == CompareSettings.Cell.IMAGE
    tile.visibility = if (image) View.VISIBLE else View.GONE
    monogram.visibility = if (image) View.GONE else View.VISIBLE
    if (image) tile.setImageBitmap(TileImages.get(context, trail.image, tileSize)) else monogram.text = trail.name.take(1)
    name.text = trail.name
    subtitle.text = if (full) "${trail.region} · ${subtitle(trail)}" else subtitle(trail)
    difficulty.text = trail.difficulty
    contentDescription = "nativeList.row ${trail.name}"
  }

  private fun oneLine(sizeSp: Float, colorRes: Int, face: Typeface) = TextView(context).apply {
    setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
    includeFontPadding = false
    setTextColor(context.color(colorRes))
    typeface = face
    setSingleLine()
    ellipsize = TextUtils.TruncateAt.END
  }

  companion object {
    /** "14.2 km · 1,240 m", built like the React side's compact subtitle (units km), independent of the locale. */
    fun subtitle(trail: Trail): String = "${Format.oneDecimal(trail.distanceKm)} km · ${thousands(trail.ascentM)} m"

    private fun thousands(value: Int): String = value.toString().reversed().chunked(3).joinToString(",").reversed()
  }
}

/**
 * The trail photos decoded once at the tile's size in pixels and shared by every row, as the React `Image` with
 * `decodeSize="view"` decodes to its measured frame and shares one loader per trail.
 */
private object TileImages {
  private val cache = LruCache<String, Bitmap>(16)

  fun get(context: Context, name: String, sizePx: Int): Bitmap? {
    val key = "$name@$sizePx"
    cache.get(key)?.let { return it }
    val id = context.resources.getIdentifier(name, "drawable", context.packageName)
    if (id == 0) return null
    val source = BitmapFactory.decodeResource(context.resources, id, BitmapFactory.Options().apply { inScaled = false }) ?: return null
    val scaled = if (source.width == sizePx && source.height == sizePx) source else Bitmap.createScaledBitmap(source, sizePx, sizePx, true)
    if (scaled !== source) source.recycle()
    cache.put(key, scaled)
    return scaled
  }
}
