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
            ValueSummary(
                value: portfolio.total,
                change: portfolio.change,
                totalAlgo: portfolio.totalAlgo,
                last24Hours: state.text("last24Hours")
            )
            .listRowBackground(Color.clear)
            // Offsets, not names: two accounts can share a name.
            ForEach(Array(portfolio.accounts.enumerated()), id: \.offset) { index, account in
                NavigationLink {
                    AccountDetailView(index: index, name: account.name)
                } label: {
                    AccountRow(account: account, index: index)
                }
                .watchRow()
            }
            if let updatedAt = state.updatedAt, updatedAt > 0 {
                UpdatedLabel(prefix: state.text("updated"), date: Date(timeIntervalSince1970: updatedAt / 1000))
                    .listRowBackground(Color.clear)
            }
        }
    }
}

/// A value, its 24h change and its ALGO equivalent: the portfolio's or one account's.
private struct ValueSummary: View {
    let value: String?
    let change: WatchState.Portfolio.Change?
    let totalAlgo: String?
    let last24Hours: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value ?? "—")
                .font(WatchFont.bold(24))
                .foregroundStyle(WatchColor.textMain)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .sensitive()
            if let change {
                HStack(spacing: 4) {
                    ChangePill(change: change)
                        .sensitive()
                    Text(last24Hours)
                        .font(WatchFont.regular(11))
                        .foregroundStyle(WatchColor.textGray)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
            }
            if let totalAlgo {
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

/// One account's figures. Looked up on every state by position and name, so it
/// follows new figures and closes once the account is gone or privacy mode turns on.
private struct AccountDetailView: View {
    let index: Int
    let name: String
    @EnvironmentObject private var model: WatchModel
    @Environment(\.dismiss) private var dismiss

    private var account: WatchState.Portfolio.Account? {
        guard let accounts = model.state?.portfolio?.accounts, accounts.indices.contains(index),
              accounts[index].name == name
        else { return nil }
        return accounts[index]
    }

    var body: some View {
        ScrollView {
            if let account {
                VStack(alignment: .leading, spacing: 8) {
                    PageHeader(title: account.name, isTitleSensitive: true)
                    if let glyph = account.glyph {
                        AccountGlyphIcon(glyph: glyph, size: 36)
                    }
                    ValueSummary(
                        value: account.value,
                        change: account.change,
                        totalAlgo: account.totalAlgo,
                        last24Hours: model.state?.text("last24Hours") ?? ""
                    )
                }
                .padding(.horizontal, 4)
            }
        }
        .navigationTitle(model.state?.text("portfolio") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .containerBackground(Color.black, for: .navigation)
        .onChange(of: account == nil) { _, isGone in
            if isGone { dismiss() }
        }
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
        HStack(alignment: .center, spacing: 8) {
            icon
            details
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var icon: some View {
        if let glyph = account.glyph {
            AccountGlyphIcon(glyph: glyph)
        } else {
            // A phone build that sends no kind.
            let tint = Self.tints[index % Self.tints.count]
            RowIcon(systemImage: "wallet.pass.fill", tint: tint.0, background: tint.1)
        }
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

/// The app's icon for an account's kind: its glyph on the kind's coloured circle.
struct AccountGlyphIcon: View {
    let glyph: String
    @ScaledMetric private var size: CGFloat

    init(glyph: String, size: CGFloat = 24) {
        self.glyph = glyph
        _size = ScaledMetric(wrappedValue: size, relativeTo: .body)
    }

    // Mirrors GLYPH_TONE in the app's useAccountIcon.ts; an id missing here (a kind
    // added on the phone later) shows the neutral unknown icon, as the app does.
    private static let styles: [String: (image: String, background: Color)] = [
        "accounts/glyph/algo25-account": ("accountAlgo25", Color("accountTurquoiseBg")),
        "accounts/glyph/hdwallet-account": ("accountHdwallet", Color("accountTurquoiseBg")),
        "accounts/glyph/ledger-account": ("accountLedger", Color("accountPurpleBg")),
        "accounts/glyph/multisig-account": ("accountMultisig", Color("accountMagentaBg")),
        "accounts/glyph/quantum-account": ("accountQuantum", Color("accountTurquoiseBg")),
        "accounts/glyph/watch-account": ("accountWatch", Color("accountPinkBg")),
    ]
    private static let unknown = (image: "accountUnknown", background: Color("accountNeutralBg"))

    var body: some View {
        let style = Self.styles[glyph] ?? Self.unknown
        Image(style.image)
            .resizable()
            .scaledToFit()
            .frame(width: size * 0.6, height: size * 0.6)
            .frame(width: size, height: size)
            .background(style.background, in: Circle())
            .accessibilityHidden(true)
    }
}
