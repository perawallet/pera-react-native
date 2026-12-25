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

/// Holds the watch's reply handlers until JS answers. WatchConnectivity gives a
/// handler one shot, and the watch keeps waiting on it, so an unanswered action
/// must still be answered: a timeout replies "open the phone".
final class PendingReplies {
    static let timeoutBody = #"{"outcome":"openPhone"}"#

    private let timeout: TimeInterval
    private let schedule: (TimeInterval, @escaping () -> Void) -> Void
    private let lock = NSLock()
    private var replies: [String: ([String: Any]) -> Void] = [:]

    init(timeout: TimeInterval, schedule: @escaping (TimeInterval, @escaping () -> Void) -> Void) {
        self.timeout = timeout
        self.schedule = schedule
    }

    func add(id: String, reply: @escaping ([String: Any]) -> Void) {
        lock.withLock { replies[id] = reply }
        schedule(timeout) { [weak self] in
            self?.resolve(id: id, body: Self.timeoutBody)
        }
    }

    /// False when the id already timed out or was answered.
    @discardableResult
    func resolve(id: String, body: String) -> Bool {
        guard let reply = lock.withLock({ replies.removeValue(forKey: id) }) else { return false }
        reply(["result": body])
        return true
    }
}

/// Hands watch actions to JS. A message from the watch can wake the app before
/// the JS bundle has subscribed, and the event bus drops what nobody listens to,
/// so actions wait here until a handler attaches.
final class ActionInbox {
    /// `receivedAt` is when the action reached the phone, so JS counts its budget from there.
    typealias Handler = (_ actionId: String, _ body: String, _ receivedAt: Date) -> Void

    private struct Entry {
        let actionId: String
        let body: String
        let receivedAt: Date
    }

    private let maxAge: TimeInterval
    private let now: () -> Date
    private let onDrop: (_ actionId: String) -> Void
    private let lock = NSLock()
    private var handler: Handler?
    private var owner: ObjectIdentifier?
    private var held: [Entry] = []

    /// An action held longer than `maxAge` is dropped, never delivered late: JS
    /// would act on it after the watch was already told to open the phone.
    /// `onDrop` gets each dropped id, so the watch hears an answer then rather
    /// than at its reply timeout.
    init(
        maxAge: TimeInterval,
        now: @escaping () -> Date = Date.init,
        onDrop: @escaping (_ actionId: String) -> Void = { _ in }
    ) {
        self.maxAge = maxAge
        self.now = now
        self.onDrop = onDrop
    }

    func receive(id: String, body: String, receivedAt: Date) {
        let (current, dropped) = lock.withLock { () -> (Handler?, [String]) in
            guard handler == nil else { return (handler, []) }
            let dropped = dropStale()
            held.append(Entry(actionId: id, body: body, receivedAt: receivedAt))
            return (nil, dropped)
        }
        dropped.forEach(onDrop)
        current?(id, body, receivedAt)
    }

    func attach(owner: AnyObject, handler: @escaping Handler) {
        let (flushed, dropped) = lock.withLock { () -> ([Entry], [String]) in
            let dropped = dropStale()
            self.handler = handler
            self.owner = ObjectIdentifier(owner)
            defer { held = [] }
            return (held, dropped)
        }
        dropped.forEach(onDrop)
        flushed.forEach { handler($0.actionId, $0.body, $0.receivedAt) }
    }

    /// Ignored unless `owner` is the one that attached: after a JS reload the
    /// old module can stop observing once the new one has already attached.
    func detach(owner: AnyObject) {
        lock.withLock {
            guard self.owner == ObjectIdentifier(owner) else { return }
            handler = nil
            self.owner = nil
        }
    }

    /// Call with the lock held; returns the dropped ids for `onDrop`, which runs outside it.
    private func dropStale() -> [String] {
        let cutoff = now().addingTimeInterval(-maxAge)
        let stale = held.filter { $0.receivedAt < cutoff }.map(\.actionId)
        held.removeAll { $0.receivedAt < cutoff }
        return stale
    }
}
