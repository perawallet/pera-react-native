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
import SwiftUI
import UserNotifications

/// A multisig sign request. The push only names the shared account, so the request
/// comes from the watch's state, matched again on every new state; the summary follows the
/// latest match, while Approve stays pinned to what was first shown.
final class SignRequestNotificationController: WKUserNotificationHostingController<SignRequestNotificationView> {
    private let content = SignRequestNotificationContent()
    private let model = WatchModel.shared
    private var notificationId = ""
    private var payload: [String: String] = [:]
    private var receivedAt = Date()
    private var hasPasscode = false
    // Held here as well as in the model: the delegate takes the model's copy on a tap, and
    // a state landing after that must not start a fresh, unfrozen pin.
    private var pin: SignRequestNotification.Pin?
    /// Nil until the first match, so that one always replaces whatever actions the system had.
    private var buttons: [SignRequestNotification.Button]?
    private var stateObservation: AnyCancellable?

    override var body: SignRequestNotificationView {
        SignRequestNotificationView(content: content)
    }

    override func didReceive(_ notification: UNNotification) {
        let request = notification.request
        notificationId = request.identifier
        payload = SignRequestNotification.payload(of: request.content.userInfo)
        receivedAt = notification.date
        content.title = request.content.title
        content.message = request.content.body
        hasPasscode = PasscodeGate.hasPasscode()

        // The publisher hands over the current state at once, so this is also the first
        // match. It fires before `model.state` changes, so only its value is read.
        stateObservation = model.$state.sink { [weak self] state in
            self?.match(state)
        }
        // The push can beat the phone's state to its request, and a match may then be another
        // recent request, so this is sent either way. The phone sends the refreshed
        // state after replying, so the observation re-matches, not the reply. Unthrottled:
        // one per notification, and the app's last refresh may predate this request.
        let link = model.link
        Task { _ = await link.send(WatchAction.refresh.json) }
    }

    private func match(_ state: WatchState?) {
        let display = SignRequestNotification.display(
            pin: pin, state: state, userInfo: payload, receivedAt: receivedAt, hasPasscode: hasPasscode
        )
        pin = display.pin
        model.notificationPins[notificationId] = display.pin

        if let request = display.request, let availability = display.availability {
            content.match = SignRequestMatch(
                request: request, availability: availability, strings: state?.strings ?? [:], locale: state?.locale
            )
        } else {
            content.match = nil
        }

        let next = display.buttons
        guard next != buttons else { return }
        buttons = next
        // Set again after didReceive returns when a later state brings the match. If watchOS
        // ignores that, the refreshed summary still shows and a tap opens the detail.
        notificationActions = next.map(Self.notificationAction)
    }

    private static func notificationAction(_ button: SignRequestNotification.Button) -> UNNotificationAction {
        var options: UNNotificationActionOptions = []
        if button.action.opensApp { options.insert(.foreground) }
        if button.action.requiresAuthentication { options.insert(.authenticationRequired) }
        if button.action.isDestructive { options.insert(.destructive) }
        return UNNotificationAction(identifier: button.action.rawValue, title: button.title, options: options)
    }
}

struct SignRequestMatch: Equatable {
    let request: WatchState.Request
    let availability: ApprovalAvailability
    let strings: [String: String]
    let locale: String?
}

@MainActor
final class SignRequestNotificationContent: ObservableObject {
    @Published var title = ""
    @Published var message = ""
    /// Nil shows the push's own title and body: nothing matched, or privacy mode.
    @Published var match: SignRequestMatch?
}

struct SignRequestNotificationView: View {
    @ObservedObject var content: SignRequestNotificationContent

    var body: some View {
        if let match = content.match {
            summary(match)
                .watchEnvironment(locale: match.locale)
        } else {
            NotificationTextView(title: content.title, message: content.message)
        }
    }

    private func summary(_ match: SignRequestMatch) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            NotificationHeader(title: content.title.isEmpty ? match.request.title : content.title)
            if let amount = match.request.amount {
                Text(amount)
                    .font(WatchFont.bold(22))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(2)
                    .minimumScaleFactor(0.5)
                    .sensitive()
            }
            if let approval = match.request.approval {
                DetailLine(label: text("from", match), value: approval.fromName, address: approval.fromAddress)
                DetailLine(
                    label: text("to", match), value: approval.toName ?? approval.toAddress, address: approval.toAddress
                )
                // The digest Approve sends covers the fee, so it is shown too.
                DetailLine(label: text("fee", match), value: approval.fee, address: nil)
            } else if !content.message.isEmpty {
                NotificationBody(text: content.message)
            }
            switch match.availability {
            case .approve:
                EmptyView()
            case .reviewOnPhone:
                Notice(systemImage: "iphone", text: text("reviewOnPhone", match))
            case .readOnly:
                Notice(systemImage: "lock.fill", text: text("readOnly", match))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func text(_ key: String, _ match: SignRequestMatch) -> String {
        match.strings[key] ?? ""
    }
}

#if DEBUG
#Preview("Approvable") {
    let content = SignRequestNotificationContent()
    let state = WatchState.fixture()
    content.title = "New signature request"
    content.match = state.requests?.first.map {
        SignRequestMatch(request: $0, availability: .approve, strings: state.strings ?? [:], locale: state.locale)
    }
    return SignRequestNotificationView(content: content)
}

#Preview("No match") {
    let content = SignRequestNotificationContent()
    content.title = "New signature request"
    content.message = "Team Treasury needs your signature."
    return SignRequestNotificationView(content: content)
}
#endif
