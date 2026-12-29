/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

package com.algorand.perarn.perakeyvalueintegrity

import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile

/**
 * Contract consumed by key-value-file-integrity.ts. The check mirrors MMKVCore
 * 2.4's own validity check; see this module's README for the file layout.
 */
class PeraKeyValueIntegrityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PeraKeyValueIntegrity")

    Function("preserveIfDamaged") { id: String, isRemembered: Boolean? ->
      mapOf("status" to preserveIfDamaged(id, isRemembered ?: false))
    }

    Function("forgetDamage") { id: String ->
      forgetDamage(id)
    }

    Function("discardPreserved") { id: String ->
      discardPreserved(id)
    }

    AsyncFunction("clearWebViewData") { promise: Promise ->
      clearWebViewData { isCacheCleared ->
        if (isCacheCleared) {
          promise.resolve(null)
        } else {
          promise.reject("ERR_WEB_VIEW_CACHE", CACHE_NOT_CLEARED, null)
        }
      }
    }.runOnQueue(Queues.MAIN)
  }

  private fun clearWebViewData(onCleared: (isCacheCleared: Boolean) -> Unit) {
    val storage = WebStorage.getInstance()
    storage.deleteAllData()
    // The cache is shared by every WebView, but only an instance can clear it.
    val isCacheCleared = appContext.reactContext?.let { context ->
      runCatching {
        WebView(context).apply {
          clearCache(true)
          destroy()
        }
      }.isSuccess
    } ?: false
    val cookies = CookieManager.getInstance()
    cookies.removeAllCookies {
      cookies.flush()
      // deleteAllData leaves service workers and Cache Storage behind.
      if (WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) {
        WebStorageCompat.deleteBrowsingData(storage) { onCleared(isCacheCleared) }
      } else {
        onCleared(isCacheCleared)
      }
    }
  }

  // The directory react-native-mmkv's HybridMMKVPlatformContext resolves.
  private fun directory(): File {
    val context = appContext.reactContext ?: throw IllegalStateException(DIRECTORY_UNAVAILABLE)
    return File(context.filesDir, "mmkv")
  }

  private fun preserveIfDamaged(id: String, isRemembered: Boolean): String {
    val directory = directory()
    val dataFile = File(directory, id)
    val metaFile = File(directory, "$id.crc")
    val note = damageNote(id)
    var data = read(dataFile) ?: return "absent"
    if (data.isEmpty()) return "absent"
    if (KeyValueFile.isDamaged(data, read(metaFile))) {
      // The credential service may be mid-write: the data and its CRC sit in two files.
      Thread.sleep(WRITE_WINDOW_MS)
      data = read(dataFile) ?: ByteArray(0)
    }
    val meta = read(metaFile)
    if (!KeyValueFile.isDamaged(data, meta)) return if (note.exists()) "preserved" else "intact"
    copyAside(id, dataFile, metaFile, directory)
    if (isRemembered) writeNote(note)
    repair(data, meta, dataFile, metaFile)
    return "preserved"
  }

  // Without the lock iOS takes: MMKV's is flock(), which the JVM can't call. The credential
  // service runs in this process and refuses to open a damaged file, so the only writer to race
  // has a healthy file open and was caught mid-write. The bytes have moved on since, and the
  // file is left to it.
  private fun repair(data: ByteArray, meta: ByteArray?, dataFile: File, metaFile: File) {
    if (meta == null) return
    val repair = KeyValueFile.repair(data, meta) ?: return
    try {
      if (!dataFile.readBytes().contentEquals(data) || !metaFile.readBytes().contentEquals(meta)) return
      // In place: the credential service may have the file mapped.
      RandomAccessFile(metaFile, "rwd").use { it.write(KeyValueFile.repairedMeta(meta, repair)) }
    } catch (error: Exception) {
      // Still damaged, and MMKV recovers what it can.
    }
  }

  private fun read(file: File): ByteArray? {
    if (!file.exists()) return null
    return try {
      file.readBytes()
    } catch (error: Exception) {
      throw IllegalStateException(FILE_UNREADABLE)
    }
  }

  private fun damageNote(id: String): File = File(File(directory(), "preserved"), "$id.damaged")

  // On disk before the repair, which leaves nothing else to tell the damage by.
  private fun writeNote(note: File) {
    try {
      RandomAccessFile(note, "rwd").use { it.write(1) }
    } catch (error: Exception) {
      throw IllegalStateException(COPY_FAILED)
    }
  }

  private fun forgetDamage(id: String) {
    val note = damageNote(id)
    if (note.exists() && !note.delete()) throw IllegalStateException(DISCARD_FAILED)
  }

  private fun copyAside(id: String, dataFile: File, metaFile: File, directory: File) {
    try {
      val preserved = File(directory, "preserved")
      if (!preserved.isDirectory && !preserved.mkdirs()) throw IllegalStateException()
      // A file that stays damaged would otherwise be copied again every launch.
      val data = dataFile.readBytes()
      val isCopied = preserved.listFiles().orEmpty().any {
        it.name.startsWith("$id.") && !it.name.endsWith(".crc") && it.readBytes().contentEquals(data)
      }
      if (isCopied) return
      val target = File(preserved, "$id.${System.currentTimeMillis()}")
      dataFile.copyTo(target, overwrite = false)
      if (metaFile.exists()) metaFile.copyTo(File(preserved, target.name + ".crc"), overwrite = false)
    } catch (error: Exception) {
      throw IllegalStateException(COPY_FAILED)
    }
  }

  private fun discardPreserved(id: String) {
    val preserved = File(directory(), "preserved")
    for (file in preserved.listFiles().orEmpty()) {
      if (file.name.startsWith("$id.") && !file.delete()) {
        throw IllegalStateException(DISCARD_FAILED)
      }
    }
  }

  private companion object {
    const val WRITE_WINDOW_MS = 50L

    // Constant messages: a path or an error message must not travel into a report.
    const val DIRECTORY_UNAVAILABLE = "The MMKV directory is not available"
    const val FILE_UNREADABLE = "The MMKV file could not be read"
    const val COPY_FAILED = "The damaged MMKV file could not be copied aside"
    const val DISCARD_FAILED = "The preserved MMKV copy could not be deleted"
    const val CACHE_NOT_CLEARED = "The WebView cache could not be cleared"
  }
}
