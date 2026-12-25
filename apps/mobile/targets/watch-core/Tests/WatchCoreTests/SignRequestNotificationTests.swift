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

final class SignRequestNotificationTests: XCTestCase {
    private typealias Pin = SignRequestNotification.Pin

    private let receivedAt = Date(timeIntervalSince1970: 0)

    private let treasury = "TEAMTREASURYADDRESSTEAMTREASURYADDRESSTEAMTREASURYADDRESSABCD"

    private let strings = [
        "holdToApprove": "Hold to approve",
        "reviewOnPhone": "Review on your phone",
        "approve": "Approve",
        "reject": "Reject",
        "approved": "Approved",
        "rejected": "Rejected",
        "failed": "Something went wrong. Try on your phone.",
        "changed": "This request changed. Review it on your phone.",
        "openPhone": "Open Pera on your phone",
    ]

    private var userInfo: [AnyHashable: Any] {
        ["multisig_account_address": treasury, "aps": ["category": "pera.sign-request"]]
    }

    private func approval(digest: String = "ab") -> WatchState.Request.Approval {
        WatchState.Request.Approval(
            digest: digest,
            fromName: "Team Treasury",
            fromAddress: "TEAMT...ABCD",
            toName: "Alice",
            toAddress: "ALICE...WXYZ",
            fee: "0.001 ALGO"
        )
    }

    private func request(
        _ id: String = "multisig:1",
        approval: WatchState.Request.Approval? = nil
    ) -> WatchState.Request {
        WatchState.Request(
            id: id,
            source: "multisig",
            createdAt: 1,
            title: "Shared account",
            accountName: "Team Treasury",
            dappName: nil,
            sharedAccountAddress: treasury,
            amount: "1 ALGO",
            approval: approval
        )
    }

    private func state(
        _ requests: [WatchState.Request],
        isPrivacyMode: Bool = false,
        strings: [String: String]? = nil
    ) -> WatchState {
        WatchState(
            version: 1, updatedAt: nil, locale: nil, network: nil, isPrivacyMode: isPrivacyMode,
            strings: strings ?? self.strings, requests: requests, isRequestsIncomplete: nil, portfolio: nil, receive: nil, favorites: nil
        )
    }

    private func display(
        pin: Pin? = nil, _ state: WatchState?, hasPasscode: Bool = true
    ) -> SignRequestNotification.Display {
        SignRequestNotification.display(pin: pin, state: state, userInfo: userInfo, receivedAt: receivedAt, hasPasscode: hasPasscode)
    }

    private func outcomeText(reply: String?, afterApprove: Bool) -> String? {
        let message = OutcomeMessage(WatchOutcome.decode(reply), afterApprove: afterApprove)
        return SignRequestNotification.outcomeText(message, strings: strings)
    }

    func testAFirstApprovableMatchIsPinnedAndOffersOpenThenApproveThenReject() {
        let match = request(approval: approval())

        let shown = display(state([match]))

        XCTAssertEqual(shown.request, match)
        XCTAssertEqual(shown.availability, .approve)
        XCTAssertEqual(shown.pin, Pin(requestId: "multisig:1", digest: "ab", isFrozen: false))
        XCTAssertEqual(shown.buttons.map(\.action), [.open, .approve, .reject])
        XCTAssertEqual(shown.buttons.map(\.title), ["Hold to approve", "Approve", "Reject"])
    }

    func testAMatchTheWatchCantApproveOffersOnlyReviewOnIphone() {
        let shown = display(state([request()]))

        XCTAssertEqual(shown.availability, .reviewOnPhone)
        XCTAssertEqual(shown.pin, Pin(requestId: "multisig:1", digest: nil, isFrozen: false))
        XCTAssertEqual(shown.buttons, [.init(action: .open, title: "Review on your phone")])
    }

    func testNoPasscodeOffersOnlyOpen() {
        let shown = display(state([request(approval: approval())]), hasPasscode: false)

        XCTAssertEqual(shown.availability, .readOnly)
        XCTAssertEqual(shown.buttons, [.init(action: .open, title: "Review on your phone")])
    }

