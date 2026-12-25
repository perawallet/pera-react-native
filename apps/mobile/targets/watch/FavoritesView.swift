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

struct FavoritesView: View {
    let state: WatchState
    @ObservedObject var toggles: PriceAlertToggles

    var body: some View {
        let favorites = state.favorites ?? []
        Group {
            if state.isPrivacyMode == true {
                PageMessage(systemImage: "eye.slash", text: state.text("privacy"), tint: WatchColor.textGray)
            } else if state.favorites == nil {
                PageMessage(systemImage: "iphone", text: state.text("openPhone"))
            } else if favorites.isEmpty {
                PageMessage(systemImage: "star", text: state.text("favoritesEmpty"))
            } else {
                List(favorites, id: \.assetId) { favorite in
                    FavoriteRow(favorite: favorite, alertLabel: state.text("priceAlert"), toggles: toggles)
                        .watchRow()
                }
            }
        }
        .watchPage(title: state.text("favorites"))
        .onChange(of: toggles.failureCount) {
            WKInterfaceDevice.current().play(.failure)
        }
    }
}

// Every part of a row is sensitive: which assets someone stars says what they hold.
// The whole row toggles the price alert: the bell alone was too small a target.
private struct FavoriteRow: View {
    let favorite: WatchState.Favorite
    let alertLabel: String
    @ObservedObject var toggles: PriceAlertToggles

    var body: some View {
        let isOn = toggles.isEnabled(favorite)
        if favorite.canToggleAlert {
            Button {
                toggles.set(favorite.assetId, to: !isOn)
            } label: {
                content(isOn: isOn)
            }
            .disabled(toggles.isSending(favorite.assetId))
            .accessibilityValue(Text(alertLabel))
            .accessibilityAddTraits(isOn ? .isSelected : [])
        } else {
            content(isOn: isOn)
        }
    }

    private func content(isOn: Bool) -> some View {
        HStack(alignment: .top, spacing: 8) {
            RowIcon(systemImage: "star.fill", tint: WatchColor.accent, background: WatchColor.accentBg)
                .padding(.top, 2)
            details(isOn: isOn)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func details(isOn: Bool) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .center, spacing: 4) {
                Text(favorite.name)
                    .font(WatchFont.medium(13))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(1)
                    .sensitive()
                Spacer(minLength: 4)
                // Read-only without the capability, and then only while an alert is on.
                if favorite.canToggleAlert || isOn {
                    bell(isOn: isOn)
                        .sensitive()
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(favorite.price ?? "—")
                    .font(WatchFont.medium(13))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .sensitive()
                Spacer(minLength: 4)
                if favorite.unitName.caseInsensitiveCompare(favorite.name) != .orderedSame {
                    Text(favorite.unitName)
                        .font(WatchFont.regular(11))
                        .foregroundStyle(WatchColor.textGray)
                        .lineLimit(1)
                        .sensitive()
                }
            }
        }
    }

    private func bell(isOn: Bool) -> some View {
        Image(systemName: isOn ? "bell.fill" : "bell")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(isOn ? WatchColor.accent : WatchColor.textGray)
            .accessibilityLabel(Text(alertLabel))
    }
}
