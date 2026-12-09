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

/// One candidate store and what its user record says.
struct InspectedStore {
    let candidate: LegacyStoreCandidate
    /// `absent` for no file or an empty one; `read(nil)` for a store with no user record.
    let user: LegacyRead<LegacyUserBlob.User?>
    /// Set when `user` is read.
    let reader: SqliteReader?

    var accountCount: LegacyRead<Int> {
        user.map { $0?.accounts?.count ?? 0 }
    }
}

/// Picks the store the import reads, from every candidate rather than the first file that exists.
struct LegacyStoreSelection {
    let inspected: [InspectedStore]
    let selected: InspectedStore?
    /// The status every store-level read repeats when nothing is selected.
    let accounts: LegacyRead<Int>

    static func inspect(
        _ candidates: [LegacyStoreCandidate],
        resolver: AppGroupResolver
    ) -> [InspectedStore] {
        candidates.map { inspect($0, resolver: resolver) }
    }

    private static func inspect(
        _ candidate: LegacyStoreCandidate,
        resolver: AppGroupResolver
    ) -> InspectedStore {
        switch resolver.storeFileSize(at: candidate.url) {
        case .absent:
            return InspectedStore(candidate: candidate, user: .absent, reader: nil)
        case .failed(let reason):
            return InspectedStore(candidate: candidate, user: .failed(reason), reader: nil)
        case .read(let size) where size == 0:
            return InspectedStore(candidate: candidate, user: .absent, reader: nil)
        case .read:
            let reader = SqliteReader(storeURL: candidate.url)
            switch reader.readAuthenticatedUserData() {
            case .failed(let reason):
                return InspectedStore(candidate: candidate, user: .failed(reason), reader: nil)
            case .absent:
                return InspectedStore(candidate: candidate, user: .read(nil), reader: reader)
            case .read(let data):
                return InspectedStore(candidate: candidate, user: decodeUser(data), reader: reader)
            }
        }
    }

    private static func decodeUser(_ data: Data) -> LegacyRead<LegacyUserBlob.User?> {
        do {
            return .read(try JSONDecoder().decode(LegacyUserBlob.User.self, from: data))
        } catch {
            LegacyReadLog.failed("user blob decode", code: 0)
            return .failed(.corrupt)
        }
    }

    /// First match wins. A store that failed may hold the accounts, and two that hold accounts cannot be told apart,
    /// so neither is guessed at: nothing is selected and `accounts` says why.
    static func select(_ inspected: [InspectedStore]) -> LegacyStoreSelection {
        for store in inspected {
            if case .failed(let reason) = store.accountCount {
                return LegacyStoreSelection(inspected: inspected, selected: nil, accounts: .failed(reason))
            }
        }
        let populated = inspected.filter { store in
            if case .read(let count) = store.accountCount { return count > 0 }
            return false
        }
        if populated.count > 1 {
            return LegacyStoreSelection(inspected: inspected, selected: nil, accounts: .failed(.unknown))
        }
        if let only = populated.first {
            return LegacyStoreSelection(inspected: inspected, selected: only, accounts: only.accountCount)
        }
        let empty = inspected.first { store in
            if case .read = store.accountCount { return true }
            return false
        }
        if let empty {
            return LegacyStoreSelection(inspected: inspected, selected: empty, accounts: .read(0))
        }
        return LegacyStoreSelection(inspected: inspected, selected: nil, accounts: .absent)
    }
}
