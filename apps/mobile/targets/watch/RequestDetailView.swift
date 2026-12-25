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

/// One request: the amount, from, to and fee, then Approve (held) and Reject, or why the
/// watch can't act on it. Read from the latest state by id, so it always shows the phone's
/// current copy; a request settled elsewhere closes it, unless its own send or outcome is
/// showing.
struct RequestDetailView: View {
    let requestId: String
    @ObservedObject var sender: RequestSender

    @EnvironmentObject private var model: WatchModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    /// Kept so the outcome can still show after the next state drops the request.
    @State private var lastSeen: WatchState.Request?
    /// Nil until checked on appear: the approve slot stays empty rather than flash
    /// the read-only notice.
    @State private var hasPasscode: Bool?
    @State private var isConfirmingReject = false

    private var live: WatchState.Request? {
        model.state?.requests?.first { $0.id == requestId }
    }

    private var phase: RequestPhase {
        sender.phase(for: requestId)
    }

    var body: some View {
        let request = live ?? lastSeen
        ScrollView {
            if let request {
                VStack(spacing: 8) {
                    summary(request)
                    if let approval = request.approval {
                        details(approval)
                    }
                    actions(for: request)
                }
                .padding(.horizontal, 4)
            }
        }
        .navigationTitle(request?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .containerBackground(Color.black, for: .navigation)
        .onChange(of: live, initial: true) { _, current in
            if let current { lastSeen = current }
        }
        .onChange(of: model.state?.isPrivacyMode) { _, isPrivacyMode in
            // A request the state already dropped would otherwise keep its amount and
            // names on the outcome screen.
            if isPrivacyMode == true { lastSeen = lastSeen?.withoutDetails }
        }
        .onChange(of: live?.approval?.digest) { _, digest in
            if digest != nil { sender.dismissFailure(for: requestId) }
        }
        .onChange(of: phase.showsButtons(isLive: live != nil)) { _, showsButtons in
            // The dialog hangs off the Reject button; a binding left true would bring it
            // back on its own once the buttons return.
            if !showsButtons { isConfirmingReject = false }
        }
        .onChange(of: availability(of: live ?? lastSeen)) { _, availability in
            // Reject leaves with Approve, and must not bring its dialog back when both return.
            if availability != .approve { isConfirmingReject = false }
        }
        .onAppear {
            hasPasscode = PasscodeGate.hasPasscode()
            sender.opened(requestId)
        }
        .onDisappear { sender.closed(requestId) }
        .onChange(of: scenePhase) { _, newPhase in
            // A passcode is only added or removed in Settings, outside the app.
            if newPhase == .active { hasPasscode = PasscodeGate.hasPasscode() }
        }
        .task(id: phase.returnDelay(isLive: live != nil)) {
            guard let delay = phase.returnDelay(isLive: live != nil) else { return }
            do {
                try await Task.sleep(for: delay)
            } catch {
                return
            }
            dismiss()
        }
    }

    private func summary(_ request: WatchState.Request) -> some View {
        VStack(spacing: 4) {
            // Shared-account requests have no dApp name, so this is the account for
            // those and the dApp for a dApp request. Privacy mode sends neither, and the
            // bar already shows the title, so the header drops out rather than repeat it.
            if let name = request.dappName ?? request.accountName {
                PageHeader(title: name, isTitleSensitive: true)
            }
            if let amount = request.amount {
                Text(amount)
                    .font(WatchFont.bold(24))
                    .foregroundStyle(WatchColor.textMain)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity)
                    .sensitive()
            }
        }
        .accessibilityElement(children: .combine)
    }

