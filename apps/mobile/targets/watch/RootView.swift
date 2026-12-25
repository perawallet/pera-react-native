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

struct RootView: View {
    @EnvironmentObject private var model: WatchModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var path: [RequestRoute] = []

    var body: some View {
        pages
            .onChange(of: scenePhase, initial: true) { _, phase in
                // The phone answers with a new state; the reply itself has nothing to show.
                if phase == .active { model.refresh() }
            }
    }

    @ViewBuilder
    private var pages: some View {
        if let state = model.state {
            // One stack around the pages, so a pushed screen covers them all
            // instead of being swiped away sideways.
            NavigationStack(path: $path) {
                TabView {
                    // Portfolio leads: it is the everyday glance, and a request arrives
                    // with a notification whose tap opens it directly.
                    PortfolioView(state: state)
                    RequestsView(state: state)
                    ReceiveView(state: state)
                    FavoritesView(state: state, toggles: model.priceAlertToggles)
                }
                .tabViewStyle(.page)
                // On the stack, not in the Requests list: the stack can't see a
                // destination declared inside a lazy container.
                .navigationDestination(for: RequestRoute.self) { route in
                    RequestDetailView(requestId: route.requestId, sender: model.requestSender)
                }
            }
            // Initial too: a tap that launched the app lands before this stack first appears.
            .onChange(of: model.selectedRequestId, initial: true) { _, requestId in
                guard let requestId else { return }
                path = [RequestRoute(requestId: requestId)]
                model.selectedRequestId = nil
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                NetworkBar(network: state.network)
            }
            .watchEnvironment(locale: state.locale)
        } else {
            // Before the phone's first state there are no translated labels yet,
            // so this one comes from the watch's own catalog.
            VStack(spacing: 10) {
                PeraMark(size: 44)
                Text("open_pera_on_iphone")
                    .font(WatchFont.medium(15))
                    .foregroundStyle(WatchColor.textMain)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

#if DEBUG
// Preview data only.
extension WatchState {
    static func fixture(isMainnet: Bool = true, isPrivacyMode: Bool = false) -> WatchState {
        WatchState(
            version: 1,
            updatedAt: Date.now.addingTimeInterval(-300).timeIntervalSince1970 * 1000,
            locale: "en",
            network: .init(isMainnet: isMainnet, label: isMainnet ? "MainNet" : "TestNet"),
            isPrivacyMode: isPrivacyMode,
            strings: [
                "requests": "Requests", "allCaughtUp": "All caught up", "openPhone": "Open Pera on your phone",
                "portfolio": "Portfolio Value", "last24Hours": "Last 24 Hours", "updated": "Updated",
                "receive": "Receive", "favorites": "Favorites", "favoritesEmpty": "Star assets in Pera to see them here",
                "priceAlert": "Price alert",
                "privacy": "Hidden in privacy mode",
                "sharedAccountRequest": "Shared account", "dappRequest": "dApp request",
                "holdToApprove": "Hold to approve", "approve": "Approve", "reject": "Reject",
                "reviewOnPhone": "Review on your phone", "readOnly": "Set a watch passcode to approve",
                "from": "From", "to": "To", "fee": "Fee", "approved": "Approved", "rejected": "Rejected",
                "failed": "Something went wrong. Try on your phone.",
                "changed": "This request changed. Review it on your phone.",
            ],
            requests: [
                .init(
                    id: "multisig:1",
                    source: "multisig",
                    createdAt: Date.now.addingTimeInterval(-120).timeIntervalSince1970 * 1000,
                    title: "Shared account",
                    accountName: isPrivacyMode ? nil : "Team Treasury",
                    dappName: nil,
                    sharedAccountAddress: nil,
                    amount: isPrivacyMode ? nil : "1 ALGO",
                    approval: isPrivacyMode ? nil : .init(
                        digest: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
                        fromName: "Team Treasury",
                        fromAddress: "TEAMT...ABCD1",
                        toName: "Alice",
                        toAddress: "ALICE...WXYZ2",
                        fee: "0.001 ALGO"
                    )
                ),
                .init(
                    id: "dapp:1",
                    source: "dapp",
                    createdAt: Date.now.addingTimeInterval(-3600).timeIntervalSince1970 * 1000,
                    title: "dApp request",
                    accountName: isPrivacyMode ? nil : "Main account",
                    dappName: isPrivacyMode ? nil : "Example Swap",
                    sharedAccountAddress: nil,
                    amount: nil,
                    approval: nil
                ),
            ],
            isRequestsIncomplete: false,
            portfolio: isPrivacyMode ? nil : .init(
                total: "$ 1,234.50",
                totalAlgo: "6,500.12 ALGO",
                change: .init(formatted: "+$ 58.79", percent: "5.00%", isPositive: true),
                accounts: [
                    .init(
                        name: "Main account",
                        value: "$ 1,000.00",
                        totalAlgo: "5,200.10 ALGO",
                        change: .init(formatted: "-$ 12.00", percent: "1.20%", isPositive: false)
                    ),
                    .init(name: "Savings", value: nil),
                ]
            ),
            receive: isPrivacyMode ? [] : [
                .init(
                    qrKey: "main-qr",
                    qr: .init(
                        size: 33,
                        modules: "feb75ebfc14255906e9c148bb75c7225dba4e4b2ec11d1b107faaaaafe0198db00b70e7025f6140f928aa4f3fb0fb2f76ea6bd02ee0689e526926a6e50396315ad1a031d64aeb6bdbdfed5f176d17285e0141bfca3852de7e905f418b354f6a87d9e16bb61ccfa807dbfc5bfbc65eb9051b0b1dba205cfbdd7d13d2aeaf11c810433a9d5fec5532800"
                    ),
                    name: "Main account",
                    shortAddress: "CBLWU...DPLOA"
                ),
            ],
            favorites: isPrivacyMode ? nil : [
                .init(assetId: "0", name: "Algo", unitName: "ALGO", price: "$ 0.1923", isPriceAlertEnabled: true, canToggleAlert: true),
                .init(assetId: "31566704", name: "USDC", unitName: "USDC", price: "$ 1.0000", isPriceAlertEnabled: false, canToggleAlert: true),
            ]
        )
    }
}

#Preview("Pages") {
    RootView().environmentObject(WatchModel(previewState: .fixture()))
}

#Preview("TestNet in privacy mode") {
    RootView().environmentObject(WatchModel(previewState: .fixture(isMainnet: false, isPrivacyMode: true)))
}

#Preview("Before the first state") {
    RootView().environmentObject(WatchModel(previewState: nil))
}
#endif
