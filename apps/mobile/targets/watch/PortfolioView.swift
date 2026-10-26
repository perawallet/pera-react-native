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
                PageMessage(systemImage: "eye.slash", text: state.text("privacy"), tint: WatchColor.textGray)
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
            ForEach(Array(portfolio.accounts.enumerated()), id: \.offset) { index, account in
                AccountRow(account: account, index: index)
                    .watchRow()
            }
            if let updatedAt = state.updatedAt, updatedAt > 0 {
                UpdatedLabel(prefix: state.text("updated"), date: Date(timeIntervalSince1970: updatedAt / 1000))
                    .listRowBackground(Color.clear)
            }
        }
    }

    private func summary(_ portfolio: WatchState.Portfolio) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(portfolio.total ?? "—")
                .font(WatchFont.bold(24))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .sensitive()
            if let change = portfolio.change {
                HStack(spacing: 4) {
                    ChangePill(change: change)
                        .sensitive()
                    Text(state.text("last24Hours"))
                        .font(WatchFont.regular(11))
                        .foregroundStyle(WatchColor.textGray)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            }
            if let totalAlgo = portfolio.totalAlgo {
                Text(totalAlgo)
                    .font(WatchFont.regular(13))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .sensitive()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// The arrow and unsigned percentage on a tinted capsule.
private struct ChangePill: View {
    let change: WatchState.Portfolio.Change

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: change.isPositive ? "arrowtriangle.up.fill" : "arrowtriangle.down.fill")
                .font(.system(size: 8, weight: .bold))
                .accessibilityHidden(true)
            Text(change.percent)
                .font(WatchFont.medium(12))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .foregroundStyle(change.isPositive ? WatchColor.positive : WatchColor.negative)
        .padding(.horizontal, 7)
        .padding(.vertical, 2)
        .background(change.isPositive ? WatchColor.positiveBg : WatchColor.negativeBg, in: Capsule())
        // The arrow is hidden, so the signed amount tells VoiceOver the direction.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: "\(change.formatted) \(change.percent)"))
    }
}

private struct AccountRow: View {
    let account: WatchState.Portfolio.Account
    /// Steps the icon's tint, so neighbouring accounts are told apart at a glance.
    let index: Int

    private static let tints: [(Color, Color)] = [
        (WatchColor.secondary, WatchColor.secondaryBg),
        (WatchColor.dapp, WatchColor.dappBg),
        (WatchColor.pink, WatchColor.pinkBg),
    ]

    var body: some View {
        let tint = Self.tints[index % Self.tints.count]
        HStack(alignment: .center, spacing: 8) {
            RowIcon(systemImage: "wallet.pass.fill", tint: tint.0, background: tint.1)
            details
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(account.name)
                .font(WatchFont.medium(13))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
                .sensitive()
            Text(account.value ?? "—")
                .font(WatchFont.regular(11))
                .foregroundStyle(WatchColor.textGray)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .sensitive()
        }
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
