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

@MainActor
final class RequestSenderTests: XCTestCase {
    private final class Clock {
        var now = ContinuousClock.Instant.now
    }

    private let id = "multisig:1"
    private let done = "{\"outcome\":\"done\"}"
    private let rejected = "{\"outcome\":\"rejected\"}"
    private let failed = "{\"outcome\":\"failed\"}"

    private func makeSender(_ phone: FakePhone, clock: Clock = Clock()) -> RequestSender {
        let sender = RequestSender(send: { await phone.send($0) }, now: { clock.now })
        sender.stateChanged(requestIds: [id])
        return sender
    }

    func testASecondSendForARequestInFlightIsNotSent() async {
        let phone = FakePhone(reply: done)
        let sender = makeSender(phone)

        let first = sender.approve(id, digest: "ab")
        XCTAssertEqual(sender.phase(for: id), .sending)
        XCTAssertNil(sender.approve(id, digest: "ab"))
        XCTAssertNil(sender.reject(id))
        await first?.value

        let sent = await phone.sent
        XCTAssertEqual(sent, [WatchAction.approve(requestId: id, digest: "ab").json])
    }

    func testANilReplyIsOpenPhone() async {
        let sender = makeSender(FakePhone(reply: nil))

        await sender.approve(id, digest: "ab")?.value

        XCTAssertEqual(sender.phase(for: id), .finished(.openPhone))
    }

    func testASettledRequestHidesItsButtonsUntilItLeavesTheState() async {
        let phone = FakePhone(reply: done)
        let sender = makeSender(phone)
        sender.opened(id)
        await sender.approve(id, digest: "ab")?.value
        XCTAssertEqual(sender.phase(for: id), .finished(.approved))
        XCTAssertFalse(sender.phase(for: id).showsButtons(isLive: true))

        // Back to the list and in again before the phone's next state drops it.
        sender.closed(id)
        sender.opened(id)

        XCTAssertEqual(sender.phase(for: id), .finished(.approved))
        XCTAssertFalse(sender.phase(for: id).showsButtons(isLive: true))
        XCTAssertNil(sender.reject(id))

        sender.closed(id)
        sender.stateChanged(requestIds: [])

        XCTAssertEqual(sender.phase(for: id), .idle)
        let sent = await phone.sent
        XCTAssertEqual(sent.count, 1)
    }

    func testAnApproveCancelledOnThePhoneDoesNotSettle() async {
        let phone = FakePhone(reply: rejected)
        let sender = makeSender(phone)

        await sender.approve(id, digest: "ab")?.value

        XCTAssertEqual(sender.phase(for: id), .finished(.openPhone))
        XCTAssertTrue(sender.phase(for: id).showsButtons(isLive: true))
        await sender.approve(id, digest: "ab")?.value
        let sent = await phone.sent
        XCTAssertEqual(sent.count, 2)
    }

    func testARejectAnsweredRejectedSettles() async {
        let phone = FakePhone(reply: rejected)
        let sender = makeSender(phone)

        await sender.reject(id)?.value

        XCTAssertEqual(sender.phase(for: id), .finished(.rejected))
        XCTAssertFalse(sender.phase(for: id).showsButtons(isLive: true))
        XCTAssertNil(sender.reject(id))
    }

    func testASettledAnswerExpiresAfterSixtySecondsWhileTheRequestIsStillListed() async {
        let phone = FakePhone(reply: done)
        let clock = Clock()
        let sender = makeSender(phone, clock: clock)
        await sender.approve(id, digest: "ab")?.value

        clock.now = clock.now.advanced(by: .seconds(59))
        XCTAssertEqual(sender.phase(for: id), .finished(.approved))
        XCTAssertNil(sender.approve(id, digest: "ab"))

        clock.now = clock.now.advanced(by: .seconds(1))
        XCTAssertEqual(sender.phase(for: id), .idle)
        XCTAssertTrue(sender.phase(for: id).showsButtons(isLive: true))
        await sender.approve(id, digest: "ab")?.value
        let sent = await phone.sent
        XCTAssertEqual(sent.count, 2)
    }

