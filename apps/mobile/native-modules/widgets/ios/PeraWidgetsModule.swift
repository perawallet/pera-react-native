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
import ImageIO
import UniformTypeIdentifiers
import WidgetKit

// Keys and paths are read by targets/_shared/SnapshotStore.swift; change both together.
private let snapshotKey = "pera.widgets.snapshot"
private let imagesFolder = "widgets"
// Where each cached image came from, by key: an NFT's image can move to a new URL.
private let imageUrlsKey = "pera.widgets.imageUrls"
private let maxImageBytes = 10 * 1024 * 1024
private let maxPixelSize = 600
private let maxImagePixels = 50_000_000
private let downloadTimeout: TimeInterval = 15
// The timeout above restarts with every byte; this one ends a download that only trickles.
private let downloadDeadline: TimeInterval = 30
// Few enough that a slow connection still finishes each before its deadline.
private let maxParallelDownloads = 3
// Written by OpenScannerIntent (targets/_shared/WidgetSnapshot.swift).
private let pendingScanKey = "pera.widgets.pendingScan"
// A request older than this was never handled; it must not open the scanner later.
private let pendingScanLifetime: TimeInterval = 60
// Posted by OpenScannerIntent after it records a request.
private let scanRequestedNotification = "app.perawallet.widgets.scanRequested"
// Every App Group key the widgets write starts with this: the snapshot, page state, NFT rotation anchors
// and the pending scan.
private let widgetKeyPrefix = "pera.widgets."

/// The Darwin observer. A C callback can't capture, so the pointer it gets is this immortal singleton, and
/// the module behind it is weak: a module torn down without OnStopObserving (a JS reload) is simply gone.
private final class ScanObserver {
  static let shared = ScanObserver()

  private weak var module: PeraWidgetsModule?
  private var isRegistered = false

  func start(_ module: PeraWidgetsModule) {
    self.module = module
    guard !isRegistered else { return }
    isRegistered = true
    CFNotificationCenterAddObserver(
      CFNotificationCenterGetDarwinNotifyCenter(),
      Unmanaged.passUnretained(self).toOpaque(),
      { _, observer, _, _, _ in
        guard let observer else { return }
        Unmanaged<ScanObserver>.fromOpaque(observer).takeUnretainedValue().module?.sendEvent("onScanRequested")
      },
      scanRequestedNotification as CFString,
      nil,
      .deliverImmediately
    )
  }

  func stop(_ module: PeraWidgetsModule) {
    if self.module === module {
      self.module = nil
    }
  }
}

