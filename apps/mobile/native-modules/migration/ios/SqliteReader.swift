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
// Use the system SQLite3 module, not a bridging-header `#import <sqlite3.h>` which resolves ambiguously against expo-sqlite's vendored header.
import SQLite3

struct ReadRows<Row> {
    let rows: [Row]
    let skipped: Int
}

final class SqliteReader {

    private var db: OpaquePointer?
    private let storeURL: URL

    init(storeURL: URL) {
        self.storeURL = storeURL
    }

    deinit {
        if let db = db {
            sqlite3_close(db)
        }
    }

    /// Judged on the primary code, so an extended code such as `SQLITE_IOERR_READ` lands with its family.
    static func failure(forResultCode code: Int32) -> BridgeReadFailure {
        switch code & 0xff {
        case SQLITE_CORRUPT, SQLITE_NOTADB, SQLITE_FORMAT, SQLITE_ERROR:
            return .corrupt
        case SQLITE_CANTOPEN, SQLITE_BUSY, SQLITE_LOCKED, SQLITE_IOERR, SQLITE_PERM,
             SQLITE_AUTH, SQLITE_READONLY, SQLITE_NOMEM, SQLITE_FULL:
            return .unavailable
        default:
            return .unknown
        }
    }

    private func fail<Value>(_ place: String, _ code: Int32) -> LegacyRead<Value> {
        LegacyReadLog.failed("sqlite \(place) in \(storeURL.lastPathComponent)", code: Int(code))
        return .failed(Self.failure(forResultCode: code))
    }

    private func connection() -> LegacyRead<OpaquePointer> {
        if let db = db { return .read(db) }
        var handle: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOMUTEX
        let result = sqlite3_open_v2(storeURL.path, &handle, flags, nil)
        guard result == SQLITE_OK, let opened = handle else {
            if let h = handle { sqlite3_close(h) }
            return fail("open", result)
        }
        let pragma = sqlite3_exec(opened, "PRAGMA query_only = ON;", nil, nil, nil)
        guard pragma == SQLITE_OK else {
            sqlite3_close(opened)
            return fail("query_only", pragma)
        }
        self.db = opened
        return .read(opened)
    }

