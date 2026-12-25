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

/// Answers each send with the next of `replies`, then with nil.
private actor Replies {
    private var replies: [String?]

    init(_ replies: [String?]) {
        self.replies = replies
    }

    func next() -> String? {
        replies.isEmpty ? nil : replies.removeFirst()
    }
}

@MainActor
final class PriceAlertTogglesTests: XCTestCase {
    private final class Clock {
        var now = ContinuousClock.Instant.now
    }

    private let usdc = "31566704"
    private let algo = "0"
    private let done = "{\"outcome\":\"done\"}"

    private func favorite(_ assetId: String, isEnabled: Bool) -> WatchState.Favorite {
        WatchState.Favorite(
            assetId: assetId,
            name: "Asset",
            unitName: "AST",
            price: nil,
            isPriceAlertEnabled: isEnabled,
            canToggleAlert: true
        )
    }

    /// The state lists `usdc` and `algo` with their alerts off.
    private func makeToggles(_ phone: FakePhone, clock: Clock = Clock()) -> PriceAlertToggles {
        let toggles = PriceAlertToggles(send: { await phone.send($0) }, now: { clock.now })
        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: false), favorite(algo, isEnabled: false)])
        return toggles
    }

    func testTheBellShowsTheNewValueWhileThePhoneWorks() async {
        let phone = FakePhone(reply: done)
        let toggles = makeToggles(phone)

        let task = toggles.set(usdc, to: true)

        XCTAssertTrue(toggles.isSending(usdc))
        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))
        XCTAssertFalse(toggles.isSending(algo))
        XCTAssertFalse(toggles.isEnabled(favorite(algo, isEnabled: false)))
        await task?.value
    }

    func testDoneKeepsTheValueUntilAStateConfirmsIt() async {
        let toggles = makeToggles(FakePhone(reply: done))

        await toggles.set(usdc, to: true)?.value

        XCTAssertFalse(toggles.isSending(usdc))
        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))
        XCTAssertEqual(toggles.failureCount, 0)

        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: true)])

        // The held value is gone: the row's own value shows again.
        XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)))
    }

    func testDoneDropsTheValueAtOnceWhenTheStateAlreadyAgrees() async {
        let toggles = makeToggles(FakePhone(reply: done))

        let task = toggles.set(usdc, to: true)
        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: true)])
        await task?.value

        XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)))
    }

    func testDoneDropsTheValueWhenTheStateNoLongerListsTheAsset() async {
        let toggles = makeToggles(FakePhone(reply: done))

        await toggles.set(usdc, to: true)?.value
        toggles.stateChanged(favorites: [])

        XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)))
    }

    func testAStateThatStillDisagreesLeavesTheConfirmedValueUntilTheWindowCloses() async {
        let clock = Clock()
        let toggles = makeToggles(FakePhone(reply: done), clock: clock)
        await toggles.set(usdc, to: true)?.value

        clock.now = clock.now.advanced(by: .seconds(59))
        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: false)])
        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))

        clock.now = clock.now.advanced(by: .seconds(1))
        XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)))
    }

    func testAStateDuringTheSendDoesNotEndTheToggle() async {
        let toggles = makeToggles(FakePhone(reply: done))

        let task = toggles.set(usdc, to: true)
        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: false)])

        XCTAssertTrue(toggles.isSending(usdc))
        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))
        await task?.value
    }

    func testAnythingButDoneRevertsTheValueAndCountsAFailure() async {
        let replies = WatchOutcome.allCases.filter { $0 != .done }.map { "{\"outcome\":\"\($0.rawValue)\"}" }
        for reply in replies + ["not json", nil] {
            let toggles = makeToggles(FakePhone(reply: reply))

            await toggles.set(usdc, to: true)?.value

            XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)), "\(reply ?? "nil")")
            XCTAssertFalse(toggles.isSending(usdc), "\(reply ?? "nil")")
            XCTAssertEqual(toggles.failureCount, 1, "\(reply ?? "nil")")
        }
    }

    func testAFailedToggleRestoresTheValueTheBellWasShowing() async {
        let replies = Replies([done, nil])
        let toggles = PriceAlertToggles(send: { _ in await replies.next() })
        toggles.stateChanged(favorites: [favorite(usdc, isEnabled: false)])
        // The phone confirmed "on" and no state shows it yet, then turning it off fails.
        await toggles.set(usdc, to: true)?.value
        await toggles.set(usdc, to: false)?.value

        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))
        XCTAssertEqual(toggles.failureCount, 1)
    }

    func testASecondToggleForAnAssetInFlightIsIgnored() async {
        let phone = FakePhone(reply: done)
        let toggles = makeToggles(phone)

        let first = toggles.set(usdc, to: true)
        XCTAssertNil(toggles.set(usdc, to: false))
        await first?.value

        let sent = await phone.sent
        XCTAssertEqual(sent, [WatchAction.setPriceAlert(assetId: usdc, isEnabled: true).json])
        XCTAssertTrue(toggles.isEnabled(favorite(usdc, isEnabled: false)))
    }

    func testTogglesForDifferentAssetsGoOutTogether() async {
        let phone = FakePhone(reply: done)
        let toggles = makeToggles(phone)

        let first = toggles.set(usdc, to: true)
        let second = toggles.set(algo, to: true)
        XCTAssertNotNil(second)
        await first?.value
        await second?.value

        let sent = await phone.sent
        XCTAssertEqual(sent.count, 2)
    }

    func testAFailedToggleCanBeTriedAgain() async {
        let toggles = makeToggles(FakePhone(reply: nil))
        await toggles.set(usdc, to: true)?.value

        XCTAssertNotNil(toggles.set(usdc, to: true))
    }

    func testAnAssetWhoseValueIsOnlyHeldCanBeToggledBack() async {
        let phone = FakePhone(reply: done)
        let toggles = makeToggles(phone)
        await toggles.set(usdc, to: true)?.value

        await toggles.set(usdc, to: false)?.value

        XCTAssertFalse(toggles.isEnabled(favorite(usdc, isEnabled: false)))
        let sent = await phone.sent
        XCTAssertEqual(
            sent,
            [
                WatchAction.setPriceAlert(assetId: usdc, isEnabled: true).json,
                WatchAction.setPriceAlert(assetId: usdc, isEnabled: false).json,
            ]
        )
    }
}
