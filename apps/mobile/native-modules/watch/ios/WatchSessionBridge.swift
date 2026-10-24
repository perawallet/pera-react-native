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

// Wire format, shared with the watch app:
//   application context  ["state": <WatchState JSON>, or "" once cleared]
//   watch -> phone       ["action": <WatchAction JSON>], answered with ["result": <reply JSON>]
//                        ["missingFiles": [key]], handled here, answered with an empty reply; also
//                        queued with transferUserInfo while the phone is unreachable
//   transferFile         metadata ["key", "kind": "qr" | "nft", "fingerprint"]
private let stateKey = "state"
private let actionKey = "action"
private let missingFilesKey = "missingFiles"
private let ledgerStorageKey = "pera.watch.sentFiles"
private let folderName = "pera-watch"
private let maxImageBytes = 10 * 1024 * 1024
private let downloadTimeout: TimeInterval = 15
// The phone answers the watch "open the phone" `replyTimeout` after an action
// arrives. JS counts its `jsOutcomeWait` (WATCH_ACTION_TIMEOUT_MS in
// useWatchActionHandler.ts) from the arrival stamp the event carries, so its own
// answer lands first and nothing is signed after the watch gave up. An action held
// for JS longer than `maxHeldActionAge` is dropped and answered on the spot rather
// than handed over with most of its budget gone.
private let replyTimeout: TimeInterval = 20
private let jsOutcomeWait: TimeInterval = 15
private let replyMargin: TimeInterval = 2
private let maxHeldActionAge = replyTimeout - jsOutcomeWait - replyMargin

