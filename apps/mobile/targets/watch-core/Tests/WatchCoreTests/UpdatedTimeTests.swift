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

final class UpdatedTimeTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC")!
    // 2026-10-27 14:05:00 UTC.
    private let updated = Date(timeIntervalSince1970: 1_793_109_900)

    private func text(now: Date, locale: String) -> String {
        UpdatedTime.text(for: updated, now: now, locale: Locale(identifier: locale), timeZone: utc)
    }

    func testShowsOnlyTheTimeTheSameDay() {
        let now = updated.addingTimeInterval(3 * 3600)

        XCTAssertEqual(text(now: now, locale: "en_GB"), "14:05")
    }

    func testFollowsTheLanguagesClock() {
        let now = updated.addingTimeInterval(60)

        XCTAssertEqual(text(now: now, locale: "en_US").replacingOccurrences(of: "\u{202F}", with: " "), "2:05 PM")
        XCTAssertEqual(text(now: now, locale: "de_DE"), "14:05")
    }

    func testAddsTheDayOnceItIsNoLongerToday() {
        let nextDay = updated.addingTimeInterval(12 * 3600)

        let shown = text(now: nextDay, locale: "en_GB")

        XCTAssertTrue(shown.contains("27"), shown)
        XCTAssertTrue(shown.contains("Oct"), shown)
        XCTAssertTrue(shown.contains("14:05"), shown)
    }

    func testNeverShowsATimeAheadOfTheWatchsClock() {
        // The phone's clock runs two minutes ahead.
        let now = updated.addingTimeInterval(-120)

        XCTAssertEqual(text(now: now, locale: "en_GB"), "14:03")
    }
}
