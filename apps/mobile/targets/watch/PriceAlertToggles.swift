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
import Combine
import Foundation

// No UI frameworks: the WatchCore package compiles this file for its unit tests.

/// Switches a favorite's price alert through the phone. It outlives the Favorites
/// page, so swiping away mid-send neither sends twice nor loses the answer.
///
/// The bell shows the value just asked for while the phone works on it. Only a
/// `done` keeps it; any other answer puts back what the bell showed before.
@MainActor
final class PriceAlertToggles: ObservableObject {
    typealias Send = @Sendable (String) async -> String?

    /// How long a value the phone confirmed is held against states that still say
    /// otherwise, so a state that never agrees can't pin the bell forever.
    static let confirmationWindow: Duration = .seconds(60)

    private enum Phase: Equatable {
        case sending
        case confirmed(at: ContinuousClock.Instant)
    }

    private struct Choice {
        let isEnabled: Bool
        var phase: Phase
    }

    @Published private var choices: [String: Choice] = [:]
    /// Counts the toggles the phone didn't complete, so the view can play the
    /// failure haptic without knowing about outcomes.
    @Published private(set) var failureCount = 0
    /// The alert value per asset in the latest state.
    private var known: [String: Bool] = [:]
    private let send: Send
    private let now: () -> ContinuousClock.Instant

    init(send: @escaping Send, now: @escaping () -> ContinuousClock.Instant = { .now }) {
        self.send = send
        self.now = now
    }

    /// What the bell shows: the value asked for while it is unconfirmed, else the state's.
    func isEnabled(_ favorite: WatchState.Favorite) -> Bool {
        choice(for: favorite.assetId)?.isEnabled ?? favorite.isPriceAlertEnabled
    }

    func isSending(_ assetId: String) -> Bool {
        choice(for: assetId)?.phase == .sending
    }

    /// Nil when this asset already has a toggle in flight.
    @discardableResult
    func set(_ assetId: String, to isEnabled: Bool) -> Task<Void, Never>? {
        guard !isSending(assetId) else { return nil }
        // A value still held from an earlier `done` is what a failure goes back to.
        let previous = choice(for: assetId)
        choices[assetId] = Choice(isEnabled: isEnabled, phase: .sending)
        let json = WatchAction.setPriceAlert(assetId: assetId, isEnabled: isEnabled).json
        let send = self.send
        return Task {
            let outcome = WatchOutcome.decode(await send(json))
            settle(assetId, isEnabled: isEnabled, outcome: outcome, previous: previous)
        }
    }

    /// A confirmed value goes once a state agrees with it or no longer lists the
    /// asset; a toggle still in flight is left to its answer.
    func stateChanged(favorites: [WatchState.Favorite]) {
        known = Dictionary(favorites.map { ($0.assetId, $0.isPriceAlertEnabled) }) { _, latest in latest }
        choices = choices.filter { assetId, choice in
            guard case .confirmed = choice.phase else { return true }
            return choiceIsPending(choice, for: assetId)
        }
    }

    private func choice(for assetId: String) -> Choice? {
        guard let choice = choices[assetId] else { return nil }
        return choiceIsPending(choice, for: assetId) ? choice : nil
    }

    // A sending choice is always pending; a confirmed one is until the state catches
    // up or the window closes.
    private func choiceIsPending(_ choice: Choice, for assetId: String) -> Bool {
        guard case let .confirmed(at) = choice.phase else { return true }
        guard let stateValue = known[assetId] else { return false }
        return stateValue != choice.isEnabled && now() - at < Self.confirmationWindow
    }

    private func settle(_ assetId: String, isEnabled: Bool, outcome: WatchOutcome, previous: Choice?) {
        guard outcome == .done else {
            choices[assetId] = previous
            failureCount += 1
            return
        }
        let confirmed = Choice(isEnabled: isEnabled, phase: .confirmed(at: now()))
        // The state that carries the new value may have landed while the phone worked.
        choices[assetId] = choiceIsPending(confirmed, for: assetId) ? confirmed : nil
    }
}
