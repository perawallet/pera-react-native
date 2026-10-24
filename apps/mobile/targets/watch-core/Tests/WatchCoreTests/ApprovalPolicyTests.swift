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
import XCTest
@testable import WatchCore

final class ApprovalPolicyTests: XCTestCase {
    private let treasury = "TEAMTREASURYADDRESSTEAMTREASURYADDRESSTEAMTREASURYADDRESSABCD"
    private let savings = "SAVINGSADDRESSSAVINGSADDRESSSAVINGSADDRESSSAVINGSADDRESSWXYZ"
    private let participant = "PARTICIPANTADDRESSPARTICIPANTADDRESSPARTICIPANTADDRESSQRST"

    private let approval = WatchState.Request.Approval(
        digest: "ab",
        fromName: "Team Treasury",
        fromAddress: "TEAMT...ABCD",
        toName: nil,
        toAddress: "ALICE...WXYZ",
        fee: "0.001 ALGO"
    )

    private func request(
        _ id: String,
        source: String = "multisig",
        sharedAccountAddress: String? = nil,
        approval: WatchState.Request.Approval? = nil
    ) -> WatchState.Request {
        WatchState.Request(
            id: id,
            source: source,
            createdAt: 1,
            title: "Shared account",
            accountName: nil,
            dappName: nil,
            sharedAccountAddress: sharedAccountAddress,
            amount: approval == nil ? nil : "1 ALGO",
            approval: approval
        )
    }

    private func state(_ requests: [WatchState.Request]) -> WatchState {
        WatchState(
            version: 1, updatedAt: nil, locale: nil, network: nil, isPrivacyMode: false, strings: nil,
            requests: requests, portfolio: nil, receive: nil, favorites: nil, nfts: nil
        )
    }

    func testNoApprovalIsReviewOnPhone() {
        XCTAssertEqual(ApprovalPolicy.availability(for: request("dapp:1"), hasPasscode: true), .reviewOnPhone)
        XCTAssertEqual(ApprovalPolicy.availability(for: request("dapp:1"), hasPasscode: false), .reviewOnPhone)
    }

    func testNoPasscodeIsReadOnly() {
        let approvable = request("multisig:1", approval: approval)

        XCTAssertEqual(ApprovalPolicy.availability(for: approvable, hasPasscode: false), .readOnly)
    }

    func testApprovalWithPasscodeIsApprove() {
        let approvable = request("multisig:1", approval: approval)

        XCTAssertEqual(ApprovalPolicy.availability(for: approvable, hasPasscode: true), .approve)
    }

    func testNotificationMatchesSingleRequest() {
        let match = request("multisig:1", sharedAccountAddress: treasury, approval: approval)
        let current = state([
            request("multisig:2", sharedAccountAddress: savings),
            match,
            request("dapp:3", source: "dapp"),
        ])

        XCTAssertEqual(ApprovalPolicy.request(forNotification: ["account_address": treasury], in: current), match)
    }

    func testNotificationWithTwoMatchesIsNil() {
        let current = state([
            request("multisig:1", sharedAccountAddress: treasury, approval: approval),
            request("multisig:2", sharedAccountAddress: treasury, approval: approval),
        ])

        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": treasury], in: current))
    }

    func testNotificationReadsMultisigAccountAddressKey() {
        let match = request("multisig:1", sharedAccountAddress: treasury, approval: approval)

        XCTAssertEqual(
            ApprovalPolicy.request(forNotification: ["multisig_account_address": treasury], in: state([match])),
            match
        )
    }

    func testNotificationNamingAParticipantAndTheSharedAccountMatchesTheSharedAccount() {
        let match = request("multisig:1", sharedAccountAddress: treasury, approval: approval)
        let userInfo: [AnyHashable: Any] = ["account_address": participant, "multisig_account_address": treasury]

        XCTAssertEqual(ApprovalPolicy.request(forNotification: userInfo, in: state([match])), match)
    }

    func testNotificationWhoseKeysNameTwoRequestsIsNil() {
        let current = state([
            request("multisig:1", sharedAccountAddress: treasury, approval: approval),
            request("multisig:2", sharedAccountAddress: savings, approval: approval),
        ])
        let userInfo: [AnyHashable: Any] = ["account_address": treasury, "multisig_account_address": savings]

        XCTAssertNil(ApprovalPolicy.request(forNotification: userInfo, in: current))
    }

    func testNotificationOnlyMatchesSharedAccountRequests() {
        let dapp = request("dapp:1", source: "dapp", sharedAccountAddress: treasury, approval: approval)

        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": treasury], in: state([dapp])))
    }

    func testNotificationWithoutAnAddressOrStateIsNil() {
        let current = state([request("multisig:1", sharedAccountAddress: treasury, approval: approval)])

        XCTAssertNil(ApprovalPolicy.request(forNotification: [:], in: current))
        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": ""], in: current))
        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": 42], in: current))
        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": treasury], in: nil))
        XCTAssertNil(ApprovalPolicy.request(forNotification: ["account_address": savings], in: current))
    }
}
