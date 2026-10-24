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

public class PeraWatchModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PeraWatch")

    Events("onWatchAction")

    // The session has to be live from launch: a message from the watch can wake the app in the background.
    OnCreate {
      WatchSessionBridge.shared.activate()
      NotificationCategories.register()
    }

    // Actions that arrive before JS subscribes are held by the bridge and delivered here.
    OnStartObserving {
      // Weak, so a module instance replaced by a JS reload stops emitting.
      WatchSessionBridge.shared.attachActionHandler(owner: self) { [weak self] actionId, body, receivedAt in
        self?.sendEvent(
          "onWatchAction",
          // Unix ms, the unit JS's Date.now() reads.
          ["actionId": actionId, "body": body, "receivedAt": receivedAt.timeIntervalSince1970 * 1000]
        )
      }
    }

    OnStopObserving {
      WatchSessionBridge.shared.detachActionHandler(owner: self)
    }

    AsyncFunction("pushState") { (json: String) in
      WatchSessionBridge.shared.pushState(json)
    }

    AsyncFunction("clearState") {
      WatchSessionBridge.shared.clearState()
    }

    AsyncFunction("syncQrCodes") { (items: [[String: String]]) in
      WatchSessionBridge.shared.syncQrCodes(items)
    }

    AsyncFunction("syncImages") { (items: [[String: String]]) async in
      await WatchSessionBridge.shared.syncImages(items)
    }

    AsyncFunction("respond") { (actionId: String, body: String) in
      WatchSessionBridge.shared.respond(actionId: actionId, body: body)
    }
  }
}
