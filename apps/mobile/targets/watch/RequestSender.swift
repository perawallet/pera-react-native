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

/// Where the detail screen is with one request.
enum RequestPhase: Equatable {
    case idle
    case sending
    case finished(OutcomeMessage)

    /// How long the detail stays before going back to the list; nil keeps it open.
    func returnDelay(isLive: Bool) -> Duration? {
        switch self {
        case .sending:
            nil
        case .idle:
            isLive ? nil : .zero
        case let .finished(message):
            message.isSuccess || !isLive ? .seconds(2) : nil
        }
    }

    /// Approve and Reject: never while sending, never for a settled request, and
    /// never for one the latest state no longer holds.
    func showsButtons(isLive: Bool) -> Bool {
        guard isLive else { return false }
        switch self {
        case .idle: return true
        case .sending: return false
        case let .finished(message): return !message.isSuccess
        }
    }

    /// The digest the phone just called `changed` can't succeed until a new state
    /// replaces it.
    var allowsApprove: Bool { self != .finished(.changed) }
}

/// Approves and rejects, by request id. It outlives the detail screen, so leaving
/// and reopening that screen mid-send neither sends twice nor loses the answer.
@MainActor
final class RequestSender: ObservableObject {
    typealias Send = @Sendable (String) async -> String?

    /// How long a settled answer hides the buttons when the phone's state never
    /// drops the request.
    static let settledLifetime: Duration = .seconds(60)

    private struct Answer: Equatable {
        let message: OutcomeMessage
        let receivedAt: ContinuousClock.Instant
    }

    @Published private var inFlight: Set<String> = []
    @Published private var answers: [String: Answer] = [:]
    /// Ids whose current answer has had its haptic and announcement.
    private var announced: Set<String> = []
    private var liveIds: Set<String> = []
    private var openIds: Set<String> = []
    private let send: Send
    private let now: () -> ContinuousClock.Instant

    init(send: @escaping Send, now: @escaping () -> ContinuousClock.Instant = { .now }) {
        self.send = send
        self.now = now
    }

    func phase(for requestId: String) -> RequestPhase {
        if inFlight.contains(requestId) { return .sending }
        guard let answer = answers[requestId], !isExpired(answer) else { return .idle }
        return .finished(answer.message)
    }

    /// True once per answer, so reopening the screen doesn't replay its haptic and
    /// VoiceOver announcement.
    func claimAnnouncement(for requestId: String) -> Bool {
        guard case .finished = phase(for: requestId), !announced.contains(requestId) else { return false }
        announced.insert(requestId)
        return true
    }

    @discardableResult
    func approve(_ requestId: String, digest: String) -> Task<Void, Never>? {
        Self.discardingAnswer(approveReturningAnswer(requestId, digest: digest))
    }

    @discardableResult
    func reject(_ requestId: String) -> Task<Void, Never>? {
        Self.discardingAnswer(rejectReturningAnswer(requestId))
    }

    /// For a notification's button, which reports the answer with no screen to read it
    /// from: the phone's answer even when the next state has already dropped the request.
    /// Nil when nothing was sent, under the same rules as `approve`.
    func approveReturningAnswer(_ requestId: String, digest: String) -> Task<OutcomeMessage, Never>? {
        start(.approve(requestId: requestId, digest: digest), for: requestId, afterApprove: true)
    }

    func rejectReturningAnswer(_ requestId: String) -> Task<OutcomeMessage, Never>? {
        start(.reject(requestId: requestId), for: requestId, afterApprove: false)
    }

    /// The ids in the latest state. A settled answer stays until its request leaves
    /// the state or `settledLifetime` passes, so the buttons can't come back before
    /// the phone drops the row.
    func stateChanged(requestIds: Set<String>) {
        liveIds = requestIds
        answers = answers.filter { id, answer in
            (requestIds.contains(id) || openIds.contains(id)) && !isExpired(answer)
        }
        announced.formIntersection(answers.keys)
    }

    func opened(_ requestId: String) {
        openIds.insert(requestId)
    }

    /// An answer that arrived while the user was away is still shown when they come
    /// back; once seen, a failed one is dropped so the request reads fresh next time.
    func closed(_ requestId: String) {
        openIds.remove(requestId)
        guard let answer = answers[requestId] else { return }
        if !answer.message.isSuccess || !liveIds.contains(requestId) || isExpired(answer) {
            setAnswer(nil, for: requestId)
        }
    }

    /// For a request whose digest changed: a failed answer to the old one no longer applies.
    func dismissFailure(for requestId: String) {
        if answers[requestId]?.message.isSuccess == false {
            setAnswer(nil, for: requestId)
        }
    }

    private func start(
        _ action: WatchAction, for requestId: String, afterApprove: Bool
    ) -> Task<OutcomeMessage, Never>? {
        // One answer per request: this drops a hold and a VoiceOver confirmation
        // landing together, a reject during an approve, and anything once settled.
        switch phase(for: requestId) {
        case .sending:
            return nil
        case let .finished(message) where message.isSuccess:
            return nil
        default:
            break
        }
        inFlight.insert(requestId)
        setAnswer(nil, for: requestId)
        let json = action.json
        let send = self.send
        return Task {
            let reply = await send(json)
            inFlight.remove(requestId)
            // Read against the action sent: whether this settles the request depends on it.
            let message = OutcomeMessage(WatchOutcome.decode(reply), afterApprove: afterApprove)
            if liveIds.contains(requestId) || openIds.contains(requestId) {
                setAnswer(Answer(message: message, receivedAt: now()), for: requestId)
            }
            return message
        }
    }

    private static func discardingAnswer(_ task: Task<OutcomeMessage, Never>?) -> Task<Void, Never>? {
        task.map { task in Task { _ = await task.value } }
    }

    private func setAnswer(_ answer: Answer?, for requestId: String) {
        answers[requestId] = answer
        announced.remove(requestId)
    }

    // Only a settled answer expires: it is the one that hides the buttons.
    private func isExpired(_ answer: Answer) -> Bool {
        answer.message.isSuccess && now() - answer.receivedAt >= Self.settledLifetime
    }
}

extension WatchState.Request {
    /// What privacy mode lets the watch keep: the title and the time.
    var withoutDetails: WatchState.Request {
        WatchState.Request(
            id: id,
            source: source,
            createdAt: createdAt,
            title: title,
            accountName: nil,
            dappName: nil,
            sharedAccountAddress: nil,
            amount: nil,
            approval: nil
        )
    }
}
