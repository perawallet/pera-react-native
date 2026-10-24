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

struct TransferItem: Equatable {
    let key: String
    /// Changes whenever the file the watch should hold for `key` changes.
    let fingerprint: String
}

/// Remembers which files were already handed to WatchConnectivity, so a sync
/// that repeats on every state change sends only what is new.
final class TransferLedger {
    private let defaults: UserDefaults
    private let storageKey: String
    private let lock = NSLock()

    init(defaults: UserDefaults, storageKey: String) {
        self.defaults = defaults
        self.storageKey = storageKey
    }

    func pending(_ items: [TransferItem]) -> [TransferItem] {
        let sent = lock.withLock { read() }
        return items.filter { sent[$0.key] != $0.fingerprint }
    }

    func markSent(_ item: TransferItem) {
        lock.withLock {
            var sent = read()
            sent[item.key] = item.fingerprint
            defaults.set(sent, forKey: storageKey)
        }
    }

    func forget(keys: [String]) {
        lock.withLock {
            var sent = read()
            keys.forEach { sent.removeValue(forKey: $0) }
            defaults.set(sent, forKey: storageKey)
        }
    }

    func forgetAll() {
        lock.withLock { defaults.removeObject(forKey: storageKey) }
    }

    private func read() -> [String: String] {
        defaults.dictionary(forKey: storageKey) as? [String: String] ?? [:]
    }
}

struct TransferRequest: Equatable {
    let item: TransferItem
    /// What the file is built from: a QR payload, or an image URL.
    let value: String
}

/// What the app currently wants on the watch. A transfer whose item is no longer
/// listed (a later sync dropped or changed it, or the state was cleared) must not
/// be sent, even though its render or download started while it was still wanted.
final class WantedTransfers {
    private let lock = NSLock()
    private var current: [TransferRequest] = []

    var requests: [TransferRequest] {
        lock.withLock { current }
    }

    func replace(with requests: [TransferRequest]) {
        lock.withLock { current = requests }
    }

    func clear() {
        lock.withLock { current = [] }
    }

    func contains(_ item: TransferItem) -> Bool {
        lock.withLock { current.contains { $0.item == item } }
    }
}
