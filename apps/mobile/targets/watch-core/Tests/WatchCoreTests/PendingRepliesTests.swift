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

final class PendingRepliesTests: XCTestCase {
    private let approved = #"{"outcome":"approved"}"#

    func testResolveDeliversBodyOnce() {
        let replies = PendingReplies(timeout: 20, schedule: { _, _ in })
        var received: [[String: Any]] = []
        replies.add(id: "a") { received.append($0) }

        let first = replies.resolve(id: "a", body: approved)
        let second = replies.resolve(id: "a", body: approved)

        XCTAssertTrue(first)
        XCTAssertFalse(second)
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?["result"] as? String, approved)
    }

    func testTimeoutRepliesOpenPhone() {
        var scheduledDelay: TimeInterval?
        var fire: (() -> Void)?
        let replies = PendingReplies(timeout: 20) { delay, work in
            scheduledDelay = delay
            fire = work
        }
        var received: [[String: Any]] = []
        replies.add(id: "a") { received.append($0) }

        fire?()
        let late = replies.resolve(id: "a", body: approved)

        XCTAssertEqual(scheduledDelay, 20)
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?["result"] as? String, PendingReplies.timeoutBody)
        XCTAssertFalse(late)
    }

    func testAnsweredReplyIgnoresItsTimer() {
        var fire: (() -> Void)?
        let replies = PendingReplies(timeout: 20) { _, work in fire = work }
        var received: [[String: Any]] = []
        replies.add(id: "a") { received.append($0) }
        replies.resolve(id: "a", body: approved)

        fire?()

        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first?["result"] as? String, approved)
    }

    func testRepliesAreIndependentPerId() {
        let replies = PendingReplies(timeout: 20, schedule: { _, _ in })
        var received: [String: String] = [:]
        replies.add(id: "a") { received["a"] = $0["result"] as? String }
        replies.add(id: "b") { received["b"] = $0["result"] as? String }

        replies.resolve(id: "b", body: "second")

        XCTAssertEqual(received, ["b": "second"])
    }
}
