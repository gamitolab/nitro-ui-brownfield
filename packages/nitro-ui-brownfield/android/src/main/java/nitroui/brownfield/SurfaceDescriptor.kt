package nitroui.brownfield

import android.os.Bundle
import java.math.BigDecimal
import java.math.BigInteger
import java.math.MathContext
import java.math.RoundingMode
import java.util.UUID
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/**
 * What a host needs to build or rebuild a surface: a stable [id], the registered [name]
 * and JSON-compatible [props]. Immutable; [withProps] returns a copy with the same id.
 */
class SurfaceDescriptor
private constructor(
  val id: String,
  val name: String,
  /** Validated JSON-compatible map: String, Boolean, finite Number, null, List<*>, Map<String, *>. */
  val props: Map<String, Any?>,
  /** Compact JSON of [props], the string sent to JavaScript. */
  internal val propsJson: String,
) {
  /** Canonical JSON: `{"v":1,"id":…,"name":…,"props":{…}}`, keys sorted, no whitespace. */
  fun toJson(): String = buildString {
    append("{\"v\":1,\"id\":")
    appendJsonString(id)
    append(",\"name\":")
    appendJsonString(name)
    append(",\"props\":")
    append(propsJson)
    append('}')
  }

  /** One String entry under [KEY_DESCRIPTOR]. */
  fun toBundle(): Bundle = Bundle().also { it.putString(KEY_DESCRIPTOR, toJson()) }

  /** Same id and name with new props. @throws IllegalArgumentException on invalid props. */
  fun withProps(props: Map<String, Any?>): SurfaceDescriptor = SurfaceDescriptor(id, name, props, encodeProps(props))

  override fun equals(other: Any?): Boolean =
    other is SurfaceDescriptor && other.id == id && other.name == name && other.propsJson == propsJson

  override fun hashCode(): Int = (id.hashCode() * 31 + name.hashCode()) * 31 + propsJson.hashCode()

  override fun toString(): String = toJson()

  companion object {
    const val KEY_DESCRIPTOR = "nitroui.brownfield.descriptor"
    /** Maximum size of the compact UTF-8 JSON encoding of props. */
    const val MAX_PROPS_BYTES = 16_384

    private val NAME = Regex("^[A-Za-z][A-Za-z0-9_.-]{0,63}$")
    private val ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")

    /** New id. @throws IllegalArgumentException on invalid name or props. */
    fun create(name: String, props: Map<String, Any?> = emptyMap()): SurfaceDescriptor =
      create(UUID.randomUUID().toString().lowercase(), name, props)

    /** Restores a descriptor with a known id. @throws IllegalArgumentException on invalid id, name or props. */
    fun create(id: String, name: String, props: Map<String, Any?>): SurfaceDescriptor {
      require(ID.matches(id)) { "Invalid surface id \"$id\": expected a lowercase UUID v4." }
      require(NAME.matches(name)) { "Invalid surface name \"$name\": expected ${NAME.pattern}." }
      return SurfaceDescriptor(id, name, props, encodeProps(props))
    }

    /** Reads the canonical JSON. @throws IllegalArgumentException on malformed JSON or another version. */
    fun fromJson(json: String): SurfaceDescriptor {
      val value =
        try {
          JSONTokener(json).nextValue()
        } catch (error: JSONException) {
          throw IllegalArgumentException("Surface descriptor is not JSON: ${error.message}", error)
        }
      require(value is JSONObject) { "Surface descriptor is not a JSON object." }
      val version = value.opt("v")
      require(version is Int && version == 1) { "Unsupported surface descriptor version $version." }
      val id = value.opt("id")
      val name = value.opt("name")
      require(id is String) { "Surface descriptor has no id." }
      require(name is String) { "Surface descriptor has no name." }
      val props = value.opt("props") ?: JSONObject()
      require(props is JSONObject) { "Surface descriptor props must be an object." }
      @Suppress("UNCHECKED_CAST")
      return create(id, name, fromJsonValue(props) as Map<String, Any?>)
    }

    fun fromBundle(bundle: Bundle): SurfaceDescriptor {
      val json = bundle.getString(KEY_DESCRIPTOR)
      require(json != null) { "The bundle has no $KEY_DESCRIPTOR entry." }
      return fromJson(json)
    }

    /** Largest integer a JavaScript number holds exactly (`Number.MAX_SAFE_INTEGER`). */
    private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

    /**
     * Validates props and returns their compact JSON. The JSON is byte for byte what
     * JavaScript's `JSON.stringify` prints for the same value (numbers and escapes included), so the
     * size limit counts the bytes the JavaScript side counts again.
     */
    internal fun encodeProps(props: Map<String, Any?>): String {
      val json = buildString { appendJsonValue(props, "props", emptyList()) }
      val bytes = json.toByteArray(Charsets.UTF_8).size
      require(bytes <= MAX_PROPS_BYTES) { "Surface props are $bytes bytes; the limit is $MAX_PROPS_BYTES." }
      return json
    }

    private fun fromJsonValue(value: Any?): Any? =
      when (value) {
        null,
        JSONObject.NULL -> null
        is JSONObject -> value.keys().asSequence().associateWith { fromJsonValue(value.opt(it)) }
        is JSONArray -> List(value.length()) { fromJsonValue(value.opt(it)) }
        is Int,
        is Long -> (value as Number).toDouble()
        else -> value
      }

    /** [ancestors] are the maps and lists that contain [value], to reject cycles (compared by identity). */
    private fun StringBuilder.appendJsonValue(value: Any?, path: String, ancestors: List<Any>) {
      if (value is Map<*, *> || value is List<*>) {
        require(ancestors.none { it === value }) { "$path is a cycle: it contains itself." }
      }
      val nested = if (value is Map<*, *> || value is List<*>) ancestors + value!! else ancestors
      when (value) {
        null -> append("null")
        is Boolean -> append(value)
        is String -> appendJsonString(value)
        is Number -> appendJsonNumber(value, path)
        is Map<*, *> -> {
          append('{')
          val entries = value.entries.map { (key, item) ->
            require(key is String) { "$path has a non-string key $key." }
            key to item
          }
          for ((index, entry) in entries.sortedBy { it.first }.withIndex()) {
            if (index > 0) append(',')
            appendJsonString(entry.first)
            append(':')
            appendJsonValue(entry.second, "$path.${entry.first}", nested)
          }
          append('}')
        }
        is List<*> -> {
          append('[')
          for ((index, item) in value.withIndex()) {
            if (index > 0) append(',')
            appendJsonValue(item, "$path[$index]", nested)
          }
          append(']')
        }
        else -> throw IllegalArgumentException("$path has an unsupported value of type ${value::class.java.name}.")
      }
    }

    private fun StringBuilder.appendJsonNumber(value: Number, path: String) {
      val integer =
        when (value) {
          is Long, is Int, is Short, is Byte, is java.util.concurrent.atomic.AtomicInteger, is java.util.concurrent.atomic.AtomicLong -> BigInteger.valueOf(value.toLong())
          is BigInteger -> value
          else -> null
        }
      if (integer != null) {
        // Integers beyond 2^53 lose precision in JavaScript and must be passed as strings.
        require(integer.abs() <= BigInteger.valueOf(MAX_SAFE_INTEGER)) { "$path is the integer $integer, beyond ±(2^53 − 1); pass it as a string." }
        append(integer.toString())
        return
      }
      val number = value.toDouble()
      require(number.isFinite()) { "$path is not a finite number." }
      append(ecmaScriptNumber(number))
    }

    /**
     * ECMAScript `Number::toString` (what `JSON.stringify` prints): the shortest decimal digits that
     * read back as [value], placed as plain digits up to 21 integer digits, else as `1.5e-7`/`1e+21`.
     */
    private fun ecmaScriptNumber(value: Double): String {
      if (value == 0.0) return "0"
      if (value < 0) return "-" + ecmaScriptNumber(-value)
      val exact = BigDecimal(value)
      var shortest = exact
      for (precision in 1..17) {
        val candidate = exact.round(MathContext(precision, RoundingMode.HALF_EVEN))
        if (candidate.toDouble() == value) {
          shortest = candidate
          break
        }
      }
      val stripped = shortest.stripTrailingZeros()
      val digits = stripped.unscaledValue().toString()
      val k = digits.length
      // value = 0.digits × 10^n
      val n = k - stripped.scale()
      return when {
        n in k..21 -> digits + "0".repeat(n - k)
        n in 1..21 -> digits.substring(0, n) + "." + digits.substring(n)
        n in -5..0 -> "0." + "0".repeat(-n) + digits
        else -> {
          val exponent = n - 1
          val mantissa = if (k == 1) digits else digits[0] + "." + digits.substring(1)
          mantissa + "e" + (if (exponent >= 0) "+" else "-") + Math.abs(exponent)
        }
      }
    }

    private fun StringBuilder.appendJsonString(value: String) {
      append('"')
      var index = 0
      while (index < value.length) {
        val char = value[index]
        when {
          char == '"' -> append("\\\"")
          char == '\\' -> append("\\\\")
          char == '\n' -> append("\\n")
          char == '\r' -> append("\\r")
          char == '\t' -> append("\\t")
          char == '\b' -> append("\\b")
          char == '\u000c' -> append("\\f")
          char < ' ' -> append(String.format("\\u%04x", char.code))
          Character.isHighSurrogate(char) -> {
            val next = value.getOrNull(index + 1)
            require(next != null && Character.isLowSurrogate(next)) { "String has a lone surrogate." }
            append(char)
            append(next)
            index += 1
          }
          Character.isLowSurrogate(char) -> throw IllegalArgumentException("String has a lone surrogate.")
          else -> append(char)
        }
        index += 1
      }
      append('"')
    }
  }
}
