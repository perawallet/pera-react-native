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

/// A pushed request. A value rather than a destination view, so the detail stays
/// open, showing its outcome, when the next state drops the row it came from.
struct RequestRoute: Hashable {
    let requestId: String
}

/// Pending shared-account and dApp requests, in the phone's order (newest first).
struct RequestsView: View {
    let state: WatchState

    var body: some View {
        let requests = state.requests ?? []
        Group {
            if requests.isEmpty, state.isRequestsIncomplete == true {
                PageMessage(systemImage: "iphone", text: state.text("openPhone"))
            } else if requests.isEmpty {
                PageMessage(systemImage: "checkmark.circle", text: state.text("allCaughtUp"))
            } else {
                List(requests, id: \.id) { request in
                    NavigationLink(value: RequestRoute(requestId: request.id)) {
                        RequestRow(request: request)
                    }
                    .watchRow()
                }
            }
        }
        .watchPage(title: state.text("requests")) {
            if !requests.isEmpty {
                Text(requests.count, format: .number)
                    .font(WatchFont.bold(11))
                    .foregroundStyle(WatchColor.onAccent)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .background(WatchColor.accent, in: Capsule())
            }
        }
    }
}

// In privacy mode the phone sends only the title and time, so the other lines drop out.
private struct RequestRow: View {
    let request: WatchState.Request

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            icon
            details
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var icon: some View {
        if request.source == "multisig" {
            RowIcon(systemImage: "person.2.fill", tint: WatchColor.secondary, background: WatchColor.secondaryBg)
        } else {
            RowIcon(systemImage: "powerplug.fill", tint: WatchColor.dapp, background: WatchColor.dappBg)
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(request.title)
                .font(WatchFont.medium(13))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
            // Shared-account requests have no dApp name, so this is the account for
            // those and the dApp for a dApp request.
            if let name = request.dappName ?? request.accountName {
                Text(name)
                    .font(WatchFont.regular(11))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .sensitive()
            }
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                if let amount = request.amount {
                    Text(amount)
                        .font(WatchFont.medium(13))
                        .foregroundStyle(WatchColor.textMain)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .sensitive()
                        .layoutPriority(1)
                }
                Spacer(minLength: 4)
                RequestAge(createdAt: request.createdAt)
            }
        }
    }
}

/// "5 min. ago", stepping once a minute.
private struct RequestAge: View {
    /// Epoch milliseconds.
    let createdAt: Double
    @Environment(\.locale) private var locale

    var body: some View {
        TimelineView(.everyMinute) { context in
            Text(age(at: context.date))
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
                .lineLimit(1)
        }
    }

    private func age(at now: Date) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .short
        formatter.dateTimeStyle = .named
        // The phone's clock can run slightly ahead of the watch's; never say "in 10 sec".
        let created = Date(timeIntervalSince1970: createdAt / 1000)
        return formatter.localizedString(for: min(created, now), relativeTo: now)
    }
}
