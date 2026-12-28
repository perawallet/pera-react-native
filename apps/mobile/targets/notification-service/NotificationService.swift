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

/// Tags Pera's pushes with a category so the paired watch can style them, and add
/// Approve and Reject to multisig sign requests. The extension only runs for pushes
/// that carry `mutable-content: 1`; without it the category stays unset.
final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        lock.lock()
        self.contentHandler = contentHandler
        original = request.content
        lock.unlock()

        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            deliver(request.content)
            return
        }
        if content.categoryIdentifier.isEmpty {
            content.categoryIdentifier = NotificationCategory.of(userInfo: content.userInfo)
        }
        deliver(content)
    }

    // Unreachable while didReceive stays synchronous; if that changes, the push still
    // goes out untouched.
    override func serviceExtensionTimeWillExpire() {
        lock.lock()
        let content = original
        lock.unlock()
        if let content { deliver(content) }
    }

    // Calling the handler twice is undefined, and didReceive and the expiry callback can
    // race, so the first call wins.
    private func deliver(_ content: UNNotificationContent) {
        lock.lock()
        let handler = contentHandler
        contentHandler = nil
        lock.unlock()
        handler?(content)
    }
}
