package com.olivia.academicsapp

import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * Called from Rust (src-tauri/src/android_files.rs). Reminders are alarms the
 * phone sets off; without "Alarms & reminders" allowed, Android may deliver
 * them up to about an hour late.
 */
object ExactAlarms {
  /** Whether the app may set exact alarms. */
  @JvmStatic
  fun allowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    return alarms.canScheduleExactAlarms()
  }

  /** Opens the app's "Alarms & reminders" switch. "" when it opened. */
  @JvmStatic
  fun openSettings(context: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return ""
    return try {
      context.startActivity(
        Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
          .setData(Uri.parse("package:" + context.packageName))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
      ""
    } catch (e: Exception) {
      e.message ?: e.toString()
    }
  }
}
