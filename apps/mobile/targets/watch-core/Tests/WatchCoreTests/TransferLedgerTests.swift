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

final class TransferLedgerTests: XCTestCase {
    private let storageKey = "sent"
    private let suiteName = UUID().uuidString
    private var defaults: UserDefaults!

    override func setUp() {
        defaults = UserDefaults(suiteName: suiteName)!
    }

    // A suite is a plist in ~/Library/Preferences. Removing the domain only empties it,
    // so the file goes too; otherwise every run leaves five behind.
    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        let plist = URL(fileURLWithPath: NSHomeDirectory())
            .appendingPathComponent("Library/Preferences/\(suiteName).plist")
        try? FileManager.default.removeItem(at: plist)
    }

    private func ledger() -> TransferLedger {
        TransferLedger(defaults: defaults, storageKey: storageKey)
    }

    func testPendingSkipsSentFingerprint() {
        let ledger = ledger()
        let sent = TransferItem(key: "a", fingerprint: "1")
        let fresh = TransferItem(key: "b", fingerprint: "1")
        ledger.markSent(sent)

        XCTAssertEqual(ledger.pending([sent, fresh]), [fresh])
    }

    func testChangedFingerprintIsPendingAgain() {
        let ledger = ledger()
        ledger.markSent(TransferItem(key: "a", fingerprint: "1"))

        let changed = TransferItem(key: "a", fingerprint: "2")

        XCTAssertEqual(ledger.pending([changed]), [changed])
    }

    func testForgetMakesKeyPending() {
        let ledger = ledger()
        let kept = TransferItem(key: "a", fingerprint: "1")
        let forgotten = TransferItem(key: "b", fingerprint: "1")
        ledger.markSent(kept)
        ledger.markSent(forgotten)

        ledger.forget(keys: ["b", "unknown"])

        XCTAssertEqual(ledger.pending([kept, forgotten]), [forgotten])
    }

    func testForgetAllMakesEveryKeyPending() {
        let ledger = ledger()
        let items = [TransferItem(key: "a", fingerprint: "1"), TransferItem(key: "b", fingerprint: "1")]
        items.forEach(ledger.markSent)

        ledger.forgetAll()

        XCTAssertEqual(ledger.pending(items), items)
    }

    func testSentItemsSurviveANewLedgerOnTheSameDefaults() {
        let item = TransferItem(key: "a", fingerprint: "1")
        ledger().markSent(item)

        XCTAssertEqual(ledger().pending([item]), [])
    }
}
