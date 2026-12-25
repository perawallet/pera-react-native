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
final class PhoneRefreshTests: XCTestCase {
    private let start = ContinuousClock.Instant.now
    private let answered = "{\"outcome\":\"done\"}"

    func testRefreshIsSentAtMostOnceEveryTenSeconds() {
        var throttle = RefreshThrottle()

        XCTAssertTrue(throttle.claim(at: start))
        XCTAssertFalse(throttle.claim(at: start))
        XCTAssertFalse(throttle.claim(at: start.advanced(by: .milliseconds(9_900))))
        XCTAssertTrue(throttle.claim(at: start.advanced(by: .seconds(10))))
        XCTAssertFalse(throttle.claim(at: start.advanced(by: .seconds(15))))
    }

    func testAGivenBackSlotCanBeClaimedAtOnce() {
        var throttle = RefreshThrottle()
        XCTAssertTrue(throttle.claim(at: start))

        throttle.giveBack(claimedAt: start)

        XCTAssertTrue(throttle.claim(at: start.advanced(by: .seconds(1))))
    }

    func testGivingBackAnOlderClaimKeepsTheNewerSlot() {
        var throttle = RefreshThrottle()
        let later = start.advanced(by: .seconds(12))
        XCTAssertTrue(throttle.claim(at: start))
        XCTAssertTrue(throttle.claim(at: later))

        throttle.giveBack(claimedAt: start)

        XCTAssertFalse(throttle.claim(at: later.advanced(by: .seconds(1))))
    }

    func testARefreshThatDidNotReachThePhoneGivesItsSlotBack() async {
        let phone = FakePhone(reply: nil)
        let start = self.start
        let refresher = PhoneRefresher(send: { await phone.send($0) }, now: { start })

        await refresher.refresh()?.value
        await refresher.refresh()?.value

        let sent = await phone.sent
        XCTAssertEqual(sent, [WatchAction.refresh.json, WatchAction.refresh.json])
    }

    func testAnAnsweredRefreshHoldsItsSlot() async {
        let phone = FakePhone(reply: answered)
        let start = self.start
        let refresher = PhoneRefresher(send: { await phone.send($0) }, now: { start })

        await refresher.refresh()?.value
        XCTAssertNil(refresher.refresh())

        let sent = await phone.sent
        XCTAssertEqual(sent, [WatchAction.refresh.json])
    }
}
