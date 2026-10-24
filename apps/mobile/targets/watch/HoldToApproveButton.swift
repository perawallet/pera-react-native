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
import WatchKit

/// Approve as a press and hold, so a brushed wrist or a stray tap can't sign:
/// the ring fills over 1.5 s, and letting go earlier sends nothing.
struct HoldToApproveButton: View {
    static let holdDuration: Double = 1.5

    /// The visible text, e.g. "Hold to approve".
    let title: String
    /// What VoiceOver calls the control, and the confirmation's button.
    let approveTitle: String
    let onApprove: () -> Void

    @State private var progress: CGFloat = 0
    @State private var isConfirming = false

    var body: some View {
        HStack(spacing: 8) {
            ring
            Text(title)
                .font(WatchFont.medium(15))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 48)
        .background(WatchColor.layer, in: Capsule())
        .contentShape(Capsule())
        .onLongPressGesture(minimumDuration: Self.holdDuration, maximumDistance: 12) {
            complete()
        } onPressingChanged: { isPressing in
            if isPressing {
                begin()
            } else {
                release()
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(approveTitle))
        .accessibilityInputLabels([Text(approveTitle), Text(title)])
        .accessibilityAddTraits(.isButton)
        // VoiceOver can't time a hold, so its activation asks once more instead of
        // approving on a single double-tap.
        .accessibilityAction { isConfirming = true }
        .confirmationDialog(Text(approveTitle), isPresented: $isConfirming, titleVisibility: .hidden) {
            Button(approveTitle, action: complete)
        }
    }

    private var ring: some View {
        ZStack {
            Circle()
                .stroke(WatchColor.textGray.opacity(0.35), lineWidth: 3)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(WatchColor.positive, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Image(systemName: "checkmark")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(WatchColor.positive)
        }
        .frame(width: 26, height: 26)
        .accessibilityHidden(true)
    }

    private func begin() {
        WKInterfaceDevice.current().play(.start)
        withAnimation(.linear(duration: Self.holdDuration)) {
            progress = 1
        }
    }

    private func release() {
        withAnimation(.easeOut(duration: 0.2)) {
            progress = 0
        }
    }

    // A click, not success: the phone hasn't answered yet, and only the outcome
    // may feel like one.
    private func complete() {
        WKInterfaceDevice.current().play(.click)
        onApprove()
    }
}