public class PeraWidgetsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PeraWidgets")

    Events("onScanRequested")

    OnStartObserving {
      ScanObserver.shared.start(self)
    }

    OnStopObserving {
      ScanObserver.shared.stop(self)
    }

    AsyncFunction("writeSnapshot") { (json: String) in
      guard let defaults = Self.sharedDefaults() else { return }
      // The app rewrites on every trip to the background. A reload rebuilds
      // every timeline and spends each widget's refresh budget, so only an
      // actual change earns one.
      guard defaults.string(forKey: snapshotKey) != json else { return }
      defaults.set(json, forKey: snapshotKey)
      WidgetCenter.shared.reloadAllTimelines()
    }

    AsyncFunction("clearSnapshot") {
      if let defaults = Self.sharedDefaults() {
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(widgetKeyPrefix) {
          defaults.removeObject(forKey: key)
        }
      }
      if let directory = Self.imagesDirectory() {
        try? FileManager.default.removeItem(at: directory)
      }
      WidgetCenter.shared.reloadAllTimelines()
    }

    AsyncFunction("consumePendingScan") { () -> Bool in
      guard let defaults = Self.sharedDefaults() else { return false }
      let requestedAt = defaults.double(forKey: pendingScanKey)
      guard requestedAt > 0 else { return false }
      defaults.removeObject(forKey: pendingScanKey)
      return Date().timeIntervalSince1970 - requestedAt <= pendingScanLifetime
    }

    AsyncFunction("syncImages") { (items: [[String: String]]) async -> [String] in
      guard let directory = Self.imagesDirectory() else { return [] }
      try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

      var requested: [(key: String, url: URL)] = []
      for item in items {
        guard let key = item["key"], Self.isSafeKey(key),
              let raw = item["url"], let url = URL(string: raw), url.scheme == "https",
              !requested.contains(where: { $0.key == key })
        else { continue }
        requested.append((key, url))
      }

      Self.deleteStale(in: directory, keeping: Set(requested.map(\.key)))

      let defaults = Self.sharedDefaults()
      let previousUrls = defaults?.dictionary(forKey: imageUrlsKey) as? [String: String] ?? [:]
      var urls = previousUrls.filter { entry in requested.contains { $0.key == entry.key } }
      var missing = requested.filter { key, url in
        previousUrls[key] != url.absoluteString
          || !FileManager.default.fileExists(atPath: Self.imageFile(in: directory, key: key).path)
      }.makeIterator()
      await withTaskGroup(of: (String, URL, Data?).self) { group in
        for _ in 0..<maxParallelDownloads {
          guard let (key, url) = missing.next() else { break }
          group.addTask { (key, url, await Self.download(url)) }
        }
        for await (key, url, data) in group {
          if let (nextKey, nextUrl) = missing.next() {
            group.addTask { (nextKey, nextUrl, await Self.download(nextUrl)) }
          }
          // Here, not in the tasks: one decode can take 200 MB, so they run one at a time.
          if let data, Self.writeThumbnail(data, to: Self.imageFile(in: directory, key: key)) {
            urls[key] = url.absoluteString
            // Now, so a launch cut short keeps what it downloaded.
            defaults?.set(urls, forKey: imageUrlsKey)
          }
        }
      }
      // A clear that ran meanwhile removed the files, and must not get their URLs back.
      urls = urls.filter {
        FileManager.default.fileExists(atPath: Self.imageFile(in: directory, key: $0.key).path)
      }
      defaults?.set(urls, forKey: imageUrlsKey)
      // The snapshot names images by key and may already list this one, so it need not change.
      if urls.contains(where: { previousUrls[$0.key] != $0.value }) {
        WidgetCenter.shared.reloadTimelines(ofKind: "PeraNftWidget")
      }
      // An image that couldn't be replaced still shows.
      return requested.map(\.key).filter {
        FileManager.default.fileExists(atPath: Self.imageFile(in: directory, key: $0).path)
      }
    }
  }

  // Written into the app's Info.plist by the passkey-autofill config plugin.
  private static func appGroup() -> String? {
    Bundle.main.object(forInfoDictionaryKey: "AppGroupIdentifier") as? String
  }

  private static func sharedDefaults() -> UserDefaults? {
    appGroup().flatMap(UserDefaults.init(suiteName:))
  }

  private static func imagesDirectory() -> URL? {
    appGroup()
      .flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }?
      .appendingPathComponent(imagesFolder, isDirectory: true)
  }

  private static func imageFile(in directory: URL, key: String) -> URL {
    directory.appendingPathComponent("nft-\(key).jpg")
  }

  // Keys become file names; asset ids are digits, so anything else is refused.
  private static func isSafeKey(_ key: String) -> Bool {
    !key.isEmpty && key.allSatisfy { $0.isASCII && $0.isNumber }
  }

  private static func deleteStale(in directory: URL, keeping keys: Set<String>) {
    let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
    for file in files {
      let name = file.deletingPathExtension().lastPathComponent
      let key = name.hasPrefix("nft-") ? String(name.dropFirst(4)) : name
      if !keys.contains(key) {
        try? FileManager.default.removeItem(at: file)
      }
    }
  }

  // NFT metadata URLs are untrusted: cap the size while streaming, decode only as an image, and
  // downsample so the widget never holds a full-resolution bitmap (its process
  // is killed silently around 30 MB). GIFs come out as their first frame.
  private static func writeThumbnail(_ data: Data, to file: URL) -> Bool {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int,
          // A small file can declare dimensions that take gigabytes to decode.
          width > 0, height > 0, width <= maxImagePixels / height
    else { return false }

    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
          let destination = CGImageDestinationCreateWithURL(
            file as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { return false }
    CGImageDestinationAddImage(
      destination, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    return CGImageDestinationFinalize(destination)
  }

  // Ephemeral, so what an NFT showed isn't left in the app's URL cache after a wipe.
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForResource = downloadDeadline
    return URLSession(configuration: configuration)
  }()

  /// Nil on failure, or as soon as the body passes maxImageBytes, declared or not.
  private static func download(_ url: URL) async -> Data? {
    var request = URLRequest(url: url)
    request.timeoutInterval = downloadTimeout
    guard let (bytes, response) = try? await session.bytes(for: request),
          (response as? HTTPURLResponse)?.statusCode == 200
    else { return nil }
    guard response.expectedContentLength <= Int64(maxImageBytes) else {
      bytes.task.cancel()
      return nil
    }
    var data = Data()
    if response.expectedContentLength > 0 {
      data.reserveCapacity(Int(response.expectedContentLength))
    }
    do {
      for try await byte in bytes {
        data.append(byte)
        if data.count > maxImageBytes {
          bytes.task.cancel()
          return nil
        }
      }
    } catch {
      return nil
    }
    return data
  }
}
