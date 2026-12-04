package com.gamitolab.nuib.showcase.instruments

import com.gamitolab.nuib.showcase.instruments.Fixtures.doubles
import com.gamitolab.nuib.showcase.instruments.Fixtures.objects
import com.gamitolab.nuib.showcase.instruments.Fixtures.text
import kotlin.test.Test
import kotlin.test.assertEquals

class MemoryMathTest {
  @Test
  fun recordedCases() {
    val file = Fixtures.load("memory")
    for (item in file.getJSONArray("megabytes").objects()) {
      assertEquals(item.getString("text"), Format.oneDecimal(MemoryMath.megabytes(item.getDouble("bytes"))))
    }
    for (item in file.getJSONArray("deltas").objects()) {
      val delta = MemoryMath.deltaMB(item.getDouble("beforeBytes"), item.getDouble("afterBytes"))
      assertEquals(item.getString("text"), Format.oneDecimal(delta))
    }
    for (item in file.getJSONArray("slopes").objects()) {
      val bytes = item.getJSONArray("footprintKB").doubles().map { it * 1024 }
      assertEquals(item.text("text"), MemoryMath.slopeKBPerCycle(bytes)?.let(Format::oneDecimal), item.getString("name"))
    }
  }
}
