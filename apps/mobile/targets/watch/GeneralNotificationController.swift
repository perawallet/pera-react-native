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
import UserNotifications

/// Every Pera push that isn't a sign request, and the watch's own outcome notices.
final class GeneralNotificationController: WKUserNotificationHostingController<NotificationTextView> {
    private var title = ""
    private var message = ""

    override var body: NotificationTextView {
        NotificationTextView(title: title, message: message)
    }

    override func didReceive(_ notification: UNNotification) {
        title = notification.request.content.title
        message = notification.request.content.body
    }
}

/// A push's own title and body, with Pera's logo, fonts and colours.
struct NotificationTextView: View {
    let title: String
    let message: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            NotificationHeader(title: title)
            if !message.isEmpty {
                NotificationBody(text: message)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A push's body. Pushes can name amounts and accounts, so it dims like them.
struct NotificationBody: View {
    let text: String

    var body: some View {
        Text(text)
            .font(WatchFont.regular(15))
            .foregroundStyle(WatchColor.textMain)
            .fixedSize(horizontal: false, vertical: true)
            .sensitive()
    }
}

struct NotificationHeader: View {
    let title: String

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            PeraLogo(size: 24)
            if !title.isEmpty {
                Text(title)
                    .font(WatchFont.bold(15))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(2)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
#Preview("General") {
    NotificationTextView(title: "Pera", message: "You received 25 USDC in Main account.")
}
#endif
