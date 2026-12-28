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

final class NotificationCategoriesTests: XCTestCase {
    private func category(_ identifier: String, actions: [UNNotificationAction] = []) -> UNNotificationCategory {
        UNNotificationCategory(
            identifier: identifier, actions: actions, intentIdentifiers: [], options: [])
    }

    func testMergedAddsBothPeraCategoriesWithoutActions() {
        let merged = NotificationCategories.merged(existing: [])

        XCTAssertEqual(Set(merged.map(\.identifier)), ["pera.sign-request", "pera.general"])
        XCTAssertTrue(merged.allSatisfy { $0.actions.isEmpty && $0.intentIdentifiers.isEmpty })
    }

    func testMergedKeepsCategoriesSetByOthers() {
        let other = category("other.category")

        let merged = NotificationCategories.merged(existing: [other])

        XCTAssertTrue(merged.contains(other))
        XCTAssertEqual(merged.count, 3)
    }

    func testMergedLeavesAnExistingPeraCategoryUntouched() {
        let action = UNNotificationAction(identifier: "approve", title: "Approve", options: [])
        let existing = category("pera.general", actions: [action])

        let merged = NotificationCategories.merged(existing: [existing])

        XCTAssertEqual(merged.filter { $0.identifier == "pera.general" }.count, 1)
        XCTAssertEqual(
            merged.first { $0.identifier == "pera.general" }?.actions.map(\.identifier), ["approve"])
        XCTAssertTrue(merged.contains { $0.identifier == "pera.sign-request" })
    }

    func testMergingTwiceChangesNothing() {
        let once = NotificationCategories.merged(existing: [category("other.category")])

        XCTAssertEqual(NotificationCategories.merged(existing: once), once)
    }

    func testIdsMatchTheNotificationServiceExtension() {
        XCTAssertEqual(NotificationCategories.signRequestId, NotificationCategory.signRequest)
        XCTAssertEqual(NotificationCategories.generalId, NotificationCategory.general)
    }
}
