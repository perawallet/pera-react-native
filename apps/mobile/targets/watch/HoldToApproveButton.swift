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
    @ScaledMetric(relativeTo: .body) private var ringSize: CGFloat = 52

    var body: some View {
        VStack(spacing: 6) {
            ring
            Text(title)
                .font(WatchFont.medium(13))
                .foregroundStyle(WatchColor.accent)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity)
        .contentShape(Rectangle())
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
                .stroke(WatchColor.holdTrack, lineWidth: 4)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(WatchColor.accent, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Image(systemName: "checkmark")
                .font(.system(size: ringSize * 0.36, weight: .bold))
                .foregroundStyle(WatchColor.accent)
        }
        .frame(width: ringSize, height: ringSize)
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