    func testAnAnswerIsAnnouncedOnce() async {
        let sender = makeSender(FakePhone(reply: failed))
        XCTAssertFalse(sender.claimAnnouncement(for: id))

        await sender.approve(id, digest: "ab")?.value
        XCTAssertTrue(sender.claimAnnouncement(for: id))
        XCTAssertFalse(sender.claimAnnouncement(for: id))

        await sender.approve(id, digest: "ab")?.value
        XCTAssertTrue(sender.claimAnnouncement(for: id))
    }

    func testAnOpenDetailKeepsItsAnswerAfterTheStateDropsTheRequest() async {
        let sender = makeSender(FakePhone(reply: done))
        sender.opened(id)
        await sender.approve(id, digest: "ab")?.value

        sender.stateChanged(requestIds: [])
        XCTAssertEqual(sender.phase(for: id), .finished(.approved))

        sender.closed(id)
        XCTAssertEqual(sender.phase(for: id), .idle)
    }

    func testAFailureReachesAUserWhoLeftMidSendAndGoesOnceSeen() async {
        let sender = makeSender(FakePhone(reply: failed))
        sender.opened(id)
        let send = sender.approve(id, digest: "ab")
        sender.closed(id)
        await send?.value

        sender.opened(id)
        XCTAssertEqual(sender.phase(for: id), .finished(.failed))
        XCTAssertTrue(sender.phase(for: id).showsButtons(isLive: true))

        sender.closed(id)
        XCTAssertEqual(sender.phase(for: id), .idle)
    }

    func testAFailureCanBeRetried() async {
        let phone = FakePhone(reply: failed)
        let sender = makeSender(phone)
        await sender.reject(id)?.value

        await sender.reject(id)?.value

        let sent = await phone.sent
        XCTAssertEqual(sent.count, 2)
    }

    func testDismissFailureKeepsASettledAnswer() async {
        let settled = makeSender(FakePhone(reply: rejected))
        await settled.reject(id)?.value
        settled.dismissFailure(for: id)
        XCTAssertEqual(settled.phase(for: id), .finished(.rejected))

        let unsettled = makeSender(FakePhone(reply: failed))
        await unsettled.reject(id)?.value
        unsettled.dismissFailure(for: id)
        XCTAssertEqual(unsettled.phase(for: id), .idle)
    }

    func testAnAnswerForARequestNoLongerShownIsDropped() async {
        let sender = makeSender(FakePhone(reply: failed))
        let send = sender.approve(id, digest: "ab")
        sender.stateChanged(requestIds: [])
        await send?.value

        XCTAssertEqual(sender.phase(for: id), .idle)
    }

    func testANotificationGetsItsAnswerEvenWhenTheStateNoLongerHoldsTheRequest() async {
        let sender = makeSender(FakePhone(reply: done))
        sender.stateChanged(requestIds: [])

        let message = await sender.approveReturningAnswer(id, digest: "ab")?.value

        XCTAssertEqual(message, .approved)
        XCTAssertEqual(sender.phase(for: id), .idle)
    }

    func testANotificationRejectGetsItsAnswer() async {
        let sender = makeSender(FakePhone(reply: rejected))

        let message = await sender.rejectReturningAnswer(id)?.value

        XCTAssertEqual(message, .rejected)
        XCTAssertEqual(sender.phase(for: id), .finished(.rejected))
    }

    func testANotificationActionDuringAnAppSendIsNotSent() async {
        let phone = FakePhone(reply: done)
        let sender = makeSender(phone)

        let fromApp = sender.approve(id, digest: "ab")
        XCTAssertNil(sender.approveReturningAnswer(id, digest: "ab"))
        XCTAssertNil(sender.rejectReturningAnswer(id))
        await fromApp?.value
        XCTAssertNil(sender.approveReturningAnswer(id, digest: "ab"))

        let sent = await phone.sent
        XCTAssertEqual(sent, [WatchAction.approve(requestId: id, digest: "ab").json])
    }

