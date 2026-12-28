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
import Accessibility
import SwiftUI
import WatchKit

/// The phone's answer to an approve or a reject. The haptic makes it register
/// without looking; the announcement does the same for VoiceOver, whose focus
/// stays where the button was.
struct OutcomeView: View {
    let message: OutcomeMessage
    /// The state's label for `message.stringKey`.
    let text: String
    /// True only the first time this answer is shown; `RequestSender.claimAnnouncement`.
    let claimAnnouncement: () -> Bool

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.system(size: 28, weight: .semibold))
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(text)
                .font(WatchFont.medium(14))
                .foregroundStyle(WatchColor.textMain)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .onAppear {
            guard claimAnnouncement() else { return }
            WKInterfaceDevice.current().play(message.isSuccess ? .success : .failure)
            AccessibilityNotification.Announcement(text).post()
        }
    }

    private var symbol: String {
        switch message {
        case .approved: "checkmark.circle.fill"
        case .rejected: "xmark.circle.fill"
        case .failed: "exclamationmark.triangle.fill"
        case .changed: "exclamationmark.circle.fill"
        case .openPhone: "iphone"
        }
    }

    private var tint: Color {
        switch message {
        case .approved: WatchColor.positive
        case .rejected, .openPhone: WatchColor.textGray
        case .failed, .changed: WatchColor.negative
        }
    }
}
