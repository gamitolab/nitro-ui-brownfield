package com.example.hostandroid

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity

/** The native screen a surface reaches with `Linking.openURL("nuib-example://link")`; it shows the URL it was opened with. */
class LinkTargetActivity : AppCompatActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val column = Ui.column(this)
    column.addView(Ui.text(this, "Link target: ${intent?.dataString}", 18f))
    setContentView(Ui.screen(this, column, "Link target") { finish() }.first)
  }
}
