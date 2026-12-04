package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals

class FormatTest {
  @Test
  fun oneDecimal() {
    for (item in Fixtures.load("format").getJSONArray("oneDecimal").objects()) {
      assertEquals(item.getString("text"), Format.oneDecimal(item.getDouble("value")), "value ${item.getDouble("value")}")
    }
  }

  @Test
  fun oneDecimalIgnoresTheLocale() {
    val previous = Locale.getDefault()
    try {
      Locale.setDefault(Locale.forLanguageTag("es-ES"))
      assertEquals("12.3", Format.oneDecimal(12.34))
    } finally {
      Locale.setDefault(previous)
    }
  }

  /** A mount time of a second or more is written in seconds, so the stamped note never grows past "999.9 ms". */
  @Test
  fun mountTime() {
    for (item in Fixtures.load("format").getJSONArray("mountTime").objects()) {
      assertEquals(item.getString("text"), Format.mountTime(item.getDouble("ms")), "ms ${item.getDouble("ms")}")
    }
  }
}
