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

import ExpoModulesCore
import Foundation
import WebKit

/// Contract consumed by key-value-file-integrity.ts. The check mirrors MMKVCore
/// 2.4's own validity check; see this module's README for the file layout.
public class PeraKeyValueIntegrityModule: Module {
  private enum Status: String {
    case intact
    case absent
    case preserved
  }

  public func definition() -> ModuleDefinition {
    Name("PeraKeyValueIntegrity")

    Function("preserveIfDamaged") { (id: String) throws -> [String: String] in
      ["status": try Self.preserveIfDamaged(id: id).rawValue]
    }

    Function("discardPreserved") { (id: String) throws in
      try Self.discardPreserved(id: id)
    }

    // react-native-webview keeps every page in the default store.
    AsyncFunction("clearWebViewData") { (promise: Promise) in
      WKWebsiteDataStore.default().removeData(
        ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast
      ) {
        promise.resolve()
      }
    }.runOnQueue(.main)
  }

  // The directory react-native-mmkv's HybridMMKVPlatformContext resolves.
  private static func directory() throws -> URL {
    let fileManager = FileManager.default
    if let group = Bundle.main.object(forInfoDictionaryKey: "AppGroupIdentifier") as? String {
      guard let url = fileManager.containerURL(forSecurityApplicationGroupIdentifier: group) else {
        throw DirectoryUnavailableException()
      }
      return url
    }
    guard let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask).first else {
      throw DirectoryUnavailableException()
    }
    return documents.appendingPathComponent("mmkv", isDirectory: true)
  }

  private static func preservedDirectory(in directory: URL) -> URL {
    directory.appendingPathComponent("preserved", isDirectory: true)
  }

  private static func preserveIfDamaged(id: String) throws -> Status {
    let fileManager = FileManager.default
    let directory = try directory()
    let dataURL = directory.appendingPathComponent(id)
    let metaURL = directory.appendingPathComponent(id + ".crc")
    guard fileManager.fileExists(atPath: dataURL.path) else { return .absent }
    let data: Data
    do {
      data = try Data(contentsOf: dataURL)
    } catch {
      throw FileUnreadableException()
    }
    if data.isEmpty { return .absent }
    if !isDamaged(data: data, metaURL: metaURL) { return .intact }
    try copyAside(id: id, dataURL: dataURL, metaURL: metaURL, directory: directory)
    return .preserved
  }

  private static func isDamaged(data: Data, metaURL: URL) -> Bool {
    guard let meta = try? Data(contentsOf: metaURL), meta.count >= 32 else { return true }
    let crc = readUInt32(meta, at: 0)
    let version = readUInt32(meta, at: 4)
    let actualSize: Int
    if version >= 3 {
      actualSize = Int(readUInt32(meta, at: 28))
    } else if data.count >= 4 {
      actualSize = Int(readUInt32(data, at: 0))
    } else {
      return true
    }
    if actualSize + 4 > data.count { return true }
    return crc32(data, from: 4, count: actualSize) != crc
  }

  private static func copyAside(id: String, dataURL: URL, metaURL: URL, directory: URL) throws {
    let fileManager = FileManager.default
    let preserved = preservedDirectory(in: directory)
    do {
      try fileManager.createDirectory(at: preserved, withIntermediateDirectories: true)
      // A file that stays damaged would otherwise be copied again every launch.
      let existing = try fileManager.contentsOfDirectory(atPath: preserved.path)
      for name in existing where name.hasPrefix(id + ".") && !name.hasSuffix(".crc") {
        if fileManager.contentsEqual(
          atPath: preserved.appendingPathComponent(name).path, andPath: dataURL.path)
        {
          return
        }
      }
      let stamp = Int(Date().timeIntervalSince1970 * 1000)
      let target = preserved.appendingPathComponent("\(id).\(stamp)")
      try fileManager.copyItem(at: dataURL, to: target)
      if fileManager.fileExists(atPath: metaURL.path) {
        try fileManager.copyItem(at: metaURL, to: URL(fileURLWithPath: target.path + ".crc"))
      }
    } catch {
      throw CopyFailedException()
    }
  }

  private static func discardPreserved(id: String) throws {
    let fileManager = FileManager.default
    let preserved = preservedDirectory(in: try directory())
    guard let names = try? fileManager.contentsOfDirectory(atPath: preserved.path) else { return }
    for name in names where name.hasPrefix(id + ".") {
      try fileManager.removeItem(at: preserved.appendingPathComponent(name))
    }
  }

  private static func readUInt32(_ data: Data, at offset: Int) -> UInt32 {
    UInt32(data[offset]) | UInt32(data[offset + 1]) << 8 | UInt32(data[offset + 2]) << 16
      | UInt32(data[offset + 3]) << 24
  }

  // zlib's CRC-32, the one MMKV stores: "123456789" gives 0xCBF43926.
  private static let crcTable: [UInt32] = (0..<256).map { index -> UInt32 in
    var value = UInt32(index)
    for _ in 0..<8 {
      value = value & 1 != 0 ? 0xEDB8_8320 ^ (value >> 1) : value >> 1
    }
    return value
  }

  private static func crc32(_ data: Data, from start: Int, count: Int) -> UInt32 {
    var crc: UInt32 = 0xFFFF_FFFF
    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
      for index in start..<(start + count) {
        crc = crcTable[Int((crc ^ UInt32(bytes[index])) & 0xFF)] ^ (crc >> 8)
      }
    }
    return crc ^ 0xFFFF_FFFF
  }
}

// Constant reasons: a path or an error message must not travel into a report.
internal final class DirectoryUnavailableException: Exception, @unchecked Sendable {
  override var reason: String { "The MMKV directory is not available" }
}

internal final class FileUnreadableException: Exception, @unchecked Sendable {
  override var reason: String { "The MMKV file could not be read" }
}

internal final class CopyFailedException: Exception, @unchecked Sendable {
  override var reason: String { "The damaged MMKV file could not be copied aside" }
}
