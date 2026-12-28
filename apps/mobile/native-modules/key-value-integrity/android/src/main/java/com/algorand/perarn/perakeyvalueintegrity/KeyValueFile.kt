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

import android.util.JsonReader
import android.util.JsonToken
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CharacterCodingException
import java.util.zip.CRC32

/**
 * Reads and repairs MMKV's own bookkeeping. Layout: this module's README.
 */
internal object KeyValueFile {
  data class Repair(val actualSize: Int, val crc: Long)

  fun isDamaged(data: ByteArray, meta: ByteArray?): Boolean {
    if (meta == null || meta.size < 32 || data.size < 4) return true
    val version = readUInt32(meta, 4)
    val actualSize = if (version >= 3) readUInt32(meta, 28) else readUInt32(data, 0)
    if (actualSize + 4 > data.size) return true
    // A lost or zeroed meta file reads as a valid empty store.
    if (version < 3 && actualSize == 0L) return (4 until data.size).any { data[it] != 0.toByte() }
    return crc32(data, actualSize.toInt()) != readUInt32(meta, 0)
  }

  /**
   * MMKV's last confirmed state, extended up to the first damaged record. Null when that
   * adds nothing, or when MMKV would not fall back to that state: its own recovery runs then.
   */
  fun repair(data: ByteArray, meta: ByteArray?): Repair? {
    if (meta == null || meta.size < 40 || readUInt32(meta, 4) < 3 || data.size <= 4) return null
    val available = data.size - 4L
    val recorded = minOf(readUInt32(meta, 28), available).toInt()
    val header = readUInt32(data, 0)
    if (header != recorded.toLong() && header <= available && crc32(data, header.toInt()) == readUInt32(meta, 0)) {
      return null
    }
    val confirmed = readUInt32(meta, 32)
    if (confirmed >= recorded || crc32(data, confirmed.toInt()) != readUInt32(meta, 36)) return null
    val size = endOfWholeRecords(data, confirmed.toInt(), recorded)
    return if (size > confirmed) Repair(size, crc32(data, size)) else null
  }

  /** `meta` with the repaired size and CRC in it, its other fields kept. */
  fun repairedMeta(meta: ByteArray, repair: Repair): ByteArray {
    val bytes = meta.copyOf()
    val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    buffer.putInt(0, repair.crc.toInt())
    buffer.putInt(28, repair.actualSize)
    return bytes
  }

  private class Reader(val bytes: ByteArray, var position: Int, val end: Int) {
    fun length(): Int? {
      var result = 0L
      for (shift in 0..28 step 7) {
        if (position >= end) return null
        val byte = bytes[position++].toLong() and 0xFF
        result = result or ((byte and 0x7F) shl shift)
        if (byte < 0x80) return if (result <= Int.MAX_VALUE) result.toInt() else null
      }
      return null
    }

    fun block(): Reader? {
      val length = length() ?: return null
      if (length > end - position) return null
      return Reader(bytes, position, position + length).also { position += length }
    }

    fun isEmpty(): Boolean = position == end

    fun hasZero(): Boolean = (position until end).any { bytes[it] == 0.toByte() }

    fun text(): String = String(bytes, position, end - position)

    fun strictText(): String? = try {
      Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes, position, end - position)).toString()
    } catch (error: CharacterCodingException) {
      null
    }

    // Text is stored with its own length inside the value. A lost page reads back as zeros, or
    // as older records where the file was written before, which breaks a key record's JSON.
    fun isWhole(key: String): Boolean {
      if (length() != end - position || hasZero()) return false
      return !(key.startsWith("k/") || key.startsWith("m/")) || isJson(text())
    }

    private fun isJson(text: String): Boolean = try {
      JsonReader(text.reader()).use {
        it.skipValue()
        it.peek() == JsonToken.END_DOCUMENT
      }
    } catch (error: Exception) {
      false
    }
  }

  private fun endOfWholeRecords(data: ByteArray, confirmed: Int, recorded: Int): Int {
    val limit = 4 + recorded
    val reader = Reader(data, 4 + confirmed, limit)
    // The map opens with a size MMKV itself ignores.
    if (confirmed == 0) reader.length() ?: return confirmed
    var end = 4 + confirmed
    while (reader.position < limit) {
      val key = reader.block() ?: break
      if (key.isEmpty() || key.hasZero()) break
      // JS can't name such a key again, so it could never remove the record.
      val name = key.strictText() ?: break
      val value = reader.block() ?: break
      val isRemoval = value.isEmpty()
      if (!isRemoval && !value.isWhole(name)) break
      // A damaged length can read as a removal, so one counts only with a whole record after it.
      if (!isRemoval || reader.position == limit) end = reader.position
    }
    return end - 4
  }

  private fun crc32(data: ByteArray, size: Int): Long =
    CRC32().apply { update(data, 4, size) }.value

  private fun readUInt32(bytes: ByteArray, offset: Int): Long =
    ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).getInt(offset).toLong() and 0xFFFFFFFFL
}
