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

// Foundation-only: the WatchCore package compiles this file for its unit tests.

/// At most one refresh every 10 s, so raising and lowering the wrist doesn't flood
/// the phone.
struct RefreshThrottle {
    static let interval: Duration = .seconds(10)

    private var lastClaim: ContinuousClock.Instant?

    /// True when a refresh may go out now, which also starts the next interval.
    // ContinuousClock, not systemUptime: uptime stops while the watch sleeps, which
    // would stretch the interval across every sleep.
    mutating func claim(at now: ContinuousClock.Instant) -> Bool {
        if let lastClaim, now - lastClaim < Self.interval { return false }
        lastClaim = now
        return true
    }

    /// For a refresh that never reached the phone. A newer claim keeps its slot.
    mutating func giveBack(claimedAt instant: ContinuousClock.Instant) {
        if lastClaim == instant { lastClaim = nil }
    }
}

/// Sends `.refresh` through the throttle. The phone answers with a new state, so
/// the reply only says whether it was reached.
@MainActor
final class PhoneRefresher {
    typealias Send = @Sendable (String) async -> String?

    private var throttle = RefreshThrottle()
    private let send: Send
    private let now: () -> ContinuousClock.Instant

    init(send: @escaping Send, now: @escaping () -> ContinuousClock.Instant = { .now }) {
        self.send = send
        self.now = now
    }

    @discardableResult
    func refresh() -> Task<Void, Never>? {
        let claimedAt = now()
        guard throttle.claim(at: claimedAt) else { return nil }
        let send = self.send
        return Task {
            // Not reached (session not yet active, phone out of range): the next
            // chance, such as the phone becoming reachable, must not wait out the interval.
            if await send(WatchAction.refresh.json) == nil {
                throttle.giveBack(claimedAt: claimedAt)
            }
        }
    }
}
