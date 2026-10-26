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
private struct FavoriteRow: View {
    let favorite: WatchState.Favorite
    let alertLabel: String
    @ObservedObject var toggles: PriceAlertToggles

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            RowIcon(systemImage: "star.fill", tint: WatchColor.accent, background: WatchColor.accentBg)
                .padding(.top, 2)
            details
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 2) {
            // Centred, not on the baseline: the toggle's tap target is taller than the text.
            HStack(alignment: .center, spacing: 4) {
                Text(favorite.name)
                    .font(WatchFont.medium(13))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(1)
                    .sensitive()
                Spacer(minLength: 4)
                alert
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

    // Read-only without the capability, and then only while an alert is on.
    @ViewBuilder
    private var alert: some View {
        let isOn = toggles.isEnabled(favorite)
        if favorite.canToggleAlert {
            Toggle(isOn: Binding(get: { isOn }, set: { toggles.set(favorite.assetId, to: $0) })) {
                bell(isOn: isOn)
            }
            .toggleStyle(BellToggleStyle())
            .disabled(toggles.isSending(favorite.assetId))
            .sensitive()
        } else if isOn {
            bell(isOn: true)
                .sensitive()
        }
    }

    private func bell(isOn: Bool) -> some View {
        Image(systemName: isOn ? "bell.fill" : "bell")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(isOn ? WatchColor.accent : WatchColor.textGray)
            .accessibilityLabel(Text(alertLabel))
            .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// Just the bell. Borderless, so only the bell takes the tap and not the whole list
/// row; the frame makes it a fingertip-sized target.
private struct BellToggleStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button {
            configuration.isOn.toggle()
        } label: {
            configuration.label
                .frame(width: 32, height: 28)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
    }
}
