package com.example.hostandroid

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.TimeUnit
import nitroui.brownfield.contract.ContractFailureReason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The first entry into the contract library is a Promise call off the main thread, made by [HostTestRunner] (with
 * `-e firstEntry promise`) before the app's code ran, to `CounterReport`, which only the `Counter` block provides.
 * The library hands it to the main thread, binds there and resolves it: nobody provides the contract yet, so it
 * settles with `NoProvider`, not `WrongThread`. Run it on its own, so its process makes no other first entry:
 * `am instrument -w -e class com.example.hostandroid.FirstEntryPromiseTest -e firstEntry promise <runner>`.
 */
@RunWith(AndroidJUnit4::class)
class FirstEntryPromiseTest {
  @Test
  fun promiseFirstEntryOffTheMainThreadBindsOnTheMainThreadAndSettles() {
    assumeTrue("needs -e firstEntry promise", FirstEntry.mode == "promise")
    assertTrue("the Promise call settled within 10 s", FirstEntry.promiseSettled.await(10, TimeUnit.SECONDS))
    Log.i(FirstEntry.TAG, "FirstEntryPromiseTest: ${FirstEntry.promise}, settled on the main thread: ${FirstEntry.promiseSettledOnMain}")
    assertEquals("error:NoProvider", FirstEntry.promise)
    assertEquals(ContractFailureReason.NoProvider, FirstEntry.promiseReason)
    assertEquals(true, FirstEntry.promiseSettledOnMain)
  }
}
