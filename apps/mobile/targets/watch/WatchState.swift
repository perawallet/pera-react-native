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
        /// Nil means the watch can't approve it: "Review on iPhone".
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
            let value: String?
        }

        let total: String?
        let totalAlgo: String?
        let change: Change?
        let accounts: [Account]
    }

    struct ReceiveItem: Codable, Equatable {
        /// Names the QR image file in the FileStore.
        let qrKey: String
        let name: String
        let shortAddress: String
    }

    struct Favorite: Codable, Equatable {
        let assetId: String
        let name: String
        let unitName: String
        let price: String?
        let isPriceAlertEnabled: Bool
        let canToggleAlert: Bool
    }

    struct Nft: Codable, Equatable {
        let assetId: String
        let title: String
        let collectionName: String?
        /// Names the image file in the FileStore.
        let imageKey: String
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
    let portfolio: Portfolio?
    let receive: [ReceiveItem]?
    let favorites: [Favorite]?
    let nfts: [Nft]?

    func string(_ key: String) -> String? { strings?[key] }

    /// The files this state shows: every receive QR and NFT image the phone sends.
    var fileKeys: [String] {
        (receive ?? []).map(\.qrKey) + (nfts ?? []).map(\.imageKey)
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
