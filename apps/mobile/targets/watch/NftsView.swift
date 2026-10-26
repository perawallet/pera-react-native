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

/// One NFT per page, stepped through with the Digital Crown.
struct NftsView: View {
    let state: WatchState

    var body: some View {
        let nfts = state.nfts ?? []
        Group {
            if state.isPrivacyMode == true {
                PageMessage(systemImage: "eye.slash", text: state.text("privacy"), tint: WatchColor.textGray)
            } else if nfts.isEmpty {
                PageMessage(systemImage: "star", text: state.text("nftsEmpty"))
            } else {
                TabView {
                    ForEach(nfts, id: \.assetId) { nft in
                        NftPage(nft: nft)
                    }
                }
                .tabViewStyle(.verticalPage)
            }
        }
        .watchPage(title: state.text("nfts"))
    }
}

private struct NftPage: View {
    let nft: WatchState.Nft
    @EnvironmentObject private var model: WatchModel

    var body: some View {
        VStack(spacing: 6) {
            art
                .sensitive()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            VStack(spacing: 1) {
                Text(nft.title)
                    .font(WatchFont.medium(14))
                    .foregroundStyle(WatchColor.textMain)
                    .lineLimit(1)
                    .sensitive()
                if let collection = nft.collectionName {
                    Text(collection)
                        .font(WatchFont.regular(12))
                        .foregroundStyle(WatchColor.textGray)
                        .lineLimit(1)
                        .sensitive()
                }
            }
        }
        .padding(.horizontal, 6)
        .accessibilityElement(children: .combine)
        .containerBackground(Color.black, for: .tabView)
    }

    @ViewBuilder
    private var art: some View {
        if let image = model.image(for: nft.imageKey) {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityHidden(true)
        } else {
            ProgressView()
        }
    }
}
