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
import XCTest
@testable import WatchCore

// The state is written by the app (state.ts) and read by whatever watch build
// is installed, so decoding must survive both older and newer shapes.
final class WatchStateDecodingTests: XCTestCase {
    // SwiftPM copies a symlinked resource as a dangling link, so the fixture
    // the app's own tests parse is read in place instead of bundled.
    private func fixtureJSON() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("../../../../src/modules/watch/__tests__/fixtures/watch-state.json")
            .standardized
        return try String(contentsOf: url, encoding: .utf8)
    }

    func testDecodesSharedFixture() throws {
        let state = try XCTUnwrap(WatchState.decode(fixtureJSON()))

        XCTAssertEqual(state.updatedAt, 1_761_256_800_000)
        XCTAssertEqual(state.locale, "en")
        XCTAssertEqual(state.network, WatchState.Network(isMainnet: true, label: "MainNet"))
        XCTAssertEqual(state.isPrivacyMode, false)
        XCTAssertEqual(state.string("requests"), "Requests")

        XCTAssertEqual(state.requests?.count, 2)
        let multisig = try XCTUnwrap(state.requests?[0])
        XCTAssertEqual(multisig.id, "multisig:sr-1")
        XCTAssertEqual(multisig.source, "multisig")
        XCTAssertEqual(multisig.createdAt, 1_761_256_700_000)
        XCTAssertEqual(multisig.title, "Payment")
        XCTAssertEqual(multisig.accountName, "Team Treasury")
        XCTAssertNil(multisig.dappName)
        XCTAssertTrue(multisig.sharedAccountAddress?.hasPrefix("TEAMTREASURY") ?? false)
        XCTAssertEqual(multisig.amount, "12.5 USDC")
        let approval = try XCTUnwrap(multisig.approval)
        XCTAssertFalse(approval.digest.isEmpty)
        XCTAssertEqual(approval.digest, "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08")
        XCTAssertEqual(approval.fromName, "Team Treasury")
        XCTAssertEqual(approval.fromAddress, "TEAMT...ABCD1")
        XCTAssertEqual(approval.toName, "Alice")
        XCTAssertEqual(approval.toAddress, "ALICE...WXYZ2")
        XCTAssertEqual(approval.fee, "0.001 ALGO")

        let dapp = try XCTUnwrap(state.requests?[1])
        XCTAssertEqual(dapp.id, "dapp:wc-42")
        XCTAssertEqual(dapp.source, "dapp")
        XCTAssertEqual(dapp.title, "Sign transaction")
        XCTAssertEqual(dapp.accountName, "Main")
        XCTAssertEqual(dapp.dappName, "Example Swap")
        XCTAssertNil(dapp.sharedAccountAddress)
        XCTAssertNil(dapp.amount)
        XCTAssertNil(dapp.approval)

        let portfolio = try XCTUnwrap(state.portfolio)
        XCTAssertEqual(portfolio.total, "$ 1,234.50")
        XCTAssertEqual(portfolio.totalAlgo, "6,500.12 ALGO")
        XCTAssertEqual(
            portfolio.change,
            WatchState.Portfolio.Change(formatted: "+$ 58.79", percent: "5.00%", isPositive: true)
        )
        XCTAssertEqual(portfolio.accounts, [
            WatchState.Portfolio.Account(
                name: "Main",
                glyph: "accounts/glyph/ledger-account",
                value: "$ 1,000.00",
                totalAlgo: "5,200.10 ALGO",
                change: WatchState.Portfolio.Change(formatted: "-$ 12.00", percent: "1.20%", isPositive: false)
            ),
            WatchState.Portfolio.Account(name: "Savings", value: nil),
        ])

        XCTAssertEqual(state.receive, [
            WatchState.ReceiveItem(
                qrKey: "6f180ad19e02c1c1556b1ee5485a60f3",
                qr: WatchState.QrMatrix(size: 3, modules: "aa80"),
                name: "Main",
                shortAddress: "MAINA...ADDR1"
            ),
        ])
        XCTAssertEqual(state.favorites, [
            WatchState.Favorite(
                assetId: "31566704",
                name: "USDC",
                unitName: "USDC",
                price: "$ 1.0000",
                isPriceAlertEnabled: true,
                canToggleAlert: true
            ),
        ])
    }

    func testRejectsOtherVersion() {
        XCTAssertNil(WatchState.decode("{ \"version\": 2, \"locale\": \"en\" }"))
        XCTAssertNil(WatchState.decode("{ \"locale\": \"en\" }"))
    }

    func testEmptyStringIsCleared() {
        XCTAssertNil(WatchState.decode(""))
    }

    func testRejectsMalformedJSON() {
        XCTAssertNil(WatchState.decode("{ \"version\": 1"))
    }

    func testDecodesAStateWithOnlyAVersion() throws {
        let state = try XCTUnwrap(WatchState.decode("{ \"version\": 1 }"))

        XCTAssertNil(state.requests)
        XCTAssertNil(state.portfolio)
    }

    func testIgnoresFieldsANewerAppAdds() throws {
        let state = try XCTUnwrap(WatchState.decode(
            "{ \"version\": 1, \"locale\": \"en\", \"futureField\": { \"x\": 1 } }"
        ))

        XCTAssertEqual(state.locale, "en")
    }

    func testDecodesAnOlderPhonesAccountAndReceiveItemWithoutTheNewFields() throws {
        let state = try XCTUnwrap(WatchState.decode("""
        { "version": 1,
          "portfolio": { "total": null, "totalAlgo": null, "change": null,
                         "accounts": [{ "name": "Main", "value": "$ 1" }] },
          "receive": [{ "qrKey": "qr1", "name": "A", "shortAddress": "A...A" }] }
        """))

        XCTAssertNil(state.portfolio?.accounts.first?.totalAlgo)
        XCTAssertNil(state.portfolio?.accounts.first?.change)
        XCTAssertNil(state.receive?.first?.qr)
    }

    func testQrMatrixReadsRowMajorBitsMostSignificantFirst() {
        // 0xaa80 = 1010 1010 1000 0000: a 3x3 checkerboard, then padding.
        let matrix = WatchState.QrMatrix(size: 3, modules: "aa80")

        XCTAssertEqual(matrix.darkModules(), [true, false, true, false, true, false, true, false, true])
    }

    func testQrMatrixAcceptsUppercaseHex() {
        XCTAssertEqual(WatchState.QrMatrix(size: 2, modules: "F0").darkModules(), [true, true, true, true])
    }

    func testQrMatrixRejectsWhatCannotBeDrawn() {
        XCTAssertNil(WatchState.QrMatrix(size: 3, modules: "aa").darkModules(), "too short for 9 modules")
        XCTAssertNil(WatchState.QrMatrix(size: 2, modules: "zz").darkModules(), "not hex")
        XCTAssertNil(WatchState.QrMatrix(size: 2, modules: "f").darkModules(), "odd length")
        XCTAssertNil(WatchState.QrMatrix(size: 0, modules: "").darkModules(), "empty")
        XCTAssertNil(WatchState.QrMatrix(size: 178, modules: "").darkModules(), "larger than any QR version")
    }

    // An older phone build still sends NFTs; the watch has no page for them and holds no files for them.
    func testFileKeysNameEveryReceiveQrAndIgnoreAnOlderPhonesNfts() throws {
        let state = try XCTUnwrap(WatchState.decode("""
        { "version": 1,
          "receive": [{ "qrKey": "qr1", "name": "A", "shortAddress": "A...A" },
                      { "qrKey": "qr2", "name": "B", "shortAddress": "B...B" }],
          "nfts": [{ "assetId": "7", "title": "Ape", "imageKey": "7" }] }
        """))

        XCTAssertEqual(state.fileKeys, ["qr1", "qr2"])
    }

    func testFileKeysAreEmptyWithoutReceive() throws {
        let state = try XCTUnwrap(WatchState.decode("{ \"version\": 1, \"receive\": [] }"))

        XCTAssertEqual(state.fileKeys, [])
    }

    func testDecodesPrivacyModeAsNilSectionsAndNilRequestDetails() throws {
        let state = try XCTUnwrap(WatchState.decode("""
        { "version": 1, "isPrivacyMode": true, "portfolio": null, "favorites": null,
          "receive": [],
          "requests": [{ "id": "dapp:1", "source": "dapp", "createdAt": 1, "title": "Sign",
            "accountName": null, "dappName": null, "sharedAccountAddress": null,
            "amount": null, "approval": null }] }
        """))

        XCTAssertEqual(state.isPrivacyMode, true)
        XCTAssertNil(state.portfolio)
        XCTAssertNil(state.favorites)
        XCTAssertEqual(state.receive?.count, 0)
        XCTAssertEqual(state.requests?.first?.title, "Sign")
        XCTAssertNil(state.requests?.first?.accountName)
    }
}
