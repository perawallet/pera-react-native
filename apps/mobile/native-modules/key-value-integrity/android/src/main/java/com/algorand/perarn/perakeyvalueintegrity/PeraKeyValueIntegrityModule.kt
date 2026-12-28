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
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32

/**
 * Contract consumed by key-value-file-integrity.ts. The check mirrors MMKVCore
 * 2.4's own validity check; see this module's README for the file layout.
 */
class PeraKeyValueIntegrityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PeraKeyValueIntegrity")

    Function("preserveIfDamaged") { id: String ->
      mapOf("status" to preserveIfDamaged(id))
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

  private fun preserveIfDamaged(id: String): String {
    val directory = directory()
    val dataFile = File(directory, id)
    if (!dataFile.exists()) return "absent"
    val data = try {
      dataFile.readBytes()
    } catch (error: Exception) {
      throw IllegalStateException(FILE_UNREADABLE)
    }
    if (data.isEmpty()) return "absent"
    val metaFile = File(directory, "$id.crc")
    if (!isDamaged(data, metaFile)) return "intact"
    copyAside(id, dataFile, metaFile, directory)
    return "preserved"
  }

  private fun isDamaged(data: ByteArray, metaFile: File): Boolean {
    val meta = try {
      metaFile.readBytes()
    } catch (error: Exception) {
      return true
    }
    if (meta.size < 32) return true
    val crc = readUInt32(meta, 0)
    val version = readUInt32(meta, 4)
    val actualSize = when {
      version >= 3 -> readUInt32(meta, 28)
      data.size >= 4 -> readUInt32(data, 0)
      else -> return true
    }
    if (actualSize + 4 > data.size) return true
    val digest = CRC32()
    digest.update(data, 4, actualSize.toInt())
    return digest.value != crc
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

  private fun readUInt32(bytes: ByteArray, offset: Int): Long =
    ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).getInt(offset).toLong() and 0xFFFFFFFFL

  private companion object {
    // Constant messages: a path or an error message must not travel into a report.
    const val DIRECTORY_UNAVAILABLE = "The MMKV directory is not available"
    const val FILE_UNREADABLE = "The MMKV file could not be read"
    const val COPY_FAILED = "The damaged MMKV file could not be copied aside"
    const val DISCARD_FAILED = "The preserved MMKV copy could not be deleted"
    const val CACHE_NOT_CLEARED = "The WebView cache could not be cleared"
  }
}