    func testAnAppActionDuringANotificationSendIsNotSent() async {
        let phone = FakePhone(reply: done)
        let sender = makeSender(phone)

        let fromNotification = sender.approveReturningAnswer(id, digest: "ab")
        XCTAssertEqual(sender.phase(for: id), .sending)
        XCTAssertNil(sender.approve(id, digest: "ab"))
        XCTAssertNil(sender.reject(id))
        _ = await fromNotification?.value

        let sent = await phone.sent
        XCTAssertEqual(sent.count, 1)
    }

    func testReturnDelays() {
        XCTAssertNil(RequestPhase.sending.returnDelay(isLive: true))
        XCTAssertNil(RequestPhase.sending.returnDelay(isLive: false))
        XCTAssertNil(RequestPhase.idle.returnDelay(isLive: true))
        XCTAssertEqual(RequestPhase.idle.returnDelay(isLive: false), .zero)
        XCTAssertEqual(RequestPhase.finished(.approved).returnDelay(isLive: true), .seconds(2))
        XCTAssertEqual(RequestPhase.finished(.rejected).returnDelay(isLive: true), .seconds(2))
        XCTAssertNil(RequestPhase.finished(.failed).returnDelay(isLive: true))
        XCTAssertEqual(RequestPhase.finished(.failed).returnDelay(isLive: false), .seconds(2))
    }

    func testButtonsShowOnlyForALiveUnsettledRequestNotBeingSent() {
        XCTAssertTrue(RequestPhase.idle.showsButtons(isLive: true))
        XCTAssertTrue(RequestPhase.finished(.failed).showsButtons(isLive: true))
        XCTAssertTrue(RequestPhase.finished(.changed).showsButtons(isLive: true))
        XCTAssertTrue(RequestPhase.finished(.openPhone).showsButtons(isLive: true))
        XCTAssertFalse(RequestPhase.sending.showsButtons(isLive: true))
        XCTAssertFalse(RequestPhase.finished(.approved).showsButtons(isLive: true))
        XCTAssertFalse(RequestPhase.finished(.rejected).showsButtons(isLive: true))
        XCTAssertFalse(RequestPhase.idle.showsButtons(isLive: false))
        XCTAssertFalse(RequestPhase.finished(.failed).showsButtons(isLive: false))
    }

    func testApproveIsWithheldOnlyAfterChanged() {
        XCTAssertTrue(RequestPhase.idle.allowsApprove)
        XCTAssertTrue(RequestPhase.finished(.failed).allowsApprove)
        XCTAssertTrue(RequestPhase.finished(.openPhone).allowsApprove)
        XCTAssertFalse(RequestPhase.finished(.changed).allowsApprove)
    }

    func testWithoutDetailsKeepsOnlyTitleAndTime() {
        let request = WatchState.Request(
            id: id,
            source: "multisig",
            createdAt: 1_761_256_700_000,
            title: "Shared account",
            accountName: "Team Treasury",
            dappName: "Example Swap",
            sharedAccountAddress: "TEAMTREASURY",
            amount: "1 ALGO",
            approval: .init(
                digest: "ab", fromName: "Team Treasury", fromAddress: "TEAMT...ABCD",
                toName: "Alice", toAddress: "ALICE...WXYZ", fee: "0.001 ALGO"
            )
        )

        XCTAssertEqual(
            request.withoutDetails,
            WatchState.Request(
                id: id, source: "multisig", createdAt: 1_761_256_700_000, title: "Shared account",
                accountName: nil, dappName: nil, sharedAccountAddress: nil, amount: nil, approval: nil
            )
        )
    }
}
