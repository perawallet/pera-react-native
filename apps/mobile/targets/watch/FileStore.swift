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

enum FileStoreError: Error, Equatable {
    case invalidKey
}

/// The files the phone sent to the watch (QR codes, NFT art), one per key. The
/// keys come from the received state and file metadata, so they are never
/// trusted as paths: only `[A-Za-z0-9]+` names a file.
final class FileStore {
    private let root: URL
    private let fileManager: FileManager

    init(root: URL, fileManager: FileManager = .default) {
        self.root = root
        self.fileManager = fileManager
    }

    /// Moves, not copies: WatchConnectivity deletes a received file once its
    /// delegate callback returns.
    func save(from source: URL, key: String) throws {
        guard Self.isValid(key) else { throw FileStoreError.invalidKey }
        try fileManager.createDirectory(at: root, withIntermediateDirectories: true)
        let destination = root.appendingPathComponent(key)
        if fileManager.fileExists(atPath: destination.path) {
            _ = try fileManager.replaceItemAt(destination, withItemAt: source)
        } else {
            try fileManager.moveItem(at: source, to: destination)
        }
    }

    func url(for key: String) -> URL? {
        guard Self.isValid(key) else { return nil }
        let file = root.appendingPathComponent(key)
        return fileManager.fileExists(atPath: file.path) ? file : nil
    }

    func prune(keeping keys: Set<String>) {
        guard let names = try? fileManager.contentsOfDirectory(atPath: root.path) else { return }
        for name in names where !keys.contains(name) {
            try? fileManager.removeItem(at: root.appendingPathComponent(name))
        }
    }

    func missing(_ keys: [String]) -> [String] {
        keys.filter { url(for: $0) == nil }
    }

    // Scalar checks, not a regex: `$` in an ICU pattern also matches before a
    // trailing newline, and `Character.isLetter` accepts non-ASCII letters.
    private static func isValid(_ key: String) -> Bool {
        !key.isEmpty && key.unicodeScalars.allSatisfy { scalar in
            switch scalar.value {
            case 0x30...0x39, 0x41...0x5A, 0x61...0x7A: return true
            default: return false
            }
        }
    }
}
