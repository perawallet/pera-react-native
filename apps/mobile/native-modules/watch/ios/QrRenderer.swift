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
import CoreImage.CIFilterBuiltins
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum QrRenderer {
    // The generator's output already carries a one-module white margin; scanners
    // want four, and the watch shows the image on a dark screen.
    private static let extraQuietModules: CGFloat = 3

    /// Black on white. `side` is an upper bound: the image is the largest whole
    /// multiple of the module grid that fits, because a fractional scale blurs the edges.
    static func png(for payload: String, side: Int = 300) -> Data? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(payload.utf8)
        filter.correctionLevel = "M"
        guard let code = filter.outputImage else { return nil }

        let grid = code.extent.width + 2 * extraQuietModules
        let scale = max(1, (CGFloat(side) / grid).rounded(.down))
        let canvas = CGRect(x: 0, y: 0, width: grid, height: grid)
        let framed = code
            .transformed(by: CGAffineTransform(translationX: extraQuietModules, y: extraQuietModules))
            .composited(over: CIImage(color: .white).cropped(to: canvas))
            .samplingNearest()
            .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        guard let image = CIContext().createCGImage(framed, from: framed.extent) else { return nil }

        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            output, UTType.png.identifier as CFString, 1, nil)
        else { return nil }
        CGImageDestinationAddImage(destination, image, nil)
        return CGImageDestinationFinalize(destination) ? output as Data : nil
    }

    /// Lowercase SHA-256 hex of the payload; a QR is sent again only when this changes.
    static func fingerprint(of payload: String) -> String {
        SHA256.hash(data: Data(payload.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
