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

// Colour sets are generated from expo-target.config.js: the dark values of the
// app's theme tokens, under the same names as the widget's.
enum WatchColor {
    static let background = Color("background")
    static let layer = Color("layerGrayLighter")
    static let textMain = Color("textMain")
    static let textGray = Color("textGray")
    static let positive = Color("positive")
    static let negative = Color("negative")
    static let testnetBg = Color("testnetBg")
    static let testnetText = Color("testnetText")
}

enum WatchFont {
    // PostScript names of the DM Sans files bundled in fonts/ (UIAppFonts).
    static func regular(_ size: CGFloat) -> Font { .custom("DMSans-Regular", size: size) }
    static func medium(_ size: CGFloat) -> Font { .custom("DMSans-Medium", size: size) }
    static func bold(_ size: CGFloat) -> Font { .custom("DMSans-Bold", size: size) }
}

extension View {
    /// Amounts, names, addresses, QR codes and NFT art: replaced by a placeholder
    /// while the watch is dimmed (Always On), where anyone nearby can read it.
    func sensitive() -> some View {
        modifier(SensitiveContent())
    }

    /// A top-level page: its title, which VoiceOver also reads, on the watch's black.
    func watchPage(title: String) -> some View {
        navigationTitle(title)
            .containerBackground(Color.black, for: .tabView)
    }

    func watchRow() -> some View {
        listRowBackground(
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(WatchColor.background)
        )
    }

    /// The app's language and layout direction, carried in the state.
    func watchEnvironment(locale identifier: String?) -> some View {
        let locale = identifier.map(Locale.init(identifier:)) ?? .current
        let isRTL = Locale.Language(identifier: locale.identifier).characterDirection == .rightToLeft
        return environment(\.locale, locale)
            .environment(\.layoutDirection, isRTL ? .rightToLeft : .leftToRight)
    }
}

private struct SensitiveContent: ViewModifier {
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    @ViewBuilder
    func body(content: Content) -> some View {
        if isLuminanceReduced {
            // Hidden rather than removed, so the placeholder keeps the content's size.
            content
                .hidden()
                .overlay {
                    RoundedRectangle(cornerRadius: 6, style: .continuous).fill(WatchColor.layer)
                }
        } else {
            content
        }
    }
}

/// A centred icon and line of text, for a page with nothing else to show.
struct PageMessage: View {
    let systemImage: String
    let text: String

    var body: some View {
        // Scrolls only when large Dynamic Type sizes push it past the screen.
        ViewThatFits(in: .vertical) {
            message
            ScrollView { message }
        }
    }

    private var message: some View {
        VStack(spacing: 8) {
            Image(systemName: systemImage)
                .font(.system(size: 26, weight: .regular))
                .foregroundStyle(WatchColor.textGray)
                .accessibilityHidden(true)
            Text(text)
                .font(WatchFont.medium(15))
                .foregroundStyle(WatchColor.textMain)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// Any deployment that isn't MainNet, as in the app's yellow bar.
struct NetworkBar: View {
    let network: WatchState.Network?

    var body: some View {
        if let network, !network.isMainnet {
            Text(network.label)
                .font(WatchFont.bold(11))
                .foregroundStyle(WatchColor.testnetText)
                .lineLimit(1)
                .padding(.horizontal, 10)
                .padding(.vertical, 2)
                .background(WatchColor.testnetBg, in: Capsule())
        }
    }
}

struct PeraLogo: View {
    var size: CGFloat = 44

    var body: some View {
        Image("peraLogo")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.23, style: .continuous))
            .accessibilityHidden(true)
    }
}
