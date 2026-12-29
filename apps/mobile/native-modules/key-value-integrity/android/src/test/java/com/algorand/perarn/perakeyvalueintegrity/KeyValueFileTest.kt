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

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// The same cases as ios/Tests/KeyValueFileTests.swift: change them together.
// Robolectric for android.util.JsonReader, which throws in a plain JVM test.
@RunWith(RobolectricTestRunner::class)
class KeyValueFileTest {
  private val mapSize = byteArrayOf(0)
  private val first = record("k/a", """{"id":"a"}""")
  private val second = record("m/a", """{"iv":"b"}""")

  @Test
  fun `a file is damaged when its CRC, its size or its meta file is wrong`() {
    val payload = mapSize + first
    val data = file(payload)
    assertFalse(KeyValueFile.isDamaged(data, meta(payload.size, crc(payload))))
    assertTrue(KeyValueFile.isDamaged(data, meta(payload.size)))
    assertTrue(KeyValueFile.isDamaged(data, meta(payload.size + 1, crc(payload))))
    assertTrue(KeyValueFile.isDamaged(data, null))
    assertTrue(KeyValueFile.isDamaged(data, ByteArray(40)))
  }

  @Test
  fun `the repair stops at a key record that is not JSON`() {
    assertRepairedTo(mapSize + first, first + record("k/b", """{"id":"""") + second)
  }

  @Test
  fun `the repair stops at a page that reads as zeros`() {
    assertRepairedTo(mapSize + first, first + ByteArray(32))
    assertRepairedTo(mapSize + first, first + record("pin", "12\u000034"))
  }

  @Test
  fun `the repair stops where the file was cut short`() {
    val payload = mapSize + first + second
    val data = file(payload).copyOf(4 + payload.size - 3)
    assertEquals(mapSize.size + first.size, KeyValueFile.repair(data, meta(payload.size))?.actualSize)
  }

  @Test
  fun `a record that is not a key record needs no JSON`() {
    assertRepairedTo(mapSize + record("pin", "plain") + second, record("pin", "plain") + second)
  }

  @Test
  fun `a removal counts with a whole record after it, or at the end`() {
    val removal = block("k/a".toByteArray()) + byteArrayOf(0)
    assertRepairedTo(mapSize + first + removal + second, first + removal + second)
    assertRepairedTo(mapSize + first + removal, first + removal)
    assertRepairedTo(mapSize + first, first + removal + byteArrayOf(9, 1))
  }

  @Test
  fun `the repair extends a confirmed state, and only a sound one`() {
    val confirmed = mapSize + first
    val payload = confirmed + second
    val data = file(payload)
    val sound = meta(payload.size, confirmed = confirmed.size, confirmedCrc = crc(confirmed))
    assertEquals(payload.size, KeyValueFile.repair(data, sound)?.actualSize)
    assertNull(KeyValueFile.repair(data, meta(payload.size, confirmed = confirmed.size, confirmedCrc = 1)))
    assertNull(KeyValueFile.repair(data, null))
  }

  @Test
  fun `nothing is repaired when the size in the data file matches the CRC`() {
    val payload = mapSize + first
    val data = file(payload + second, header = payload.size)
    assertNull(KeyValueFile.repair(data, meta(payload.size + second.size, crc(payload))))
  }

  @Test
  fun `the repaired meta file makes the file sound and keeps its other fields`() {
    val data = file(mapSize + first + ByteArray(8))
    val meta = meta(data.size - 4).also { it[12] = 7 }
    val repaired = KeyValueFile.repairedMeta(meta, KeyValueFile.repair(data, meta)!!)
    assertFalse(KeyValueFile.isDamaged(data, repaired))
    assertEquals(7.toByte(), repaired[12])
  }

  private fun assertRepairedTo(expected: ByteArray, records: ByteArray) {
    val payload = mapSize + records
    val repair = KeyValueFile.repair(file(payload), meta(payload.size))
    assertEquals(KeyValueFile.Repair(expected.size, crc(expected)), repair)
  }

  private fun file(payload: ByteArray, header: Int = 0): ByteArray =
    ByteBuffer.allocate(4 + payload.size).order(ByteOrder.LITTLE_ENDIAN).putInt(header).put(payload).array()

  // A CRC of 1 matches nothing here, so the file reads as damaged.
  private fun meta(size: Int, crc: Long = 1, confirmed: Int = 0, confirmedCrc: Long = 0): ByteArray =
    ByteBuffer.allocate(40).order(ByteOrder.LITTLE_ENDIAN)
      .putInt(0, crc.toInt()).putInt(4, 3).putInt(28, size)
      .putInt(32, confirmed).putInt(36, confirmedCrc.toInt()).array()

  private fun record(key: String, text: String): ByteArray =
    block(key.toByteArray()) + block(block(text.toByteArray()))

  private fun block(bytes: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    var length = bytes.size
    while (length >= 0x80) {
      out.write((length and 0x7F) or 0x80)
      length = length ushr 7
    }
    out.write(length)
    out.write(bytes)
    return out.toByteArray()
  }

  private fun crc(bytes: ByteArray): Long = CRC32().apply { update(bytes) }.value
}
