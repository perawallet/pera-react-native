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

import Foundation

/// Reads and repairs MMKV's own bookkeeping. No Expo import, so it runs in a
/// plain Swift process too. Layout: this module's README.
enum KeyValueFile {
  struct Repair: Equatable {
    let actualSize: Int
    let crc: UInt32
  }

  static func isDamaged(data: Data, meta: Data?) -> Bool {
    guard let meta, meta.count >= 32, data.count >= 4 else { return true }
    let version = readUInt32(meta, at: 4)
    let actualSize = Int(readUInt32(version >= 3 ? meta : data, at: version >= 3 ? 28 : 0))
    if actualSize + 4 > data.count { return true }
    // A lost or zeroed meta file reads as a valid empty store.
    if version < 3 && actualSize == 0 { return data.dropFirst(4).contains { $0 != 0 } }
    return crc32(data, from: 4, count: actualSize) != readUInt32(meta, at: 0)
  }

  /// MMKV's last confirmed state, extended up to the first damaged record. Nil when that
  /// adds nothing, or when MMKV would not fall back to that state: its own recovery runs then.
  static func repair(data: Data, meta: Data?) -> Repair? {
    guard let meta, meta.count >= 40, readUInt32(meta, at: 4) >= 3, data.count > 4 else { return nil }
    let available = data.count - 4
    let recorded = min(Int(readUInt32(meta, at: 28)), available)
    let header = Int(readUInt32(data, at: 0))
    if header != recorded, header <= available,
      crc32(data, from: 4, count: header) == readUInt32(meta, at: 0)
    {
      return nil
    }
    let confirmed = Int(readUInt32(meta, at: 32))
    guard confirmed < recorded,
      crc32(data, from: 4, count: confirmed) == readUInt32(meta, at: 36)
    else { return nil }
    let size = endOfWholeRecords(in: [UInt8](data.dropFirst(4).prefix(recorded)), after: confirmed)
    guard size > confirmed else { return nil }
    return Repair(actualSize: size, crc: crc32(data, from: 4, count: size))
  }

  /// `meta` with the repaired size and CRC in it, its other fields kept.
  static func repairedMeta(_ meta: Data, _ repair: Repair) -> Data {
    var result = Data(meta)
    writeUInt32(repair.crc, to: &result, at: 0)
    writeUInt32(UInt32(repair.actualSize), to: &result, at: 28)
    return result
  }

  private static func endOfWholeRecords(in bytes: [UInt8], after confirmed: Int) -> Int {
    var position = confirmed
    // The map opens with a size MMKV itself ignores.
    if confirmed == 0, readLength(bytes, &position) == nil { return confirmed }
    var end = confirmed
    while position < bytes.count, let key = readBlock(bytes, &position), !key.isEmpty,
      // MMKV skips the value of a key it can't decode, and then misreads all that follows.
      !bytes[key].contains(0), let name = String(bytes: bytes[key], encoding: .utf8),
      let value = readBlock(bytes, &position), isWhole(bytes, value, of: name)
    {
      // A damaged length can read as a removal, so one counts only with a whole record after it.
      if !value.isEmpty || position == bytes.count { end = position }
    }
    return end
  }

  // Text is stored with its own length inside the value. A lost page reads back as zeros, or
  // as older records where the file was written before, which breaks a key record's JSON.
  private static func isWhole(_ bytes: [UInt8], _ value: Range<Int>, of key: String) -> Bool {
    if value.isEmpty { return true }
    var position = value.lowerBound
    guard let length = readLength(bytes, &position), length == value.upperBound - position else {
      return false
    }
    let text = bytes[position..<value.upperBound]
    if text.contains(0) { return false }
    guard key.hasPrefix("k/") || key.hasPrefix("m/") else { return true }
    return (try? JSONSerialization.jsonObject(with: Data(text))) != nil
  }

  private static func readBlock(_ bytes: [UInt8], _ position: inout Int) -> Range<Int>? {
    guard let length = readLength(bytes, &position), length <= bytes.count - position else {
      return nil
    }
    defer { position += length }
    return position..<(position + length)
  }

  private static func readLength(_ bytes: [UInt8], _ position: inout Int) -> Int? {
    var result = 0
    for shift in stride(from: 0, through: 28, by: 7) {
      guard position < bytes.count else { return nil }
      let byte = Int(bytes[position])
      position += 1
      result |= (byte & 0x7F) << shift
      if byte < 0x80 { return result <= Int(Int32.max) ? result : nil }
    }
    return nil
  }

  private static func readUInt32(_ data: Data, at offset: Int) -> UInt32 {
    UInt32(data[offset]) | UInt32(data[offset + 1]) << 8 | UInt32(data[offset + 2]) << 16
      | UInt32(data[offset + 3]) << 24
  }

  private static func writeUInt32(_ value: UInt32, to data: inout Data, at offset: Int) {
    for index in 0..<4 { data[offset + index] = UInt8(truncatingIfNeeded: value >> (8 * index)) }
  }

  // zlib's CRC-32, the one MMKV stores: "123456789" gives 0xCBF43926.
  private static let crcTable: [UInt32] = (0..<256).map { index -> UInt32 in
    var value = UInt32(index)
    for _ in 0..<8 {
      value = value & 1 != 0 ? 0xEDB8_8320 ^ (value >> 1) : value >> 1
    }
    return value
  }

  static func crc32(_ data: Data, from start: Int, count: Int) -> UInt32 {
    var crc: UInt32 = 0xFFFF_FFFF
    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      for index in start..<(start + count) {
        crc = crcTable[Int((crc ^ UInt32(bytes[index])) & 0xFF)] ^ (crc >> 8)
      }
    }
    return crc ^ 0xFFFF_FFFF
  }
}
