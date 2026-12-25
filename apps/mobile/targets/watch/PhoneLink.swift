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
import WatchConnectivity

// Wire format: apps/mobile/native-modules/watch/ios/WatchSessionBridge.swift is the source of truth.
private let stateKey = "state"
private let actionKey = "action"
private let resultKey = "result"
private let missingFilesKey = "missingFiles"
private let fileKeyKey = "key"

/// Owns `WCSession.default` on the watch. WatchConnectivity calls the delegate on
/// a background queue; the callbacks below are delivered on the main actor.
@MainActor
final class PhoneLink: NSObject, WCSessionDelegate {
    /// Where the files the phone sends are kept, one per key.
    nonisolated static let filesRoot = FileManager.default
        .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("files", isDirectory: true)

    /// The raw state JSON; `""` means the phone cleared it.
    var onState: (String) -> Void = { _ in }
    /// A file was stored under this key.
    var onFile: (String) -> Void = { _ in }
    /// The phone became reachable, or already was when the session activated.
    var onReachable: () -> Void = {}

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// The phone's `result` for an action, or nil when the phone can't be reached
    /// or the message fails.
    // Nonisolated so the handlers aren't main-actor closures: WatchConnectivity
    // calls them on its own queue.
    nonisolated func send(_ actionJSON: String) async -> String? {
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { return nil }
        return await withCheckedContinuation { continuation in
            let resume = ResumeOnce(continuation)
            session.sendMessage(
                [actionKey: actionJSON],
                replyHandler: { reply in resume(reply[resultKey] as? String) },
                errorHandler: { _ in resume(nil) }
            )
        }
    }

    /// Asks the phone to send these files again: now if it is reachable, otherwise
    /// queued until it is.
    nonisolated func reportMissing(_ keys: [String]) {
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        // Every report the phone receives makes it resend, and the newest state's report
        // already names every key still missing, so an older queued one is dropped.
        Self.cancelQueuedReports(on: session)
        guard !keys.isEmpty else { return }
        guard session.isReachable else {
            session.transferUserInfo([missingFilesKey: keys])
            return
        }
        session.sendMessage([missingFilesKey: keys], replyHandler: nil) { _ in
            let session = WCSession.default
            // A report queued meanwhile came from a newer state and replaces this one.
            guard !session.outstandingUserInfoTransfers.contains(where: Self.isReport) else { return }
            session.transferUserInfo([missingFilesKey: keys])
        }
    }

    private nonisolated static func cancelQueuedReports(on session: WCSession) {
        session.outstandingUserInfoTransfers.filter(isReport).forEach { $0.cancel() }
    }

    private nonisolated static func isReport(_ transfer: WCSessionUserInfoTransfer) -> Bool {
        transfer.userInfo[missingFilesKey] != nil
    }

    nonisolated func session(
        _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?
    ) {
        guard activationState == .activated else { return }
        if let json = session.receivedApplicationContext[stateKey] as? String {
            deliverState(json)
        }
        // No reachability change follows when the phone is reachable from the start.
        if session.isReachable {
            onMain { self.onReachable() }
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        guard session.isReachable else { return }
        onMain { self.onReachable() }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let json = applicationContext[stateKey] as? String else { return }
        deliverState(json)
    }

    nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
        guard let key = file.metadata?[fileKeyKey] as? String else { return }
        // Moved before returning: WatchConnectivity deletes the file once this callback ends.
        do {
            try FileStore(root: Self.filesRoot).save(from: file.fileURL, key: key)
        } catch {
            return
        }
        onMain { self.onFile(key) }
    }

    private nonisolated func deliverState(_ json: String) {
        onMain { self.onState(json) }
    }

    // One FIFO queue rather than a Task each: an older state must never land after a newer one.
    private nonisolated func onMain(_ work: @escaping @MainActor @Sendable () -> Void) {
        DispatchQueue.main.async { MainActor.assumeIsolated(work) }
    }
}

/// Resumes a continuation at most once. WatchConnectivity is expected to call
/// only one of a message's handlers, and a second resume would crash the app.
private final class ResumeOnce: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<String?, Never>?

    init(_ continuation: CheckedContinuation<String?, Never>) {
        self.continuation = continuation
    }

    func callAsFunction(_ value: String?) {
        let pending = lock.withLock { () -> CheckedContinuation<String?, Never>? in
            defer { continuation = nil }
            return continuation
        }
        pending?.resume(returning: value)
    }
}
