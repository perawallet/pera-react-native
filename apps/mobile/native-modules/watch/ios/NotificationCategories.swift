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

/// The phone registers the categories without actions, so it shows no buttons; the
/// watch app defines its own actions under the same ids.
enum NotificationCategories {
    // Same ids as NotificationCategory in targets/notification-service, which sets them on
    // incoming pushes, and as the watch app's notification scenes: change all three together.
    static let signRequestId = "pera.sign-request"
    static let generalId = "pera.general"

    static func register() {
        let center = UNUserNotificationCenter.current()
        // setNotificationCategories replaces the whole set, so read first or another
        // library's categories would be dropped.
        center.getNotificationCategories { existing in
            center.setNotificationCategories(merged(existing: existing))
        }
    }

    /// Keeps every existing category as is, including one that already has a Pera id.
    static func merged(existing: Set<UNNotificationCategory>) -> Set<UNNotificationCategory> {
        let taken = Set(existing.map(\.identifier))
        let missing = [signRequestId, generalId]
            .filter { !taken.contains($0) }
            .map {
                UNNotificationCategory(
                    identifier: $0, actions: [], intentIdentifiers: [], options: [])
            }
        return existing.union(missing)
    }
}
