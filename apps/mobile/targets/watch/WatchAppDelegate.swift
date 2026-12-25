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
import UserNotifications
import WatchKit

/// Identifies the watch's own outcome notices among the notifications it receives.
private let outcomeIdPrefix = "pera.outcome."

/// Taps on Pera's notifications. Approve and Reject send from the notification itself
/// and report the phone's answer in a notice of their own; Open and a plain tap show the
/// request in the app.
@MainActor
final class WatchAppDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
    func applicationDidFinishLaunching() {
        // Must be set before launch finishes, or the tap that launched the app is lost.
        UNUserNotificationCenter.current().delegate = self
        // Created now so WCSession is already activating when a button needs the phone.
        _ = WatchModel.shared
    }

    func applicationDidBecomeActive() {
        // Not at launch: a launch to show a notification runs in the background, where the
        // prompt can't appear.
        Task { await Self.requestAuthorizationIfUndetermined() }
    }

    // The async form, so the system's completion handler runs exactly once, when this returns.
    // Nonisolated because the system may call it off the main thread; only Sendable values
    // cross to the main actor.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        let request = response.notification.request
        // Other pushes can name a shared account too (a decline, say); a tap on one must not
        // open that account's pending request.
        guard request.content.categoryIdentifier == WatchNotificationCategory.signRequest else { return }
        await respond(
            to: response.actionIdentifier,
            notificationId: request.identifier,
            payload: SignRequestNotification.payload(of: request.content.userInfo),
            receivedAt: response.notification.date
        )
    }

    // Only the outcome notices show while the app is open; pushes stay silent there, as they
    // were before the app had a delegate.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        notification.request.identifier.hasPrefix(outcomeIdPrefix) ? [.banner, .sound] : []
    }

    private func respond(
        to actionId: String, notificationId: String, payload: [String: String], receivedAt: Date
    ) async {
        let model = WatchModel.shared
        let pin = model.notificationPins.removeValue(forKey: notificationId)
        let strings = model.state?.strings

        guard let action = NotificationAction(rawValue: actionId), action != .open else {
            // Open or a plain tap. Dismissals never arrive: no category asks for them.
            let opens = [NotificationAction.open.rawValue, UNNotificationDefaultActionIdentifier].contains(actionId)
            // A push can arrive hours late, so opening doesn't ask when the request was made.
            if opens, let request = ApprovalPolicy.request(forNotification: payload, receivedAt: nil, in: model.state) {
                model.selectedRequestId = request.id
            }
            return
        }
        let current = ApprovalPolicy.request(
            forNotification: payload, receivedAt: receivedAt, in: model.state
        )
        guard let send = SignRequestNotification.send(
            for: action, pin: pin, current: current, hasPasscode: PasscodeGate.hasPasscode()
        ) else {
            let message = SignRequestNotification.refusalFeedback(pin: pin)
            await Self.post(SignRequestNotification.outcomeText(message, strings: strings))
            return
        }
        let (requestId, answer) = switch send {
        case let .approve(requestId, digest):
            (requestId, model.requestSender.approveReturningAnswer(requestId, digest: digest))
        case let .reject(requestId):
            (requestId, model.requestSender.rejectReturningAnswer(requestId))
        }
        // Nil when the app is already sending for this request, or it is settled.
        let message = if let answer {
            await answer.value
        } else {
            SignRequestNotification.unsentFeedback(model.requestSender.phase(for: requestId))
        }
        await Self.post(SignRequestNotification.outcomeText(message, strings: strings))
    }

    private nonisolated static func post(_ text: String?) async {
        guard let text else { return }
        let center = UNUserNotificationCenter.current()
        // Without permission the answer goes unreported rather than failing the tap.
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional else { return }
        let content = UNMutableNotificationContent()
        content.body = text
        content.sound = .default
        // Styled like any other Pera notice.
        content.categoryIdentifier = WatchNotificationCategory.general
        let request = UNNotificationRequest(
            identifier: outcomeIdPrefix + UUID().uuidString, content: content, trigger: nil
        )
        try? await center.add(request)
    }

    private nonisolated static func requestAuthorizationIfUndetermined() async {
        let center = UNUserNotificationCenter.current()
        guard await center.notificationSettings().authorizationStatus == .notDetermined else { return }
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
    }
}
