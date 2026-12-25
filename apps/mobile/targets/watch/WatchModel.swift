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
import SwiftUI
import UIKit

private let persistedStateKey = "pera.watch.state"

/// The latest state from the phone and the files it refers to. The state is
/// persisted, so the watch shows the last known data before the phone answers.
@MainActor
final class WatchModel: ObservableObject {
    /// The app, its notification scenes and its notification delegate share one model:
    /// WCSession takes one delegate, and a notification's button must not send what the
    /// app is already sending.
    static let shared = WatchModel()

    @Published private(set) var state: WatchState?
    /// A request a notification tap asked to show; RootView opens its detail and clears it.
    @Published var selectedRequestId: String?
    /// What each sign-request notification's buttons may act on, by notification id.
    var notificationPins: [String: SignRequestNotification.Pin] = [:]

    // WCSession holds its delegate weakly, so this property is what keeps the link alive.
    let link: PhoneLink
    let requestSender: RequestSender
    let priceAlertToggles: PriceAlertToggles
    private let refresher: PhoneRefresher
    private let files = FileStore(root: PhoneLink.filesRoot)
    private let defaults: UserDefaults
    private var appliedJSON: String?
    private var isCleared = false
    private var images: [String: UIImage] = [:]

    private init(defaults: UserDefaults = .standard) {
        let link = PhoneLink()
        self.link = link
        requestSender = RequestSender { await link.send($0) }
        priceAlertToggles = PriceAlertToggles { await link.send($0) }
        refresher = PhoneRefresher { await link.send($0) }
        self.defaults = defaults
        state = defaults.string(forKey: persistedStateKey).flatMap(WatchState.decode)
        // A clear before a relaunch left nothing persisted; a transfer from before it that
        // lands now must be dropped as it would have been before the relaunch.
        isCleared = state == nil
        trackState(state)
        link.onState = { [weak self] json in self?.apply(json) }
        link.onFile = { [weak self] key in self?.fileArrived(key) }
        link.onReachable = { [weak self] in
            self?.refresh()
            self?.reportMissingFiles()
        }
        link.activate()
    }

    #if DEBUG
    /// Preview data only: shows `state` without talking to a phone.
    init(previewState: WatchState?) {
        let link = PhoneLink()
        self.link = link
        requestSender = RequestSender { await link.send($0) }
        priceAlertToggles = PriceAlertToggles { await link.send($0) }
        refresher = PhoneRefresher { await link.send($0) }
        defaults = UserDefaults()
        state = previewState
        trackState(previewState)
    }
    #endif

    /// Asks the phone for fresh requests, at most once every 10 s.
    func refresh() {
        refresher.refresh()
    }

    /// The image stored under `key`, or nil until the phone has sent it.
    func image(for key: String) -> UIImage? {
        if let cached = images[key] { return cached }
        guard let url = files.url(for: key), let image = UIImage(contentsOfFile: url.path) else { return nil }
        images[key] = image
        return image
    }

    private func apply(_ json: String) {
        // A launch can deliver one context twice (the session's stored copy and its
        // pending callback); one report of missing files is enough.
        guard json != appliedJSON else { return }
        appliedJSON = json
        images.removeAll()

        // Anything unreadable counts as cleared: the last state must not outlive a
        // newer one this build can't read, which may be privacy mode.
        guard let next = WatchState.decode(json) else {
            defaults.removeObject(forKey: persistedStateKey)
            state = nil
            trackState(nil)
            isCleared = true
            files.prune(keeping: [])
            return
        }
        defaults.set(json, forKey: persistedStateKey)
        state = next
        trackState(next)
        isCleared = false

        // Files the state no longer names go; files it names but the watch lacks are
        // asked for again, which also restores them after privacy mode is turned off.
        files.prune(keeping: Set(next.fileKeys))
        reportMissingFiles()
    }

    /// Asks the phone again for files the watch still lacks. Also runs whenever the phone
    /// becomes reachable: a file the phone sent before this app was installed or running
    /// never arrives, and a report queued while unreachable isn't reliably delivered.
    private func reportMissingFiles() {
        guard let state, !isCleared, state.isPrivacyMode != true else { return }
        link.reportMissing(files.missing(state.fileKeys))
    }

    /// Lets the sender and the toggles drop what the latest state has caught up with.
    private func trackState(_ state: WatchState?) {
        requestSender.stateChanged(requestIds: Set((state?.requests ?? []).map(\.id)))
        priceAlertToggles.stateChanged(favorites: state?.favorites ?? [])
    }

    private func fileArrived(_ key: String) {
        // A transfer already under way when the phone cleared its state or turned privacy
        // mode on still lands; it must not stay.
        if isCleared || state?.isPrivacyMode == true {
            files.prune(keeping: [])
            return
        }
        images[key] = nil
        objectWillChange.send()
    }
}

extension WatchState {
    /// A label the phone sent in the app's language; empty if this phone build doesn't send it.
    func text(_ key: String) -> String {
        string(key) ?? ""
    }
}
