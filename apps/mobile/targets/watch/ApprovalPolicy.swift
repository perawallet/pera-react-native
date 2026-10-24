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

enum ApprovalAvailability: Equatable {
    case approve
    case reviewOnPhone
    case readOnly
}

// Foundation-only: the WatchCore package compiles this file for its unit tests.
enum ApprovalPolicy {
    /// The phone decides what is approvable (it sends `approval` only then); the
    /// watch adds that nobody may approve from a watch without a passcode.
    static func availability(for request: WatchState.Request, hasPasscode: Bool) -> ApprovalAvailability {
        guard request.approval != nil else { return .reviewOnPhone }
        guard hasPasscode else { return .readOnly }
        return .approve
    }

    /// The shared-account request a multisig push is about. Nil unless exactly one
    /// matches: a notification's buttons must never act on a guess.
    static func request(forNotification userInfo: [AnyHashable: Any], in state: WatchState?) -> WatchState.Request? {
        // FCM data keys sit at the top level as strings. Both keys are read, since a
        // push may name the participant in one and the shared account in the other.
        let addresses = Set(
            ["account_address", "multisig_account_address"]
                .compactMap { userInfo[$0] as? String }
                .filter { !$0.isEmpty }
        )
        guard !addresses.isEmpty else { return nil }
        let matches = (state?.requests ?? []).filter { request in
            request.source == "multisig"
                && request.sharedAccountAddress.map(addresses.contains) == true
        }
        return matches.count == 1 ? matches[0] : nil
    }
}