    /// A table an older store never had is `absent`, not an error.
    private func tableExists(_ db: OpaquePointer, _ name: String) -> LegacyRead<Bool> {
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        let prepared = sqlite3_prepare_v2(
            db,
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?;",
            -1,
            &statement,
            nil
        )
        guard prepared == SQLITE_OK else { return fail("sqlite_master", prepared) }
        sqlite3_bind_text(statement, 1, name, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        let stepped = sqlite3_step(statement)
        switch stepped {
        case SQLITE_ROW: return .read(true)
        case SQLITE_DONE: return .read(false)
        default: return fail("sqlite_master", stepped)
        }
    }

    /// Runs `body` on the prepared `sql` once `table` is known to exist.
    private func query<Value>(
        table: String,
        sql: String,
        _ body: (OpaquePointer) -> LegacyRead<Value>
    ) -> LegacyRead<Value> {
        switch connection() {
        case .absent:
            return .absent
        case .failed(let reason):
            return .failed(reason)
        case .read(let db):
            switch tableExists(db, table) {
            case .absent, .read(false): return .absent
            case .failed(let reason): return .failed(reason)
            case .read(true): break
            }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            let prepared = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
            guard prepared == SQLITE_OK, let statement = statement else {
                return fail("prepare \(table)", prepared)
            }
            return body(statement)
        }
    }

    /// Steps every row; a loop that ends in anything but `SQLITE_DONE` is a failed read, never a shorter list.
    private func queryRows<Row>(
        table: String,
        sql: String,
        _ readRow: (OpaquePointer) -> ReadRows<Row>
    ) -> LegacyRead<ReadRows<Row>> {
        query(table: table, sql: sql) { statement in
            var rows: [Row] = []
            var skipped = 0
            var stepped = sqlite3_step(statement)
            while stepped == SQLITE_ROW {
                let result = readRow(statement)
                rows.append(contentsOf: result.rows)
                skipped += result.skipped
                stepped = sqlite3_step(statement)
            }
            guard stepped == SQLITE_DONE else { return fail("step \(table)", stepped) }
            return .read(ReadRows(rows: rows, skipped: skipped))
        }
    }

    private static func jsonObject(_ data: Data) -> [String: Any]? {
        do {
            return try JSONSerialization.jsonObject(with: data) as? [String: Any]
        } catch {
            return nil
        }
    }

    private static func blob(_ statement: OpaquePointer, _ column: Int32) -> Data? {
        guard sqlite3_column_type(statement, column) != SQLITE_NULL,
              let blob = sqlite3_column_blob(statement, column) else { return nil }
        return Data(bytes: blob, count: Int(sqlite3_column_bytes(statement, column)))
    }

    /// The first row's blob: `absent` for no row or a NULL column.
    private func firstBlob(table: String, sql: String) -> LegacyRead<Data> {
        query(table: table, sql: sql) { statement in
            let stepped = sqlite3_step(statement)
            switch stepped {
            case SQLITE_DONE:
                return .absent
            case SQLITE_ROW:
                guard let data = Self.blob(statement, 0) else { return .absent }
                return .read(data)
            default:
                return fail("step \(table)", stepped)
            }
        }
    }

    func readAuthenticatedUserData() -> LegacyRead<Data> {
        firstBlob(
            table: "ZAPPLICATIONCONFIGURATION",
            sql: "SELECT ZAUTHENTICATEDUSERDATA FROM ZAPPLICATIONCONFIGURATION LIMIT 1;"
        )
    }

    // MARK: - Contacts

    struct ContactRow {
        let name: String
        let address: String
        let image: Data?
    }

    /// Rows with no address are skipped and counted.
    func readContacts() -> LegacyRead<ReadRows<ContactRow>> {
        queryRows(table: "ZCONTACT", sql: "SELECT ZNAME, ZADDRESS, ZIMAGE FROM ZCONTACT;") { statement in
            let name = sqlite3_column_text(statement, 0).flatMap { String(cString: $0) } ?? ""
            let address = sqlite3_column_text(statement, 1).flatMap { String(cString: $0) } ?? ""
            guard !address.isEmpty else { return ReadRows(rows: [], skipped: 1) }
            var image = Self.blob(statement, 2)
            if image?.isEmpty == true { image = nil }
            return ReadRows(rows: [ContactRow(name: name, address: address, image: image)], skipped: 0)
        }
    }

    // MARK: - Passkeys

    struct PasskeyRow {
        let address: String
        let credentialId: String
        let origin: String
        let username: String?
        let displayName: String?
        let userHandle: String?
        let lastUsedSecondsSince2001: Double?
    }

    /// Rows with no credential id are skipped and counted.
    func readPasskeys() -> LegacyRead<ReadRows<PasskeyRow>> {
        let sql = """
            SELECT ZADDRESS, ZCREDENTIALID, ZORIGIN, ZUSERNAME, ZDISPLAYNAME,
                   ZUSERHANDLE, ZLASTUSED
              FROM ZPASSKEY;
            """
        return queryRows(table: "ZPASSKEY", sql: sql) { statement in
            let credentialId = sqlite3_column_text(statement, 1).flatMap { String(cString: $0) } ?? ""
            guard !credentialId.isEmpty else { return ReadRows(rows: [], skipped: 1) }
            let address = sqlite3_column_text(statement, 0).flatMap { String(cString: $0) } ?? ""
            let origin = sqlite3_column_text(statement, 2).flatMap { String(cString: $0) } ?? ""
            let username = sqlite3_column_text(statement, 3).flatMap { String(cString: $0) }
            let displayName = sqlite3_column_text(statement, 4).flatMap { String(cString: $0) }
            let userHandle = sqlite3_column_text(statement, 5).flatMap { String(cString: $0) }
            var lastUsed: Double?
            if sqlite3_column_type(statement, 6) != SQLITE_NULL {
                lastUsed = sqlite3_column_double(statement, 6)
            }
            let row = PasskeyRow(
                address: address,
                credentialId: credentialId,
                origin: origin,
                username: username,
                displayName: displayName,
                userHandle: userHandle,
                lastUsedSecondsSince2001: lastUsed
            )
            return ReadRows(rows: [row], skipped: 0)
        }
    }

    // MARK: - WalletConnect history blob

    func readWalletConnectHistoryBlob() -> LegacyRead<Data> {
        firstBlob(
            table: "ZWCSESSIONHISTORY",
            sql: "SELECT ZSESSIONHISTORY FROM ZWCSESSIONHISTORY LIMIT 1;"
        )
    }

    // MARK: - WalletConnect v1 live sessions

    /// Hand-parsed rather than `Decodable` on purpose: a synthesized `Decodable`
    /// throws for the whole session when *any* field disagrees on JSON type —
    /// including the optional ones, since Swift's `decodeIfPresent` forgives a
    /// missing key but not a wrong type. Pera 6 wrote these blobs over several
    /// years and dApp SDK versions, so one session storing `chainId` as a string
    /// or `accounts` as a comma-joined list would take the whole row down while
    /// its siblings migrated fine. See PERA-4787.
    struct WCSessionBlob {
        struct URLMeta {
            let topic: String
            let version: String
            let bridge: String
            let key: String
        }
        struct PeerMeta {
            let id: String?
            let name: String?
            let description: String?
            let icons: [String]?
            let url: String?
        }
        struct WalletMeta {
            let accounts: [String]?
            let chainId: Int?
            let peerId: String?
        }
        let urlMeta: URLMeta
        let peerMeta: PeerMeta?
        let walletMeta: WalletMeta?
        /// Seconds since 2001-01-01 (Apple reference date), NOT Unix epoch.
        let date: Double?
        let isSubscribed: Bool?
    }

    struct WCSessionListEntry {
        let topic: String
        let session: WCSessionBlob
    }

    /// A row whose JSON is not an object, or a session that does not parse, is skipped and counted.
    func readWalletConnectV1Sessions() -> LegacyRead<ReadRows<WCSessionListEntry>> {
        // No LIMIT: Core Data models this as a single session-list row, but the
        // old `LIMIT 1` had no ORDER BY, so if an install ever holds more than
        // one it read an arbitrary row and lost whole dApps — which is this
        // bug's exact signature. Read every row and merge.
        queryRows(table: "ZWCSESSIONLIST", sql: "SELECT ZSESSIONS FROM ZWCSESSIONLIST;") { statement in
            guard let data = Self.blob(statement, 0) else { return ReadRows(rows: [], skipped: 0) }
            guard let root = Self.jsonObject(data) else { return ReadRows(rows: [], skipped: 1) }
            var entries: [WCSessionListEntry] = []
            var skipped = 0
            for (topic, value) in root.sorted(by: { $0.key < $1.key }) {
                // Only unreachable-in-Pera-6 rows land here now: `urlMeta`
                // absent or not an object, or bridge/key/topic not strings.
                guard let session = parseWCSessionBlob(value) else {
                    skipped += 1
                    continue
                }
                entries.append(WCSessionListEntry(topic: topic, session: session))
            }
            return ReadRows(rows: entries, skipped: skipped)
        }
    }
}

// MARK: - Tolerant WalletConnect v1 blob parsing

/// Strings only. Coercing a number or bool here would be worse than useless:
/// JSON booleans bridge to `NSNumber`, so `true` would become `"1"` and could
/// manufacture a plausible-looking `bridge`/`key`/`topic` where rejecting the
/// field is correct. Tolerance comes from parsing each field independently, not
/// from inventing values.
private func jsonString(_ value: Any?) -> String? { value as? String }

/// Exact integers only: `intValue` would truncate a fractional chainId into a
/// different, valid-looking chain and wraps silently past `Int` range.
private func jsonInt(_ value: Any?) -> Int? {
    switch value {
    case let number as NSNumber: return Int(exactly: number.doubleValue)
    case let string as String: return Int(string)
    default: return nil
    }
}

private func jsonDouble(_ value: Any?) -> Double? {
    switch value {
    case let number as NSNumber: return number.doubleValue
    case let string as String: return Double(string)
    default: return nil
    }
}

private func jsonBool(_ value: Any?) -> Bool? {
    switch value {
    case let number as NSNumber: return number.boolValue
    case let string as String: return ["1", "true", "yes"].contains(string.lowercased())
    default: return nil
    }
}

/// Accepts a JSON array, and also a single comma-joined string — some legacy
/// WC v1 client builds persisted account lists that way. Non-string elements
/// are dropped rather than failing the whole session, so the result can be
/// shorter than the input: a session with one fewer approved account still
/// works, whereas rejecting the row loses the session outright.
private func jsonStringArray(_ value: Any?) -> [String]? {
    if let array = value as? [Any] {
        return array.compactMap { jsonString($0) }
    }
    if let joined = value as? String {
        // A bare string here is a comma-joined list; an icon URL containing a
        // comma (a data: URI) splits into junk, which costs a broken icon
        // rather than a lost session.
        let parts = joined
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts
    }
    return nil
}

/// Empty strings are passed through rather than rejected here so the row still
/// reaches the bridge — the JS migrator rejects it, and it stays visible in the
/// developer Migration Viewer, which is where a lost session gets diagnosed.
private func parseWCURLMeta(_ value: Any?) -> SqliteReader.WCSessionBlob.URLMeta? {
    guard let dict = value as? [String: Any],
          let topic = jsonString(dict["topic"]),
          let bridge = jsonString(dict["bridge"]),
          let key = jsonString(dict["key"]) else {
        return nil
    }
    // `version` is echoed into the bridged `sessionMetaJson` but no JS consumer
    // parses it (`parseSessionMeta` reads only bridge/key/topic, and
    // `WalletConnectConnection.version` is hardcoded to 1), so a missing one
    // must never cost us the session.
    return SqliteReader.WCSessionBlob.URLMeta(
        topic: topic,
        version: jsonString(dict["version"]) ?? "1",
        bridge: bridge,
        key: key
    )
}

private func parseWCPeerMeta(_ value: Any?) -> SqliteReader.WCSessionBlob.PeerMeta? {
    guard let dict = value as? [String: Any] else { return nil }
    return SqliteReader.WCSessionBlob.PeerMeta(
        id: jsonString(dict["id"]),
        name: jsonString(dict["name"]),
        description: jsonString(dict["description"]),
        icons: jsonStringArray(dict["icons"]),
        url: jsonString(dict["url"])
    )
}

private func parseWCWalletMeta(_ value: Any?) -> SqliteReader.WCSessionBlob.WalletMeta? {
    guard let dict = value as? [String: Any] else { return nil }
    return SqliteReader.WCSessionBlob.WalletMeta(
        accounts: jsonStringArray(dict["accounts"]),
        chainId: jsonInt(dict["chainId"]),
        peerId: jsonString(dict["peerId"])
    )
}

private func parseWCSessionBlob(_ value: Any) -> SqliteReader.WCSessionBlob? {
    guard let dict = value as? [String: Any],
          let urlMeta = parseWCURLMeta(dict["urlMeta"]) else {
        return nil
    }
    return SqliteReader.WCSessionBlob(
        urlMeta: urlMeta,
        peerMeta: parseWCPeerMeta(dict["peerMeta"]),
        walletMeta: parseWCWalletMeta(dict["walletMeta"]),
        date: jsonDouble(dict["date"]),
        isSubscribed: jsonBool(dict["isSubscribed"])
    )
}

enum LegacyMigrationError: Error, LocalizedError {
    case sqlite(String)
    case decode(String)
    case keychain(OSStatus, String)
    case simulator(String)
    case wipe(String)

    var errorDescription: String? {
        switch self {
        case .sqlite(let msg):       return "[Migration:sqlite] \(msg)"
        case .decode(let msg):       return "[Migration:decode] \(msg)"
        case .keychain(let status, let msg):
            return "[Migration:keychain] OSStatus=\(status) \(msg)"
        case .simulator(let msg):    return "[Migration:simulator] \(msg)"
        case .wipe(let msg):         return "[Migration:wipe] \(msg)"
        }
    }
}
