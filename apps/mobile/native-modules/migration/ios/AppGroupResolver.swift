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

enum LegacyStoreLocation: String {
    case sandbox, appGroup
}

struct LegacyStoreCandidate {
    let location: LegacyStoreLocation
    let url: URL
}

final class AppGroupResolver {

    static let shared = AppGroupResolver()

    private let fileManager: FileManager
    private let targetAppGroup: String?
    private var cachedResult: ResolvedContainer??

    struct ResolvedContainer {
        let appGroupId: String
        let containerURL: URL
        let coreDataStoreURL: URL
    }

    init(
        fileManager: FileManager = .default,
        targetAppGroup: String? = AppGroupResolver.defaultTargetAppGroup()
    ) {
        self.fileManager = fileManager
        self.targetAppGroup = targetAppGroup
        self.cachedResult = nil
    }

    static func defaultTargetAppGroup() -> String? {
        guard let bundleId = Bundle.main.bundleIdentifier else { return nil }
        return LegacyMigrationConstants.legacyAppGroupByBundleId[bundleId]
    }

    func resolve() -> ResolvedContainer? {
        if let cached = cachedResult {
            return cached
        }
        let resolved = walk()
        cachedResult = .some(resolved)
        return resolved
    }

    func invalidateCache() {
        cachedResult = nil
    }

    func writableContainer() -> ResolvedContainer? {
        guard let appGroupId = targetAppGroup else { return nil }
        guard let containerURL = fileManager.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupId
        ) else {
            return nil
        }
        let storeURL = containerURL.appendingPathComponent(
            LegacyMigrationConstants.coreDataStoreFilename
        )
        return ResolvedContainer(
            appGroupId: appGroupId,
            containerURL: containerURL,
            coreDataStoreURL: storeURL
        )
    }


    func hasLegacyData() -> Bool {
        resolve() != nil
    }

    /// Where Pera 6 may have left its store. Empty on builds with no legacy App Group.
    func storeCandidates() -> [URL] {
        locatedStoreCandidates().map(\.url)
    }

    /// Sandbox first, as Pera 6 deletes it once the move to the App Group succeeds. Order does not pick the store:
    /// `LegacyStoreSelection` inspects every candidate, because an empty one can sit beside the real one in either place.
    func locatedStoreCandidates() -> [LegacyStoreCandidate] {
        guard let container = writableContainer() else { return [] }
        var candidates: [LegacyStoreCandidate] = []
        if let sandbox = sandboxStoreURL() {
            candidates.append(LegacyStoreCandidate(location: .sandbox, url: sandbox))
        }
        candidates.append(LegacyStoreCandidate(location: .appGroup, url: container.coreDataStoreURL))
        return candidates
    }

    // Before 6.8.0 Pera 6 kept the store here, and moved it to the App Group on first launch of 6.8+. Pera 7 shares the
    // bundle id, so a user updating from 6.7 or older still has it.
    func sandboxStoreURL() -> URL? {
        fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent(LegacyMigrationConstants.coreDataStoreFilename)
    }

    private func walk() -> ResolvedContainer? {
        guard let container = writableContainer() else { return nil }
        guard let storeURL = storeCandidates().first(where: isUsableSqliteFile) else { return nil }
        return ResolvedContainer(
            appGroupId: container.appGroupId,
            containerURL: container.containerURL,
            coreDataStoreURL: storeURL
        )
    }

    /// `absent` for no file; a file whose size cannot be read is `failed`, not a missing one.
    func storeFileSize(at url: URL) -> LegacyRead<Int> {
        guard fileManager.fileExists(atPath: url.path) else { return .absent }
        let attributes: [FileAttributeKey: Any]
        do {
            attributes = try fileManager.attributesOfItem(atPath: url.path)
        } catch {
            LegacyReadLog.failed("store size \(url.lastPathComponent)", code: (error as NSError).code)
            return .failed(.unavailable)
        }
        guard let size = (attributes[.size] as? NSNumber)?.intValue else { return .failed(.unknown) }
        return .read(size)
    }

    /// An empty file is no store; one whose size cannot be read counts as present, so `hasLegacyData` never takes it for none.
    private func isUsableSqliteFile(at url: URL) -> Bool {
        switch storeFileSize(at: url) {
        case .absent: return false
        case .failed: return true
        case .read(let size): return size > 0
        }
    }
}