    func testNoMatchOffersNoButtonsAndShowsThePushText() {
        let shown = display(state([]))

        XCTAssertNil(shown.request)
        XCTAssertNil(shown.pin)
        XCTAssertEqual(shown.buttons, [])
        XCTAssertEqual(display(nil).buttons, [])
    }

    func testPrivacyModeShowsOnlyThePushTextOffersNothingAndKeepsThePin() {
        let pinned = Pin(requestId: "multisig:1", digest: "ab", isFrozen: false)
        let current = state([request(approval: approval())], isPrivacyMode: true)

        let shown = display(pin: pinned, current)

        XCTAssertNil(shown.request)
        XCTAssertNil(shown.availability)
        XCTAssertEqual(shown.pin, pinned)
        XCTAssertEqual(shown.buttons, [])
        XCTAssertNil(display(current).pin)
    }

    func testTurningPrivacyModeOffAndOnAgainLeavesAFrozenPinFrozen() {
        let frozen = Pin(requestId: "multisig:1", digest: nil, isFrozen: true)
        let hidden = display(pin: frozen, state([request(approval: approval())], isPrivacyMode: true))

        let shown = display(pin: hidden.pin, state([request(approval: approval())]))

        XCTAssertEqual(shown.pin, frozen)
        XCTAssertEqual(shown.buttons.map(\.action), [.open])
    }

    func testAChangedDigestFreezesThePinAndLeavesOnlyTheDetail() {
        let pinned = display(state([request(approval: approval(digest: "ab"))])).pin

        let shown = display(pin: pinned, state([request(approval: approval(digest: "cd"))]))

        XCTAssertEqual(shown.pin, Pin(requestId: "multisig:1", digest: nil, isFrozen: true))
        XCTAssertEqual(shown.buttons, [.init(action: .open, title: "Hold to approve")])
    }

    func testAFrozenPinStaysFrozenEvenWhenTheDigestComesBack() {
        let frozen = Pin(requestId: "multisig:1", digest: nil, isFrozen: true)

        let shown = display(pin: frozen, state([request(approval: approval(digest: "ab"))]))

        XCTAssertEqual(shown.pin, frozen)
        XCTAssertEqual(shown.buttons.map(\.action), [.open])
    }

    func testARequestThatBecomesApprovableIsPinnedWithItsDigest() {
        let pinned = display(state([request()])).pin

        let shown = display(pin: pinned, state([request(approval: approval())]))

        XCTAssertEqual(shown.pin, Pin(requestId: "multisig:1", digest: "ab", isFrozen: false))
        XCTAssertEqual(shown.buttons.map(\.action), [.open, .approve, .reject])
    }

    func testAnUnchangedDigestKeepsThePinAndTheButtons() {
        let pinned = Pin(requestId: "multisig:1", digest: "ab", isFrozen: false)

        let shown = display(pin: pinned, state([request(approval: approval(digest: "ab"))]))

        XCTAssertEqual(shown.pin, pinned)
        XCTAssertEqual(shown.buttons.map(\.action), [.open, .approve, .reject])
    }

    func testAnotherRequestForTheSameAccountDoesNotReplaceThePin() {
        let pinned = Pin(requestId: "multisig:1", digest: "ab", isFrozen: false)

        let shown = display(pin: pinned, state([request("multisig:2", approval: approval(digest: "ab"))]))

        XCTAssertEqual(shown.pin, pinned)
        XCTAssertEqual(shown.request?.id, "multisig:2")
        XCTAssertEqual(shown.buttons.map(\.action), [.open])
    }

    func testARequestThatDropsOutKeepsItsPin() {
        let pinned = Pin(requestId: "multisig:1", digest: "ab", isFrozen: false)

        let shown = display(pin: pinned, state([]))

        XCTAssertNil(shown.request)
        XCTAssertEqual(shown.pin, pinned)
        XCTAssertEqual(shown.buttons, [])
    }

