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
import XCTest

@testable import PeraKeyValueIntegrity

// The same cases as android/src/test/.../KeyValueFileTest.kt: change them together.
final class KeyValueFileTests: XCTestCase {
  private let mapSize: [UInt8] = [0]
  private let first = entry("k/a", #"{"id":"a"}"#)
  private let second = entry("m/a", #"{"iv":"b"}"#)

  func testAFileIsDamagedWhenItsCRCItsSizeOrItsMetaFileIsWrong() {
    let payload = mapSize + first
    let data = file(payload)
    XCTAssertFalse(KeyValueFile.isDamaged(data: data, meta: meta(payload.count, crc: crc(payload))))
    XCTAssertTrue(KeyValueFile.isDamaged(data: data, meta: meta(payload.count)))
    XCTAssertTrue(
      KeyValueFile.isDamaged(data: data, meta: meta(payload.count + 1, crc: crc(payload))))
    XCTAssertTrue(KeyValueFile.isDamaged(data: data, meta: nil))
    XCTAssertTrue(KeyValueFile.isDamaged(data: data, meta: Data(count: 40)))
  }

  func testTheRepairStopsAtAKeyRecordThatIsNotJSON() {
    assertRepaired(to: mapSize + first, first + entry("k/b", #"{"id":"#) + second)
  }

  func testTheRepairStopsAtAPageThatReadsAsZeros() {
    assertRepaired(to: mapSize + first, first + [UInt8](repeating: 0, count: 32))
    assertRepaired(to: mapSize + first, first + entry("pin", "12\u{0}34"))
  }

  func testTheRepairStopsWhereTheFileWasCutShort() {
    let payload = mapSize + first + second
    let data = Data(file(payload).dropLast(3))
    XCTAssertEqual(
      KeyValueFile.repair(data: data, meta: meta(payload.count))?.actualSize,
      mapSize.count + first.count)
  }

  func testARecordThatIsNotAKeyRecordNeedsNoJSON() {
    let records = entry("pin", "plain") + second
    assertRepaired(to: mapSize + records, records)
  }

  func testARemovalCountsWithAWholeRecordAfterItOrAtTheEnd() {
    let removal = block([UInt8]("k/a".utf8)) + [0]
    assertRepaired(to: mapSize + first + removal + second, first + removal + second)
    assertRepaired(to: mapSize + first + removal, first + removal)
    assertRepaired(to: mapSize + first, first + removal + [9, 1])
  }

  func testTheRepairExtendsAConfirmedStateAndOnlyASoundOne() {
    let confirmed = mapSize + first
    let payload = confirmed + second
    let data = file(payload)
    let sound = meta(payload.count, confirmed: confirmed.count, confirmedCRC: crc(confirmed))
    XCTAssertEqual(KeyValueFile.repair(data: data, meta: sound)?.actualSize, payload.count)
    let unsound = meta(payload.count, confirmed: confirmed.count, confirmedCRC: 1)
    XCTAssertNil(KeyValueFile.repair(data: data, meta: unsound))
    XCTAssertNil(KeyValueFile.repair(data: data, meta: nil))
  }

  func testNothingIsRepairedWhenTheSizeInTheDataFileMatchesTheCRC() {
    let payload = mapSize + first
    let data = file(payload + second, header: payload.count)
    XCTAssertNil(
      KeyValueFile.repair(data: data, meta: meta(payload.count + second.count, crc: crc(payload))))
  }

  func testTheRepairedMetaFileMakesTheFileSoundAndKeepsItsOtherFields() throws {
    let data = file(mapSize + first + [UInt8](repeating: 0, count: 8))
    var damaged = meta(data.count - 4)
    damaged[12] = 7
    let repair = try XCTUnwrap(KeyValueFile.repair(data: data, meta: damaged))
    let repaired = KeyValueFile.repairedMeta(damaged, repair)
    XCTAssertFalse(KeyValueFile.isDamaged(data: data, meta: repaired))
    XCTAssertEqual(repaired[12], 7)
  }

  private func assertRepaired(
    to expected: [UInt8], _ records: [UInt8], file path: StaticString = #filePath, line: UInt = #line
  ) {
    let payload = mapSize + records
    XCTAssertEqual(
      KeyValueFile.repair(data: file(payload), meta: meta(payload.count)),
      KeyValueFile.Repair(actualSize: expected.count, crc: crc(expected)), file: path, line: line)
  }
}

private func file(_ payload: [UInt8], header: Int = 0) -> Data {
  Data(littleEndian(UInt32(header)) + payload)
}

// A CRC of 1 matches nothing here, so the file reads as damaged.
private func meta(_ size: Int, crc: UInt32 = 1, confirmed: Int = 0, confirmedCRC: UInt32 = 0) -> Data {
  Data(
    littleEndian(crc) + littleEndian(3) + [UInt8](repeating: 0, count: 20)
      + littleEndian(UInt32(size)) + littleEndian(UInt32(confirmed)) + littleEndian(confirmedCRC))
}

private func entry(_ key: String, _ text: String) -> [UInt8] {
  block([UInt8](key.utf8)) + block(block([UInt8](text.utf8)))
}

private func block(_ bytes: [UInt8]) -> [UInt8] {
  var length = bytes.count
  var result: [UInt8] = []
  while length >= 0x80 {
    result.append(UInt8(length & 0x7F) | 0x80)
    length >>= 7
  }
  return result + [UInt8(length)] + bytes
}

private func littleEndian(_ value: UInt32) -> [UInt8] {
  (0..<4).map { UInt8(truncatingIfNeeded: value >> (8 * $0)) }
}

private func crc(_ bytes: [UInt8]) -> UInt32 {
  KeyValueFile.crc32(Data(bytes), from: 0, count: bytes.count)
}