    // The recipient's short address stays under a known name: it is what is being signed for.
    private func details(_ approval: WatchState.Request.Approval) -> some View {
        let recipient = approval.toName ?? approval.toAddress
        return VStack(spacing: 2) {
            Text(verbatim: "\(text("from")) \(approval.fromName)")
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .sensitive()
            Text(verbatim: "\(text("to")) \(recipient) · \(text("fee")) \(approval.fee)")
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .sensitive()
            if recipient != approval.toAddress {
                Text(approval.toAddress)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .sensitive()
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }

    private func actions(for request: WatchState.Request) -> some View {
        VStack(spacing: 8) {
            switch phase {
            case .idle:
                EmptyView()
            case .sending:
                ProgressView()
                    .frame(maxWidth: .infinity)
            case let .finished(message):
                OutcomeView(message: message, text: text(message.stringKey)) {
                    sender.claimAnnouncement(for: requestId)
                }
            }
            if phase.showsButtons(isLive: live != nil) {
                buttons(for: request, allowsApprove: phase.allowsApprove)
            }
        }
        .padding(.top, 4)
    }

    @ViewBuilder
    private func buttons(for request: WatchState.Request, allowsApprove: Bool) -> some View {
        switch availability(of: request) {
        case .approve:
            if allowsApprove, let approval = request.approval {
                HoldToApproveButton(title: text("holdToApprove"), approveTitle: text("approve")) {
                    approve(digest: approval.digest)
                }
                // A new digest restarts a hold under way, so what is approved was on
                // screen for the whole hold.
                .id(approval.digest)
            }
            rejectButton
        case .reviewOnPhone:
            Notice(systemImage: "iphone", text: text("reviewOnPhone"))
        case .readOnly:
            Notice(systemImage: "lock.fill", text: text("readOnly"))
        case nil:
            EmptyView()
        }
    }

    // Only beside Approve: a watch without a passcode opens for anyone, and a request the
    // phone keeps may have signers only the phone can answer for. Rejecting signs nothing,
    // so it needs no hold; but a declined shared-account request can't be undone, so it
    // asks once more.
    private var rejectButton: some View {
        Button(role: .destructive) {
            isConfirmingReject = true
        } label: {
            Text(text("reject"))
                .font(WatchFont.medium(15))
                .foregroundStyle(WatchColor.negative)
                .frame(maxWidth: .infinity, minHeight: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .confirmationDialog(Text(text("reject")), isPresented: $isConfirmingReject, titleVisibility: .hidden) {
            Button(text("reject"), role: .destructive) {
                sender.reject(requestId)
            }
        }
    }

    /// Nil until the passcode check on appear.
    private func availability(of request: WatchState.Request?) -> ApprovalAvailability? {
        guard let request, let hasPasscode else { return nil }
        return ApprovalPolicy.availability(for: request, hasPasscode: hasPasscode)
    }

    private func approve(digest: String) {
        // Checked again as it is sent, not only when the screen last became active.
        guard PasscodeGate.hasPasscode() else {
            hasPasscode = false
            return
        }
        sender.approve(requestId, digest: digest)
    }

    private func text(_ key: String) -> String {
        model.state?.text(key) ?? ""
    }
}

struct DetailLine: View {
    let label: String
    let value: String
    /// Shortened; left out when the value already is the address.
    let address: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label)
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
            Text(value)
                .font(WatchFont.medium(14))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(2)
                .sensitive()
            if let address, address != value {
                Text(address)
                    .font(WatchFont.regular(11))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .sensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// Why there is no Approve: "Review on your phone" or "Set a watch passcode to approve".
struct Notice: View {
    let systemImage: String
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: systemImage)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(WatchColor.textGray)
                .accessibilityHidden(true)
            Text(text)
                .font(WatchFont.medium(14))
                .foregroundStyle(WatchColor.textMain)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

#if DEBUG
#Preview("Approvable") {
    let model = WatchModel(previewState: .fixture())
    NavigationStack {
        RequestDetailView(requestId: "multisig:1", sender: model.requestSender)
    }
    .environmentObject(model)
}

#Preview("Review on your phone") {
    let model = WatchModel(previewState: .fixture())
    NavigationStack {
        RequestDetailView(requestId: "dapp:1", sender: model.requestSender)
    }
    .environmentObject(model)
}

#Preview("Privacy mode") {
    let model = WatchModel(previewState: .fixture(isPrivacyMode: true))
    NavigationStack {
        RequestDetailView(requestId: "multisig:1", sender: model.requestSender)
    }
    .environmentObject(model)
}
#endif
