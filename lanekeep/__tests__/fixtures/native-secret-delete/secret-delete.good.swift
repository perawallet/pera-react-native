import Foundation
import Security

// SecItemDelete(query as CFDictionary) and FileManager.default.removeItem(at: url) are named here, not called.
/* LegacyDataWiper().wipeMigrated(secrets: secrets) is only text in a block comment. */
/* outer /* nested */ SecItemDelete(query as CFDictionary) stays inside the outer comment */
final class LegacyScan {
    let notes = "SecItemDelete( removeItem(at: LegacyDataWiper().wipeMigrated(secrets"
    let raw = #"try fileManager.removeItem(atPath: path)"#

    func readOnly(url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.path)
    }

    func drive(proved: Int, secrets: Set<LegacySecretRef>, locations: Set<LegacyStoreLocation>) throws {
        try wiper.wipeMigrated(
            proved: proved,
            secrets: secrets,
            storeLocations: locations
        )
        _ = try wiper.wipeOrphanedSecrets(proved: proved, secrets: secrets)
        wiper.forceClear()
    }
}
