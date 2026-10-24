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
import UserNotifications
import XCTest
@testable import WatchCore

final class NotificationServiceTests: XCTestCase {
    private func request(
        userInfo: [AnyHashable: Any], category: String = ""
    ) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = "Sign request"
        content.subtitle = "Vault"
        content.body = "Approve 5 ALGO"
        content.badge = 3
        content.sound = .default
        content.threadIdentifier = "thread-1"
        content.userInfo = userInfo
        content.categoryIdentifier = category
        return UNNotificationRequest(identifier: "id", content: content, trigger: nil)
    }

    private func deliver(
        _ request: UNNotificationRequest, expireAfterwards: Bool = false
    ) -> [UNNotificationContent] {
        let service = NotificationService()
        var delivered: [UNNotificationContent] = []
        service.didReceive(request) { delivered.append($0) }
        if expireAfterwards { service.serviceExtensionTimeWillExpire() }
        return delivered
    }

    func testTagsASignRequestPush() {
        let delivered = deliver(request(userInfo: ["type": "multisig-new-sign-request"]))

        XCTAssertEqual(delivered.map(\.categoryIdentifier), ["pera.sign-request"])
    }

    func testTagsAnyOtherPushAsGeneral() {
        let delivered = deliver(request(userInfo: ["type": "asset-inbox"]))

        XCTAssertEqual(delivered.map(\.categoryIdentifier), ["pera.general"])
    }

    func testKeepsACategoryTheBackendAlreadySet() {
        let delivered = deliver(
            request(userInfo: ["type": "multisig-new-sign-request"], category: "backend.category"))

        XCTAssertEqual(delivered.map(\.categoryIdentifier), ["backend.category"])
    }

    func testChangesNothingButTheCategory() throws {
        let original = request(userInfo: ["type": "multisig-new-sign-request", "extra": "kept"])

        let content = try XCTUnwrap(deliver(original).first)

        XCTAssertEqual(content.title, original.content.title)
        XCTAssertEqual(content.subtitle, original.content.subtitle)
        XCTAssertEqual(content.body, original.content.body)
        XCTAssertEqual(content.badge, original.content.badge)
        XCTAssertEqual(content.sound, original.content.sound)
        XCTAssertEqual(content.threadIdentifier, original.content.threadIdentifier)
        XCTAssertEqual(content.userInfo as NSDictionary, original.content.userInfo as NSDictionary)
    }

    func testCallsTheHandlerExactlyOnceEvenWhenTimeWillExpire() {
        let delivered = deliver(request(userInfo: [:]), expireAfterwards: true)

        XCTAssertEqual(delivered.count, 1)
    }

    func testTimeWillExpireBeforeAnyPushDoesNotCallAHandler() {
        let service = NotificationService()

        service.serviceExtensionTimeWillExpire()
    }
}
