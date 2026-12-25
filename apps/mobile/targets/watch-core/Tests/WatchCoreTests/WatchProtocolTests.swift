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

// The phone parses actions with zod (protocol.ts), so keys and value types must
// match its schema exactly; extra or misspelled keys fail the action.
final class WatchProtocolTests: XCTestCase {
    private func object(_ json: String) throws -> NSDictionary {
        try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? NSDictionary)
    }

    func testApproveEncodesSchemaShape() throws {
        let json = WatchAction.approve(requestId: "multisig:1", digest: "ab").json

        XCTAssertEqual(
            try object(json),
            ["type": "approve", "requestId": "multisig:1", "digest": "ab"] as NSDictionary
        )
    }

    func testRejectAndRefreshEncodeSchemaShapes() throws {
        XCTAssertEqual(
            try object(WatchAction.reject(requestId: "dapp:7").json),
            ["type": "reject", "requestId": "dapp:7"] as NSDictionary
        )
        XCTAssertEqual(try object(WatchAction.refresh.json), ["type": "refresh"] as NSDictionary)
    }

    func testSetPriceAlertEncodesABooleanNotANumber() throws {
        let decoded = try object(WatchAction.setPriceAlert(assetId: "31566704", isEnabled: true).json)

        XCTAssertEqual(
            decoded,
            ["type": "setPriceAlert", "assetId": "31566704", "isEnabled": true] as NSDictionary
        )
        // NSNumber(1) equals NSNumber(true), but zod's z.boolean() refuses 1.
        let flag = try XCTUnwrap(decoded["isEnabled"] as? NSNumber)
        XCTAssertEqual(CFGetTypeID(flag), CFBooleanGetTypeID())
    }

    func testKnownRepliesDecode() {
        for outcome in WatchOutcome.allCases {
            XCTAssertEqual(WatchOutcome.decode("{\"outcome\":\"\(outcome.rawValue)\"}"), outcome)
        }
    }

    func testUnknownReplyIsOpenPhone() {
        XCTAssertEqual(WatchOutcome.decode(nil), .openPhone)
        XCTAssertEqual(WatchOutcome.decode("{\"outcome\":\"signed\"}"), .openPhone)
        XCTAssertEqual(WatchOutcome.decode("{}"), .openPhone)
        XCTAssertEqual(WatchOutcome.decode("not json"), .openPhone)
    }

    func testApproveOutcomesMapToTheirStrings() {
        XCTAssertEqual(OutcomeMessage(.done, afterApprove: true), .approved)
        // Cancelled on the phone: nothing was signed or declined, and it still waits there.
        XCTAssertEqual(OutcomeMessage(.rejected, afterApprove: true), .openPhone)
        XCTAssertEqual(OutcomeMessage(.failed, afterApprove: true), .failed)
        XCTAssertEqual(OutcomeMessage(.changed, afterApprove: true), .changed)
        XCTAssertEqual(OutcomeMessage(.openPhone, afterApprove: true), .openPhone)
    }

    func testRejectOutcomesMapToTheirStrings() {
        XCTAssertEqual(OutcomeMessage(.rejected, afterApprove: false), .rejected)
        // Not an answer the phone gives a reject, so it can't settle the request.
        XCTAssertEqual(OutcomeMessage(.done, afterApprove: false), .openPhone)
        XCTAssertEqual(OutcomeMessage(.failed, afterApprove: false), .failed)
        XCTAssertEqual(OutcomeMessage(.changed, afterApprove: false), .changed)
        XCTAssertEqual(OutcomeMessage(.openPhone, afterApprove: false), .openPhone)
    }

    func testMessagesAreTheStringKeysThePhoneSends() {
        XCTAssertEqual(
            [OutcomeMessage.approved, .rejected, .failed, .changed, .openPhone].map(\.stringKey),
            ["approved", "rejected", "failed", "changed", "openPhone"]
        )
    }

    func testOnlyApprovedAndRejectedAreSuccesses() {
        XCTAssertTrue(OutcomeMessage.approved.isSuccess)
        XCTAssertTrue(OutcomeMessage.rejected.isSuccess)
        XCTAssertFalse(OutcomeMessage.failed.isSuccess)
        XCTAssertFalse(OutcomeMessage.changed.isSuccess)
        XCTAssertFalse(OutcomeMessage.openPhone.isSuccess)
    }
}
