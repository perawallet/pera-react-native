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

final class ActionInboxTests: XCTestCase {
    private var clock = Date(timeIntervalSince1970: 1_000)
    private var delivered: [String] = []
    private var deliveredArrivals: [Date] = []
    private var dropped: [String] = []
    private let owner = NSObject()

    private func inbox(maxAge: TimeInterval = 3) -> ActionInbox {
        ActionInbox(
            maxAge: maxAge,
            now: { [unowned self] in clock },
            onDrop: { [unowned self] in dropped.append($0) }
        )
    }

    private func handler(_ id: String, _ body: String, _ receivedAt: Date) {
        delivered.append("\(id):\(body)")
        deliveredArrivals.append(receivedAt)
    }

    // The bridge stamps an action as it arrives; the tests read that off the same clock.
    private func receive(_ inbox: ActionInbox, id: String, body: String) {
        inbox.receive(id: id, body: body, receivedAt: clock)
    }

    func testActionIsHeldUntilAHandlerAttaches() {
        let inbox = inbox()

        receive(inbox, id: "a", body: "1")

        XCTAssertEqual(delivered, [])
        inbox.attach(owner: owner, handler: handler)
        XCTAssertEqual(delivered, ["a:1"])
    }

    func testHeldActionsFlushInArrivalOrderExactlyOnce() {
        let inbox = inbox()
        receive(inbox, id: "a", body: "1")
        receive(inbox, id: "b", body: "2")

        inbox.attach(owner: owner, handler: handler)
        inbox.detach(owner: owner)
        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(delivered, ["a:1", "b:2"])
    }

    // The bridge allows 3 s: JS then takes up to 15 s, and the watch is told "open the
    // phone" after 20 s, so an older action could be acted on after the watch gave up.
    func testActionHeldPastTheMaximumAgeIsDropped() {
        let inbox = inbox(maxAge: 3)
        receive(inbox, id: "old", body: "1")
        clock.addTimeInterval(4)
        receive(inbox, id: "fresh", body: "2")

        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(delivered, ["fresh:2"])
    }

    // Answered as it is dropped: otherwise the watch keeps waiting until the reply timeout.
    func testDroppedActionIsReportedOnceWhenItIsDropped() {
        let inbox = inbox(maxAge: 3)
        receive(inbox, id: "old", body: "1")
        clock.addTimeInterval(4)

        receive(inbox, id: "fresh", body: "2")
        XCTAssertEqual(dropped, ["old"])
        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(dropped, ["old"])
        XCTAssertEqual(delivered, ["fresh:2"])
    }

    func testActionThatAgesOutBeforeAttachIsReportedAtAttach() {
        let inbox = inbox(maxAge: 3)
        receive(inbox, id: "a", body: "1")
        clock.addTimeInterval(4)

        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(dropped, ["a"])
        XCTAssertEqual(delivered, [])
    }

    func testDroppedActionGetsTheOpenPhoneReply() {
        let replies = PendingReplies(timeout: 20, schedule: { _, _ in })
        var received: [String] = []
        replies.add(id: "old") { received.append($0["result"] as? String ?? "") }
        let inbox = ActionInbox(maxAge: 3, now: { [unowned self] in clock }) { actionId in
            replies.resolve(id: actionId, body: PendingReplies.timeoutBody)
        }
        receive(inbox, id: "old", body: "1")
        clock.addTimeInterval(4)

        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(received, [PendingReplies.timeoutBody])
    }

    // JS counts its budget from arrival, so a held action keeps the time it reached the phone.
    func testHeldActionIsDeliveredWithItsArrivalTime() {
        let inbox = inbox()
        let arrival = clock
        receive(inbox, id: "a", body: "1")
        clock.addTimeInterval(2)

        inbox.attach(owner: owner, handler: handler)

        XCTAssertEqual(deliveredArrivals, [arrival])
    }

    func testAttachedHandlerReceivesActionsImmediately() {
        let inbox = inbox()
        inbox.attach(owner: owner, handler: handler)

        receive(inbox, id: "a", body: "1")

        XCTAssertEqual(delivered, ["a:1"])
    }

    func testDetachedInboxHoldsActionsAgain() {
        let inbox = inbox()
        inbox.attach(owner: owner, handler: handler)
        inbox.detach(owner: owner)

        receive(inbox, id: "a", body: "1")

        XCTAssertEqual(delivered, [])
        inbox.attach(owner: owner, handler: handler)
        XCTAssertEqual(delivered, ["a:1"])
    }

    // After a JS reload the old module can stop observing late, once the new one has attached.
    func testDetachFromAReplacedOwnerKeepsTheNewHandler() {
        let inbox = inbox()
        let oldOwner = NSObject()
        inbox.attach(owner: oldOwner, handler: { [unowned self] _, _, _ in delivered.append("old") })
        inbox.attach(owner: owner, handler: handler)

        inbox.detach(owner: oldOwner)
        receive(inbox, id: "a", body: "1")

        XCTAssertEqual(delivered, ["a:1"])
    }
}
