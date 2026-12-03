internal import Foundation

/// The one serializer for props and descriptors. It writes what JavaScript's `JSON.stringify` writes for
/// the same value: numbers in ECMAScript `Number::toString` form (`1e+21`, `100000000000000000000`, `0.1`, `-0` as
/// `0`) and strings escaped the same way, so the 16,384-byte limit is counted over the bytes JavaScript counts.
/// Object keys are sorted, which changes no byte count.
enum PropsJSON {
  static func encode(_ value: SurfaceValue) -> String {
    var out = ""
    write(value, to: &out)
    return out
  }

  private static func write(_ value: SurfaceValue, to out: inout String) {
    switch value {
    case .null: out += "null"
    case .bool(let flag): out += flag ? "true" : "false"
    case .number(let number): out += javaScriptString(number)
    case .string(let string): writeString(string, to: &out)
    case .array(let values):
      out += "["
      for (index, item) in values.enumerated() {
        if index > 0 { out += "," }
        write(item, to: &out)
      }
      out += "]"
    case .object(let values):
      out += "{"
      for (index, key) in values.keys.sorted().enumerated() {
        if index > 0 { out += "," }
        writeString(key, to: &out)
        out += ":"
        write(values[key]!, to: &out)
      }
      out += "}"
    }
  }

  /// `JSON.stringify` string escaping: `"` and `\`, the short forms of \b \f \n \r \t, `\u00xx` for other control
  /// characters, everything else as is. A Swift `String` cannot hold the lone surrogates JavaScript also escapes.
  private static func writeString(_ string: String, to out: inout String) {
    out += "\""
    for scalar in string.unicodeScalars {
      switch scalar {
      case "\"": out += "\\\""
      case "\\": out += "\\\\"
      case "\u{8}": out += "\\b"
      case "\u{c}": out += "\\f"
      case "\n": out += "\\n"
      case "\r": out += "\\r"
      case "\t": out += "\\t"
      case _ where scalar.value < 0x20: out += String(format: "\\u%04x", scalar.value)
      default: out.unicodeScalars.append(scalar)
      }
    }
    out += "\""
  }

  /// ECMAScript `Number::toString(10)` of a finite double. Swift's `description` gives the same shortest round-trip
  /// digits; only the layout differs.
  static func javaScriptString(_ number: Double) -> String {
    precondition(number.isFinite, "props numbers are validated as finite")
    if number == 0 { return "0" }  // also -0
    let sign = number < 0 ? "-" : ""
    // `description` is `d.ddd`, `d.ddde±x` or `ddd.0`: take its digits and the position of the decimal point.
    let text = abs(number).description
    let parts = text.split(separator: "e", maxSplits: 1)
    let exponent = parts.count == 2 ? Int(parts[1])! : 0
    let mantissa = parts[0].split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
    let whole = String(mantissa[0])
    let fraction = mantissa.count == 2 ? String(mantissa[1]) : ""
    var digits = Array(whole + fraction)
    // n: the decimal point sits after the first n digits (ECMAScript's n).
    var n = whole.count + exponent
    while digits.first == "0" {
      digits.removeFirst()
      n -= 1
    }
    while digits.last == "0" { digits.removeLast() }
    let k = digits.count
    let s = String(digits)
    if k <= n && n <= 21 { return sign + s + String(repeating: "0", count: n - k) }
    if 0 < n && n <= 21 { return sign + String(digits[..<n]) + "." + String(digits[n...]) }
    if -6 < n && n <= 0 { return sign + "0." + String(repeating: "0", count: -n) + s }
    let e = n - 1
    let exponentText = (e < 0 ? "-" : "+") + String(abs(e))
    if k == 1 { return sign + s + "e" + exponentText }
    return sign + String(digits[0]) + "." + String(digits[1...]) + "e" + exponentText
  }
}
