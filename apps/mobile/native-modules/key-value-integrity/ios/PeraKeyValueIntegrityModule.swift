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

    Function("preserveIfDamaged") { (id: String, isRemembered: Bool?) throws -> [String: String] in
      ["status": try Self.preserveIfDamaged(id: id, isRemembered: isRemembered ?? false).rawValue]
    }

    Function("forgetDamage") { (id: String) throws in
      try Self.forgetDamage(id: id)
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

  private static func preserveIfDamaged(id: String, isRemembered: Bool) throws -> Status {
    let directory = try directory()
    let dataURL = directory.appendingPathComponent(id)
    let metaURL = directory.appendingPathComponent(id + ".crc")
    let noteURL = damageNote(id: id, in: directory)
    guard var data = try read(dataURL), !data.isEmpty else { return .absent }
    if KeyValueFile.isDamaged(data: data, meta: try read(metaURL)) {
      // The AutoFill extension may be mid-write: the data and its CRC sit in two files.
      Thread.sleep(forTimeInterval: 0.05)
      data = try read(dataURL) ?? Data()
    }
    if !KeyValueFile.isDamaged(data: data, meta: try read(metaURL)) {
      return FileManager.default.fileExists(atPath: noteURL.path) ? .preserved : .intact
    }
    try copyAside(id: id, dataURL: dataURL, metaURL: metaURL, directory: directory)
    if isRemembered { try writeNote(to: noteURL) }
    repair(dataURL: dataURL, metaURL: metaURL)
    return .preserved
  }

  private static func read(_ url: URL) throws -> Data? {
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    guard let data = try? Data(contentsOf: url) else { throw FileUnreadableException() }
    return data
  }

  // Under the lock MMKV takes on the same file, and read again there: the extension may
  // have finished a write since. When it can't finish, the file stays damaged and MMKV
  // recovers what it can.
  private static func repair(dataURL: URL, metaURL: URL) {
    let descriptor = open(metaURL.path, O_RDWR)
    guard descriptor >= 0 else { return }
    let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: false)
    defer { close(descriptor) }
    var attempts = 0
    while flock(descriptor, LOCK_EX | LOCK_NB) != 0 {
      attempts += 1
      if attempts == 20 { return }
      Thread.sleep(forTimeInterval: 0.05)
    }
    defer { flock(descriptor, LOCK_UN) }
    guard let data = try? Data(contentsOf: dataURL), let meta = try? Data(contentsOf: metaURL),
      KeyValueFile.isDamaged(data: data, meta: meta),
      let repair = KeyValueFile.repair(data: data, meta: meta)
    else { return }
    try? handle.write(contentsOf: KeyValueFile.repairedMeta(meta, repair))
    try? handle.synchronize()
  }

  private static func damageNote(id: String, in directory: URL) -> URL {
    preservedDirectory(in: directory).appendingPathComponent(id + ".damaged")
  }

  // On disk before the repair, which leaves nothing else to tell the damage by.
  private static func writeNote(to url: URL) throws {
    do {
      try Data([1]).write(to: url)
      let handle = try FileHandle(forWritingTo: url)
      defer { try? handle.close() }
      try handle.synchronize()
    } catch {
      throw CopyFailedException()
    }
  }

  private static func forgetDamage(id: String) throws {
    let note = damageNote(id: id, in: try directory())
    guard FileManager.default.fileExists(atPath: note.path) else { return }
    try FileManager.default.removeItem(at: note)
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
