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
// `_shared` is compiled into the watch app too, which has no scanner to open.
#if os(iOS)
import AppIntents
import Foundation

/// Opens Pera on its QR scanner. The intent launches the app and leaves a flag
/// the app consumes on activation (usePendingScanRequest), instead of opening a
/// URL: a control's OpenURLIntent can silently do nothing for a custom scheme.
/// In `_shared` so it is compiled into the app as well as the extension, which a
/// control that opens its app needs.
@available(iOS 18.0, *)
struct OpenScannerIntent: AppIntent {
    static let title: LocalizedStringResource = "control.scan.title"
    // iOS unlocks the phone before opening an app, so a control placed on the
    // lock screen still can't reach the scanner on a locked phone. An explicit
    // authenticationPolicy would only add a second check and slow the launch.
    static let openAppWhenRun = true

    func perform() async throws -> some IntentResult {
        SnapshotStore.requestScan()
        return .result()
    }
}
#endif
