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

final class FileStoreTests: XCTestCase {
    private var sandbox: URL!
    private var root: URL!
    private var store: FileStore!

    override func setUpWithError() throws {
        sandbox = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        root = sandbox.appendingPathComponent("files", isDirectory: true)
        try FileManager.default.createDirectory(at: sandbox, withIntermediateDirectories: true)
        store = FileStore(root: root)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: sandbox)
    }

    private func incoming(_ contents: String) throws -> URL {
        let url = sandbox.appendingPathComponent(UUID().uuidString)
        try Data(contents.utf8).write(to: url)
        return url
    }

    func testSaveMovesTheFileIntoTheStore() throws {
        let source = try incoming("qr")

        try store.save(from: source, key: "abc123")

        let saved = try XCTUnwrap(store.url(for: "abc123"))
        XCTAssertEqual(try String(contentsOf: saved, encoding: .utf8), "qr")
        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
    }

    func testSaveReplacesTheFileForAKey() throws {
        try store.save(from: incoming("old"), key: "abc123")

        try store.save(from: incoming("new"), key: "abc123")

        let saved = try XCTUnwrap(store.url(for: "abc123"))
        XCTAssertEqual(try String(contentsOf: saved, encoding: .utf8), "new")
    }

    func testPruneKeepsOnlyListedKeys() throws {
        try store.save(from: incoming("a"), key: "keepme")
        try store.save(from: incoming("b"), key: "dropme")

        store.prune(keeping: ["keepme"])

        XCTAssertNotNil(store.url(for: "keepme"))
        XCTAssertNil(store.url(for: "dropme"))
    }

    func testPruneBeforeAnyFileWasSavedIsHarmless() {
        store.prune(keeping: [])

        XCTAssertNil(store.url(for: "abc123"))
    }

    func testRejectsPathLikeKeys() throws {
        let escaped = sandbox.appendingPathComponent("x")

        for key in ["../x", "a/b", "", "a.b", "a b", "abc\n", "é"] {
            let source = try incoming("secret")
            XCTAssertThrowsError(try store.save(from: source, key: key), "key \(key.debugDescription)")
            XCTAssertNil(store.url(for: key), "key \(key.debugDescription)")
            XCTAssertTrue(FileManager.default.fileExists(atPath: source.path), "key \(key.debugDescription)")
        }

        XCTAssertFalse(FileManager.default.fileExists(atPath: escaped.path))
    }

    func testMissingListsAbsentKeys() throws {
        try store.save(from: incoming("a"), key: "present")

        XCTAssertEqual(store.missing(["present", "absent", "gone"]), ["absent", "gone"])
        XCTAssertEqual(store.missing([]), [])
    }
}