    func testAMissingLabelOffersNoButtonsRatherThanMovingApproveFirst() {
        var withoutOpen = strings
        withoutOpen["holdToApprove"] = nil
        var emptyApprove = strings
        emptyApprove["approve"] = ""
        var withoutReview = strings
        withoutReview["reviewOnPhone"] = nil
        let approvable = [request(approval: approval())]

        XCTAssertEqual(display(state(approvable, strings: withoutOpen)).buttons, [])
        XCTAssertEqual(display(state(approvable, strings: emptyApprove)).buttons, [])
        XCTAssertEqual(display(state([request()], strings: withoutReview)).buttons, [])
    }

    func testOnlyOpenOpensTheAppAndTheOthersNeedTheWatchUnlocked() {
        XCTAssertTrue(NotificationAction.open.opensApp)
        XCTAssertFalse(NotificationAction.open.requiresAuthentication)
        XCTAssertFalse(NotificationAction.open.isDestructive)

        XCTAssertFalse(NotificationAction.approve.opensApp)
        XCTAssertTrue(NotificationAction.approve.requiresAuthentication)
        XCTAssertFalse(NotificationAction.approve.isDestructive)

        XCTAssertFalse(NotificationAction.reject.opensApp)
        XCTAssertTrue(NotificationAction.reject.requiresAuthentication)
        XCTAssertTrue(NotificationAction.reject.isDestructive)
    }

    func testActionIdentifiers() {
        XCTAssertEqual(NotificationAction(rawValue: "pera.open"), .open)
        XCTAssertEqual(NotificationAction(rawValue: "pera.approve"), .approve)
        XCTAssertEqual(NotificationAction(rawValue: "pera.reject"), .reject)
        XCTAssertNil(NotificationAction(rawValue: "com.apple.UNNotificationDefaultActionIdentifier"))
    }

    func testCategoriesAreTheOnesThePhoneRegisters() {
        XCTAssertEqual(WatchNotificationCategory.signRequest, NotificationCategories.signRequestId)
        XCTAssertEqual(WatchNotificationCategory.general, NotificationCategories.generalId)
    }

    func testApproveSendsTheDigestTheNotificationShowed() {
        let current = request(approval: approval())

        let send = SignRequestNotification.send(for: .approve, pin: Pin(current), current: current, hasPasscode: true)

        XCTAssertEqual(send, .approve(requestId: "multisig:1", digest: "ab"))
    }

