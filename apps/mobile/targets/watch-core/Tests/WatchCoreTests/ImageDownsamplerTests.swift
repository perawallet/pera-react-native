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
import ImageIO
import XCTest
@testable import WatchCore

final class ImageDownsamplerTests: XCTestCase {
    private func pixelSize(_ data: Data) -> (width: Int, height: Int)? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int
        else { return nil }
        return (width, height)
    }

    func testLargeImageIsScaledDownToTheLongestSide() throws {
        let source = try XCTUnwrap(QrRenderer.png(for: "algorand://ABC?amount=1", side: 900))
        XCTAssertGreaterThan(try XCTUnwrap(pixelSize(source)).width, 300)

        let jpeg = try XCTUnwrap(ImageDownsampler.jpeg(from: source, maxPixel: 120))

        let size = try XCTUnwrap(pixelSize(jpeg))
        XCTAssertEqual(max(size.width, size.height), 120)
        XCTAssertEqual(Array(jpeg.prefix(2)), [0xFF, 0xD8])
    }

    func testDataThatIsNotAnImageGivesNothing() {
        XCTAssertNil(ImageDownsampler.jpeg(from: Data("not an image".utf8)))
    }
}
