package com.olivia.academicsapp

import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Environment
import android.provider.DocumentsContract
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File

/**
 * Called from Rust (src-tauri/src/android_files.rs). Downloads and topic files
 * live in Downloads/Academics, visible in the Files app; these open them.
 * Each returns "" when it worked, else what went wrong.
 */
object FileOpener {
  /** The phone's shared Downloads folder. */
  @JvmStatic
  fun downloadsDir(): String =
    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).absolutePath

  /** Opens a file in an app that can show it (PDF viewer, Word…). */
  @JvmStatic
  fun openFile(context: Context, path: String): String {
    return try {
      val file = File(path)
      val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
      val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "*/*"
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, type)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      ""
    } catch (e: ActivityNotFoundException) {
      "NO_APP"
    } catch (e: Exception) {
      e.message ?: e.toString()
    }
  }

  /** Opens a folder in the Files app (or, failing that, Downloads). */
  @JvmStatic
  fun openFolder(context: Context, path: String): String {
    val root = Environment.getExternalStorageDirectory().absolutePath
    val relative = path.removePrefix(root).trimStart('/')
    return try {
      val uri = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:$relative")
      context.startActivity(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
      ""
    } catch (e: Exception) {
      try {
        context.startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        ""
      } catch (e2: Exception) {
        e2.message ?: e2.toString()
      }
    }
  }
}
