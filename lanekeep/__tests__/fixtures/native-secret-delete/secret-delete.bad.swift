import Foundation
import Security

final class LegacyScan {
    func dropKey(query: [String: Any]) {
        SecItemDelete(query as CFDictionary)
    }

    func dropStore(url: URL) throws {
        try FileManager.default.removeItem(at: url)
    }

    func dropPath(path: String) throws {
        try fileManager.removeItem(atPath: path)
    }

    func replay() {
        LegacyDataWiper().forceClear()
    }

    func wipeUnproven(secrets: Set<LegacySecretRef>) throws {
        try wiper.wipeMigrated(secrets: secrets)
    }

    func wipeLiteral() throws {
        try wiper.wipeOrphanedSecrets(
            proved: 0,
            secrets: []
        )
    }
}
