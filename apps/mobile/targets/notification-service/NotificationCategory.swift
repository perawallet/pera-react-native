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

enum NotificationCategory {
    // Same ids as NotificationCategories in native-modules/watch/ios, which registers them
    // on the phone, and as the watch app's notification scenes: change all three together.
    static let signRequest = "pera.sign-request"
    static let general = "pera.general"

    private static let signRequestType = "multisig-new-sign-request"

    /// FCM data keys sit at the top level of `userInfo`, not under `aps`.
    static func of(userInfo: [AnyHashable: Any]) -> String {
        let type = (userInfo["notification_type"] as? String) ?? (userInfo["type"] as? String)
        return type == signRequestType ? signRequest : general
    }
}
