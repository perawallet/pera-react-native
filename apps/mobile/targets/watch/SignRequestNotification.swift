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

enum WatchNotificationCategory {
    // Same ids as NotificationCategory in targets/notification-service, which sets them on
    // incoming pushes, and NotificationCategories in native-modules/watch/ios, which
    // registers them on the phone: change all three together.
    static let signRequest = "pera.sign-request"
    static let general = "pera.general"
}

/// The buttons the watch adds to a sign-request notification. The phone registers the
/// category without actions, so they exist only on the watch. The raw value is the
/// action identifier the notification delegate receives.
enum NotificationAction: String, CaseIterable {
    case open = "pera.open"
    case approve = "pera.approve"
    case reject = "pera.reject"

    /// Open lands on the request's detail, where Approve is the 1.5 s hold.
    var opensApp: Bool { self == .open }

    /// Approve and Reject act without opening the app, so the watch must be unlocked first.
    var requiresAuthentication: Bool { self != .open }

    var isDestructive: Bool { self == .reject }
}

enum SignRequestNotification {
    struct Button: Equatable {
        let action: NotificationAction
        let title: String
    }

    /// What a notification's Approve and Reject may act on: the request it showed, and
    /// for Approve the digest it showed, so a tap can't land on something the user never saw.
    struct Pin: Equatable {
        let requestId: String
        /// The digest Approve may send. Nil while the watch can't approve the request, and
        /// for good once its digest changed on screen.
        let digest: String?
        /// The digest changed on screen; Approve then goes through the detail's hold.
        let isFrozen: Bool

        init(requestId: String, digest: String?, isFrozen: Bool) {
            self.requestId = requestId
            self.digest = digest
            self.isFrozen = isFrozen
        }

        init(_ request: WatchState.Request) {
            self.init(requestId: request.id, digest: request.approval?.digest, isFrozen: false)
        }
    }

    struct Display: Equatable {
        /// Nil shows the push's own title and body: nothing matched, or privacy mode.
        let request: WatchState.Request?
        let availability: ApprovalAvailability?
        let pin: Pin?
        let buttons: [Button]
    }

    enum Send: Equatable {
        case approve(requestId: String, digest: String)
        case reject(requestId: String)
    }

    /// What the notification shows, pins and offers for a state. It runs for every new state
    /// while the notification is up, and is the one place that keeps the pin to what is shown.
    static func display(
        pin: Pin?, state: WatchState?, userInfo: [AnyHashable: Any], receivedAt: Date, hasPasscode: Bool
    ) -> Display {
        // Privacy mode shows only the push's text, so nothing may be acted on. The pin is
        // kept, as below, so turning privacy off and on again can't unfreeze it.
        guard state?.isPrivacyMode != true else {
            return Display(request: nil, availability: nil, pin: pin, buttons: [])
        }
        guard let request = ApprovalPolicy.request(
            forNotification: userInfo, receivedAt: receivedAt, in: state
        ) else {
            // Kept, so a request that drops out and returns with another digest is still frozen.
            return Display(request: nil, availability: nil, pin: pin, buttons: [])
        }
        let availability = ApprovalPolicy.availability(for: request, hasPasscode: hasPasscode)
        let next = nextPin(pin, for: request)
        let isPinnedApprovable = availability == .approve
            && next.requestId == request.id
            && next.digest != nil
            && next.digest == request.approval?.digest
        // Open comes first: on a watch with Double Tap a pinch performs a notification's
        // first action, which must neither sign nor decline.
        let actions: [NotificationAction] = isPinnedApprovable ? [.open, .approve, .reject] : [.open]
        // Open's title says where it leads: the detail's hold, or a request only the iPhone signs.
        let openKey = availability == .approve ? "holdToApprove" : "reviewOnPhone"
        return Display(
            request: request,
            availability: availability,
            pin: next,
            buttons: titled(actions, openKey: openKey, strings: state?.strings)
        )
    }

    /// What Approve or Reject sends, checked against the request the current state matches.
    /// Nil when that request is gone, isn't the pinned one or is no longer approvable from
    /// this watch, or (for Approve) doesn't carry the pinned digest: `refusalFeedback` says
    /// what the user is told. Open never sends.
    static func send(
        for action: NotificationAction,
        pin: Pin?,
        current: WatchState.Request?,
        hasPasscode: Bool
    ) -> Send? {
        guard let pin, let current, current.id == pin.requestId,
              // Reject goes where Approve may, as in the detail: a watch without a passcode
              // opens for anyone, and a request the phone keeps may have signers only the
              // phone can answer for.
              ApprovalPolicy.availability(for: current, hasPasscode: hasPasscode) == .approve
        else { return nil }
        switch action {
        case .approve:
            guard let digest = current.approval?.digest, digest == pin.digest else { return nil }
            return .approve(requestId: current.id, digest: digest)
        case .reject:
            return .reject(requestId: current.id)
        case .open:
            return nil
        }
    }

    /// What a tap reports when `send` refused it. No pin means the watch app was relaunched
    /// since the notification showed, so nothing says the request changed: the phone decides.
    static func refusalFeedback(pin: Pin?) -> OutcomeMessage {
        pin == nil ? .openPhone : .changed
    }

    /// The body of the notification that reports an answer; nil posts nothing.
    static func outcomeText(_ message: OutcomeMessage, strings: [String: String]?) -> String? {
        label(message.stringKey, in: strings)
    }

    /// What a tap reports when the sender sent nothing: the request's settled answer, or
    /// `changed` while another send for it is still under way.
    static func unsentFeedback(_ phase: RequestPhase) -> OutcomeMessage {
        if case let .finished(message) = phase { return message }
        return .changed
    }

    /// A push's top-level string entries, where FCM puts its data keys. Dropping the rest
    /// (`aps`, numbers) leaves a value that can cross to the main actor.
    static func payload(of userInfo: [AnyHashable: Any]) -> [String: String] {
        userInfo.reduce(into: [:]) { payload, entry in
            if let key = entry.key as? String, let value = entry.value as? String {
                payload[key] = value
            }
        }
    }

    private static func nextPin(_ pin: Pin?, for request: WatchState.Request) -> Pin {
        guard let pin else { return Pin(request) }
        // Another request for the same account never takes over what the user saw.
        guard pin.requestId == request.id, !pin.isFrozen else { return pin }
        let digest = request.approval?.digest
        // A request that becomes approvable shows its summary and Approve together.
        if pin.digest == nil || pin.digest == digest { return Pin(request) }
        return Pin(requestId: pin.requestId, digest: nil, isFrozen: true)
    }

    private static func titled(
        _ actions: [NotificationAction], openKey: String, strings: [String: String]?
    ) -> [Button] {
        let buttons = actions.compactMap { action -> Button? in
            let key = switch action {
            case .open: openKey
            case .approve: "approve"
            case .reject: "reject"
            }
            return label(key, in: strings).map { Button(action: action, title: $0) }
        }
        // A phone build without one of the labels gets no buttons, rather than an untitled
        // one or Approve moving into Open's first place.
        return buttons.count == actions.count ? buttons : []
    }

    private static func label(_ key: String, in strings: [String: String]?) -> String? {
        guard let text = strings?[key], !text.isEmpty else { return nil }
        return text
    }
}
