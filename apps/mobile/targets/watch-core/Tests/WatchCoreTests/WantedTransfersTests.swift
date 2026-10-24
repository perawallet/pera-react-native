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

final class WantedTransfersTests: XCTestCase {
    private func request(_ key: String, fingerprint: String = "1", value: String = "v") -> TransferRequest {
        TransferRequest(item: TransferItem(key: key, fingerprint: fingerprint), value: value)
    }

    func testListedItemIsWanted() {
        let wanted = WantedTransfers()
        wanted.replace(with: [request("a")])

        XCTAssertTrue(wanted.contains(TransferItem(key: "a", fingerprint: "1")))
    }

    // The bug this guards: a download that was already running when a later sync
    // dropped its item still sent the file.
    func testItemDroppedByALaterSyncIsNotWanted() {
        let wanted = WantedTransfers()
        wanted.replace(with: [request("a"), request("b")])

        wanted.replace(with: [request("b")])

        XCTAssertFalse(wanted.contains(TransferItem(key: "a", fingerprint: "1")))
        XCTAssertTrue(wanted.contains(TransferItem(key: "b", fingerprint: "1")))
    }

    func testNothingIsWantedAfterAClear() {
        let wanted = WantedTransfers()
        wanted.replace(with: [request("a")])

        wanted.clear()

        XCTAssertFalse(wanted.contains(TransferItem(key: "a", fingerprint: "1")))
        XCTAssertEqual(wanted.requests, [])
    }

    func testChangedFingerprintDoesNotKeepTheOldItemWanted() {
        let wanted = WantedTransfers()
        wanted.replace(with: [request("a", fingerprint: "old", value: "old payload")])

        wanted.replace(with: [request("a", fingerprint: "new", value: "new payload")])

        XCTAssertFalse(wanted.contains(TransferItem(key: "a", fingerprint: "old")))
        XCTAssertTrue(wanted.contains(TransferItem(key: "a", fingerprint: "new")))
    }

    func testRequestsComeBackInTheOrderTheyWereGiven() {
        let wanted = WantedTransfers()
        let requests = [request("b"), request("a"), request("c")]

        wanted.replace(with: requests)

        XCTAssertEqual(wanted.requests, requests)
    }
}
