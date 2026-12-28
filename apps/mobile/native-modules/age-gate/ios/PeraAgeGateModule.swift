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

import ExpoModulesCore
import UIKit

#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

/// Surfaces Apple's `DeclaredAgeRange` system prompt (iOS 26+). Payload
/// contract consumed by RNAgeGateService: `requestAgeRange` resolves
/// `{ status: 'sharing' | 'declined' | 'unknown', lowerBound?, upperBound?, isDeferred? }`;
/// failures resolve to the unknown payload rather than rejecting. `isDeferred`
/// marks an unknown where no screen could present the prompt. Requires the
/// `com.apple.developer.declared-age-range` entitlement (set in
/// `app.config.builder.js`).
public class PeraAgeGateModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PeraAgeGate")

    AsyncFunction("getDeviceCapability") { () -> String in
      if #available(iOS 26.0, *) {
        return "platform"
      }
      return "manual"
    }

    AsyncFunction("requestAgeRange") { (minimumAge: Int, promise: Promise) in
      #if canImport(DeclaredAgeRange)
      if #available(iOS 26.0, *) {
        Task { @MainActor in
          // No `await` between this check and the request, or the anchor could
          // go stale.
          guard let anchor = Self.presentableViewController() else {
            let payload: [String: Any] = ["status": "unknown", "isDeferred": true]
            promise.resolve(payload)
            return
          }
          do {
            let response = try await AgeRangeService.shared.requestAgeRange(
              ageGates: minimumAge,
              in: anchor
            )
            switch response {
            case .sharing(let range):
              var payload: [String: Any] = ["status": "sharing"]
              if let lower = range.lowerBound { payload["lowerBound"] = lower }
              if let upper = range.upperBound { payload["upperBound"] = upper }
              promise.resolve(payload)
            case .declinedSharing:
              promise.resolve(["status": "declined"])
            @unknown default:
              promise.resolve(["status": "unknown"])
            }
          } catch {
            promise.resolve(["status": "unknown"])
          }
        }
      } else {
        promise.resolve(["status": "unknown"])
      }
      #else
      promise.resolve(["status": "unknown"])
      #endif
    }
  }

  // The controller the system prompt can be presented from right now, or nil.
  // Not gated on `transitionCoordinator`: a navigation push is still presentable.
  @MainActor
  private static func presentableViewController() -> UIViewController? {
    let activeScene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }

    // RN's Alert makes its own alert-level window key and drops it on close, so
    // only normal-level windows can anchor the prompt.
    let windows = activeScene?.windows.filter { !$0.isHidden && $0.windowLevel == .normal } ?? []
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else {
      return nil
    }

    var top = window.rootViewController
    while let controller = top {
      if controller.isBeingPresented || controller.isBeingDismissed { return nil }
      guard let presented = controller.presentedViewController else { break }
      top = presented
    }
    return top?.viewIfLoaded?.window === window ? top : nil
  }
}
