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

struct PortfolioView: View {
    let state: WatchState

    var body: some View {
        Group {
            if state.isPrivacyMode == true {
                PageMessage(systemImage: "eye.slash", text: state.text("privacy"))
            } else if let portfolio = state.portfolio {
                content(portfolio)
            } else {
                // Outside privacy mode the phone leaves the portfolio out only when there are no accounts.
                PageMessage(systemImage: "iphone", text: state.text("openPhone"))
            }
        }
        .watchPage(title: state.text("portfolio"))
    }

    private func content(_ portfolio: WatchState.Portfolio) -> some View {
        List {
            summary(portfolio)
                .listRowBackground(Color.clear)
            // Offsets, not names: two accounts can share a name.
            ForEach(Array(portfolio.accounts.enumerated()), id: \.offset) { _, account in
                AccountRow(account: account)
                    .watchRow()
            }
            if let updatedAt = state.updatedAt, updatedAt > 0 {
                UpdatedLabel(prefix: state.text("updated"), date: Date(timeIntervalSince1970: updatedAt / 1000))
                    .listRowBackground(Color.clear)
            }
        }
    }

    private func summary(_ portfolio: WatchState.Portfolio) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(portfolio.total ?? "—")
                .font(WatchFont.bold(26))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .sensitive()
            if let totalAlgo = portfolio.totalAlgo {
                Text(totalAlgo)
                    .font(WatchFont.regular(13))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .sensitive()
            }
            if let change = portfolio.change {
                ChangeLine(change: change)
                    .padding(.top, 6)
                    .sensitive()
                Text(state.text("last24Hours"))
                    .font(WatchFont.regular(11))
                    .foregroundStyle(WatchColor.textGray)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The signed amount, then the arrow and unsigned percentage, as the app's home shows them.
private struct ChangeLine: View {
    let change: WatchState.Portfolio.Change

    var body: some View {
        HStack(spacing: 4) {
            Text(change.formatted)
            Image(systemName: change.isPositive ? "arrow.up.right" : "arrow.down.right")
                .font(.system(size: 10, weight: .bold))
                .accessibilityHidden(true)
            Text(change.percent)
        }
        .font(WatchFont.medium(13))
        .foregroundStyle(change.isPositive ? WatchColor.positive : WatchColor.negative)
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }
}

private struct AccountRow: View {
    let account: WatchState.Portfolio.Account

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(account.name)
                .font(WatchFont.medium(15))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
                .sensitive()
            Text(account.value ?? "—")
                .font(WatchFont.regular(13))
                .foregroundStyle(WatchColor.textGray)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .sensitive()
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// "Updated 5 min ago", stepping once a minute. The watch never fetches prices
/// itself, so this is how old the phone's figures are.
private struct UpdatedLabel: View {
    let prefix: String
    let date: Date
    @Environment(\.locale) private var locale

    var body: some View {
        TimelineView(.everyMinute) { context in
            Text([prefix, relative(to: context.date)].filter { !$0.isEmpty }.joined(separator: " "))
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
                .lineLimit(2)
        }
    }

    private func relative(to now: Date) -> String {
        let formatter = RelativeDateTimeFormatter()
        formatter.locale = locale
        formatter.unitsStyle = .short
        formatter.dateTimeStyle = .named
        // The phone's clock can run slightly ahead of the watch's; never say "in 10 sec".
        return formatter.localizedString(for: min(date, now), relativeTo: now)
    }
}