/// Owns `WCSession.default`. Kept free of ExpoModulesCore: the module attaches a
/// closure for actions, and everything WatchConnectivity-shaped stays here.
final class WatchSessionBridge: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchSessionBridge()

    /// One kind of file the watch holds, with the items currently wanted of it.
    private final class Channel {
        let kind: String
        let fileExtension: String
        let wanted = WantedTransfers()

        init(kind: String, fileExtension: String) {
            self.kind = kind
            self.fileExtension = fileExtension
        }
    }

    private let stateLock = NSLock()
    // Held across the check-then-send of a file and across a clear, so a file is
    // either fully sent before a clear (and cancelled by it) or not sent at all.
    private let transferLock = NSLock()
    private var didRequestActivation = false
    private var latestState: String?

    private let qrCodes = Channel(kind: "qr", fileExtension: "png")
    private let images = Channel(kind: "nft", fileExtension: "jpg")
    private let ledger = TransferLedger(defaults: .standard, storageKey: ledgerStorageKey)
    private let pendingReplies: PendingReplies
    private let actionInbox: ActionInbox

    private override init() {
        let pendingReplies = PendingReplies(timeout: replyTimeout) { delay, work in
            DispatchQueue.global().asyncAfter(deadline: .now() + delay, execute: work)
        }
        self.pendingReplies = pendingReplies
        actionInbox = ActionInbox(maxAge: maxHeldActionAge, onDrop: { actionId in
            pendingReplies.resolve(id: actionId, body: PendingReplies.timeoutBody)
        })
        super.init()
    }

    private static var folder: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(folderName, isDirectory: true)
    }

    func attachActionHandler(owner: AnyObject, _ handler: @escaping ActionInbox.Handler) {
        actionInbox.attach(owner: owner, handler: handler)
    }

    func detachActionHandler(owner: AnyObject) {
        actionInbox.detach(owner: owner)
    }

    func activate() {
        guard WCSession.isSupported() else { return }
        let isFirst = stateLock.withLock { () -> Bool in
            let wasRequested = didRequestActivation
            didRequestActivation = true
            return !wasRequested
        }
        guard isFirst else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    // Files can only be handed over once the session is active and a watch app is there to take them.
    private var canDeliver: Bool {
        guard WCSession.isSupported() else { return false }
        let session = WCSession.default
        return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
    }

    func pushState(_ json: String) {
        stateLock.withLock { latestState = json }
        sendState()
    }

    func clearState() {
        stateLock.withLock { latestState = "" }
        let inFlight = transferLock.withLock { () -> [WCSessionFileTransfer] in
            // Emptied first: a render or download that is still running must find nothing wanted.
            qrCodes.wanted.clear()
            images.wanted.clear()
            // The watch prunes its files when the state clears; forgetting what was sent
            // makes a later sync send them again instead of assuming they are still there.
            ledger.forgetAll()
            return WCSession.isSupported() ? WCSession.default.outstandingFileTransfers : []
        }
        inFlight.forEach { $0.cancel() }
        sendState()
    }

    private func sendState() {
        guard let json = stateLock.withLock({ latestState }), canDeliver else { return }
        // A best-effort mirror: the next push, activation or watch-state change sends the latest again.
        try? WCSession.default.updateApplicationContext([stateKey: json])
    }

    func syncQrCodes(_ items: [[String: String]]) {
        let requests = Self.requests(from: items, valueKey: "payload", fingerprint: QrRenderer.fingerprint(of:))
        qrCodes.wanted.replace(with: requests)
        sendQrCodes(requests)
    }

    func syncImages(_ items: [[String: String]]) async {
        let requests = Self.requests(from: items, valueKey: "url", fingerprint: { $0 })
        images.wanted.replace(with: requests)
        await sendImages(requests)
    }

    private func sendQrCodes(_ requests: [TransferRequest]) {
        guard canDeliver else { return }
        let pending = Set(ledger.pending(requests.map(\.item)).map(\.key))
        for request in requests where pending.contains(request.item.key) {
            guard let png = QrRenderer.png(for: request.value) else { continue }
            transfer(request.item, in: qrCodes, data: png)
        }
    }

    private func sendImages(_ requests: [TransferRequest]) async {
        // Not paired with an installed watch app: don't spend downloads on files nobody can take.
        guard canDeliver else { return }
        let pending = Set(ledger.pending(requests.map(\.item)).map(\.key))
        for request in requests where pending.contains(request.item.key) {
            guard let url = URL(string: request.value), url.scheme == "https",
                  let data = await Self.download(url),
                  let jpeg = ImageDownsampler.jpeg(from: data)
            else { continue }
            transfer(request.item, in: images, data: jpeg)
        }
    }

    private func transfer(_ item: TransferItem, in channel: Channel, data: Data) {
        transferLock.withLock {
            // Rechecked: a render or download takes a while, and the session, the wanted
            // list or the ledger can change, or a concurrent sync can win, meanwhile.
            guard canDeliver, channel.wanted.contains(item), !ledger.pending([item]).isEmpty else { return }
            let file = Self.folder.appendingPathComponent("\(UUID().uuidString).\(channel.fileExtension)")
            do {
                try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
                try data.write(to: file, options: .atomic)
            } catch {
                return
            }
            // Marked first: a failure reported later forgets the key, and must find it marked.
            ledger.markSent(item)
            WCSession.default.transferFile(
                file, metadata: ["key": item.key, "kind": channel.kind, "fingerprint": item.fingerprint])
        }
    }

    private func resendFiles() {
        sendQrCodes(qrCodes.wanted.requests)
        let imageRequests = images.wanted.requests
        Task { await sendImages(imageRequests) }
    }

    private static func requests(
        from items: [[String: String]], valueKey: String, fingerprint: (String) -> String
    ) -> [TransferRequest] {
        var seen = Set<String>()
        return items.compactMap { item in
            guard let key = item["key"], !key.isEmpty,
                  let value = item[valueKey], !value.isEmpty,
                  seen.insert(key).inserted
            else { return nil }
            return TransferRequest(item: TransferItem(key: key, fingerprint: fingerprint(value)), value: value)
        }
    }

    // NFT metadata URLs are untrusted: cap the size before decoding anything.
    private static func download(_ url: URL) async -> Data? {
        var request = URLRequest(url: url)
        request.timeoutInterval = downloadTimeout
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              data.count <= maxImageBytes
        else { return nil }
        return data
    }

    func respond(actionId: String, body: String) {
        // False means the id already timed out; the watch has its answer.
        pendingReplies.resolve(id: actionId, body: body)
    }

    private func handle(_ message: [String: Any], reply: (([String: Any]) -> Void)?) {
        if let keys = message[missingFilesKey] as? [String] {
            forgetUnlessInFlight(keys)
            resendFiles()
            reply?([:])
        } else if let body = message[actionKey] as? String, let reply {
            let actionId = UUID().uuidString
            // Stamped on arrival, the moment `replyTimeout` starts counting, so JS's
            // budget can't outlast it however late JS first sees the action.
            let receivedAt = Date()
            // Registered before the event goes out, so a fast answer finds it.
            pendingReplies.add(id: actionId, reply: reply)
            actionInbox.receive(id: actionId, body: body, receivedAt: receivedAt)
        } else {
            reply?([:])
        }
    }

    // A file still on its way to the watch is not forgotten: sending it again would cross twice.
    // Under the transfer lock, so a transfer between its ledger mark and transferFile can't be missed.
    private func forgetUnlessInFlight(_ keys: [String]) {
        transferLock.withLock {
            let outstanding = WCSession.isSupported() ? WCSession.default.outstandingFileTransfers : []
            let inFlight = Set(outstanding.compactMap { $0.file.metadata?["key"] as? String })
            ledger.forget(keys: keys.filter { !inFlight.contains($0) })
        }
    }

    func session(
        _ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?
    ) {
        guard activationState == .activated else { return }
        sendState()
        resendFiles()
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    // The user switched to another paired watch; the session must be reactivated to talk to it.
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    // The watch app was installed or removed, so what was skipped or sent may no longer hold.
    func sessionWatchStateDidChange(_ session: WCSession) {
        sendState()
        resendFiles()
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        handle(message, reply: nil)
    }

    // Missing-files reports the watch queued while the phone was out of reach.
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        handle(userInfo, reply: nil)
    }

    func session(
        _ session: WCSession, didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        handle(message, reply: replyHandler)
    }

    func session(_ session: WCSession, didFinish fileTransfer: WCSessionFileTransfer, error: Error?) {
        try? FileManager.default.removeItem(at: fileTransfer.file.fileURL)
        // The system doesn't retry a failed transfer; forgetting the key lets the next sync send it again.
        // Under the transfer lock so it can't land between a transfer's ledger check and its mark.
        if error != nil, let key = fileTransfer.file.metadata?["key"] as? String {
            transferLock.withLock { ledger.forget(keys: [key]) }
        }
    }
}
