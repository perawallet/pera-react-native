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
    static let accent = Color("accent")
    static let onAccent = Color("onAccent")
    static let secondary = Color("secondary")
    static let secondaryBg = Color("secondaryBg")
    static let dapp = Color("dapp")
    static let dappBg = Color("dappBg")
    static let pink = Color("pink")
    static let pinkBg = Color("pinkBg")
    static let holdTrack = Color("holdTrack")
    /// Only ever drawn over the black page, where 18% reads as a dark tint of the colour.
    static let positiveBg = positive.opacity(0.18)
    static let negativeBg = negative.opacity(0.18)
    static let accentBg = accent.opacity(0.18)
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

    /// A top-level page on the watch's black, under its `PageHeader`.
    func watchPage(title: String) -> some View {
        watchPage(title: title) { EmptyView() }
    }

    // The header carries the title, so the bar's copy is hidden rather than shown twice;
    // the navigation title stays for the system, and the header is VoiceOver's heading.
    func watchPage<Trailing: View>(title: String, @ViewBuilder trailing: () -> Trailing) -> some View {
        let header = PageHeader(title: title, trailing: trailing)
        return safeAreaInset(edge: .top, spacing: 4) { header }
        .navigationTitle(title)
        .toolbar(.hidden, for: .navigationBar)
        .containerBackground(Color.black, for: .tabView)
    }

    func watchRow() -> some View {
        listRowBackground(
            RoundedRectangle(cornerRadius: 12, style: .continuous).fill(WatchColor.layer)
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
    /// Accent for an empty page; gray for one hidden by privacy mode.
    var tint: Color = WatchColor.accent
    @ScaledMetric(relativeTo: .body) private var circleSize: CGFloat = 44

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
                .font(.system(size: circleSize * 0.45, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: circleSize, height: circleSize)
                .background(tint.opacity(0.18), in: Circle())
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

/// The Pera logo on the accent yellow, drawn rather than bundled so it stays sharp at any size.
struct PeraMark: View {
    var size: CGFloat = 18

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
            .fill(WatchColor.accent)
            .overlay { PeraLogoShape().fill(Color.black) }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// apps/mobile/assets/icons/pera.svg without its yellow circle, in that file's 25×24 viewBox.
private struct PeraLogoShape: Shape {
    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width / 25, rect.height / 24)
        let origin = CGPoint(x: rect.midX - 12.5 * scale, y: rect.midY - 12 * scale)
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
            CGPoint(x: origin.x + x * scale, y: origin.y + y * scale)
        }
        var path = Path()
        path.move(to: p(13.2081, 6.82264))
        path.addCurve(to: p(12.9626, 9.4052), control1: p(13.5333, 8.13711), control2: p(13.4233, 9.29336))
        path.addCurve(to: p(11.5395, 7.22765), control1: p(12.5018, 9.51704), control2: p(11.8647, 8.54212))
        path.addCurve(to: p(11.785, 4.64509), control1: p(11.2144, 5.91318), control2: p(11.3243, 4.75693))
        path.addCurve(to: p(13.2081, 6.82264), control1: p(12.2458, 4.53325), control2: p(12.8829, 5.50817))
        path.closeSubpath()
        path.move(to: p(18.5774, 7.95277))
        path.addCurve(to: p(15.3774, 8.40358), control1: p(17.8573, 7.2081), control2: p(16.4246, 7.40994))
        path.addCurve(to: p(14.7852, 11.5511), control1: p(14.3303, 9.39723), control2: p(14.0651, 10.8064))
        path.addCurve(to: p(17.9852, 11.1003), control1: p(15.5054, 12.2957), control2: p(16.9381, 12.0939))
        path.addCurve(to: p(18.5774, 7.95277), control1: p(19.0324, 10.1066), control2: p(19.2976, 8.69743))
        path.closeSubpath()
        path.move(to: p(12.85, 19.3554))
        path.addCurve(to: p(13.0594, 16.6267), control1: p(13.3107, 19.2436), control2: p(13.4045, 18.0219))
        path.addCurve(to: p(11.6002, 14.3031), control1: p(12.7142, 15.2316), control2: p(12.0609, 14.1912))
        path.addCurve(to: p(11.3908, 17.0317), control1: p(11.1394, 14.4149), control2: p(11.0457, 15.6366))
        path.addCurve(to: p(12.85, 19.3554), control1: p(11.7359, 18.4269), control2: p(12.3892, 19.4672))
        path.closeSubpath()
        path.move(to: p(8.15302, 8.63452))
        path.addCurve(to: p(10.3226, 10.1332), control1: p(9.48234, 9.017), control2: p(10.4537, 9.688))
        path.addCurve(to: p(7.67823, 10.2469), control1: p(10.1915, 10.5785), control2: p(9.00754, 10.6294))
        path.addCurve(to: p(5.50868, 8.74817), control1: p(6.34891, 9.86442), control2: p(5.37757, 9.19342))
        path.addCurve(to: p(8.15302, 8.63452), control1: p(5.63979, 8.30293), control2: p(6.8237, 8.25204))
        path.closeSubpath()
        path.move(to: p(16.7809, 13.6622))
        path.addCurve(to: p(19.0981, 15.2035), control1: p(18.1918, 14.0682), control2: p(19.2293, 14.7582))
        path.addCurve(to: p(16.3061, 15.2746), control1: p(18.967, 15.6487), control2: p(17.717, 15.6806))
        path.addCurve(to: p(13.9888, 13.7334), control1: p(14.8951, 14.8687), control2: p(13.8577, 14.1786))
        path.addCurve(to: p(16.7809, 13.6622), control1: p(14.1199, 13.2881), control2: p(15.3699, 13.2563))
        path.closeSubpath()
        path.move(to: p(9.64881, 12.728))
        path.addCurve(to: p(7.23375, 13.8119), control1: p(9.31916, 12.3946), control2: p(8.2379, 12.8799))
        path.addCurve(to: p(6.01246, 16.1031), control1: p(6.2296, 14.7439), control2: p(5.68281, 15.7697))
        path.addCurve(to: p(8.42752, 15.0192), control1: p(6.34211, 16.4365), control2: p(7.42337, 15.9512))
        path.addCurve(to: p(9.64881, 12.728), control1: p(9.43167, 14.0872), control2: p(9.97846, 13.0614))
        path.closeSubpath()
        return path
    }
}

/// The mark and a page's title, with an optional trailing accessory such as a count.
struct PageHeader<Trailing: View>: View {
    let title: String
    /// Names an account or dApp, so it is hidden while the watch is dimmed.
    let isTitleSensitive: Bool
    let trailing: Trailing
    @ScaledMetric(relativeTo: .headline) private var markSize: CGFloat = 18

    init(title: String, isTitleSensitive: Bool = false, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.isTitleSensitive = isTitleSensitive
        self.trailing = trailing()
    }

    var body: some View {
        HStack(spacing: 6) {
            PeraMark(size: markSize)
            if isTitleSensitive {
                titleText.sensitive()
            } else {
                titleText
            }
            Spacer(minLength: 4)
            trailing
        }
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity)
        .background(Color.black)
    }

    private var titleText: some View {
        Text(title)
            .font(WatchFont.medium(15))
            .foregroundStyle(WatchColor.textMain)
            .lineLimit(1)
            .accessibilityAddTraits(.isHeader)
    }
}

extension PageHeader where Trailing == EmptyView {
    init(title: String, isTitleSensitive: Bool = false) {
        self.init(title: title, isTitleSensitive: isTitleSensitive) { EmptyView() }
    }
}

/// A row's leading symbol on a tinted circle.
struct RowIcon: View {
    let systemImage: String
    let tint: Color
    let background: Color
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 24

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: size * 0.46, weight: .semibold))
            .foregroundStyle(tint)
            .frame(width: size, height: size)
            .background(background, in: Circle())
            .accessibilityHidden(true)
    }
}
