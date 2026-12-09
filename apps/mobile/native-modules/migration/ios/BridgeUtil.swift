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

/// The reasons a read can fail, as the strings of the shared `ReadFailureReason`. Never carries a value or a message.
enum BridgeReadFailure: String {
    case locked, corrupt, undecryptable, unavailable, unknown
}

/// The outcome of one read of Pera 6 data. `absent` is only for data that was checked and is not there.
enum LegacyRead<Value> {
    case read(Value)
    case absent
    case failed(BridgeReadFailure)

    func map<T>(_ transform: (Value) -> T) -> LegacyRead<T> {
        switch self {
        case .read(let value): return .read(transform(value))
        case .absent: return .absent
        case .failed(let reason): return .failed(reason)
        }
    }

    func flatMap<T>(_ transform: (Value) -> LegacyRead<T>) -> LegacyRead<T> {
        switch self {
        case .read(let value): return transform(value)
        case .absent: return .absent
        case .failed(let reason): return .failed(reason)
        }
    }

    func bridged(_ encode: (Value) -> Any) -> [String: Any] {
        switch self {
        case .read(let value): return BridgeRead.read(encode(value))
        case .absent: return BridgeRead.absent()
        case .failed(let reason): return BridgeRead.failed(reason)
        }
    }
}

/// The maps `parseBridgedRead` decodes; see `docs/MIGRATIONS.md` Wire shape.
enum BridgeRead {

    static func read(_ value: Any) -> [String: Any] {
        ["status": "read", "value": value]
    }

    static func absent() -> [String: Any] {
        ["status": "absent"]
    }

    static func failed(_ reason: BridgeReadFailure) -> [String: Any] {
        ["status": "failed", "reason": reason.rawValue]
    }
}

enum LegacyReadLog {

    /// Names the place and the code only: never a value, an address, a key or a message that could embed one.
    static func failed(_ place: String, code: Int) {
        NSLog("[Migration] read failed: %@ code=%d", place, code)
    }
}

enum BridgeUtil {

    static func nullable(_ value: String?) -> Any {
        value ?? NSNull()
    }

    static func nullable(_ value: Bool?) -> Any {
        value.map { $0 as Any } ?? NSNull()
    }

    static func nullable(_ value: Int?) -> Any {
        value.map { $0 as Any } ?? NSNull()
    }

    static func nullable(_ value: Double?) -> Any {
        value.map { $0 as Any } ?? NSNull()
    }

    static func nullableBytes(_ bytes: Data?) -> Any {
        guard let bytes = bytes else { return NSNull() }
        return bytes.base64EncodedString()
    }

    static func longString(_ value: Int64?, sentinel: Int64? = nil) -> Any {
        guard let value = value else { return NSNull() }
        if let sentinel = sentinel, value == sentinel { return NSNull() }
        return String(value)
    }
}

struct BridgeMap {
    private(set) var dict: [String: Any] = [:]

    mutating func putString(_ key: String, _ value: String?) {
        dict[key] = BridgeUtil.nullable(value)
    }

    mutating func putBool(_ key: String, _ value: Bool?) {
        dict[key] = BridgeUtil.nullable(value)
    }

    mutating func putInt(_ key: String, _ value: Int?) {
        dict[key] = BridgeUtil.nullable(value)
    }

    mutating func putDouble(_ key: String, _ value: Double?) {
        dict[key] = BridgeUtil.nullable(value)
    }

    mutating func putBytes(_ key: String, _ value: Data?) {
        dict[key] = BridgeUtil.nullableBytes(value)
    }

    mutating func putLongString(_ key: String, _ value: Int64?, sentinel: Int64? = nil) {
        dict[key] = BridgeUtil.longString(value, sentinel: sentinel)
    }

    mutating func putRead<Value>(
        _ key: String,
        _ read: LegacyRead<Value>,
        _ encode: (Value) -> Any
    ) {
        dict[key] = read.bridged(encode)
    }

    mutating func putRaw(_ key: String, _ value: Any) {
        dict[key] = value
    }
}
