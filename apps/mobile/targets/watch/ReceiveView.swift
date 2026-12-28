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

struct ReceiveView: View {
    let state: WatchState

    var body: some View {
        let items = state.receive ?? []
        Group {
            if state.isPrivacyMode == true {
                PageMessage(systemImage: "eye.slash", text: state.text("privacy"), tint: WatchColor.textGray)
            } else if items.isEmpty {
                PageMessage(systemImage: "iphone", text: state.text("openPhone"))
            } else {
                List(items, id: \.qrKey) { item in
                    NavigationLink {
                        ReceiveQrView(qrKey: item.qrKey)
                    } label: {
                        ReceiveRow(item: item)
                    }
                    .watchRow()
                }
            }
        }
        .watchPage(title: state.text("receive"))
    }
}

private struct ReceiveRow: View {
    let item: WatchState.ReceiveItem

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            RowIcon(systemImage: "qrcode", tint: WatchColor.accent, background: WatchColor.accentBg)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.name)
                    .font(WatchFont.medium(13))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(1)
                    .sensitive()
                Text(item.shortAddress)
                    .font(WatchFont.regular(11))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .sensitive()
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// The account's QR, as large as the screen allows. Looked up by key on every
/// state, so a newer name shows and the screen closes once the account is gone
/// or privacy mode turns on.
private struct ReceiveQrView: View {
    let qrKey: String
    @EnvironmentObject private var model: WatchModel
    @Environment(\.dismiss) private var dismiss

    private var item: WatchState.ReceiveItem? {
        model.state?.receive?.first { $0.qrKey == qrKey }
    }

    var body: some View {
        VStack(spacing: 4) {
            if let item {
                PageHeader(title: item.name, isTitleSensitive: true)
                qrCode(label: item.name)
                    .sensitive()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                Text(item.shortAddress)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(WatchColor.textGray)
                    .lineLimit(1)
                    .sensitive()
            }
        }
        .padding(.horizontal, 4)
        .navigationTitle(model.state?.text("receive") ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .containerBackground(Color.black, for: .navigation)
        .onChange(of: item == nil) { _, isGone in
            if isGone { dismiss() }
        }
    }

    @ViewBuilder
    private func qrCode(label: String) -> some View {
        if let matrix = item?.qr, let modules = matrix.darkModules() {
            QrCodeView(size: matrix.size, modules: modules)
                .accessibilityLabel(Text(label))
        } else if let image = model.image(for: qrKey) {
            // Not interpolated, so the modules stay sharp at any scale. Scanners need
            // the quiet zone light, so it sits on white, never the black screen.
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .background(Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityLabel(Text(label))
        } else {
            ProgressView()
        }
    }
}

/// A QR code drawn from its modules, so it shows as soon as the state arrives.
/// Scanners need a light quiet zone, so it sits on white with a 4-module margin,
/// never on the black screen.
private struct QrCodeView: View {
    let size: Int
    /// Row-major, `size * size` long; true is dark.
    let modules: [Bool]

    private static let quietZone = 4

    var body: some View {
        Canvas { context, canvasSize in
            let side = size + Self.quietZone * 2
            let module = min(canvasSize.width, canvasSize.height) / CGFloat(side)
            let origin = CGPoint(
                x: (canvasSize.width - module * CGFloat(side)) / 2 + module * CGFloat(Self.quietZone),
                y: (canvasSize.height - module * CGFloat(side)) / 2 + module * CGFloat(Self.quietZone)
            )
            var path = Path()
            for row in 0..<size {
                for col in 0..<size where modules[row * size + col] {
                    // Half a point wider than the module, so antialiasing leaves no seams between neighbours.
                    path.addRect(CGRect(
                        x: origin.x + CGFloat(col) * module,
                        y: origin.y + CGFloat(row) * module,
                        width: module + 0.5,
                        height: module + 0.5
                    ))
                }
            }
            context.fill(path, with: .color(.black))
        }
        .aspectRatio(1, contentMode: .fit)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
