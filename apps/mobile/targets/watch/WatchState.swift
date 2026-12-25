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

// Mirrors watchStateSchema in the app's watch module (protocol.ts). Every field
// after `version` is optional so an older watch still decodes a newer state.
// Foundation-only: the WatchCore package compiles this file for its unit tests.
struct WatchState: Codable, Equatable {
    struct Network: Codable, Equatable {
        let isMainnet: Bool
        let label: String
    }

    struct Request: Codable, Equatable {
        /// What the watch can approve, with everything the phone re-derives and compares before it signs.
        struct Approval: Codable, Equatable {
            let digest: String
            let fromName: String
            let fromAddress: String
            let toName: String?
            let toAddress: String
            let fee: String
        }

        /// `multisig:<signRequestId>` or `dapp:<signRequest.id>`.
        let id: String
        /// multisig | dapp. A string so a newer source doesn't fail the whole state.
        let source: String
        /// Epoch milliseconds.
        let createdAt: Double
        let title: String
        let accountName: String?
        let dappName: String?
        /// Matches a multisig push's account_address; never rendered.
        let sharedAccountAddress: String?
        let amount: String?
        /// Nil means the watch can't approve it: "Review on your phone".
        let approval: Approval?
    }

    struct Portfolio: Codable, Equatable {
        struct Change: Codable, Equatable {
            /// Signed amount in the preferred currency.
            let formatted: String
            /// Unsigned; `isPositive` carries the direction.
            let percent: String
            let isPositive: Bool
        }

        struct Account: Codable, Equatable {
            let name: String
            /// The app's account-kind glyph id, e.g. `accounts/glyph/ledger-account`.
            let glyph: String?
            let value: String?
            /// The account's holdings in ALGO.
            let totalAlgo: String?
            let change: Change?

            init(
                name: String, glyph: String? = nil, value: String?, totalAlgo: String? = nil, change: Change? = nil
            ) {
                self.name = name
                self.glyph = glyph
                self.value = value
                self.totalAlgo = totalAlgo
                self.change = change
            }
        }

        let total: String?
        let totalAlgo: String?
        let change: Change?
        let accounts: [Account]
    }

    struct ReceiveItem: Codable, Equatable {
        /// Names the QR image file in the FileStore.
        let qrKey: String
        /// Drawn on the watch; nil from a phone build that only sends the file.
        let qr: QrMatrix?
        let name: String
        let shortAddress: String

        init(qrKey: String, qr: QrMatrix? = nil, name: String, shortAddress: String) {
            self.qrKey = qrKey
            self.qr = qr
            self.name = name
            self.shortAddress = shortAddress
        }
    }

    struct QrMatrix: Codable, Equatable {
        /// Modules per side, quiet zone excluded.
        let size: Int
        /// Row-major bits, most significant first, 1 = dark; hex.
        let modules: String

        /// Nil when the hex is malformed or too short for `size`, so a bad matrix
        /// falls back to the file instead of drawing a code that can't scan.
        func darkModules() -> [Bool]? {
            guard size > 0, size <= 177 else { return nil }
            let bytes = Array(modules.utf8)
            guard bytes.count % 2 == 0, bytes.count * 4 >= size * size else { return nil }
            var bits: [Bool] = []
            bits.reserveCapacity(bytes.count * 4)
            var index = 0
            while index < bytes.count {
                guard let high = Self.nibble(bytes[index]), let low = Self.nibble(bytes[index + 1]) else { return nil }
                let byte = high << 4 | low
                for shift in (0..<8).reversed() { bits.append(byte >> UInt8(shift) & 1 == 1) }
                index += 2
            }
            return Array(bits.prefix(size * size))
        }

        private static func nibble(_ char: UInt8) -> UInt8? {
            switch char {
            case 0x30...0x39: char - 0x30
            case 0x61...0x66: char - 0x61 + 10
            case 0x41...0x46: char - 0x41 + 10
            default: nil
            }
        }
    }

    struct Favorite: Codable, Equatable {
        let assetId: String
        let name: String
        let unitName: String
        let price: String?
        let isPriceAlertEnabled: Bool
        let canToggleAlert: Bool
    }

    static let supportedVersion = 1

    let version: Int
    /// Epoch milliseconds.
    let updatedAt: Double?
    let locale: String?
    let network: Network?
    let isPrivacyMode: Bool?
    let strings: [String: String]?
    let requests: [Request]?
    /// The phone never read the shared-account requests, so an empty list isn't "all caught up".
    let isRequestsIncomplete: Bool?
    let portfolio: Portfolio?
    let receive: [ReceiveItem]?
    let favorites: [Favorite]?

    func string(_ key: String) -> String? { strings?[key] }

    /// The files this state shows: the receive QR images the phone sends.
    var fileKeys: [String] {
        (receive ?? []).map(\.qrKey)
    }

    /// Nil for an empty string (the phone's "cleared"), anything unreadable, and a
    /// version this build doesn't know: the watch then shows its empty state.
    static func decode(_ json: String) -> WatchState? {
        guard !json.isEmpty,
              let state = try? JSONDecoder().decode(WatchState.self, from: Data(json.utf8)),
              state.version == supportedVersion
        else { return nil }
        return state
    }
}
