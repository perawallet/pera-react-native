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

// Mirrors watchActionSchema and WatchOutcome in the app's watch module (protocol.ts).
// Foundation-only: the WatchCore package compiles this file for its unit tests.
enum WatchAction: Equatable {
    case approve(requestId: String, digest: String)
    case reject(requestId: String)
    case setPriceAlert(assetId: String, isEnabled: Bool)
    case refresh

    var json: String {
        // Strings and a Bool always encode; an empty action fails the phone's parse.
        let encoder = JSONEncoder()
        // Otherwise the key order changes between calls, so equal actions would differ as strings.
        encoder.outputFormatting = .sortedKeys
        let data = (try? encoder.encode(wire)) ?? Data()
        return String(decoding: data, as: UTF8.self)
    }

    private var wire: Wire {
        switch self {
        case let .approve(requestId, digest):
            Wire(type: "approve", requestId: requestId, digest: digest)
        case let .reject(requestId):
            Wire(type: "reject", requestId: requestId)
        case let .setPriceAlert(assetId, isEnabled):
            Wire(type: "setPriceAlert", assetId: assetId, isEnabled: isEnabled)
        case .refresh:
            Wire(type: "refresh")
        }
    }

    // Synthesized encoding skips nil optionals, so each action carries only its own keys.
    private struct Wire: Encodable {
        let type: String
        var requestId: String?
        var digest: String?
        var assetId: String?
        var isEnabled: Bool?
    }
}

enum WatchOutcome: String, CaseIterable {
    case done, rejected, failed, changed, openPhone

    /// Reads the phone's `{"outcome": …}` reply. No reply means the phone wasn't
    /// reached, and an unknown one comes from a newer phone build: both ask the
    /// user to open Pera rather than claim a result.
    static func decode(_ reply: String?) -> WatchOutcome {
        guard let reply,
              let decoded = try? JSONDecoder().decode(Reply.self, from: Data(reply.utf8))
        else { return .openPhone }
        return WatchOutcome(rawValue: decoded.outcome) ?? .openPhone
    }

    private struct Reply: Decodable {
        let outcome: String
    }
}

/// What the watch tells the user after an approve or a reject; the raw value is
/// the key of its label in the state's `strings`.
enum OutcomeMessage: String, Equatable {
    case approved, rejected, failed, changed, openPhone

    // Only an approve answered `done` and a reject answered `rejected` settle the
    // request. An approve answered `rejected` was cancelled on the phone, where the
    // request still waits; any other pairing can't be trusted to have settled it either.
    init(_ outcome: WatchOutcome, afterApprove: Bool) {
        switch outcome {
        case .done: self = afterApprove ? .approved : .openPhone
        case .rejected: self = afterApprove ? .openPhone : .rejected
        case .failed: self = .failed
        case .changed: self = .changed
        case .openPhone: self = .openPhone
        }
    }

    var stringKey: String { rawValue }

    /// The request is settled (signed, or declined), so the detail can return to the list.
    var isSuccess: Bool { self == .approved || self == .rejected }
}