    func testApproveOfARequestTheStateNoLongerHoldsSendsNothing() {
        let pin = Pin(request(approval: approval()))

        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: pin, current: nil, hasPasscode: true))
    }

    func testApproveAfterTheDigestChangedSendsNothing() {
        let pin = Pin(request(approval: approval(digest: "ab")))
        let current = request(approval: approval(digest: "cd"))
        let frozen = Pin(requestId: "multisig:1", digest: nil, isFrozen: true)

        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: pin, current: current, hasPasscode: true))
        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: frozen, current: current, hasPasscode: true))
    }

    func testApproveOfARequestNoLongerApprovableSendsNothing() {
        let pin = Pin(request(approval: approval()))

        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: pin, current: request(), hasPasscode: true))
        XCTAssertNil(
            SignRequestNotification.send(
                for: .approve, pin: pin, current: request(approval: approval()), hasPasscode: false
            )
        )
    }

    func testApproveOfAnotherRequestThanThePinnedOneSendsNothing() {
        let pin = Pin(request("multisig:1", approval: approval()))
        let current = request("multisig:2", approval: approval())

        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: pin, current: current, hasPasscode: true))
        XCTAssertNil(SignRequestNotification.send(for: .reject, pin: pin, current: current, hasPasscode: true))
    }

    func testNothingPinnedSendsNothing() {
        let current = request(approval: approval())

        XCTAssertNil(SignRequestNotification.send(for: .approve, pin: nil, current: current, hasPasscode: true))
        XCTAssertNil(SignRequestNotification.send(for: .reject, pin: nil, current: current, hasPasscode: true))
    }

    func testRejectSendsNothingOnceTheWatchCanNoLongerApprove() {
        let pin = Pin(request(approval: approval()))

        XCTAssertNil(SignRequestNotification.send(for: .reject, pin: pin, current: request(), hasPasscode: true))
        XCTAssertNil(
            SignRequestNotification.send(
                for: .reject, pin: pin, current: request(approval: approval()), hasPasscode: false
            )
        )
    }

    // Rejecting signs nothing, so the digest the notification showed doesn't bind it.
    func testRejectStillSendsAfterTheDigestChanged() {
        let frozen = Pin(requestId: "multisig:1", digest: nil, isFrozen: true)
        let current = request(approval: approval(digest: "cd"))

        let send = SignRequestNotification.send(for: .reject, pin: frozen, current: current, hasPasscode: true)

        XCTAssertEqual(send, .reject(requestId: "multisig:1"))
    }

    // A relaunched watch app has no pins, and nothing says the request changed.
    func testARefusedTapReportsChangedOrOpenPhoneWithoutAPin() {
        XCTAssertEqual(SignRequestNotification.refusalFeedback(pin: nil), .openPhone)
        XCTAssertEqual(SignRequestNotification.refusalFeedback(pin: Pin(request(approval: approval()))), .changed)
    }

    func testRejectOfARequestTheStateNoLongerHoldsSendsNothing() {
        let pin = Pin(request(approval: approval()))

        XCTAssertNil(SignRequestNotification.send(for: .reject, pin: pin, current: nil, hasPasscode: true))
    }

    func testOpenNeverSends() {
        let current = request(approval: approval())

        XCTAssertNil(SignRequestNotification.send(for: .open, pin: Pin(current), current: current, hasPasscode: true))
    }

    func testOutcomeTextForEachReplyToApprove() {
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"done"}"#, afterApprove: true), "Approved")
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"rejected"}"#, afterApprove: true), "Open Pera on your phone")
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"failed"}"#, afterApprove: true), "Something went wrong. Try on your phone.")
        XCTAssertEqual(
            outcomeText(reply: #"{"outcome":"changed"}"#, afterApprove: true),
            "This request changed. Review it on your phone."
        )
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"openPhone"}"#, afterApprove: true), "Open Pera on your phone")
        XCTAssertEqual(outcomeText(reply: nil, afterApprove: true), "Open Pera on your phone")
    }

    func testOutcomeTextForEachReplyToReject() {
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"rejected"}"#, afterApprove: false), "Rejected")
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"done"}"#, afterApprove: false), "Open Pera on your phone")
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"failed"}"#, afterApprove: false), "Something went wrong. Try on your phone.")
        XCTAssertEqual(
            outcomeText(reply: #"{"outcome":"changed"}"#, afterApprove: false),
            "This request changed. Review it on your phone."
        )
        XCTAssertEqual(outcomeText(reply: #"{"outcome":"openPhone"}"#, afterApprove: false), "Open Pera on your phone")
    }

    func testAnOutcomeWithoutALabelPostsNothing() {
        XCTAssertNil(SignRequestNotification.outcomeText(.approved, strings: nil))
        XCTAssertNil(SignRequestNotification.outcomeText(.approved, strings: ["approved": ""]))
    }

    func testATapNothingWasSentForReportsTheSettledAnswerOrChanged() {
        XCTAssertEqual(SignRequestNotification.unsentFeedback(.finished(.approved)), .approved)
        XCTAssertEqual(SignRequestNotification.unsentFeedback(.finished(.rejected)), .rejected)
        XCTAssertEqual(SignRequestNotification.unsentFeedback(.sending), .changed)
        XCTAssertEqual(SignRequestNotification.unsentFeedback(.idle), .changed)
    }

    func testThePayloadKeepsOnlyTopLevelStrings() {
        let userInfo: [AnyHashable: Any] = [
            "multisig_account_address": treasury,
            "notification_type": "multisig-new-sign-request",
            "aps": ["category": "pera.sign-request"],
            "badge": 3,
            7: "seven",
        ]

        XCTAssertEqual(
            SignRequestNotification.payload(of: userInfo),
            ["multisig_account_address": treasury, "notification_type": "multisig-new-sign-request"]
        )
    }

    func testThePayloadStillMatchesItsRequest() {
        let match = request(approval: approval())
        let payload = SignRequestNotification.payload(of: ["multisig_account_address": treasury, "aps": [:]])

        XCTAssertEqual(ApprovalPolicy.request(forNotification: payload, receivedAt: receivedAt, in: state([match])), match)
    }
}
