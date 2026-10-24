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
import CoreImage
import XCTest
@testable import WatchCore

final class QrRendererTests: XCTestCase {
    private func decode(_ png: Data) -> [String] {
        guard let image = CIImage(data: png),
              let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: nil)
        else { return [] }
        return detector.features(in: image).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
    }

    func testRoundTrip() throws {
        let payload = "algorand://ABC?amount=1"

        let png = try XCTUnwrap(QrRenderer.png(for: payload))

        XCTAssertEqual(decode(png).first, payload)
    }

    func testImageFitsTheRequestedSide() throws {
        let png = try XCTUnwrap(QrRenderer.png(for: "algorand://ABC?amount=1", side: 300))

        let image = try XCTUnwrap(CIImage(data: png))

        XCTAssertLessThanOrEqual(image.extent.width, 300)
        XCTAssertEqual(image.extent.width, image.extent.height)
        XCTAssertGreaterThan(image.extent.width, 150)
    }

    func testPayloadTooLongForAQrCodeRendersNothing() {
        XCTAssertNil(QrRenderer.png(for: String(repeating: "a", count: 4000)))
    }

    func testFingerprintIsTheSha256HexOfThePayload() {
        XCTAssertEqual(
            QrRenderer.fingerprint(of: "abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        )
    }
}
